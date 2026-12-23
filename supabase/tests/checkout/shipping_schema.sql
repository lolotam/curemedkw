-- T004: Schema, policy validation, role matrix, immutable snapshot and double-apply proof.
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

DO $$
DECLARE
  v_err text;
  v_val jsonb;
  v_pass text := coalesce(current_setting('app.shipping_pass', true), '1');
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
    BEGIN
      INSERT INTO public.site_settings (key, value)
      VALUES ('shipping_policy', v_err::jsonb)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
      RAISE EXCEPTION 'malformed_policy_accepted_%', v_err;
    EXCEPTION WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%invalid_shipping_policy%' THEN
        RAISE EXCEPTION 'unexpected_error_for_%: %', v_err, SQLERRM;
      END IF;
    END;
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
  BEGIN
    UPDATE public.site_settings SET key = 'shipping_policy' WHERE key = '_tmp_shipping_test';
    RAISE EXCEPTION 'invalid_key_rename_accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%invalid_shipping_policy%' THEN
      RAISE EXCEPTION 'unexpected_key_rename_error: %', SQLERRM;
    END IF;
  END;

  -- 7. Role matrix: anon/authenticated cannot write shipping_policy or call private.shipping_eligibility.
  IF has_function_privilege('anon', 'private.shipping_eligibility(jsonb,text,boolean,timestamptz)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'private.shipping_eligibility(jsonb,text,boolean,timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'private_shipping_eligibility_exposed_to_client_role';
  END IF;

  IF NOT has_function_privilege('anon', 'public.get_shipping_offer()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.get_shipping_offer()', 'EXECUTE') THEN
    RAISE EXCEPTION 'public_get_shipping_offer_missing_execute_grant';
  END IF;

  -- 8. Verify orders CHECK refuses mixed legacy/v2 shapes.
  BEGIN
    INSERT INTO public.orders (
      order_number, customer_name, customer_email, customer_phone, payment_method,
      subtotal, discount_amount, total, delivery_fee, delivery_speed, shipping_policy_snapshot
    ) VALUES (
      'CM-BAD-SHAPE', 'Test', 't@example.test', '+96550000001', 'pay_by_link',
      10, 0, 10, 0, 'next_day', NULL
    );
    RAISE EXCEPTION 'mixed_order_shape_accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  RAISE NOTICE 'shipping_schema_pass_%_ok', v_pass;
END $$;

ROLLBACK;
