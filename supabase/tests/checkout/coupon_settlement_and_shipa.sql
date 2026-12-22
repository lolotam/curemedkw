-- Full runtime proof of deferred coupon settlement:
-- wa_record_provider_payment_outcome (6 keys) -> wa_apply_verified_payment (3 keys)
-- -> private.shipa_coupon_snapshot, duplicate evidence idempotency, last-slot
-- max_uses_race, deleted coupon (coupon_missing), historical order compatibility,
-- and FK delete actions (CASCADE on checkout_sessions, RESTRICT on redemptions).
BEGIN;

INSERT INTO auth.users(id, email) VALUES
  ('93000000-0000-4000-8000-000000000001', 'cs-admin@example.test')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.user_roles(user_id, role) VALUES
  ('93000000-0000-4000-8000-000000000001', 'admin')
ON CONFLICT DO NOTHING;

INSERT INTO public.products(id, brand, name, price, sku, slug, stock_status) VALUES
  ('93000000-0000-4000-8000-000000000010', 'flexitol', 'Coupon item', 10.000, 'cs-item-1', 'cs-item-1', 'in_stock')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.coupons(id, code, discount_type, discount_value, min_order_amount, max_uses, used_count, is_active) VALUES
  ('93000000-0000-4000-8000-000000000021', 'CSLAST1', 'fixed', 2, 0, 1, 0, true),
  ('93000000-0000-4000-8000-000000000022', 'CSDEL', 'fixed', 2, 0, 5, 0, true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.site_settings(key, value) VALUES
  ('ecommerce_mode', '{"shoppingEnabled":true,"checkoutEnabled":true}'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = excluded.value;

-- FK constraints check
DO $fk_checks$
DECLARE v_sessions_del text; v_redemptions_del text;
BEGIN
  SELECT confdeltype::text INTO v_sessions_del FROM pg_catalog.pg_constraint
    WHERE conrelid = 'private.checkout_sessions'::regclass AND confrelid = 'public.orders'::regclass AND contype = 'f';
  IF v_sessions_del IS DISTINCT FROM 'c' THEN
    RAISE EXCEPTION 'checkout_sessions.order_id must be ON DELETE CASCADE (got %)', v_sessions_del;
  END IF;
  SELECT confdeltype::text INTO v_redemptions_del FROM pg_catalog.pg_constraint
    WHERE conrelid = 'private.checkout_coupon_redemptions'::regclass AND confrelid = 'public.orders'::regclass AND contype = 'f';
  IF v_redemptions_del IS DISTINCT FROM 'r' THEN
    RAISE EXCEPTION 'checkout_coupon_redemptions.order_id must be ON DELETE RESTRICT (got %)', v_redemptions_del;
  END IF;
END
$fk_checks$;

-- Activate shared payment retention
SELECT public.integration_activate_payment_retention('93000000-0000-4000-8000-000000000001');

CREATE TEMP TABLE cs_orders(label text PRIMARY KEY, order_id uuid, attempt_id uuid, inv text, txn text);
GRANT SELECT, INSERT, UPDATE ON cs_orders TO service_role;

DO $create_orders$
DECLARE
  v_customer jsonb := jsonb_build_object(
    'name', 'Coupon Buyer', 'email', 'cb@example.test', 'phone', '+96555683677',
    'country', 'Kuwait', 'governorate', 'Capital', 'city', 'Sharq',
    'area', 'Sharq', 'block', '1', 'street', 'Gulf St', 'building', '12',
    'address_line', '', 'notes', ''
  );
  v_items jsonb := jsonb_build_array(jsonb_build_object('product_id', '93000000-0000-4000-8000-000000000010', 'quantity', 1));
  v_quote jsonb := jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 2000, 'total_millis', 8000);
  v_o1 uuid; v_o2 uuid; v_o3 uuid; v_hist uuid := '93000000-0000-4000-8000-000000000999';
BEGIN
  -- Order 1 & Order 2 both approved while used_count=0 (max_uses=1)
  v_o1 := (public.create_checkout_order('93000000-0000-4000-8000-000000000101', v_customer, v_items, 'CSLAST1', v_quote, 'coupon-guest-token-0001', 'en')->>'order_id')::uuid;
  v_o2 := (public.create_checkout_order('93000000-0000-4000-8000-000000000102', v_customer, v_items, 'CSLAST1', v_quote, 'coupon-guest-token-0002', 'en')->>'order_id')::uuid;
  -- Order 3 uses coupon that will be deleted before verification
  v_o3 := (public.create_checkout_order('93000000-0000-4000-8000-000000000103', v_customer, v_items, 'CSDEL', v_quote, 'coupon-guest-token-0003', 'en')->>'order_id')::uuid;

  IF (SELECT used_count FROM public.coupons WHERE code = 'CSLAST1') <> 0 THEN
    RAISE EXCEPTION 'Coupon used_count incremented before payment';
  END IF;

  INSERT INTO public.orders(id, customer_name, customer_email, customer_phone, governorate, city, address_line, subtotal, discount_amount, total, coupon_code, payment_method)
  VALUES (v_hist, 'Hist Buyer', 'h@example.test', '50000001', 'Capital', 'Sharq', 'St 1', 10, 2, 8, 'CSLAST1', 'pay_by_link');

  INSERT INTO public.payment_attempts(id, order_id, amount, currency, idempotency_key, invoice_id) VALUES
    ('93000000-0000-4000-8000-000000000201', v_o1, 8, 'KWD', 'cs-key-1', 'cs-inv-1'),
    ('93000000-0000-4000-8000-000000000202', v_o2, 8, 'KWD', 'cs-key-2', 'cs-inv-2'),
    ('93000000-0000-4000-8000-000000000203', v_o3, 8, 'KWD', 'cs-key-3', 'cs-inv-3'),
    ('93000000-0000-4000-8000-000000000204', v_hist, 8, 'KWD', 'cs-key-4', 'cs-inv-4');

  INSERT INTO cs_orders VALUES
    ('o1', v_o1, '93000000-0000-4000-8000-000000000201', 'cs-inv-1', 'cs-txn-1'),
    ('o2', v_o2, '93000000-0000-4000-8000-000000000202', 'cs-inv-2', 'cs-txn-2'),
    ('o3', v_o3, '93000000-0000-4000-8000-000000000203', 'cs-inv-3', 'cs-txn-3'),
    ('hist', v_hist, '93000000-0000-4000-8000-000000000204', 'cs-inv-4', 'cs-txn-4');
END
$create_orders$;

-- Delete CSDEL coupon before settlement of o3
DELETE FROM public.coupons WHERE code = 'CSDEL';

SET LOCAL ROLE service_role;
DO $settle_and_verify$
DECLARE
  c record; v_att jsonb; v_out jsonb; v_pending jsonb; v_ver jsonb; v_res jsonb;
  v_worker uuid := '93000000-0000-4000-8000-000000000888';
BEGIN
  -- o1 (last valid slot: 0 -> 1)
  SELECT * INTO c FROM pg_temp.cs_orders WHERE label = 'o1';
  v_att := jsonb_build_object('invoice_id', c.inv, 'external_identifier', c.order_id, 'transaction_payment_id', c.txn, 'invoice_status', 'PAID', 'transaction_status', 'SUCCESS', 'details', '{}'::jsonb);
  v_out := public.wa_record_provider_payment_outcome(c.order_id, c.attempt_id, v_att, 'signed_webhook');
  IF v_out - ARRAY['outcome_id','owner_snapshot','changed','payment_status','order_status','verification_pending'] <> '{}'::jsonb
    OR NOT (v_out ?& ARRAY['outcome_id','owner_snapshot','changed','payment_status','order_status','verification_pending']) THEN
    RAISE EXCEPTION 'wa_record_provider_payment_outcome returned unexpected keys: %', v_out;
  END IF;
  IF (SELECT used_count FROM public.coupons WHERE code = 'CSLAST1') <> 0 THEN
    RAISE EXCEPTION 'used_count incremented on unverified outcome';
  END IF;
  v_pending := public.wa_claim_pending_payment_verification(c.order_id, v_worker);
  v_ver := v_att || jsonb_build_object('pending_id', v_pending->'id', 'lease_token', v_pending->'lease_token', 'amount_millis', 8000, 'currency', 'KWD');
  v_res := public.wa_apply_verified_payment(c.order_id, c.attempt_id, v_ver, 'verified_callback');
  IF v_res - ARRAY['evidence_id','event_id','expansion_state'] <> '{}'::jsonb
    OR NOT (v_res ?& ARRAY['evidence_id','event_id','expansion_state']) THEN
    RAISE EXCEPTION 'wa_apply_verified_payment returned unexpected keys: %', v_res;
  END IF;
  IF (SELECT used_count FROM public.coupons WHERE code = 'CSLAST1') <> 1 THEN
    RAISE EXCEPTION 'Expected used_count=1 after o1 verified payment';
  END IF;

  -- Duplicate replay on wa_apply_verified_payment must be a no-op
  PERFORM public.wa_apply_verified_payment(c.order_id, c.attempt_id, v_ver, 'verified_callback');
  IF (SELECT used_count FROM public.coupons WHERE code = 'CSLAST1') <> 1 THEN
    RAISE EXCEPTION 'Duplicate verified replay double-counted coupon';
  END IF;

  -- o2 consumes same coupon after max_uses reached -> used_count=2
  SELECT * INTO c FROM pg_temp.cs_orders WHERE label = 'o2';
  v_att := jsonb_build_object('invoice_id', c.inv, 'external_identifier', c.order_id, 'transaction_payment_id', c.txn, 'invoice_status', 'PAID', 'transaction_status', 'SUCCESS', 'details', '{}'::jsonb);
  PERFORM public.wa_record_provider_payment_outcome(c.order_id, c.attempt_id, v_att, 'signed_webhook');
  v_pending := public.wa_claim_pending_payment_verification(c.order_id, v_worker);
  v_ver := v_att || jsonb_build_object('pending_id', v_pending->'id', 'lease_token', v_pending->'lease_token', 'amount_millis', 8000, 'currency', 'KWD');
  PERFORM public.wa_apply_verified_payment(c.order_id, c.attempt_id, v_ver, 'verified_callback');
  IF (SELECT used_count FROM public.coupons WHERE code = 'CSLAST1') <> 2 THEN
    RAISE EXCEPTION 'Expected used_count=2 after o2';
  END IF;

  -- o3 (deleted coupon)
  SELECT * INTO c FROM pg_temp.cs_orders WHERE label = 'o3';
  v_att := jsonb_build_object('invoice_id', c.inv, 'external_identifier', c.order_id, 'transaction_payment_id', c.txn, 'invoice_status', 'PAID', 'transaction_status', 'SUCCESS', 'details', '{}'::jsonb);
  PERFORM public.wa_record_provider_payment_outcome(c.order_id, c.attempt_id, v_att, 'signed_webhook');
  v_pending := public.wa_claim_pending_payment_verification(c.order_id, v_worker);
  v_ver := v_att || jsonb_build_object('pending_id', v_pending->'id', 'lease_token', v_pending->'lease_token', 'amount_millis', 8000, 'currency', 'KWD');
  PERFORM public.wa_apply_verified_payment(c.order_id, c.attempt_id, v_ver, 'verified_callback');

  -- Historical order (no checkout_sessions row)
  SELECT * INTO c FROM pg_temp.cs_orders WHERE label = 'hist';
  v_att := jsonb_build_object('invoice_id', c.inv, 'external_identifier', c.order_id, 'transaction_payment_id', c.txn, 'invoice_status', 'PAID', 'transaction_status', 'SUCCESS', 'details', '{}'::jsonb);
  PERFORM public.wa_record_provider_payment_outcome(c.order_id, c.attempt_id, v_att, 'signed_webhook');
  v_pending := public.wa_claim_pending_payment_verification(c.order_id, v_worker);
  v_ver := v_att || jsonb_build_object('pending_id', v_pending->'id', 'lease_token', v_pending->'lease_token', 'amount_millis', 8000, 'currency', 'KWD');
  PERFORM public.wa_apply_verified_payment(c.order_id, c.attempt_id, v_ver, 'verified_callback');
  IF (SELECT used_count FROM public.coupons WHERE code = 'CSLAST1') <> 2 THEN
    RAISE EXCEPTION 'Historical order double-counted coupon';
  END IF;
END
$settle_and_verify$;
RESET ROLE;

-- Verify private redemption ledger and Shipa snapshots as owner role
DO $verify_private_and_shipa$
DECLARE
  c record; v_ev uuid; v_ord public.orders; v_snap jsonb;
BEGIN
  SELECT * INTO c FROM pg_temp.cs_orders WHERE label = 'o1';
  SELECT evidence_id INTO v_ev FROM private.checkout_coupon_redemptions WHERE order_id = c.order_id;
  IF (SELECT over_limit FROM private.checkout_coupon_redemptions WHERE order_id = c.order_id) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'o1 should have over_limit=false';
  END IF;
  -- Duplicate direct consume on same evidence_id is a no-op
  PERFORM private.checkout_consume_verified_coupon(v_ev);
  IF (SELECT used_count FROM public.coupons WHERE code = 'CSLAST1') <> 2 THEN
    RAISE EXCEPTION 'Duplicate direct evidence_id double-counted coupon';
  END IF;
  SELECT * INTO v_ord FROM public.orders WHERE id = c.order_id;
  v_snap := private.shipa_coupon_snapshot(v_ord);
  IF v_snap->'reasons' <> '[]'::jsonb THEN
    RAISE EXCEPTION 'shipa_coupon_snapshot wrongly flagged valid last-slot order o1: %', v_snap;
  END IF;

  SELECT * INTO c FROM pg_temp.cs_orders WHERE label = 'o2';
  IF (SELECT reason FROM private.checkout_coupon_redemptions WHERE order_id = c.order_id) IS DISTINCT FROM 'max_uses_race'
    OR (SELECT over_limit FROM private.checkout_coupon_redemptions WHERE order_id = c.order_id) IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'o2 missing max_uses_race flag';
  END IF;
  SELECT * INTO v_ord FROM public.orders WHERE id = c.order_id;
  v_snap := private.shipa_coupon_snapshot(v_ord);
  IF NOT (v_snap->'reasons' ? 'coupon_requires_review') THEN
    RAISE EXCEPTION 'shipa_coupon_snapshot failed to flag over-limit order o2: %', v_snap;
  END IF;

  SELECT * INTO c FROM pg_temp.cs_orders WHERE label = 'o3';
  IF (SELECT state || ':' || coalesce(reason, '') FROM private.checkout_coupon_redemptions WHERE order_id = c.order_id) IS DISTINCT FROM 'review:coupon_missing' THEN
    RAISE EXCEPTION 'Deleted coupon o3 did not record review:coupon_missing';
  END IF;

  SELECT * INTO c FROM pg_temp.cs_orders WHERE label = 'hist';
  IF EXISTS (SELECT 1 FROM private.checkout_coupon_redemptions WHERE order_id = c.order_id) THEN
    RAISE EXCEPTION 'Historical order created checkout_coupon_redemptions row';
  END IF;
END
$verify_private_and_shipa$;

ROLLBACK;
