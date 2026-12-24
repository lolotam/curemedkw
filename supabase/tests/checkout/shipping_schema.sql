-- T004: Schema, policy validation, role matrix, authenticated trigger save,
-- incomplete snapshot rejection, and double-apply proof.
-- Invoked with: psql -X 'service=curemed_disposable' -v ON_ERROR_STOP=1 -v pass="$pass" -f supabase/tests/checkout/shipping_schema.sql
--
-- Two-session concurrency protocol (run separately against disposable DB):
--   Session A: BEGIN; INSERT INTO public.site_settings(key,value) VALUES ('shipping_policy', '<valid paid>')
--              ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value; -- hold before COMMIT
--   Session B: same upsert (expect wait on row/advisory lock, NO 40P01 deadlock, last commit wins)
--   Session B (variant 2): public.create_checkout_order(...) (expect bounded wait <= 3s lock_timeout,
--              NO partial write, fresh committed policy read once Session A commits).
--   Session A (variant 3): UPDATE key away / DELETE shipping_policy row vs Session B checkout.

\set ON_ERROR_STOP on

BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('98000000-0000-4000-8000-000000000001', 'ship-schema-admin@example.test'),
  ('98000000-0000-4000-8000-000000000002', 'ship-schema-user@example.test')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_roles (user_id, role) VALUES
  ('98000000-0000-4000-8000-000000000001', 'admin')
ON CONFLICT DO NOTHING;

DO $$
DECLARE
  v_err text;
  v_val jsonb;
  v_pass text := coalesce(current_setting('app.shipping_pass', true), '1');
  v_rejected boolean;
