-- Verifies checkout replay ownership checks, get_checkout_confirmation access
-- control, Phase 1 additive compatibility and Phase 2 checkout_activate_legacy_lockdown.
BEGIN;

INSERT INTO auth.users(id, email) VALUES
  ('92000000-0000-4000-8000-000000000001', 'chk-admin@example.test'),
  ('92000000-0000-4000-8000-000000000002', 'chk-owner@example.test')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_roles(user_id, role)
VALUES ('92000000-0000-4000-8000-000000000001', 'admin')
ON CONFLICT DO NOTHING;

INSERT INTO public.products(id, brand, name, price, sku, slug, stock_status)
VALUES ('92000000-0000-4000-8000-000000000010', 'flexitol', 'Replay item', 10.000, 'chk-rep-1', 'chk-rep-1', 'in_stock')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.site_settings(key, value)
VALUES ('ecommerce_mode', '{"shoppingEnabled":true,"checkoutEnabled":true}'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = excluded.value;

DO $replay_and_confirmation$
DECLARE
  v_customer jsonb := jsonb_build_object(
    'name', 'Guest Buyer', 'email', 'guest@example.test', 'phone', '+96555683677',
    'country', 'Kuwait', 'governorate', 'Capital', 'city', 'Sharq',
    'area', 'Sharq', 'block', '1', 'street', 'Gulf St', 'building', '12',
    'address_line', '', 'notes', ''
  );
  v_raw_token text := 'guest-secret-token-value-12345';
  v_token_hash text := encode(sha256(convert_to(v_raw_token, 'UTF8')), 'hex');
  v_wrong_hash text := repeat('f', 64);
  v_items jsonb := jsonb_build_array(jsonb_build_object('product_id', '92000000-0000-4000-8000-000000000010', 'quantity', 1));
  v_quote jsonb := jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 0, 'total_millis', 10000);
  v_created jsonb;
  v_reused jsonb;
  v_order_id uuid;
  v_conf jsonb;
BEGIN
  v_created := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000101', v_customer, v_items, NULL, v_quote, v_token_hash, 'en'
  );
  v_order_id := (v_created->>'order_id')::uuid;

  -- Same key + matching guest token returns reused with same order_id
  v_reused := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000101', v_customer, v_items, NULL, v_quote, v_token_hash, 'en'
  );
  IF v_reused->>'status' IS DISTINCT FROM 'reused' OR (v_reused->>'order_id')::uuid <> v_order_id THEN
    RAISE EXCEPTION 'Matching replay did not reuse order: %', v_reused;
  END IF;

  -- Same key + wrong guest token must fail with checkout_key_conflict (zero leak)
  BEGIN
    PERFORM public.create_checkout_order(
      '92000000-0000-4000-8000-000000000101', v_customer, v_items, NULL, v_quote, v_wrong_hash, 'en'
    );
    RAISE EXCEPTION 'Replay with wrong token succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM IS DISTINCT FROM 'checkout_key_conflict' THEN
      RAISE EXCEPTION 'Expected checkout_key_conflict, got %', SQLERRM;
    END IF;
  END;

  -- get_checkout_confirmation: matching guest succeeds, wrong guest returns NULL
  v_conf := public.get_checkout_confirmation(v_order_id, v_raw_token);
  IF v_conf IS NULL OR (v_conf->>'order_id')::uuid <> v_order_id THEN
    RAISE EXCEPTION 'Matching guest confirmation failed: %', v_conf;
  END IF;
  IF public.get_checkout_confirmation(v_order_id, 'wrong-token') IS NOT NULL THEN
    RAISE EXCEPTION 'Wrong guest token read order confirmation';
  END IF;
END
$replay_and_confirmation$;

SET LOCAL ROLE service_role;
DO $phase2_lockdown$
DECLARE
  v_first jsonb;
  v_second jsonb;
BEGIN
  -- Non-admin actor rejected
  BEGIN
    PERFORM public.checkout_activate_legacy_lockdown('92000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'Non-admin activated legacy lockdown';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Admin activation succeeds and revokes increment_coupon_usage
  v_first := public.checkout_activate_legacy_lockdown('92000000-0000-4000-8000-000000000001');
  IF (v_first->>'checkout_lockdown_ready')::boolean IS NOT TRUE
    OR (v_first->>'changed')::boolean IS NOT TRUE
    OR (v_first->>'increment_coupon_usage_revoked')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Lockdown did not activate cleanly: %', v_first;
  END IF;

  -- Idempotent rerun
  v_second := public.checkout_activate_legacy_lockdown('92000000-0000-4000-8000-000000000001');
  IF (v_second->>'changed')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Lockdown rerun was not idempotent: %', v_second;
  END IF;
END
$phase2_lockdown$;
RESET ROLE;

ROLLBACK;
