-- Runtime proof of checkout replay ownership checks, cross-user isolation,
-- get_checkout_confirmation access control, and Phase 2 legacy lockdown under
-- real anon/authenticated/service_role privileges.
BEGIN;

INSERT INTO auth.users(id, email) VALUES
  ('92000000-0000-4000-8000-000000000001', 'chk-admin@example.test'),
  ('92000000-0000-4000-8000-000000000002', 'chk-user-a@example.test'),
  ('92000000-0000-4000-8000-000000000003', 'chk-user-b@example.test')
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

CREATE TEMP TABLE replay_ids (label text PRIMARY KEY, order_id uuid);
GRANT SELECT, INSERT ON replay_ids TO anon, authenticated, service_role;

-- 1. Guest replay + wrong token rejection + confirmation check
DO $guest_replay$
DECLARE
  v_customer jsonb := jsonb_build_object(
    'name', 'Guest Buyer', 'email', 'guest@example.test', 'phone', '+96555683677',
    'country', 'Kuwait', 'governorate', 'Capital', 'city', 'Sharq',
    'area', 'Sharq', 'block', '1', 'street', 'Gulf St', 'building', '12',
    'address_line', '', 'notes', ''
  );
  v_raw_token text := 'guest-secret-token-value-12345';
  v_wrong_token text := 'wrong-secret-token-value-99999';
  v_stored_hash text;
  v_items jsonb := jsonb_build_array(jsonb_build_object('product_id', '92000000-0000-4000-8000-000000000010', 'quantity', 1));
  v_quote jsonb := jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 0, 'total_millis', 10000);
  v_created jsonb;
  v_reused jsonb;
  v_order_id uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  v_created := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000101', v_customer, v_items, NULL, v_quote, v_raw_token, 'en'
  );
  v_order_id := (v_created->>'order_id')::uuid;
  INSERT INTO pg_temp.replay_ids VALUES ('guest', v_order_id);

  -- Stored column must be the SHA-256 digest, never the raw token
  SELECT payment_session_token_hash INTO v_stored_hash FROM public.orders WHERE id = v_order_id;
  IF v_stored_hash IS DISTINCT FROM encode(sha256(convert_to(v_raw_token, 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'Server did not store SHA-256 digest of guest token';
  END IF;

  v_reused := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000101', v_customer, v_items, NULL, v_quote, v_raw_token, 'en'
  );
  IF v_reused->>'status' IS DISTINCT FROM 'reused' OR (v_reused->>'order_id')::uuid <> v_order_id THEN
    RAISE EXCEPTION 'Matching replay did not reuse order: %', v_reused;
  END IF;

  -- Replay with wrong token fails with checkout_key_conflict
  BEGIN
    PERFORM public.create_checkout_order(
      '92000000-0000-4000-8000-000000000101', v_customer, v_items, NULL, v_quote, v_wrong_token, 'en'
    );
    RAISE EXCEPTION 'Replay with wrong token succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM IS DISTINCT FROM 'checkout_key_conflict' THEN
      RAISE EXCEPTION 'Expected checkout_key_conflict, got %', SQLERRM;
    END IF;
  END;

  -- Codex Security P2: passing Victim's stored hash as raw token must NOT authenticate or supersede
  BEGIN
    PERFORM public.create_checkout_order(
      '92000000-0000-4000-8000-000000000101', v_customer, v_items, NULL, v_quote, v_stored_hash, 'en'
    );
    RAISE EXCEPTION 'Replay with leaked stored hash succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM IS DISTINCT FROM 'checkout_key_conflict' THEN
      RAISE EXCEPTION 'Expected checkout_key_conflict on stored-hash replay, got %', SQLERRM;
    END IF;
  END;
  v_reused := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000199', v_customer, v_items, NULL, v_quote, v_stored_hash, 'en'
  );
  IF v_reused->>'status' IS DISTINCT FROM 'created' OR (v_reused->>'order_id')::uuid = v_order_id THEN
    RAISE EXCEPTION 'Leaked stored hash triggered previous_order_open or reused Victim order: %', v_reused;
  END IF;
  IF (SELECT superseded_at FROM private.checkout_sessions WHERE order_id = v_order_id) IS NOT NULL THEN
    RAISE EXCEPTION 'Leaked stored hash superseded Victim unpaid session';
  END IF;

  -- Short (< 16 chars) or whitespace-padded tokens raise invalid_guest_token
  FOREACH v_wrong_token IN ARRAY ARRAY['short-token', '  guest-secret-token-value-12345', 'guest-secret-token-value-12345  '] LOOP
    BEGIN
      PERFORM public.create_checkout_order(
        '92000000-0000-4000-8000-000000000198', v_customer, v_items, NULL, v_quote, v_wrong_token, 'en'
      );
      RAISE EXCEPTION 'Invalid guest token % was accepted', quote_literal(v_wrong_token);
    EXCEPTION WHEN invalid_parameter_value THEN
      IF SQLERRM IS DISTINCT FROM 'invalid_guest_token' THEN
        RAISE EXCEPTION 'Expected invalid_guest_token, got %', SQLERRM;
      END IF;
    END;
  END LOOP;

  IF (public.get_checkout_confirmation(v_order_id, v_raw_token)->>'order_id')::uuid IS DISTINCT FROM v_order_id THEN
    RAISE EXCEPTION 'Matching guest confirmation failed';
  END IF;
  IF public.get_checkout_confirmation(v_order_id, 'wrong-token') IS NOT NULL THEN
    RAISE EXCEPTION 'Wrong guest token read order confirmation';
  END IF;
END
$guest_replay$;

-- 2. Cross-user isolation: shared payment_session_token_hash must NOT leak or supersede User A's orders
DO $cross_user_isolation$
DECLARE
  v_customer jsonb := jsonb_build_object(
    'name', 'User A', 'email', 'usera@example.test', 'phone', '+96555683677',
    'country', 'Kuwait', 'governorate', 'Capital', 'city', 'Sharq',
    'area', 'Sharq', 'block', '1', 'street', 'Gulf St', 'building', '12',
    'address_line', '', 'notes', ''
  );
  v_shared_hash text := 'shared-tab-token-123456';
  v_items jsonb := jsonb_build_array(jsonb_build_object('product_id', '92000000-0000-4000-8000-000000000010', 'quantity', 1));
  v_quote jsonb := jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 0, 'total_millis', 10000);
  v_a_order uuid;
  v_a_paid uuid;
  v_res jsonb;
