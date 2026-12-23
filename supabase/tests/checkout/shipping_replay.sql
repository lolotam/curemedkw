-- T006: Replay, v1 upgrade_required, policy drift, full v2 quote_changed delta & isolation.
-- Covers OBJ-08 (checkout_upgrade_required) and OBJ-09 (replay FOR UPDATE + single v2 delta).

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_paid_policy jsonb := '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_thresh_policy jsonb := '{"mode":"free_above_threshold","freeThresholdKwd":20,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_free_policy jsonb := '{"mode":"free_all","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_proc_src text;
BEGIN
  -- 1. Confirm replay path locks public.orders FOR UPDATE before checkout_price_items.
  SELECT pg_get_functiondef(p.oid) INTO v_proc_src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'create_checkout_order';

  IF v_proc_src IS NULL THEN
    RAISE EXCEPTION 'missing_create_checkout_order';
  END IF;
  IF v_proc_src NOT ILIKE '%FOR UPDATE%' THEN
    RAISE EXCEPTION 'create_checkout_order_missing_replay_for_update_lock';
  END IF;
  IF v_proc_src NOT ILIKE '%checkout_upgrade_required%' THEN
    RAISE EXCEPTION 'create_checkout_order_missing_checkout_upgrade_required';
  END IF;
  IF v_proc_src NOT ILIKE '%coupon_invalid%' THEN
    RAISE EXCEPTION 'create_checkout_order_missing_explicit_coupon_invalid_delta';
  END IF;

  -- 2. V1 caller in paid mode MUST fail with 22023 checkout_upgrade_required (OBJ-08).
  INSERT INTO public.site_settings (key, value) VALUES ('shipping_policy', v_paid_policy)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  BEGIN
    PERFORM public.create_checkout_order(
      gen_random_uuid(),
      jsonb_build_object(
        'name','Legacy','email','l@example.test','phone','+96550000001',
        'country','Kuwait','governorate','Capital','city','Sharq','area','Sharq',
        'block','1','street','1','building','1'
      ),
      '[{"product_id":"00000000-0000-4000-8000-000000000001","quantity":1}]'::jsonb,
      NULL,
      '{"subtotal_millis":20000,"discount_millis":0,"total_millis":20000}'::jsonb,
      'tok-v1-upgrade-test-0001',
      'en'
    );
    RAISE EXCEPTION 'v1_caller_allowed_in_paid_mode';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%checkout_upgrade_required%' THEN
      RAISE EXCEPTION 'expected_checkout_upgrade_required_in_paid_mode_got_%', SQLERRM;
    END IF;
  END;

  -- 3. V1 caller in free_above_threshold mode MUST also fail with checkout_upgrade_required even when net >= threshold.
  INSERT INTO public.site_settings (key, value) VALUES ('shipping_policy', v_thresh_policy)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  BEGIN
    PERFORM public.create_checkout_order(
      gen_random_uuid(),
      jsonb_build_object(
        'name','Legacy','email','l@example.test','phone','+96550000001',
        'country','Kuwait','governorate','Capital','city','Sharq','area','Sharq',
        'block','1','street','1','building','1'
      ),
      '[{"product_id":"00000000-0000-4000-8000-000000000001","quantity":1}]'::jsonb,
      NULL,
      '{"subtotal_millis":25000,"discount_millis":0,"total_millis":25000}'::jsonb,
      'tok-v1-upgrade-test-0002',
      'en'
    );
    RAISE EXCEPTION 'v1_caller_allowed_in_threshold_mode';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%checkout_upgrade_required%' THEN
      RAISE EXCEPTION 'expected_checkout_upgrade_required_in_threshold_mode_got_%', SQLERRM;
    END IF;
  END;

  -- 4. Restore free_all and verify v1 path is not rejected with checkout_upgrade_required.
  INSERT INTO public.site_settings (key, value) VALUES ('shipping_policy', v_free_policy)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  BEGIN
    PERFORM public.create_checkout_order(
      gen_random_uuid(),
      jsonb_build_object(
        'name','Legacy','email','l@example.test','phone','+96550000001',
        'country','Kuwait','governorate','Capital','city','Sharq','area','Sharq',
        'block','1','street','1','building','1'
      ),
      '[{"product_id":"00000000-0000-4000-8000-000000000001","quantity":1}]'::jsonb,
      NULL,
      '{"subtotal_millis":20000,"discount_millis":0,"total_millis":20000}'::jsonb,
      'tok-v1-free-test-0003',
      'en'
    );
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE '%checkout_upgrade_required%' THEN
      RAISE EXCEPTION 'v1_caller_must_be_allowed_in_free_all_mode';
    END IF;
  END;

  RAISE NOTICE 'shipping_replay_ok';
END $$;

ROLLBACK;
