-- T006: Replay, v1 upgrade_required, policy drift, full v2 quote_changed delta & isolation.
-- Covers OBJ-08 (checkout_upgrade_required) and OBJ-09 (replay FOR UPDATE + single v2 delta).

\set ON_ERROR_STOP on

BEGIN;

INSERT INTO public.products (id, brand, name, price, sku, slug, stock_status) VALUES
  ('97000000-0000-4000-8000-000000000010', 'flexitol', 'Replay Shipping Item', 20.000, 'ship-rep-1', 'ship-rep-1', 'in_stock')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.coupons (id, code, discount_type, discount_value, min_order_amount, max_uses, used_count, is_active) VALUES
  ('97000000-0000-4000-8000-000000000021', 'REP50', 'percent', 50, 0, 5, 0, true),
  ('97000000-0000-4000-8000-000000000022', 'REP100', 'percent', 100, 0, 5, 0, true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.site_settings (key, value) VALUES
  ('ecommerce_mode', '{"shoppingEnabled":true,"checkoutEnabled":true}'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

DO $$
DECLARE
  v_paid_policy jsonb := '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_thresh_policy jsonb := '{"mode":"free_above_threshold","freeThresholdKwd":20,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_free_policy jsonb := '{"mode":"free_all","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_customer jsonb := jsonb_build_object(
    'name','Legacy','email','l@example.test','phone','+96550000001',
    'country','Kuwait','governorate','Capital','city','Sharq','area','Sharq',
    'block','1','street','1','building','1'
  );
  v_items jsonb := '[{"product_id":"97000000-0000-4000-8000-000000000010","quantity":1}]'::jsonb;
  v_proc_src text;
  v_rejected boolean;
  v_err text;
  v_key_free uuid := '97000000-0000-4000-8000-000000000103';
  v_key_v1_coupon uuid := '97000000-0000-4000-8000-000000000105';
  v_key_v2_coupon uuid := '97000000-0000-4000-8000-000000000106';
  v_res jsonb;
  v_reused jsonb;
  v_delta jsonb;
  v_order_id uuid;
  v_speed text;
  v_snap jsonb;
  v_fee numeric(10,3);
  v_discount numeric(10,3);
  v_total numeric(10,3);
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

  v_rejected := false;
  v_err := NULL;
  BEGIN
    PERFORM public.create_checkout_order(
      gen_random_uuid(),
      v_customer,
      v_items,
      NULL,
      '{"subtotal_millis":20000,"discount_millis":0,"total_millis":20000}'::jsonb,
      'tok-v1-upgrade-test-0001',
      'en'
    );
  EXCEPTION WHEN invalid_parameter_value THEN
    v_rejected := true;
    v_err := SQLERRM;
  END;
  IF NOT v_rejected OR v_err NOT LIKE '%checkout_upgrade_required%' THEN
    RAISE EXCEPTION 'expected_checkout_upgrade_required_in_paid_mode_got_rejected=%_err=%', v_rejected, v_err;
  END IF;

  -- 3. V1 caller in free_above_threshold mode MUST also fail with checkout_upgrade_required even when net >= threshold.
  INSERT INTO public.site_settings (key, value) VALUES ('shipping_policy', v_thresh_policy)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  v_rejected := false;
  v_err := NULL;
  BEGIN
    PERFORM public.create_checkout_order(
      gen_random_uuid(),
      v_customer,
      v_items,
      NULL,
      '{"subtotal_millis":20000,"discount_millis":0,"total_millis":20000}'::jsonb,
      'tok-v1-upgrade-test-0002',
      'en'
    );
  EXCEPTION WHEN invalid_parameter_value THEN
    v_rejected := true;
    v_err := SQLERRM;
  END;
  IF NOT v_rejected OR v_err NOT LIKE '%checkout_upgrade_required%' THEN
    RAISE EXCEPTION 'expected_checkout_upgrade_required_in_threshold_mode_got_rejected=%_err=%', v_rejected, v_err;
  END IF;

  -- 4. Restore free_all and assert a real v1 call creates a legacy-shaped order (no swallowing errors).
  INSERT INTO public.site_settings (key, value) VALUES ('shipping_policy', v_free_policy)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  v_res := public.create_checkout_order(
    v_key_free,
    v_customer,
    v_items,
    NULL,
    '{"subtotal_millis":20000,"discount_millis":0,"total_millis":20000}'::jsonb,
    'tok-v1-free-test-0003',
    'en'
  );
  IF v_res->>'status' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'expected_v1_created_in_free_all_got_%', v_res;
  END IF;

  v_order_id := (v_res->>'order_id')::uuid;
  SELECT delivery_speed, shipping_policy_snapshot, delivery_fee
  INTO v_speed, v_snap, v_fee
  FROM public.orders WHERE id = v_order_id;

  IF v_speed IS NOT NULL OR v_snap IS NOT NULL OR v_fee IS DISTINCT FROM 0.000 THEN
    RAISE EXCEPTION 'expected_legacy_shape_on_v1_order_got_speed=%_snap=%_fee=%', v_speed, v_snap, v_fee;
  END IF;

  -- 5. Replaying the same key + token + v1 quote MUST return status = 'reused'.
  v_reused := public.create_checkout_order(
    v_key_free,
    v_customer,
    v_items,
    NULL,
    '{"subtotal_millis":20000,"discount_millis":0,"total_millis":20000}'::jsonb,
    'tok-v1-free-test-0003',
    'en'
  );
  IF v_reused->>'status' IS DISTINCT FROM 'reused'
     OR (v_reused->>'order_id')::uuid IS DISTINCT FROM v_order_id THEN
    RAISE EXCEPTION 'expected_v1_reused_got_%', v_reused;
  END IF;

  -- 6. Mismatched v1 total_millis in free_all MUST return status = 'quote_changed'.
  v_delta := public.create_checkout_order(
    '97000000-0000-4000-8000-000000000104',
    v_customer,
    v_items,
    NULL,
    '{"subtotal_millis":20000,"discount_millis":0,"total_millis":19000}'::jsonb,
    'tok-v1-mismatch-test-0004',
    'en'
  );
  IF v_delta->>'status' IS DISTINCT FROM 'quote_changed' THEN
    RAISE EXCEPTION 'expected_v1_quote_changed_for_mismatched_total_got_%', v_delta;
  END IF;

  -- 7. Active 50% coupon in free_all via v1 MUST persist discount_amount = 10.000 and replay as reused (Codex P1-1).
  v_res := public.create_checkout_order(
    v_key_v1_coupon,
    v_customer,
    v_items,
    'REP50',
    '{"subtotal_millis":20000,"discount_millis":10000,"total_millis":10000}'::jsonb,
    'tok-v1-coupon-test-0005',
    'en'
  );
  IF v_res->>'status' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'expected_v1_coupon_created_got_%', v_res;
  END IF;

  v_order_id := (v_res->>'order_id')::uuid;
  SELECT discount_amount, delivery_fee, total
  INTO v_discount, v_fee, v_total
  FROM public.orders WHERE id = v_order_id;
  IF v_discount IS DISTINCT FROM 10.000 OR v_fee IS DISTINCT FROM 0.000 OR v_total IS DISTINCT FROM 10.000 THEN
    RAISE EXCEPTION 'expected_v1_coupon_amounts_10_0_10_got_discount=%_fee=%_total=%', v_discount, v_fee, v_total;
  END IF;

  v_reused := public.create_checkout_order(
    v_key_v1_coupon,
    v_customer,
    v_items,
    'REP50',
    '{"subtotal_millis":20000,"discount_millis":10000,"total_millis":10000}'::jsonb,
    'tok-v1-coupon-test-0005',
    'en'
  );
  IF v_reused->>'status' IS DISTINCT FROM 'reused'
     OR (v_reused->>'order_id')::uuid IS DISTINCT FROM v_order_id THEN
    RAISE EXCEPTION 'expected_v1_coupon_reused_got_%', v_reused;
  END IF;

  -- 8. Active 100% coupon in paid mode via v2 with next_day 1.250 fee MUST persist
  --    discount_amount = 20.000, delivery_fee = 1.250, total = 1.250 (Sol New P1-1).
  INSERT INTO public.site_settings (key, value) VALUES ('shipping_policy', v_paid_policy)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  v_res := public.create_checkout_order(
    v_key_v2_coupon,
    v_customer,
    v_items,
    'REP100',
    jsonb_build_object(
      'subtotal_millis', 20000,
      'discount_millis', 20000,
      'delivery_fee_millis', 1250,
      'total_millis', 1250,
      'delivery_speed', 'next_day',
      'shipping_policy', v_paid_policy,
      'shipping_area', 'Sharq'
    ),
    'tok-v2-coupon-test-0006',
    'en'
  );
  IF v_res->>'status' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'expected_v2_coupon_100_created_got_%', v_res;
  END IF;

  v_order_id := (v_res->>'order_id')::uuid;
  SELECT discount_amount, delivery_fee, total, delivery_speed
  INTO v_discount, v_fee, v_total, v_speed
  FROM public.orders WHERE id = v_order_id;
  IF v_discount IS DISTINCT FROM 20.000
     OR v_fee IS DISTINCT FROM 1.250
     OR v_total IS DISTINCT FROM 1.250
     OR v_speed IS DISTINCT FROM 'next_day' THEN
    RAISE EXCEPTION 'expected_v2_coupon_100_amounts_20_1.250_1.250_next_day_got_discount=%_fee=%_total=%_speed=%',
      v_discount, v_fee, v_total, v_speed;
  END IF;

  RAISE NOTICE 'shipping_replay_ok';
END $$;

ROLLBACK;