BEGIN
  -- User A creates unpaid order
  PERFORM set_config('request.jwt.claims', '{"sub":"92000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  v_res := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000201', v_customer, v_items, NULL, v_quote, v_shared_hash, 'en'
  );
  v_a_order := (v_res->>'order_id')::uuid;
  INSERT INTO pg_temp.replay_ids VALUES ('user_a_unpaid', v_a_order);

  -- Guest sharing same token hash must NOT supersede User A's unpaid session
  PERFORM set_config('request.jwt.claims', '{}', true);
  v_res := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000202', v_customer, v_items, NULL, v_quote, v_shared_hash, 'en'
  );
  IF v_res->>'status' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'Guest leaked User A session status: %', v_res;
  END IF;
  IF (SELECT superseded_at FROM private.checkout_sessions WHERE order_id = v_a_order) IS NOT NULL THEN
    RAISE EXCEPTION 'Guest superseded User A unpaid session';
  END IF;

  -- User B sharing same token hash must NOT supersede User A's unpaid session
  PERFORM set_config('request.jwt.claims', '{"sub":"92000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  v_res := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000203', v_customer, v_items, NULL, v_quote, v_shared_hash, 'en'
  );
  IF v_res->>'status' IS DISTINCT FROM 'created' THEN
    RAISE EXCEPTION 'User B leaked User A session status: %', v_res;
  END IF;
  IF (SELECT superseded_at FROM private.checkout_sessions WHERE order_id = v_a_order) IS NOT NULL THEN
    RAISE EXCEPTION 'User B superseded User A unpaid session';
  END IF;

  -- User A creates a paid order sharing same token hash
  PERFORM set_config('request.jwt.claims', '{"sub":"92000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  v_res := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000204', v_customer, v_items, NULL, v_quote, v_shared_hash, 'en'
  );
  v_a_paid := (v_res->>'order_id')::uuid;
  UPDATE public.orders SET payment_status = 'paid' WHERE id = v_a_paid;
  INSERT INTO pg_temp.replay_ids VALUES ('user_a_paid', v_a_paid);

  -- Guest / User B must NOT receive previous_order_open pointing to User A's paid order
  PERFORM set_config('request.jwt.claims', '{}', true);
  v_res := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000205', v_customer, v_items, NULL, v_quote, v_shared_hash, 'en'
  );
  IF v_res->>'status' = 'previous_order_open' OR (v_res->>'order_id')::uuid = v_a_paid THEN
    RAISE EXCEPTION 'Guest saw User A paid order via shared token hash: %', v_res;
  END IF;

  PERFORM set_config('request.jwt.claims', '{"sub":"92000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  v_res := public.create_checkout_order(
    '92000000-0000-4000-8000-000000000206', v_customer, v_items, NULL, v_quote, v_shared_hash, 'en'
  );
  IF v_res->>'status' = 'previous_order_open' OR (v_res->>'order_id')::uuid = v_a_paid THEN
    RAISE EXCEPTION 'User B saw User A paid order via shared token hash: %', v_res;
  END IF;

  -- get_checkout_confirmation: owner and admin allowed; unrelated signed-in user denied
  PERFORM set_config('request.jwt.claims', '{"sub":"92000000-0000-4000-8000-000000000002","role":"authenticated"}', true);
  IF (public.get_checkout_confirmation(v_a_paid, NULL)->>'order_id')::uuid IS DISTINCT FROM v_a_paid THEN
    RAISE EXCEPTION 'Owner could not read own confirmation';
  END IF;
  PERFORM set_config('request.jwt.claims', '{"sub":"92000000-0000-4000-8000-000000000001","role":"authenticated"}', true);
  IF (public.get_checkout_confirmation(v_a_paid, NULL)->>'order_id')::uuid IS DISTINCT FROM v_a_paid THEN
    RAISE EXCEPTION 'Admin could not read order confirmation';
  END IF;
  PERFORM set_config('request.jwt.claims', '{"sub":"92000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  IF public.get_checkout_confirmation(v_a_paid, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Unrelated signed-in user read User A confirmation';
  END IF;
END
$cross_user_isolation$;

-- 3. Phase 2 lockdown activation + all 3 roles revoked check
SET LOCAL ROLE service_role;
DO $phase2_lockdown$
DECLARE
  v_first jsonb;
  v_second jsonb;
BEGIN
  BEGIN
    PERFORM public.checkout_activate_legacy_lockdown('92000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'Non-admin activated legacy lockdown';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  v_first := public.checkout_activate_legacy_lockdown('92000000-0000-4000-8000-000000000001');
  IF (v_first->>'checkout_lockdown_ready')::boolean IS NOT TRUE
    OR (v_first->>'changed')::boolean IS NOT TRUE
    OR (v_first->>'increment_coupon_usage_revoked')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'Lockdown did not activate cleanly: %', v_first;
  END IF;

  IF has_function_privilege('anon', 'public.increment_coupon_usage(text)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.increment_coupon_usage(text)', 'EXECUTE')
    OR has_function_privilege('service_role', 'public.increment_coupon_usage(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'increment_coupon_usage remained executable for at least one role after lockdown';
  END IF;

  v_second := public.checkout_activate_legacy_lockdown('92000000-0000-4000-8000-000000000001');
  IF (v_second->>'changed')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'Lockdown rerun was not idempotent: %', v_second;
  END IF;
END
$phase2_lockdown$;
RESET ROLE;

-- 4. Post-lockdown real role assertions for anon and authenticated
SET LOCAL ROLE anon;
DO $anon_blocked$
DECLARE v_guest_order uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', '{}', true);
  SELECT order_id INTO v_guest_order FROM pg_temp.replay_ids WHERE label = 'guest';

  IF EXISTS (SELECT 1 FROM public.orders WHERE id = v_guest_order) THEN
    RAISE EXCEPTION 'anon read guest order after lockdown';
  END IF;
  BEGIN
    INSERT INTO public.orders(customer_name, customer_email, customer_phone, governorate, city, address_line, subtotal, total, payment_method)
    VALUES ('Anon', 'a@b.test', '50000001', 'Capital', 'Sharq', 'St 1', 10, 10, 'pay_by_link');
    RAISE EXCEPTION 'anon inserted order after lockdown';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.increment_coupon_usage('ANY');
    RAISE EXCEPTION 'anon executed increment_coupon_usage after lockdown';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$anon_blocked$;
RESET ROLE;

SET LOCAL ROLE authenticated;
DO $auth_blocked$
DECLARE v_guest_order uuid;
BEGIN
  PERFORM set_config('request.jwt.claims', '{"sub":"92000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
  SELECT order_id INTO v_guest_order FROM pg_temp.replay_ids WHERE label = 'guest';

  BEGIN
    INSERT INTO public.orders(customer_name, customer_email, customer_phone, governorate, city, address_line, subtotal, total, payment_method)
    VALUES ('Auth', 'a@b.test', '50000001', 'Capital', 'Sharq', 'St 1', 10, 10, 'pay_by_link');
    RAISE EXCEPTION 'non-admin authenticated inserted order after lockdown';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO public.order_items(order_id, product_name_snapshot, quantity, unit_price, line_total)
    VALUES (v_guest_order, 'Injected', 1, 10, 10);
    RAISE EXCEPTION 'non-admin authenticated inserted order_item after lockdown';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM public.increment_coupon_usage('ANY');
    RAISE EXCEPTION 'authenticated executed increment_coupon_usage after lockdown';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$auth_blocked$;
RESET ROLE;

ROLLBACK;
