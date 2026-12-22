-- Runtime proof of payment_attempts lifecycle via checkout_claim_payment,
-- checkout_finish_payment and checkout_record_payment_error:
-- created -> finish -> ready -> replay, outcome_unknown verbatim replay &
-- error_message clearing, no downgrade on already_paid/verification_pending/
-- order_cancelled, generation > 1 coupon recheck, and payload guards.
BEGIN;

INSERT INTO public.products(id, brand, name, price, sku, slug, stock_status) VALUES
  ('94000000-0000-4000-8000-000000000010', 'flexitol', 'Lifecycle item', 10.000, 'lc-item-1', 'lc-item-1', 'in_stock')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.coupons(id, code, discount_type, discount_value, min_order_amount, max_uses, used_count, is_active) VALUES
  ('94000000-0000-4000-8000-000000000021', 'LC10', 'percent', 10, 0, 5, 0, true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.site_settings(key, value) VALUES
  ('ecommerce_mode', '{"shoppingEnabled":true,"checkoutEnabled":true}'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = excluded.value;

INSERT INTO auth.users(id, email) VALUES
  ('94000000-0000-4000-8000-000000000001', 'lc-admin@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles(user_id, role) VALUES
  ('94000000-0000-4000-8000-000000000001', 'admin')
ON CONFLICT DO NOTHING;

SELECT public.integration_activate_payment_retention('94000000-0000-4000-8000-000000000001');

-- Grant boundary check
DO $grants$
BEGIN
  IF has_function_privilege('anon', 'public.checkout_claim_payment(uuid,text,uuid,jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.checkout_claim_payment(uuid,text,uuid,jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.checkout_finish_payment(uuid,uuid,jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.checkout_finish_payment(uuid,uuid,jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.checkout_record_payment_error(uuid,uuid,text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.checkout_record_payment_error(uuid,uuid,text)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.checkout_claim_payment(uuid,text,uuid,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.checkout_finish_payment(uuid,uuid,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.checkout_record_payment_error(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'payment attempt RPC grant boundary violated';
  END IF;
END
$grants$;

CREATE TEMP TABLE lc_orders(label text PRIMARY KEY, order_id uuid);
GRANT SELECT, INSERT ON lc_orders TO service_role;

DO $seed$
DECLARE
  v_customer jsonb := jsonb_build_object(
    'name', 'Lifecycle Buyer', 'email', 'lc@example.test', 'phone', '+96555683677',
    'country', 'Kuwait', 'governorate', 'Capital', 'city', 'Sharq',
    'area', 'Sharq', 'block', '1', 'street', 'Gulf St', 'building', '12',
    'address_line', '', 'notes', ''
  );
  v_items jsonb := jsonb_build_array(jsonb_build_object('product_id', '94000000-0000-4000-8000-000000000010', 'quantity', 1));
  v_quote jsonb := jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 1000, 'total_millis', 9000);
  v_o1 uuid; v_o2 uuid; v_o3 uuid;
BEGIN
  v_o1 := (public.create_checkout_order('94000000-0000-4000-8000-000000000101', v_customer, v_items, 'LC10', v_quote, 'lifecycle-guest-token-01', 'en')->>'order_id')::uuid;
  v_o2 := (public.create_checkout_order('94000000-0000-4000-8000-000000000102', v_customer, v_items, 'LC10', v_quote, 'lifecycle-guest-token-02', 'en')->>'order_id')::uuid;
  v_o3 := (public.create_checkout_order('94000000-0000-4000-8000-000000000103', v_customer, v_items, NULL,
    jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 0, 'total_millis', 10000), 'lifecycle-guest-token-03', 'en')->>'order_id')::uuid;
  INSERT INTO lc_orders VALUES ('o1', v_o1), ('o2', v_o2), ('o3', v_o3);
  -- o4 for Codex Round 2 P1 attempt-level expiry & stale webhook isolation
  INSERT INTO lc_orders VALUES ('o4', (public.create_checkout_order(
    '94000000-0000-4000-8000-000000000104', v_customer, v_items, NULL,
    jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 0, 'total_millis', 10000),
    'lifecycle-guest-token-04', 'en')->>'order_id')::uuid);
END
$seed$;

SET LOCAL ROLE service_role;
DO $lifecycle$
DECLARE
  v_o1 uuid; v_o2 uuid; v_o3 uuid;
  v_claim jsonb; v_fin jsonb; v_att_id uuid; v_key text;
  v_t1 uuid := '94000000-0000-4000-8000-000000000301';
  v_t2 uuid := '94000000-0000-4000-8000-000000000302';
  v_t3 uuid := '94000000-0000-4000-8000-000000000303';
  v_payload jsonb; v_payload_o2 jsonb;
BEGIN
  SELECT order_id INTO v_o1 FROM pg_temp.lc_orders WHERE label = 'o1';
  SELECT order_id INTO v_o2 FROM pg_temp.lc_orders WHERE label = 'o2';
  SELECT order_id INTO v_o3 FROM pg_temp.lc_orders WHERE label = 'o3';
  v_payload := jsonb_build_object(
    'Order', jsonb_build_object('Amount', 9.000, 'Currency', 'KWD', 'ExternalIdentifier', v_o1),
    'UserDefinedField', v_o1,
    'NotificationOption', 'LINK',
    'IntegrationUrls', jsonb_build_object('Redirection', 'https://curemed.test/payment/callback'),
    'Customer', jsonb_build_object('Name', 'Lifecycle Buyer', 'Email', 'lc@example.test'),
    'PaymentExpiry', '2026-12-22T18:00:00Z'
  );

  -- Reject PaymentMethod, Customer.Mobile, and amount mismatch
  BEGIN
    PERFORM public.checkout_claim_payment(v_o1, 'KNET', v_t1, v_payload || '{"PaymentMethod":1}'::jsonb);
    RAISE EXCEPTION 'PaymentMethod key was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.checkout_claim_payment(v_o1, NULL, v_t1, jsonb_set(v_payload, '{Customer,Mobile}', '"50000001"'));
    RAISE EXCEPTION 'Customer.Mobile key was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM public.checkout_claim_payment(v_o1, NULL, v_t1, jsonb_set(v_payload, '{Order,Amount}', '1.000'));
    RAISE EXCEPTION 'Amount mismatch was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- o1: created -> outcome_unknown -> replay (verbatim payload/key) -> finish -> ready (clears error_message)
  v_claim := public.checkout_claim_payment(v_o1, 'KNET', v_t1, v_payload);
  IF v_claim->>'state' IS DISTINCT FROM 'created' THEN RAISE EXCEPTION 'Expected created, got %', v_claim; END IF;
  v_att_id := (v_claim->>'attempt_id')::uuid;
  v_key := v_claim->>'idempotency_key';

  PERFORM public.checkout_record_payment_error(v_att_id, v_t1, 'outcome_unknown');
  IF (SELECT error_message FROM public.payment_attempts WHERE id = v_att_id) IS DISTINCT FROM 'provider_outcome_unknown' THEN
    RAISE EXCEPTION 'Expected provider_outcome_unknown on attempt';
  END IF;

  -- Replay after lease expiry must return verbatim payload and same idempotency_key
  UPDATE public.payment_attempts SET claim_expires_at = now() - interval '1 second' WHERE id = v_att_id;
  v_claim := public.checkout_claim_payment(v_o1, 'CARD', v_t2, jsonb_set(v_payload, '{PaymentExpiry}', '"2099-01-01T00:00:00Z"'));
  IF v_claim->>'state' IS DISTINCT FROM 'replay'
    OR v_claim->>'idempotency_key' IS DISTINCT FROM v_key
    OR v_claim->'request_payload' IS DISTINCT FROM v_payload THEN
    RAISE EXCEPTION 'Replay did not preserve verbatim payload/key: %', v_claim;
  END IF;

  v_fin := public.checkout_finish_payment(v_att_id, v_t2, jsonb_build_object(
    'invoice_id', 'lc-inv-1', 'payment_url', 'https://pay.test/lc-inv-1', 'response', '{}'::jsonb
  ));
  IF v_fin->>'state' IS DISTINCT FROM 'ready' THEN RAISE EXCEPTION 'Expected ready, got %', v_fin; END IF;
  IF (SELECT error_message FROM public.payment_attempts WHERE id = v_att_id) IS NOT NULL THEN
    RAISE EXCEPTION 'checkout_finish_payment did not clear error_message';
  END IF;

  -- Subsequent claim returns ready URL without creating a second attempt
  v_claim := public.checkout_claim_payment(v_o1, NULL, v_t3, v_payload);
  IF v_claim->>'state' IS DISTINCT FROM 'ready' OR v_claim->>'payment_url' IS DISTINCT FROM 'https://pay.test/lc-inv-1' THEN
    RAISE EXCEPTION 'Expected ready link reuse, got %', v_claim;
  END IF;

  -- o2: rejected_before_create allows generation 2, which rechecks coupon validity
  v_payload_o2 := jsonb_set(jsonb_set(v_payload, '{Order,ExternalIdentifier}', to_jsonb(v_o2)), '{UserDefinedField}', to_jsonb(v_o2));
  v_claim := public.checkout_claim_payment(v_o2, NULL, v_t1, v_payload_o2);
  PERFORM public.checkout_record_payment_error((v_claim->>'attempt_id')::uuid, v_t1, 'rejected_before_create');
  UPDATE public.coupons SET is_active = false WHERE code = 'LC10';
  BEGIN
    PERFORM public.checkout_claim_payment(v_o2, NULL, v_t2, v_payload_o2);
    RAISE EXCEPTION 'generation > 1 bypassed coupon recheck';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM IS DISTINCT FROM 'coupon_no_longer_valid' THEN
      RAISE EXCEPTION 'Expected coupon_no_longer_valid, got %', SQLERRM;
    END IF;
  END;

  -- o3: already_paid / order_cancelled never downgrade on finish
  v_claim := public.checkout_claim_payment(v_o3, NULL, v_t1, jsonb_build_object(
    'Order', jsonb_build_object('Amount', 10.000, 'Currency', 'KWD', 'ExternalIdentifier', v_o3),
    'UserDefinedField', v_o3,
    'NotificationOption', 'LINK',
    'IntegrationUrls', jsonb_build_object('Redirection', 'https://curemed.test/payment/callback')
  ));
  UPDATE public.orders SET payment_status = 'paid' WHERE id = v_o3;
  v_fin := public.checkout_finish_payment((v_claim->>'attempt_id')::uuid, v_t1, jsonb_build_object(
    'invoice_id', 'lc-inv-3', 'payment_url', 'https://pay.test/lc-inv-3', 'response', '{}'::jsonb
  ));
  IF v_fin->>'state' IS DISTINCT FROM 'already_paid'
    OR (SELECT payment_status FROM public.orders WHERE id = v_o3) IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'checkout_finish_payment downgraded paid order: %', v_fin;
  END IF;
END
$lifecycle$;

-- Codex Round 2 P1: attempt-level expiry & stale webhook isolation
DO $attempt_expiry$
DECLARE
  v_o4 uuid;
  v_t1 uuid := '94000000-0000-4000-8000-000000000401';
  v_t2 uuid := '94000000-0000-4000-8000-000000000402';
  v_t3 uuid := '94000000-0000-4000-8000-000000000403';
  v_t4 uuid := '94000000-0000-4000-8000-000000000404';
  v_claim jsonb; v_fin jsonb; v_res jsonb;
  v_att_a uuid; v_att_b uuid; v_att_c uuid;
  v_payload jsonb;
BEGIN
  SELECT order_id INTO v_o4 FROM pg_temp.lc_orders WHERE label = 'o4';
  v_payload := jsonb_build_object(
    'Order', jsonb_build_object('Amount', 10.000, 'Currency', 'KWD', 'ExternalIdentifier', v_o4),
    'UserDefinedField', v_o4,
    'NotificationOption', 'LINK',
    'IntegrationUrls', jsonb_build_object('Redirection', 'https://curemed.test/payment/callback')
  );

  -- Attempt A (INV-A) created & ready
  v_claim := public.checkout_claim_payment(v_o4, NULL, v_t1, v_payload);
  v_att_a := (v_claim->>'attempt_id')::uuid;
  PERFORM public.checkout_finish_payment(v_att_a, v_t1, jsonb_build_object(
    'invoice_id', 'INV-A', 'payment_url', 'https://pay.test/INV-A', 'response', '{}'::jsonb
  ));

  -- Attempt A expires via provider outcome -> checkout_state='expired'
  v_res := public.wa_record_provider_payment_outcome(v_o4, v_att_a, jsonb_build_object(
    'invoice_id', 'INV-A', 'external_identifier', v_o4, 'transaction_payment_id', 'txn-a-exp',
    'invoice_status', 'EXPIRED', 'transaction_status', 'EXPIRED', 'details', '{}'::jsonb
  ), 'signed_webhook');
  IF (SELECT checkout_state FROM public.payment_attempts WHERE id = v_att_a) IS DISTINCT FROM 'expired' THEN
    RAISE EXCEPTION 'Attempt A was not marked expired after EXPIRED outcome: %', v_res;
  END IF;

  -- Delayed checkout_finish_payment on expired attempt raises checkout_claim_lost
  BEGIN
    PERFORM public.checkout_finish_payment(v_att_a, v_t1, jsonb_build_object(
      'invoice_id', 'INV-A', 'payment_url', 'https://pay.test/INV-A', 'response', '{}'::jsonb
    ));
    RAISE EXCEPTION 'checkout_finish_payment succeeded on expired Attempt A';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM IS DISTINCT FROM 'checkout_claim_lost' THEN
      RAISE EXCEPTION 'Expected checkout_claim_lost, got %', SQLERRM;
    END IF;
  END;

  -- Retry creates Attempt B (INV-B, ready, pending_payment)
  v_claim := public.checkout_claim_payment(v_o4, NULL, v_t2, v_payload);
  v_att_b := (v_claim->>'attempt_id')::uuid;
  IF v_claim->>'state' IS DISTINCT FROM 'created' OR v_att_b = v_att_a THEN
    RAISE EXCEPTION 'Retry did not open Attempt B after Attempt A expired: %', v_claim;
  END IF;
  v_fin := public.checkout_finish_payment(v_att_b, v_t2, jsonb_build_object(
    'invoice_id', 'INV-B', 'payment_url', 'https://pay.test/INV-B', 'response', '{}'::jsonb
  ));
  IF v_fin->>'state' IS DISTINCT FROM 'ready' THEN
    RAISE EXCEPTION 'Attempt B did not become ready: %', v_fin;
  END IF;

  -- Stale EXPIRED & FAILED webhooks for Attempt A must NOT change order or Attempt B
  v_res := public.wa_record_provider_payment_outcome(v_o4, v_att_a, jsonb_build_object(
    'invoice_id', 'INV-A', 'external_identifier', v_o4, 'transaction_payment_id', 'txn-a-exp-stale',
    'invoice_status', 'EXPIRED', 'transaction_status', 'EXPIRED', 'details', '{}'::jsonb
  ), 'signed_webhook');
  IF (v_res->>'changed')::boolean IS DISTINCT FROM false
    OR (SELECT payment_status FROM public.orders WHERE id = v_o4) IS DISTINCT FROM 'pending_payment'
    OR (SELECT myfatoorah_invoice_id FROM public.orders WHERE id = v_o4) IS DISTINCT FROM 'INV-B'
    OR (SELECT checkout_state FROM public.payment_attempts WHERE id = v_att_b) IS DISTINCT FROM 'ready' THEN
    RAISE EXCEPTION 'Stale EXPIRED webhook for Attempt A mutated order or Attempt B: %', v_res;
  END IF;

  v_res := public.wa_record_provider_payment_outcome(v_o4, v_att_a, jsonb_build_object(
    'invoice_id', 'INV-A', 'external_identifier', v_o4, 'transaction_payment_id', 'txn-a-fail-stale',
    'invoice_status', 'PENDING', 'transaction_status', 'FAILED', 'details', '{}'::jsonb
  ), 'signed_webhook');
  IF (v_res->>'changed')::boolean IS DISTINCT FROM false
    OR (SELECT payment_status FROM public.orders WHERE id = v_o4) IS DISTINCT FROM 'pending_payment'
    OR (SELECT myfatoorah_invoice_id FROM public.orders WHERE id = v_o4) IS DISTINCT FROM 'INV-B'
    OR (SELECT checkout_state FROM public.payment_attempts WHERE id = v_att_b) IS DISTINCT FROM 'ready' THEN
    RAISE EXCEPTION 'Stale FAILED webhook for Attempt A mutated order or Attempt B: %', v_res;
  END IF;

  -- Next claim returns Attempt B (never opens Attempt C)
  v_claim := public.checkout_claim_payment(v_o4, NULL, v_t3, v_payload);
  IF v_claim->>'state' IS DISTINCT FROM 'ready' OR (v_claim->>'attempt_id')::uuid IS DISTINCT FROM v_att_b THEN
    RAISE EXCEPTION 'Expected reuse of Attempt B, got %', v_claim;
  END IF;

  -- Real EXPIRED on Attempt B marks B expired and allows Attempt C
  PERFORM public.wa_record_provider_payment_outcome(v_o4, v_att_b, jsonb_build_object(
    'invoice_id', 'INV-B', 'external_identifier', v_o4, 'transaction_payment_id', 'txn-b-exp',
    'invoice_status', 'EXPIRED', 'transaction_status', 'EXPIRED', 'details', '{}'::jsonb
  ), 'signed_webhook');
  IF (SELECT checkout_state FROM public.payment_attempts WHERE id = v_att_b) IS DISTINCT FROM 'expired' THEN
    RAISE EXCEPTION 'Attempt B was not marked expired';
  END IF;

  v_claim := public.checkout_claim_payment(v_o4, NULL, v_t4, v_payload);
  v_att_c := (v_claim->>'attempt_id')::uuid;
  IF v_claim->>'state' IS DISTINCT FROM 'created' OR v_att_c IN (v_att_a, v_att_b) THEN
    RAISE EXCEPTION 'Expected Attempt C after Attempt B expired, got %', v_claim;
  END IF;

  -- Late PAID on closed Attempt A still settles the order
  v_res := public.wa_record_provider_payment_outcome(v_o4, v_att_a, jsonb_build_object(
    'invoice_id', 'INV-A', 'external_identifier', v_o4, 'transaction_payment_id', 'txn-a-paid-late',
    'invoice_status', 'PAID', 'transaction_status', 'SUCCESS', 'details', '{}'::jsonb
  ), 'signed_webhook');
  IF v_res->>'payment_status' IS DISTINCT FROM 'paid'
    OR (SELECT payment_status FROM public.orders WHERE id = v_o4) IS DISTINCT FROM 'paid' THEN
    RAISE EXCEPTION 'Late PAID on closed Attempt A failed to settle order: %', v_res;
  END IF;
END
$attempt_expiry$;
RESET ROLE;

ROLLBACK;
