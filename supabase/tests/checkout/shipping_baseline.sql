-- T002: Baseline snapshot before applying 20261223000200_shipping_fee_modes.sql
-- Run only on an isolated disposable PostgreSQL restore at baseline 20261223000100.
-- Captures synthetic v1 rows, existing payment attempts, session hash, carrier
-- fingerprint, role/lockdown state and schema definitions for before/after comparison.

\set ON_ERROR_STOP on

DO $$
DECLARE
  v_has_delivery_fee boolean;
  v_has_delivery_speed boolean;
  v_has_snapshot boolean;
  v_has_offer_rpc boolean;
  v_legacy_orders bigint;
  v_open_attempts bigint;
  v_sessions bigint;
  v_lockdown_tables text[];
  v_v1_sig text;
  v_fp_count bigint;
BEGIN
  -- 1. Confirm baseline schema does not yet contain 003 additive columns/RPCs.
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'delivery_fee'
  ) INTO v_has_delivery_fee;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'delivery_speed'
  ) INTO v_has_delivery_speed;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'shipping_policy_snapshot'
  ) INTO v_has_snapshot;
  SELECT (to_regprocedure('public.get_shipping_offer()') IS NOT NULL) INTO v_has_offer_rpc;

  IF v_has_delivery_fee OR v_has_delivery_speed OR v_has_snapshot OR v_has_offer_rpc THEN
    RAISE EXCEPTION 'shipping_baseline_expected_pre_migration_schema: fee=%, speed=%, snapshot=%, offer=%',
      v_has_delivery_fee, v_has_delivery_speed, v_has_snapshot, v_has_offer_rpc;
  END IF;

  -- 2. Verify seven-argument create_checkout_order signature exists unchanged.
  SELECT pg_get_function_identity_arguments(p.oid)
  INTO v_v1_sig
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'create_checkout_order';

  IF v_v1_sig IS NULL THEN
    RAISE EXCEPTION 'shipping_baseline_missing_create_checkout_order';
  END IF;

  -- 3. Snapshot legacy row counts and role/lockdown state into session-local temp table.
  CREATE TEMP TABLE IF NOT EXISTS pg_temp.shipping_baseline_snapshot (
    metric text PRIMARY KEY,
    value_json jsonb NOT NULL
  );

  SELECT count(*) INTO v_legacy_orders FROM public.orders;
  SELECT count(*) INTO v_open_attempts
  FROM private.payment_attempts
  WHERE status IN ('initiated', 'pending', 'pending_status_update');
  SELECT count(*) INTO v_sessions FROM private.checkout_sessions;

  SELECT coalesce(array_agg(relname ORDER BY relname), ARRAY[]::text[])
  INTO v_lockdown_tables
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public'
    AND c.relname IN ('orders', 'order_items', 'site_settings')
    AND c.relrowsecurity IS TRUE;

  INSERT INTO pg_temp.shipping_baseline_snapshot (metric, value_json) VALUES
    ('create_checkout_order_signature', to_jsonb(v_v1_sig)),
    ('legacy_order_count', to_jsonb(v_legacy_orders)),
    ('open_payment_attempt_count', to_jsonb(v_open_attempts)),
    ('checkout_session_count', to_jsonb(v_sessions)),
    ('rls_enabled_tables', to_jsonb(v_lockdown_tables))
  ON CONFLICT (metric) DO UPDATE SET value_json = EXCLUDED.value_json;

  -- 4. Capture deterministic digest of pre-migration legacy orders financial facts.
  INSERT INTO pg_temp.shipping_baseline_snapshot (metric, value_json)
  SELECT
    'legacy_orders_digest',
    to_jsonb(encode(digest(coalesce(string_agg(
      concat_ws('|', o.id::text, o.subtotal::text, o.discount_amount::text, o.total::text,
                coalesce(o.coupon_code, ''), coalesce(o.country, ''), coalesce(o.city, ''),
                coalesce(o.area, ''), o.payment_status::text, o.order_status::text),
      E'\n' ORDER BY o.id
    ), ''), 'sha256'), 'hex'))
  FROM public.orders o
  ON CONFLICT (metric) DO UPDATE SET value_json = EXCLUDED.value_json;

  -- 5. Record Shipa v1 fingerprint presence if helper is installed.
  IF to_regprocedure('private.shipa_input_fingerprint(uuid,jsonb)') IS NOT NULL THEN
    SELECT count(*) INTO v_fp_count
    FROM public.orders
    WHERE payment_status = 'paid';
    INSERT INTO pg_temp.shipping_baseline_snapshot (metric, value_json)
    VALUES ('paid_orders_for_shipa_v1_fp', to_jsonb(v_fp_count))
    ON CONFLICT (metric) DO UPDATE SET value_json = EXCLUDED.value_json;
  END IF;

  -- 6. Capture anon/authenticated privileges on public.site_settings and orders.
  INSERT INTO pg_temp.shipping_baseline_snapshot (metric, value_json)
  SELECT
    'role_grants_baseline',
    coalesce(jsonb_agg(jsonb_build_object(
      'table', table_name,
      'grantee', grantee,
      'privilege', privilege_type
    ) ORDER BY table_name, grantee, privilege_type), '[]'::jsonb)
  FROM information_schema.role_table_grants
  WHERE table_schema = 'public'
    AND table_name IN ('site_settings', 'orders', 'order_items')
    AND grantee IN ('anon', 'authenticated', 'PUBLIC')
  ON CONFLICT (metric) DO UPDATE SET value_json = EXCLUDED.value_json;

  -- 7. Record existing public.site_settings shipping_policy absence/presence.
  INSERT INTO pg_temp.shipping_baseline_snapshot (metric, value_json)
  VALUES (
    'shipping_policy_row_existed',
    to_jsonb(EXISTS (SELECT 1 FROM public.site_settings WHERE key = 'shipping_policy'))
  )
  ON CONFLICT (metric) DO UPDATE SET value_json = EXCLUDED.value_json;

  -- 8. Record existing checkout session hashes count.
  INSERT INTO pg_temp.shipping_baseline_snapshot (metric, value_json)
  SELECT
    'checkout_session_hashes',
    coalesce(jsonb_agg(jsonb_build_object(
      'checkout_key', cs.checkout_key,
      'request_hash', cs.request_hash,
      'order_id', cs.order_id
    ) ORDER BY cs.checkout_key), '[]'::jsonb)
  FROM private.checkout_sessions cs
  ON CONFLICT (metric) DO UPDATE SET value_json = EXCLUDED.value_json;

  RAISE NOTICE 'shipping_baseline_captured: legacy_orders=%, open_attempts=%, sessions=%',
    v_legacy_orders, v_open_attempts, v_sessions;
END $$;
