-- Synthetic fixtures only; verifies atomic order creation, authoritative DB
-- pricing, coupon quote matching, HOLD enforcement and zero-total rejection.
BEGIN;

INSERT INTO public.products(id, brand, name, price, sku, slug, stock_status) VALUES
  ('91000000-0000-4000-8000-000000000001', 'flexitol', 'Priced item', 10.000, 'chk-item-1', 'chk-item-1', 'in_stock'),
  ('91000000-0000-4000-8000-000000000002', 'flexitol', 'Sold out item', 5.000, 'chk-item-2', 'chk-item-2', 'out_of_stock')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.coupons(id, code, discount_type, discount_value, min_order_amount, max_uses, used_count, is_active) VALUES
  ('91000000-0000-4000-8000-000000000011', 'CHK10', 'percent', 10, 10, 5, 0, true),
  ('91000000-0000-4000-8000-000000000012', 'CHK100', 'percent', 100, 0, 5, 0, true),
  ('91000000-0000-4000-8000-000000000013', 'CHKOVER', 'percent', 120, 0, 5, 0, true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.site_settings(key, value)
VALUES ('ecommerce_mode', '{"shoppingEnabled":true,"checkoutEnabled":true}'::jsonb)
ON CONFLICT (key) DO UPDATE SET value = excluded.value;

DO $pricing_and_validation$
DECLARE
  v_customer jsonb := jsonb_build_object(
    'name', 'Synthetic Buyer', 'email', 'buyer@example.test', 'phone', '+96555683677',
    'country', 'Kuwait', 'governorate', 'Capital', 'city', 'Sharq',
    'area', 'Sharq', 'block', '1', 'street', 'Gulf St', 'building', '12',
    'address_line', '', 'notes', ''
  );
  v_token_hash text := repeat('a', 64);
  v_res jsonb;
  v_orders_before bigint;
  v_items_before bigint;
BEGIN
  -- 1. Invalid >100% coupon rejected in validate_coupon
  IF EXISTS (SELECT 1 FROM public.validate_coupon('CHKOVER', 10.000) WHERE ok = true) THEN
    RAISE EXCEPTION 'Percent coupon > 100 was accepted';
  END IF;

  -- 2. Half-up rounding check: 12.345 * 10% = 1.235
  IF (SELECT discount FROM public.validate_coupon('CHK10', 12.345)) IS DISTINCT FROM 1.235 THEN
    RAISE EXCEPTION 'validate_coupon did not round half-up to 1.235';
  END IF;

  -- 3. Authoritative DB pricing: client quote mismatch returns quote_changed with zero rows inserted
  SELECT count(*) INTO v_orders_before FROM public.orders;
  SELECT count(*) INTO v_items_before FROM public.order_items;
  v_res := public.create_checkout_order(
    '91000000-0000-4000-8000-000000000101',
    v_customer,
    jsonb_build_array(jsonb_build_object('product_id', '91000000-0000-4000-8000-000000000001', 'quantity', 2)),
    'CHK10',
    jsonb_build_object('subtotal_millis', 1000, 'discount_millis', 0, 'total_millis', 1000),
    v_token_hash,
    'en'
  );
  IF v_res->>'status' IS DISTINCT FROM 'quote_changed'
    OR (v_res->>'subtotal_millis')::bigint <> 20000
    OR (v_res->>'discount_millis')::bigint <> 2000
    OR (v_res->>'total_millis')::bigint <> 18000 THEN
    RAISE EXCEPTION 'quote_changed did not return authoritative DB quote: %', v_res;
  END IF;
  IF (SELECT count(*) FROM public.orders) <> v_orders_before
    OR (SELECT count(*) FROM public.order_items) <> v_items_before THEN
    RAISE EXCEPTION 'quote_changed wrote orphan order or items';
  END IF;

  -- 4. out_of_stock item rolls back atomically (zero orphan orders/items)
  BEGIN
    PERFORM public.create_checkout_order(
      '91000000-0000-4000-8000-000000000102',
      v_customer,
      jsonb_build_array(
        jsonb_build_object('product_id', '91000000-0000-4000-8000-000000000001', 'quantity', 1),
        jsonb_build_object('product_id', '91000000-0000-4000-8000-000000000002', 'quantity', 1)
      ),
      NULL,
      jsonb_build_object('subtotal_millis', 15000, 'discount_millis', 0, 'total_millis', 15000),
      v_token_hash,
      'en'
    );
    RAISE EXCEPTION 'out_of_stock item was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  IF (SELECT count(*) FROM public.orders) <> v_orders_before
    OR (SELECT count(*) FROM public.order_items) <> v_items_before THEN
    RAISE EXCEPTION 'Failed item left orphan order or items';
  END IF;

  -- 5. Zero total (100% coupon) rejected
  BEGIN
    PERFORM public.create_checkout_order(
      '91000000-0000-4000-8000-000000000103',
      v_customer,
      jsonb_build_array(jsonb_build_object('product_id', '91000000-0000-4000-8000-000000000001', 'quantity', 1)),
      'CHK100',
      jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 10000, 'total_millis', 0),
      v_token_hash,
      'en'
    );
    RAISE EXCEPTION 'Zero-total order was accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  -- 6. Valid order succeeds without incrementing coupon used_count before payment
  v_res := public.create_checkout_order(
    '91000000-0000-4000-8000-000000000104',
    v_customer,
    jsonb_build_array(jsonb_build_object('product_id', '91000000-0000-4000-8000-000000000001', 'quantity', 2)),
    'CHK10',
    jsonb_build_object('subtotal_millis', 20000, 'discount_millis', 2000, 'total_millis', 18000),
    v_token_hash,
    'en'
  );
  IF v_res->>'status' IS DISTINCT FROM 'created'
    OR (v_res->>'total_millis')::bigint <> 18000 THEN
    RAISE EXCEPTION 'Valid checkout order failed: %', v_res;
  END IF;
  IF (SELECT used_count FROM public.coupons WHERE code = 'CHK10') <> 0 THEN
    RAISE EXCEPTION 'Coupon was consumed before payment verification';
  END IF;

  -- 7. HOLD enforcement blocks create_checkout_order
  UPDATE public.site_settings SET value = '{"shoppingEnabled":true,"checkoutEnabled":false}'::jsonb
    WHERE key = 'ecommerce_mode';
  BEGIN
    PERFORM public.create_checkout_order(
      '91000000-0000-4000-8000-000000000105',
      v_customer,
      jsonb_build_array(jsonb_build_object('product_id', '91000000-0000-4000-8000-000000000001', 'quantity', 1)),
      NULL,
      jsonb_build_object('subtotal_millis', 10000, 'discount_millis', 0, 'total_millis', 10000),
      v_token_hash,
      'en'
    );
    RAISE EXCEPTION 'HOLD did not block create_checkout_order';
  EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL;
  END;
END
$pricing_and_validation$;

ROLLBACK;
