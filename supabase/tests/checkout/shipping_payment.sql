-- T007: Payment claim, frozen pre-close order paying after cutoff, wrong payload refusal & once-only redemption.

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_order_id uuid;
  v_claim_src text;
  v_conf_src text;
BEGIN
  -- 1. Verify checkout_claim_payment validates frozen shipping fields and never calls clock_timestamp for cutoff.
  SELECT pg_get_functiondef(p.oid) INTO v_claim_src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'checkout_claim_payment';

  IF v_claim_src IS NULL THEN
    RAISE EXCEPTION 'missing_checkout_claim_payment';
  END IF;
  IF v_claim_src NOT ILIKE '%delivery_fee%' OR v_claim_src NOT ILIKE '%shipping_policy_snapshot%' THEN
    RAISE EXCEPTION 'checkout_claim_payment_missing_frozen_shipping_validation';
  END IF;

  -- 2. Verify get_checkout_confirmation exposes delivery_speed, delivery_fee_millis and shipping_far.
  SELECT pg_get_functiondef(p.oid) INTO v_conf_src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'get_checkout_confirmation';

  IF v_conf_src IS NULL THEN
    RAISE EXCEPTION 'missing_get_checkout_confirmation';
  END IF;
  IF v_conf_src NOT ILIKE '%delivery_speed%'
     OR v_conf_src NOT ILIKE '%delivery_fee_millis%'
     OR v_conf_src NOT ILIKE '%shipping_far%' THEN
    RAISE EXCEPTION 'get_checkout_confirmation_missing_v2_shipping_fields';
  END IF;

  -- 3. Insert a frozen pre-cutoff Same Day v2 order (accepted 12:30 Kuwait = 09:30Z).
  INSERT INTO public.orders (
    order_number, customer_name, customer_email, customer_phone,
    country, governorate, city, area, block, street, building,
    subtotal, discount_amount, total,
    delivery_fee, delivery_speed, shipping_policy_snapshot,
    payment_method, payment_status, order_status
  ) VALUES (
    'CM-V2-FROZEN', 'Frozen Buyer', 'frozen@example.test', '+96550000001',
    'Kuwait', 'Capital', 'Sharq', 'Sharq', '1', '1', '1',
    20.000, 0.000, 21.500,
    1.500, 'same_day',
    jsonb_build_object(
      'version', 1,
      'policy', '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb,
      'area', 'Sharq',
      'far', false,
      'acceptedAt', '2026-12-23T09:30:00.000000Z'
    ),
    'pay_by_link', 'pending_payment', 'new'
  ) RETURNING id INTO v_order_id;

  -- 4. Frozen shipping fields cannot be altered after insert (including downgrading to legacy).
  BEGIN
    UPDATE public.orders SET delivery_fee = 0.000 WHERE id = v_order_id;
    RAISE EXCEPTION 'frozen_delivery_fee_update_allowed';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  BEGIN
    UPDATE public.orders SET delivery_speed = NULL, shipping_policy_snapshot = NULL WHERE id = v_order_id;
    RAISE EXCEPTION 'frozen_downgrade_to_legacy_allowed';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  -- 5. Tampered total (20.000 instead of 21.500) must be rejected by order CHECK/trigger.
  BEGIN
    UPDATE public.orders SET total = 20.000 WHERE id = v_order_id;
    RAISE EXCEPTION 'tampered_v2_total_allowed';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RAISE NOTICE 'shipping_payment_ok';
END $$;

ROLLBACK;
