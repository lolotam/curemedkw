-- T007: Payment claim, frozen pre-close order paying after cutoff, wrong payload refusal,
-- non-Kuwait frozen-order validation & immutable shipping columns.

\set ON_ERROR_STOP on

BEGIN;

INSERT INTO public.products (id, brand, name, price, sku, slug, stock_status) VALUES
  ('96000000-0000-4000-8000-000000000010', 'flexitol', 'Frozen Shipping Item', 20.000, 'ship-pay-1', 'ship-pay-1', 'in_stock')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.site_settings (key, value) VALUES
  ('ecommerce_mode', '{"shoppingEnabled":true,"checkoutEnabled":true}'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

INSERT INTO auth.users (id, email) VALUES
  ('96000000-0000-4000-8000-000000000001', 'ship-pay-admin@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles (user_id, role) VALUES
  ('96000000-0000-4000-8000-000000000001', 'admin')
ON CONFLICT DO NOTHING;

SELECT public.integration_activate_payment_retention('96000000-0000-4000-8000-000000000001');

CREATE TEMP TABLE ship_pay_orders (label text PRIMARY KEY, order_id uuid);
GRANT SELECT, INSERT ON ship_pay_orders TO service_role;

DO $$
DECLARE
  v_order_id uuid;
  v_bh_order_id uuid;
  v_claim_src text;
  v_conf_src text;
  v_rejected boolean;
  v_fee numeric(10,3);
  v_speed text;
  v_total numeric(10,3);
BEGIN
  -- 1. Verify checkout_claim_payment delegates frozen shipping validation to private.validate_frozen_order_shipping.
  SELECT pg_get_functiondef(p.oid) INTO v_claim_src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'checkout_claim_payment';

  IF v_claim_src IS NULL THEN
    RAISE EXCEPTION 'missing_checkout_claim_payment';
  END IF;
  IF v_claim_src NOT ILIKE '%validate_frozen_order_shipping%' THEN
    RAISE EXCEPTION 'checkout_claim_payment_missing_frozen_shipping_validation';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'private' AND p.proname = 'validate_frozen_order_shipping'
  ) THEN
    RAISE EXCEPTION 'missing_validate_frozen_order_shipping';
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

  INSERT INTO public.order_items (order_id, product_id, product_name_snapshot, quantity, unit_price, line_total)
  VALUES (v_order_id, '96000000-0000-4000-8000-000000000010', 'Frozen Shipping Item', 1, 20.000, 20.000);

  INSERT INTO ship_pay_orders VALUES ('kw_same_day', v_order_id);

  -- 4. Frozen shipping fields cannot be altered after insert (no swallowing of our own assertion).
  v_rejected := false;
  BEGIN
    UPDATE public.orders SET delivery_fee = 0.000 WHERE id = v_order_id;
  EXCEPTION WHEN check_violation OR invalid_parameter_value OR raise_exception THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'frozen_delivery_fee_update_allowed';
  END IF;

  v_rejected := false;
  BEGIN
    UPDATE public.orders SET delivery_speed = NULL, shipping_policy_snapshot = NULL WHERE id = v_order_id;
  EXCEPTION WHEN check_violation OR invalid_parameter_value OR raise_exception THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'frozen_downgrade_to_legacy_allowed';
  END IF;

  -- 5. Tampered total (20.000 instead of 21.500) must be rejected by order CHECK/trigger.
  v_rejected := false;
  BEGIN
    UPDATE public.orders SET total = 20.000 WHERE id = v_order_id;
  EXCEPTION WHEN check_violation OR invalid_parameter_value OR raise_exception THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'tampered_v2_total_allowed';
  END IF;

  -- 6. Verify row state is strictly unchanged after all rejected updates.
  SELECT delivery_fee, delivery_speed, total
  INTO v_fee, v_speed, v_total
  FROM public.orders WHERE id = v_order_id;

  IF v_fee IS DISTINCT FROM 1.500
     OR v_speed IS DISTINCT FROM 'same_day'
     OR v_total IS DISTINCT FROM 21.500 THEN
    RAISE EXCEPTION 'frozen_order_mutated_after_rejected_updates: fee=%, speed=%, total=%',
      v_fee, v_speed, v_total;
  END IF;

  -- 7. Insert a valid non-Kuwait (Bahrain) v2 order: city = governorate ('Capital'), area = 'Manama'.
  INSERT INTO public.orders (
    order_number, customer_name, customer_email, customer_phone,
    country, governorate, city, area, block, street, building,
    subtotal, discount_amount, total,
    delivery_fee, delivery_speed, shipping_policy_snapshot,
    payment_method, payment_status, order_status
  ) VALUES (
    'CM-V2-BH-FROZEN', 'Bahrain Buyer', 'bh@example.test', '+97339000001',
    'Bahrain', 'Capital', 'Capital', 'Manama', '1', '1', '1',
    20.000, 0.000, 21.250,
    1.250, 'next_day',
    jsonb_build_object(
      'version', 1,
      'policy', '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb,
      'area', 'Manama',
      'far', false,
      'acceptedAt', '2026-12-23T09:30:00.000000Z'
    ),
    'pay_by_link', 'pending_payment', 'new'
  ) RETURNING id INTO v_bh_order_id;

  INSERT INTO public.order_items (order_id, product_id, product_name_snapshot, quantity, unit_price, line_total)
  VALUES (v_bh_order_id, '96000000-0000-4000-8000-000000000010', 'Frozen Shipping Item', 1, 20.000, 20.000);

  INSERT INTO ship_pay_orders VALUES ('bh_next_day', v_bh_order_id);

  -- Change current policy to closed/free_all AFTER order acceptance to prove payment claim does NOT reprice.
  INSERT INTO public.site_settings (key, value) VALUES
    ('shipping_policy', '{"mode":"free_all","freeThresholdKwd":0,"sameDayEnabled":false,"sameDayCutoffTime":"00:00","sameDayDays":[]}'::jsonb)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
END $$;

-- 8. Real frozen-order public.checkout_claim_payment proof under service_role.
SET LOCAL ROLE service_role;
DO $claim_proof$
DECLARE
  v_kw_id uuid;
  v_bh_id uuid;
  v_token_kw uuid := '96000000-0000-4000-8000-000000000301';
  v_token_bh uuid := '96000000-0000-4000-8000-000000000302';
  v_payload_kw jsonb;
  v_payload_bh jsonb;
  v_claim jsonb;
  v_rejected boolean;
  v_err text;
BEGIN
  SELECT order_id INTO v_kw_id FROM pg_temp.ship_pay_orders WHERE label = 'kw_same_day';
  SELECT order_id INTO v_bh_id FROM pg_temp.ship_pay_orders WHERE label = 'bh_next_day';

  v_payload_kw := jsonb_build_object(
    'Order', jsonb_build_object('Amount', 21.500, 'Currency', 'KWD', 'ExternalIdentifier', v_kw_id),
    'UserDefinedField', v_kw_id,
    'NotificationOption', 'LINK',
    'IntegrationUrls', jsonb_build_object('Redirection', 'https://curemed.test/payment/callback'),
    'Customer', jsonb_build_object('Name', 'Frozen Buyer', 'Email', 'frozen@example.test'),
    'PaymentExpiry', '2026-12-23T18:00:00Z'
  );

  -- 8a. Mismatched request_body amount (net 20.000 instead of frozen 21.500) must fail with checkout_amount_mismatch.
  v_rejected := false;
  v_err := NULL;
  BEGIN
    PERFORM public.checkout_claim_payment(v_kw_id, 'KNET', v_token_kw, jsonb_set(v_payload_kw, '{Order,Amount}', '20.000'));
  EXCEPTION WHEN invalid_parameter_value OR check_violation OR raise_exception THEN
    v_rejected := true;
    v_err := SQLERRM;
  END;
  IF NOT v_rejected OR v_err NOT LIKE '%checkout_amount_mismatch%' THEN
    RAISE EXCEPTION 'expected_checkout_amount_mismatch_for_bad_payload_got_rejected=%_err=%', v_rejected, v_err;
  END IF;

  -- 8b. Matching frozen Same Day total succeeds even after current policy changed to free_all + 00:00 closed.
  v_claim := public.checkout_claim_payment(v_kw_id, 'KNET', v_token_kw, v_payload_kw);
  IF v_claim->>'state' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'expected_frozen_kw_same_day_claim_created_got_%', v_claim;
  END IF;

  -- 8c. Replaying claim with tampered request_body amount must also fail with checkout_amount_mismatch.
  v_rejected := false;
  v_err := NULL;
  BEGIN
    PERFORM public.checkout_claim_payment(v_kw_id, 'KNET', v_token_kw, jsonb_set(v_payload_kw, '{Order,Amount}', '20.000'));
  EXCEPTION WHEN invalid_parameter_value OR check_violation OR raise_exception THEN
    v_rejected := true;
    v_err := SQLERRM;
  END;
  IF NOT v_rejected OR v_err NOT LIKE '%checkout_amount_mismatch%' THEN
    RAISE EXCEPTION 'expected_checkout_amount_mismatch_on_replay_got_rejected=%_err=%', v_rejected, v_err;
  END IF;

  -- 8d. Non-Kuwait (Bahrain) frozen v2 order validates using p_order.country (never hardcoded 'Kuwait').
  v_payload_bh := jsonb_build_object(
    'Order', jsonb_build_object('Amount', 21.250, 'Currency', 'KWD', 'ExternalIdentifier', v_bh_id),
    'UserDefinedField', v_bh_id,
    'NotificationOption', 'LINK',
    'IntegrationUrls', jsonb_build_object('Redirection', 'https://curemed.test/payment/callback'),
    'Customer', jsonb_build_object('Name', 'Bahrain Buyer', 'Email', 'bh@example.test'),
    'PaymentExpiry', '2026-12-23T18:00:00Z'
  );
  v_claim := public.checkout_claim_payment(v_bh_id, 'KNET', v_token_bh, v_payload_bh);
  IF v_claim->>'state' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'expected_frozen_bh_next_day_claim_created_got_%', v_claim;
  END IF;
END $claim_proof$;

RESET ROLE;

-- 8e & 8f. Tampered ready attempt amount and expired creating replay request_payload must fail with checkout_amount_mismatch.
DO $tamper_attempt$
DECLARE
  v_kw_id uuid;
  v_token_kw uuid := '96000000-0000-4000-8000-000000000301';
  v_payload_kw jsonb;
  v_rejected boolean;
  v_err text;
BEGIN
  SELECT order_id INTO v_kw_id FROM pg_temp.ship_pay_orders WHERE label = 'kw_same_day';

  v_payload_kw := jsonb_build_object(
    'Order', jsonb_build_object('Amount', 21.500, 'Currency', 'KWD', 'ExternalIdentifier', v_kw_id),
    'UserDefinedField', v_kw_id,
    'NotificationOption', 'LINK',
    'IntegrationUrls', jsonb_build_object('Redirection', 'https://curemed.test/payment/callback'),
    'Customer', jsonb_build_object('Name', 'Frozen Buyer', 'Email', 'frozen@example.test'),
    'PaymentExpiry', '2026-12-23T18:00:00Z'
  );

  -- 8e. Ready attempt with tampered amount (20.000 instead of 21.500).
  UPDATE public.payment_attempts
  SET checkout_state = 'ready',
      invoice_id = 'inv-tamper',
      payment_url = 'https://pay.test/tamper',
      amount = 20.000
  WHERE order_id = v_kw_id;

  v_rejected := false;
  v_err := NULL;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.checkout_claim_payment(v_kw_id, 'KNET', v_token_kw, v_payload_kw);
  EXCEPTION WHEN invalid_parameter_value OR check_violation OR raise_exception THEN
    v_rejected := true;
    v_err := SQLERRM;
  END;
  RESET ROLE;

  IF NOT v_rejected OR v_err NOT LIKE '%checkout_amount_mismatch%' THEN
    RAISE EXCEPTION 'expected_checkout_amount_mismatch_for_ready_tampered_amount_got_rejected=%_err=%', v_rejected, v_err;
  END IF;

  -- 8f. Expired creating attempt (replay path) with tampered request_payload.Order.Amount.
  UPDATE public.payment_attempts
  SET checkout_state = 'creating',
      claim_expires_at = now() - interval '5 minutes',
      amount = 21.500,
      request_payload = jsonb_set(request_payload, '{Order,Amount}', '20.000')
  WHERE order_id = v_kw_id;

  v_rejected := false;
  v_err := NULL;
  SET LOCAL ROLE service_role;
  BEGIN
    PERFORM public.checkout_claim_payment(v_kw_id, 'KNET', v_token_kw, v_payload_kw);
  EXCEPTION WHEN invalid_parameter_value OR check_violation OR raise_exception THEN
    v_rejected := true;
    v_err := SQLERRM;
  END;
  RESET ROLE;

  IF NOT v_rejected OR v_err NOT LIKE '%checkout_amount_mismatch%' THEN
    RAISE EXCEPTION 'expected_checkout_amount_mismatch_for_expired_replay_tampered_payload_got_rejected=%_err=%', v_rejected, v_err;
  END IF;

  RAISE NOTICE 'shipping_payment_ok';
END $tamper_attempt$;

ROLLBACK;