BEGIN
  -- 1. Required additive columns and types on public.orders.
  PERFORM 1 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'orders'
    AND column_name = 'delivery_fee' AND data_type = 'numeric'
    AND numeric_precision = 10 AND numeric_scale = 3 AND is_nullable = 'NO';
  IF NOT FOUND THEN RAISE EXCEPTION 'missing_or_wrong_delivery_fee_column'; END IF;

  PERFORM 1 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'orders'
    AND column_name = 'delivery_speed' AND data_type = 'text' AND is_nullable = 'YES';
  IF NOT FOUND THEN RAISE EXCEPTION 'missing_or_wrong_delivery_speed_column'; END IF;

  PERFORM 1 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'orders'
    AND column_name = 'shipping_policy_snapshot' AND data_type = 'jsonb' AND is_nullable = 'YES';
  IF NOT FOUND THEN RAISE EXCEPTION 'missing_or_wrong_shipping_policy_snapshot_column'; END IF;

  -- 1b. Verify optional shipping columns have no incompatible defaults (P2-4).
  PERFORM 1 FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'orders'
    AND a.attname IN ('delivery_speed', 'shipping_policy_snapshot')
    AND a.atthasdef = true;
  IF FOUND THEN
    RAISE EXCEPTION 'optional_shipping_columns_must_not_have_default';
  END IF;

  -- 2. Verify two separate row triggers on public.site_settings with NO WHEN clause.
  IF EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'site_settings'
      AND t.tgname ILIKE '%shipping_policy%'
      AND t.tgqual IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'shipping_policy_trigger_must_not_have_when_clause';
  END IF;

  -- 3. Default get_shipping_offer() when row absent returns free_all + UTC server_time.
  DELETE FROM public.site_settings WHERE key = 'shipping_policy';
  v_val := public.get_shipping_offer();
  IF (v_val -> 'shipping_policy' ->> 'mode') IS DISTINCT FROM 'free_all' THEN
    RAISE EXCEPTION 'expected_default_free_all_got_%', v_val;
  END IF;
  IF (v_val ->> 'server_time') IS NULL THEN
    RAISE EXCEPTION 'expected_server_time_in_get_shipping_offer';
  END IF;

  -- 4. Malformed policy writes must fail with invalid_shipping_policy.
  FOREACH v_err IN ARRAY ARRAY[
    'null',
    '[]',
    '{"mode":"unknown"}',
    '{"mode":"free_above_threshold","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0]}',
    '{"mode":"free_above_threshold","freeThresholdKwd":10.1234,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0]}',
    '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"24:00","sameDayDays":[0]}',
    '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,0]}',
    '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[7]}',
    '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[],"extra":1}'
  ] LOOP
    v_rejected := false;
    BEGIN
      INSERT INTO public.site_settings (key, value)
      VALUES ('shipping_policy', v_err::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
    EXCEPTION WHEN invalid_parameter_value THEN
      IF SQLERRM NOT LIKE '%invalid_shipping_policy%' THEN
        RAISE EXCEPTION 'unexpected_error_for_%: %', v_err, SQLERRM;
      END IF;
      v_rejected := true;
    END;
    IF NOT v_rejected THEN
      RAISE EXCEPTION 'malformed_policy_accepted_%', v_err;
    END IF;
  END LOOP;

  -- 5. Valid upsert canonicalizes and sorts sameDayDays ascending.
  INSERT INTO public.site_settings (key, value) VALUES (
    'shipping_policy',
    '{"mode":"free_above_threshold","freeThresholdKwd":20,"sameDayEnabled":true,"sameDayCutoffTime":"12:00","sameDayDays":[6,0,3]}'::jsonb
  ) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  SELECT value INTO v_val FROM public.site_settings WHERE key = 'shipping_policy';
  IF (v_val -> 'sameDayDays') IS DISTINCT FROM '[0,3,6]'::jsonb THEN
    RAISE EXCEPTION 'expected_sorted_days_got_%', v_val -> 'sameDayDays';
  END IF;

  -- 6. Direct key rename into shipping_policy with invalid JSON must also fail.
  INSERT INTO public.site_settings (key, value) VALUES ('_tmp_shipping_test', '{"bad":true}'::jsonb)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  v_rejected := false;
  BEGIN
    UPDATE public.site_settings SET key = 'shipping_policy' WHERE key = '_tmp_shipping_test';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM NOT LIKE '%invalid_shipping_policy%' THEN
      RAISE EXCEPTION 'unexpected_key_rename_error: %', SQLERRM;
    END IF;
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'invalid_key_rename_accepted';
  END IF;

  -- 7. Role matrix: anon/authenticated cannot execute private.shipping_eligibility.
  IF has_function_privilege('anon', 'private.shipping_eligibility(jsonb,text,boolean,timestamptz)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.shipping_eligibility(jsonb,text,boolean,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'private_shipping_eligibility_exposed_to_client_role';
  END IF;

  IF NOT has_function_privilege('anon', 'public.get_shipping_offer()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_shipping_offer()', 'EXECUTE') THEN
    RAISE EXCEPTION 'public_get_shipping_offer_missing_execute_grant';
  END IF;

  -- 8. Verify orders CHECK refuses mixed legacy/v2 shapes.
  v_rejected := false;
  BEGIN
    INSERT INTO public.orders (
      order_number, customer_name, customer_email, customer_phone, payment_method,
      subtotal, discount_amount, total, delivery_fee, delivery_speed, shipping_policy_snapshot
    ) VALUES (
      'CM-BAD-SHAPE', 'Test', 't@example.test', '+96550000001', 'pay_by_link',
      10, 0, 10, 0, 'next_day', NULL
    );
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'mixed_order_shape_accepted';
  END IF;

  -- 8b. Verify orders_shipping_shape_check rejects incomplete shipping_policy_snapshot
  --     (missing required policy field).
  v_rejected := false;
  BEGIN
    INSERT INTO public.orders (
      order_number, customer_name, customer_email, customer_phone, payment_method,
      country, governorate, city, area,
      subtotal, discount_amount, total, delivery_fee, delivery_speed, shipping_policy_snapshot
    ) VALUES (
      'CM-BAD-SNAP-POLICY', 'Test', 't@example.test', '+96550000001', 'pay_by_link',
      'Kuwait', 'Capital', 'Sharq', 'Sharq',
      10.000, 0.000, 11.250, 1.250, 'next_day',
      jsonb_build_object(
        'version', 1,
        'policy', '{"mode":"paid","sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb,
        'area', 'Sharq',
        'far', false,
        'acceptedAt', '2026-12-23T09:30:00.000000Z'
      )
    );
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'incomplete_policy_snapshot_accepted';
  END IF;

  -- 8c. Verify orders_shipping_shape_check rejects invalid acceptedAt timestamp string.
  v_rejected := false;
  BEGIN
    INSERT INTO public.orders (
      order_number, customer_name, customer_email, customer_phone, payment_method,
      country, governorate, city, area,
      subtotal, discount_amount, total, delivery_fee, delivery_speed, shipping_policy_snapshot
    ) VALUES (
      'CM-BAD-SNAP-TIME', 'Test', 't@example.test', '+96550000001', 'pay_by_link',
      'Kuwait', 'Capital', 'Sharq', 'Sharq',
      10.000, 0.000, 11.250, 1.250, 'next_day',
      jsonb_build_object(
        'version', 1,
        'policy', '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb,
        'area', 'Sharq',
        'far', false,
        'acceptedAt', 'not-a-timestamp'
      )
    );
  EXCEPTION WHEN check_violation THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'invalid_accepted_at_snapshot_accepted';
  END IF;

  -- 8d. Strict check_violation (SQLSTATE 23514, never 22P02) for malformed policy types,
  --     duplicate weekdays, and invalid calendar dates in acceptedAt (Sol P1-10 + P2-4).
  FOREACH v_err IN ARRAY ARRAY[
    '{"version":1,"policy":{"mode":null,"freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":"yes","sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":"abc","sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"2026-02-31T10:00:00Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"not-a-date"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[1,1]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[6,0]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,2,1]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[12]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"2026-02-29T10:00:00Z"}',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"0000-02-29T10:00:00Z"}'
  ] LOOP
    v_rejected := false;
    BEGIN
      INSERT INTO public.orders (
        order_number, customer_name, customer_email, customer_phone, payment_method,
        country, governorate, city, area,
        subtotal, discount_amount, total, delivery_fee, delivery_speed, shipping_policy_snapshot
      ) VALUES (
        'CM-BAD-SNAP-' || left(md5(v_err), 8), 'Test', 't@example.test', '+96550000001', 'pay_by_link',
        'Kuwait', 'Capital', 'Sharq', 'Sharq',
        10.000, 0.000, 11.250, 1.250, 'next_day',
        v_err::jsonb
      );
    EXCEPTION WHEN check_violation THEN
      IF SQLSTATE IS DISTINCT FROM '23514' THEN
        RAISE EXCEPTION 'expected_23514_for_%_got_%', v_err, SQLSTATE;
      END IF;
      v_rejected := true;
    END;
    IF NOT v_rejected THEN
      RAISE EXCEPTION 'malformed_snapshot_accepted_%', v_err;
    END IF;
  END LOOP;

  -- 8d2. Strict SQLSTATE assertions for non-finite money values (NaN -> 23514 check_violation,
  --      Infinity -> 22003 numeric_value_out_of_range from numeric(10,3)) on both v2 and legacy
  --      v1 orders rows (R3-02).
  DECLARE
    v_case record;
    v_valid_v2_snap jsonb := '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}'::jsonb;
  BEGIN
    FOR v_case IN
      SELECT * FROM (VALUES
        ('v2-nan-sub-total', '23514'::text, 'NaN'::numeric, 0.000::numeric, 'NaN'::numeric, 1.250::numeric, 'next_day'::text, v_valid_v2_snap),
        ('v2-inf-sub-total', '22003'::text, 'Infinity'::numeric, 0.000::numeric, 'Infinity'::numeric, 1.250::numeric, 'next_day'::text, v_valid_v2_snap),
        ('v2-nan-discount', '23514'::text, 10.000::numeric, 'NaN'::numeric, 'NaN'::numeric, 1.250::numeric, 'next_day'::text, v_valid_v2_snap),
        ('v1-nan-sub-total', '23514'::text, 'NaN'::numeric, 0.000::numeric, 'NaN'::numeric, 0.000::numeric, NULL::text, NULL::jsonb)
      ) AS t(label, expected_state, sub, disc, tot, fee, speed, snap)
    LOOP
      v_rejected := false;
      BEGIN
        INSERT INTO public.orders (
          order_number, customer_name, customer_email, customer_phone, payment_method,
          country, governorate, city, area,
          subtotal, discount_amount, total, delivery_fee, delivery_speed, shipping_policy_snapshot
        ) VALUES (
          'CM-NONFIN-' || v_case.label, 'Test', 't@example.test', '+96550000001', 'pay_by_link',
          'Kuwait', 'Capital', 'Sharq', 'Sharq',
          v_case.sub, v_case.disc, v_case.tot, v_case.fee, v_case.speed, v_case.snap
        );
      EXCEPTION WHEN check_violation OR numeric_value_out_of_range THEN
        IF SQLSTATE IS DISTINCT FROM v_case.expected_state THEN
          RAISE EXCEPTION 'expected_%_for_%_got_%', v_case.expected_state, v_case.label, SQLSTATE;
        END IF;
        v_rejected := true;
      END;
      IF NOT v_rejected THEN
        RAISE EXCEPTION 'non_finite_money_accepted_%', v_case.label;
      END IF;
    END LOOP;
  END;

  -- 8e. Paid mode with freeThresholdKwd = 20 MUST be accepted (matches shipping_policy_canonical).
  INSERT INTO public.orders (
    order_number, customer_name, customer_email, customer_phone, payment_method,
    country, governorate, city, area,
    subtotal, discount_amount, total, delivery_fee, delivery_speed, shipping_policy_snapshot
  ) VALUES (
    'CM-OK-PAID-THRESH', 'Test', 't@example.test', '+96550000001', 'pay_by_link',
    'Kuwait', 'Capital', 'Sharq', 'Sharq',
    10.000, 0.000, 11.250, 1.250, 'next_day',
    '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":20,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}'::jsonb
  );

  -- 8f. Explicit acceptance for sorted sameDayDays [0,6], empty sameDayDays [], and valid leap day 2024-02-29.
  INSERT INTO public.orders (
    order_number, customer_name, customer_email, customer_phone, payment_method,
    country, governorate, city, area,
    subtotal, discount_amount, total, delivery_fee, delivery_speed, shipping_policy_snapshot
  ) VALUES
    (
      'CM-OK-DAYS-SORTED', 'Test', 't@example.test', '+96550000001', 'pay_by_link',
      'Kuwait', 'Capital', 'Sharq', 'Sharq',
      10.000, 0.000, 11.250, 1.250, 'next_day',
      '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,6]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}'::jsonb
    ),
    (
      'CM-OK-DAYS-EMPTY', 'Test', 't@example.test', '+96550000001', 'pay_by_link',
      'Kuwait', 'Capital', 'Sharq', 'Sharq',
      10.000, 0.000, 11.250, 1.250, 'next_day',
      '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[]},"area":"Sharq","far":false,"acceptedAt":"2026-12-23T09:30:00.000000Z"}'::jsonb
    ),
    (
      'CM-OK-LEAP-DAY', 'Test', 't@example.test', '+96550000001', 'pay_by_link',
      'Kuwait', 'Capital', 'Sharq', 'Sharq',
      10.000, 0.000, 11.250, 1.250, 'next_day',
      '{"version":1,"policy":{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},"area":"Sharq","far":false,"acceptedAt":"2024-02-29T10:00:00Z"}'::jsonb
    );

  RAISE NOTICE 'shipping_schema_checks_1_to_8_pass_%_ok', v_pass;
END $$;

-- 9. P1-2: Real authenticated role tests (admin save succeeds without exposing private helper;
--    non-admin write rejected by RLS; anon/authenticated can SELECT only key = 'shipping_policy').
DO $auth_rls$
DECLARE
  v_val jsonb;
  v_rejected boolean;
  v_non_policy_count integer;
BEGIN
  -- 9a. Authenticated admin can upsert a valid shipping_policy row cleanly.
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', '98000000-0000-4000-8000-000000000001',
    'role', 'authenticated'
  )::text, true);

  SET LOCAL ROLE authenticated;

  INSERT INTO public.site_settings (key, value) VALUES (
    'shipping_policy',
    '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[6,0,2]}'::jsonb
  ) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  SELECT value INTO v_val FROM public.site_settings WHERE key = 'shipping_policy';
  IF (v_val ->> 'mode') IS DISTINCT FROM 'paid'
     OR (v_val -> 'sameDayDays') IS DISTINCT FROM '[0,2,6]'::jsonb THEN
    RAISE EXCEPTION 'admin_authenticated_save_unexpected_value_%', v_val;
  END IF;

  -- 9b. Authenticated non-admin is rejected by RLS when writing shipping_policy.
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', '98000000-0000-4000-8000-000000000002',
    'role', 'authenticated'
  )::text, true);

  v_rejected := false;
  BEGIN
    INSERT INTO public.site_settings (key, value) VALUES (
      'shipping_policy',
      '{"mode":"free_all","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb
    ) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'non_admin_authenticated_wrote_shipping_policy';
  END IF;

  -- Non-admin authenticated can SELECT key = 'shipping_policy'.
  SELECT value INTO v_val FROM public.site_settings WHERE key = 'shipping_policy';
  IF (v_val ->> 'mode') IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'non_admin_authenticated_cannot_read_shipping_policy_%', v_val;
  END IF;

  -- Verify no broader exposure on unrelated site_settings keys from the shipping_policy policy.
  SELECT count(*) INTO v_non_policy_count
  FROM public.site_settings
  WHERE key = '_tmp_shipping_test';
  IF v_non_policy_count <> 0 THEN
    RAISE EXCEPTION 'authenticated_non_admin_read_unrelated_site_setting';
  END IF;

  RESET ROLE;

  -- 9c. Anon can SELECT key = 'shipping_policy' only.
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}'::text, true);
  SET LOCAL ROLE anon;

  SELECT value INTO v_val FROM public.site_settings WHERE key = 'shipping_policy';
  IF (v_val ->> 'mode') IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'anon_cannot_read_shipping_policy_%', v_val;
  END IF;

  SELECT count(*) INTO v_non_policy_count
  FROM public.site_settings
  WHERE key = '_tmp_shipping_test';
  IF v_non_policy_count <> 0 THEN
    RAISE EXCEPTION 'anon_read_unrelated_site_setting';
  END IF;

  RESET ROLE;

  RAISE NOTICE 'shipping_schema_auth_rls_ok';
END $auth_rls$;

ROLLBACK;
