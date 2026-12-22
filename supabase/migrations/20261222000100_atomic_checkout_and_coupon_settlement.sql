-- Atomic checkout and coupon settlement (schema phase).
--
-- Additive and zero-downtime. Applying this file changes no gate that is in
-- force today: the direct INSERT policies on orders/order_items, the guest
-- SELECT window policies and the grants on public.increment_coupon_usage(text)
-- stay exactly as they are. Retiring them is a separate, owner-run step in
-- public.checkout_activate_legacy_lockdown(uuid), which is inert here.
--
-- Money rules (KWD, three decimals, same in validate_coupon and the storefront):
--   line_total       = round(unit_price * quantity, 3)
--   percent discount = round(subtotal * discount_value / 100, 3)
--   fixed discount   = least(subtotal, discount_value)
--   total            = subtotal - discount        (total <= 0 is rejected)
-- Every amount written by these functions comes from the database. A client
-- only sends product ids, quantities, the quote it confirmed and, for a guest,
-- the session token itself: the database digests it and stores only the digest.
--
-- Coupon usage for orders created by public.create_checkout_order is counted
-- once, after a verified payment. Orders without a private.checkout_sessions
-- row (historical, or created by a storefront still on direct INSERT) keep the
-- behavior they already had and are never counted a second time.
BEGIN;
SELECT pg_advisory_xact_lock(20261222,1);

-- ---------------------------------------------------------------------------
-- 1. Payment attempt state (all columns stay NULL on historical attempts)
-- ---------------------------------------------------------------------------
ALTER TABLE public.payment_attempts
  ADD COLUMN IF NOT EXISTS checkout_generation integer,
  ADD COLUMN IF NOT EXISTS checkout_state text,
  ADD COLUMN IF NOT EXISTS claim_token uuid,
  ADD COLUMN IF NOT EXISTS claim_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS provider_expires_at timestamptz;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conname='payment_attempts_checkout_state_check' AND conrelid='public.payment_attempts'::regclass) THEN
    ALTER TABLE public.payment_attempts ADD CONSTRAINT payment_attempts_checkout_state_check
      CHECK (checkout_state IS NULL OR checkout_state IN (
        'creating','ready','unknown','failed_before_create','expired','superseded')) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conname='payment_attempts_checkout_generation_check' AND conrelid='public.payment_attempts'::regclass) THEN
    ALTER TABLE public.payment_attempts ADD CONSTRAINT payment_attempts_checkout_generation_check
      CHECK (checkout_generation IS NULL OR checkout_generation > 0) NOT VALID;
  END IF;
END
$do$;
-- Validation runs under SHARE UPDATE EXCLUSIVE, so payment writers keep working.
ALTER TABLE public.payment_attempts VALIDATE CONSTRAINT payment_attempts_checkout_state_check;
ALTER TABLE public.payment_attempts VALIDATE CONSTRAINT payment_attempts_checkout_generation_check;

CREATE UNIQUE INDEX IF NOT EXISTS checkout_attempt_generation_unique
  ON public.payment_attempts(order_id, checkout_generation)
  WHERE provider='myfatoorah' AND checkout_generation IS NOT NULL;
-- At most one live (unfinished or payable) hosted invoice per order.
CREATE UNIQUE INDEX IF NOT EXISTS checkout_one_open_attempt
  ON public.payment_attempts(order_id)
  WHERE provider='myfatoorah' AND checkout_state IN ('creating','ready','unknown');

-- ---------------------------------------------------------------------------
-- 2. Checkout session and coupon redemption ledger (private, RLS enabled)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.checkout_sessions (
  checkout_key uuid PRIMARY KEY,
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  request_hash text NOT NULL CHECK(request_hash ~ '^[a-f0-9]{64}$'),
  customer_id uuid,
  coupon_id uuid,
  coupon_snapshot jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  superseded_at timestamptz
);
COMMENT ON TABLE private.checkout_sessions IS
  'One row per atomic-checkout order. Its presence marks the order as managed by the deferred coupon settlement; absence means historical/direct-insert behavior.';

CREATE TABLE IF NOT EXISTS private.checkout_coupon_redemptions (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  coupon_id uuid NOT NULL,
  outcome_id uuid NOT NULL UNIQUE REFERENCES private.wa_payment_outcomes(id) ON DELETE RESTRICT,
  evidence_id uuid UNIQUE REFERENCES private.wa_payment_evidence(id) ON DELETE RESTRICT,
  state text NOT NULL CHECK(state IN ('awaiting_evidence','consumed','review')),
  discount_amount numeric(10,3) NOT NULL CHECK(discount_amount >= 0),
  over_limit boolean NOT NULL DEFAULT false,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);
COMMENT ON TABLE private.checkout_coupon_redemptions IS
  'One coupon use per paid atomic-checkout order. coupon_id is intentionally not a foreign key: the identity survives coupon deletion.';

ALTER TABLE private.checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.checkout_coupon_redemptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.checkout_sessions,private.checkout_coupon_redemptions
  FROM PUBLIC,anon,authenticated,service_role;

-- ---------------------------------------------------------------------------
-- 3. Shared pricing and coupon helpers
-- ---------------------------------------------------------------------------
-- Prices normalized items [{product_id, quantity}] against the catalog in a
-- deterministic product order, holding FOR SHARE on every product row until
-- the calling transaction ends.
CREATE OR REPLACE FUNCTION private.checkout_price_items(p_items jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_count integer; v_ids uuid[]; v_line jsonb; v_product public.products;
  v_lines jsonb:='[]'; v_subtotal numeric:=0; v_unit numeric; v_total numeric;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_items';
  END IF;
  v_count:=jsonb_array_length(p_items);
  IF v_count NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_items';
  END IF;
  SELECT array_agg(id ORDER BY id),count(DISTINCT id) INTO v_ids,v_count
    FROM (SELECT (x->>'product_id')::uuid id FROM jsonb_array_elements(p_items) x) ids;
  IF v_count IS DISTINCT FROM jsonb_array_length(p_items) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_items';
  END IF;
  PERFORM p.id FROM public.products p WHERE p.id=ANY(v_ids) ORDER BY p.id FOR SHARE;
  FOR v_line IN SELECT x FROM jsonb_array_elements(p_items) x ORDER BY (x->>'product_id')::uuid LOOP
    SELECT * INTO v_product FROM public.products WHERE id=(v_line->>'product_id')::uuid;
    IF NOT FOUND OR v_product.stock_status='out_of_stock' OR v_product.price IS NULL
      OR v_product.price::text='NaN' OR v_product.price<=0 THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='product_unavailable';
    END IF;
    v_unit:=round(v_product.price,3);
    v_total:=round(v_unit*(v_line->>'quantity')::int,3);
    v_lines:=v_lines||jsonb_build_object('product_id',v_product.id,'quantity',(v_line->>'quantity')::int,
      'unit_price',v_unit,'line_total',v_total,'name',v_product.name,
      'image',coalesce(v_product.main_image,''),'brand',v_product.brand::text);
    v_subtotal:=v_subtotal+v_total;
  END LOOP;
  RETURN jsonb_build_object('lines',v_lines,'subtotal',round(v_subtotal,3));
END
$fn$;

-- Single source of coupon truth. With no code it returns the neutral quote.
CREATE OR REPLACE FUNCTION private.checkout_coupon_quote(p_code text,p_subtotal numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_coupon public.coupons; v_reason text; v_discount numeric:=0; v_ok boolean:=false;
BEGIN
  IF p_subtotal IS NULL OR p_subtotal::text IN ('NaN','Infinity','-Infinity') OR p_subtotal<0 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_subtotal';
  END IF;
  IF nullif(btrim(coalesce(p_code,'')),'') IS NULL THEN
    v_ok:=true;
  ELSE
    SELECT * INTO v_coupon FROM public.coupons WHERE code=upper(btrim(p_code)) LIMIT 1;
    IF NOT FOUND OR NOT v_coupon.is_active THEN v_reason:='Invalid coupon code';
    ELSIF v_coupon.expires_at IS NOT NULL AND v_coupon.expires_at<now() THEN v_reason:='Coupon has expired';
    -- public.coupons has no constraint for these: a percent above 100 or a
    -- non-finite value is refused here instead of pricing a negative total
    -- or a whole order free.
    ELSIF v_coupon.discount_value::text IN ('NaN','Infinity','-Infinity') OR v_coupon.discount_value<0
      OR v_coupon.min_order_amount::text IN ('NaN','Infinity','-Infinity') OR v_coupon.min_order_amount<0
      OR (v_coupon.discount_type='percent' AND v_coupon.discount_value>100) THEN v_reason:='Invalid coupon code';
    ELSIF v_coupon.max_uses IS NOT NULL AND v_coupon.used_count>=v_coupon.max_uses THEN v_reason:='Coupon usage limit reached';
    ELSIF p_subtotal<v_coupon.min_order_amount THEN v_reason:='Minimum order amount not met';
    ELSE
      v_ok:=true;
      v_discount:=CASE WHEN v_coupon.discount_type='percent' THEN round(p_subtotal*v_coupon.discount_value/100,3)
        ELSE least(p_subtotal,v_coupon.discount_value) END;
    END IF;
  END IF;
  RETURN jsonb_build_object('ok',v_ok,'reason',v_reason,'coupon_id',v_coupon.id,'code',v_coupon.code,
    'discount_type',v_coupon.discount_type::text,'discount_value',v_coupon.discount_value,'discount',v_discount,
    'min_order_amount',v_coupon.min_order_amount,'max_uses',v_coupon.max_uses,'used_count',v_coupon.used_count,
    'expires_at',v_coupon.expires_at,'active',v_coupon.is_active);
END
$fn$;

-- Same signature as before, now derived from the shared quote. A blank code is
-- answered as an invalid coupon: it used to answer ok = true with every other
-- field NULL, which a caller that reads the fields cannot use.
CREATE OR REPLACE FUNCTION public.validate_coupon(_code text,_subtotal numeric)
RETURNS TABLE(ok boolean,reason text,discount_type text,discount_value numeric,discount numeric,
  min_order_amount numeric,coupon_id uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE q jsonb;
BEGIN
  IF nullif(btrim(coalesce(_code,'')),'') IS NULL THEN
    RETURN QUERY SELECT false,'Invalid coupon code',NULL::text,NULL::numeric,NULL::numeric,NULL::numeric,NULL::uuid;
    RETURN;
  END IF;
  IF _subtotal IS NULL OR _subtotal::text IN ('NaN','Infinity','-Infinity') OR _subtotal<0 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_subtotal';
  END IF;
  q:=private.checkout_coupon_quote(_code,_subtotal);
  IF (q->>'ok')::boolean THEN
    RETURN QUERY SELECT true,NULL::text,q->>'discount_type',(q->>'discount_value')::numeric,(q->>'discount')::numeric,
      (q->>'min_order_amount')::numeric,(q->>'coupon_id')::uuid;
  ELSIF q->>'reason'='Minimum order amount not met' THEN
    RETURN QUERY SELECT false,q->>'reason',NULL::text,NULL::numeric,NULL::numeric,(q->>'min_order_amount')::numeric,NULL::uuid;
  ELSE
    RETURN QUERY SELECT false,q->>'reason',NULL::text,NULL::numeric,NULL::numeric,NULL::numeric,NULL::uuid;
  END IF;
END
$fn$;

-- Limited result shared by every create_checkout_order status. Never returns
-- the address, the guest token or any raw payment data.
CREATE OR REPLACE FUNCTION private.checkout_order_result(p_status text,p_order public.orders,p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v_result jsonb;
BEGIN
  v_result:=jsonb_build_object('status',p_status,'order_id',p_order.id,'order_number',p_order.order_number,
    'subtotal_millis',(p_order.subtotal*1000)::bigint,'discount_millis',(p_order.discount_amount*1000)::bigint,
    'total_millis',(p_order.total*1000)::bigint,'payment_status',p_order.payment_status);
  IF p_reason IS NOT NULL THEN v_result:=v_result||jsonb_build_object('reason',p_reason); END IF;
  RETURN v_result;
END
$fn$;

-- The recalculated amounts a client must confirm before a new order is created.
CREATE OR REPLACE FUNCTION private.checkout_quote_delta(p_priced jsonb,p_subtotal numeric,p_discount numeric,p_reason text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
  RETURN jsonb_build_object('status','quote_changed','reason',p_reason,
    'subtotal_millis',(p_subtotal*1000)::bigint,'discount_millis',(p_discount*1000)::bigint,
    'total_millis',((p_subtotal-p_discount)*1000)::bigint,
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object('product_id',l->>'product_id',
      'unit_price_millis',((l->>'unit_price')::numeric*1000)::bigint) ORDER BY l->>'product_id')
      FROM jsonb_array_elements(p_priced->'lines') l),'[]'::jsonb));
END
$fn$;

-- Closes the live attempt(s) of an order the shopper left for a newer checkout.
-- It is bookkeeping only: it never cancels anything at the payment provider.
CREATE OR REPLACE FUNCTION private.checkout_close_open_attempts(p_order_id uuid)
RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_count integer;
BEGIN
  UPDATE public.payment_attempts SET checkout_state='superseded',claim_expires_at=NULL
    WHERE provider='myfatoorah' AND order_id=p_order_id AND checkout_state IN ('creating','ready','unknown');
  GET DIAGNOSTICS v_count=ROW_COUNT;
  RETURN v_count;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 4. Atomic order creation
-- ---------------------------------------------------------------------------
-- One transaction: input validation, hold check, server-side pricing, coupon
-- quote, orders + order_items + session insert, internal notification.
CREATE OR REPLACE FUNCTION public.create_checkout_order(
  p_checkout_key uuid,p_customer jsonb,p_items jsonb,p_coupon_code text,
  p_expected_quote jsonb,p_payment_session_token text,p_language text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
  v_actor uuid:=auth.uid();
  v_code text:=nullif(upper(btrim(coalesce(p_coupon_code,''))),'');
  v_language text:=coalesce(nullif(btrim(coalesce(p_language,'')),''),'en');
  -- The guest token arrives as the shopper holds it and is digested here.
  -- Only the digest is compared or stored, so a digest read from a row
  -- (the legacy guest read window still shows recent ones) is no credential.
  v_raw_token text:=nullif(p_payment_session_token,'');
  v_token_hash text;
  v_customer jsonb:='{}'; v_norm jsonb; v_priced jsonb; v_quote jsonb; v_exp jsonb; v_hash text;
  v_field text; v_limit integer;
  v_subtotal numeric; v_discount numeric:=0; v_total numeric;
  v_session private.checkout_sessions; v_order public.orders; v_prev public.orders;
  v_stale_orders uuid[]; v_reason text;
BEGIN
  IF p_checkout_key IS NULL OR jsonb_typeof(p_customer) IS DISTINCT FROM 'object'
    OR octet_length(p_customer::text)>8192 OR v_language NOT IN ('ar','en') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_request';
  END IF;
  -- The storefront hold binds every caller of this RPC, admins included.
  IF NOT public.ecommerce_ordering_enabled() THEN
    RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='ordering_disabled';
  END IF;
  IF v_raw_token IS NOT NULL THEN
    IF length(v_raw_token) NOT BETWEEN 16 AND 200 OR v_raw_token<>btrim(v_raw_token) THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_guest_token';
    END IF;
    v_token_hash:=encode(sha256(convert_to(v_raw_token,'UTF8')),'hex');
  END IF;

  -- Customer and address: only known keys, only trimmed text.
  FOREACH v_field IN ARRAY ARRAY['name','email','phone','country','governorate','city','area','block','street',
    'building','address_line','notes'] LOOP
    IF p_customer ? v_field THEN
      v_limit:=CASE WHEN v_field='notes' THEN 1000 ELSE 200 END;
      IF jsonb_typeof(p_customer->v_field) IS DISTINCT FROM 'string'
        OR length(btrim(coalesce(p_customer->>v_field,'')))>v_limit THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_customer';
      END IF;
      v_customer:=v_customer||jsonb_build_object(v_field,btrim(p_customer->>v_field));
    END IF;
  END LOOP;
  IF p_customer-ARRAY['name','email','phone','country','governorate','city','area','block','street','building',
      'address_line','notes']<>'{}'::jsonb
    OR nullif(v_customer->>'name','') IS NULL OR nullif(v_customer->>'email','') IS NULL
    OR nullif(v_customer->>'phone','') IS NULL
    OR (v_customer->>'email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    OR (v_customer->>'phone') !~ '^[+0-9().-]{6,20}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_customer';
  END IF;
  IF nullif(v_customer->>'country','') IS NULL THEN v_customer:=v_customer||jsonb_build_object('country','Kuwait'); END IF;

  -- Items: exactly {product_id, quantity}, normalized and sorted by product.
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_items';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_items';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('product_id',lower(x->>'product_id'),'quantity',(x->>'quantity')::int)
    ORDER BY (x->>'product_id')::uuid) INTO v_norm
    FROM jsonb_array_elements(p_items) x
    WHERE jsonb_typeof(x)='object' AND x-ARRAY['product_id','quantity']='{}'::jsonb
      AND jsonb_typeof(x->'product_id')='string'
      AND (x->>'product_id') ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
      AND jsonb_typeof(x->'quantity')='number' AND (x->>'quantity') ~ '^[1-9][0-9]{0,2}$';
  IF v_norm IS NULL OR jsonb_array_length(v_norm)<>jsonb_array_length(p_items) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_items';
  END IF;

  -- The quote the shopper confirmed, in integer fils.
  IF jsonb_typeof(p_expected_quote) IS DISTINCT FROM 'object'
    OR NOT (p_expected_quote ?& ARRAY['subtotal_millis','discount_millis','total_millis']) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_quote';
  END IF;
  FOREACH v_field IN ARRAY ARRAY['subtotal_millis','discount_millis','total_millis'] LOOP
    IF jsonb_typeof(p_expected_quote->v_field) IS DISTINCT FROM 'number'
      OR (p_expected_quote->>v_field) !~ '^[0-9]{1,12}$' THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_quote';
    END IF;
  END LOOP;
  v_exp:=jsonb_build_object('subtotal_millis',(p_expected_quote->>'subtotal_millis')::bigint,
    'discount_millis',(p_expected_quote->>'discount_millis')::bigint,
    'total_millis',(p_expected_quote->>'total_millis')::bigint);

  -- Server-side fingerprint over the normalized request.
  v_hash:=encode(sha256(convert_to(jsonb_build_object('version',1,'actor',coalesce(v_actor::text,'guest'),
    'customer',v_customer,'items',v_norm,'coupon',coalesce(v_code,''),'quote',v_exp,
    'language',v_language,'token',coalesce(v_token_hash,''))::text,'UTF8')),'hex');

  PERFORM pg_advisory_xact_lock(20261222,hashtext(p_checkout_key::text));
  SELECT * INTO v_session FROM private.checkout_sessions WHERE checkout_key=p_checkout_key;

  IF FOUND THEN
    -- The same key must mean the same shopper and the same request. Nothing
    -- about the stored order is revealed when either differs.
    IF v_session.request_hash IS DISTINCT FROM v_hash
      OR (v_session.customer_id IS NOT NULL AND (v_actor IS NULL OR v_actor<>v_session.customer_id))
      OR (v_session.customer_id IS NULL AND v_actor IS NOT NULL) THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='checkout_key_conflict';
    END IF;
    SELECT * INTO v_order FROM public.orders WHERE id=v_session.order_id;
    IF NOT FOUND OR (v_session.customer_id IS NULL
      AND (v_token_hash IS NULL OR v_order.payment_session_token_hash IS DISTINCT FROM v_token_hash)) THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='checkout_key_conflict';
    END IF;
    IF v_session.superseded_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='checkout_superseded';
    END IF;
    IF now()>v_session.expires_at THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_key_expired';
    END IF;
    IF v_order.payment_status IN ('paid','pending_status_update','refunded','partially_refunded')
      OR v_order.order_status='cancelled' THEN
      RETURN private.checkout_order_result('reused',v_order);
    END IF;
    -- Still unpaid: prices and coupon terms are re-checked before the same
    -- order can be paid again. A drifted order is never repriced in place.
    -- An unavailable product raises out of here and rolls the whole call
    -- back, which is what tells the shopper to change the cart.
    SELECT private.checkout_price_items(coalesce(jsonb_agg(jsonb_build_object('product_id',product_id,
      'quantity',quantity)),'[]'::jsonb)) INTO v_priced
      FROM public.order_items WHERE order_id=v_order.id;
    v_subtotal:=(v_priced->>'subtotal')::numeric;
    v_quote:=CASE WHEN v_session.coupon_id IS NULL THEN private.checkout_coupon_quote(NULL,v_subtotal)
      ELSE private.checkout_coupon_quote(v_order.coupon_code,v_subtotal) END;
    v_discount:=coalesce((v_quote->>'discount')::numeric,0);
    IF v_subtotal IS DISTINCT FROM v_order.subtotal THEN
      v_reason:='price_changed';
    ELSIF NOT (v_quote->>'ok')::boolean OR (v_quote->>'coupon_id')::uuid IS DISTINCT FROM v_session.coupon_id
      OR v_discount IS DISTINCT FROM v_order.discount_amount THEN
      v_reason:='coupon_changed';
    ELSE
      RETURN private.checkout_order_result('reused',v_order);
    END IF;
    PERFORM private.checkout_close_open_attempts(v_order.id);
    UPDATE private.checkout_sessions SET superseded_at=now() WHERE checkout_key=p_checkout_key;
    RETURN private.checkout_order_result('quote_changed',v_order,v_reason)
      ||jsonb_build_object('subtotal_millis',(v_subtotal*1000)::bigint,'discount_millis',(v_discount*1000)::bigint,
        'total_millis',((v_subtotal-v_discount)*1000)::bigint,'items',private.checkout_quote_delta(v_priced,v_subtotal,
          v_discount,v_reason)->'items');
  END IF;

  -- New order. A guest checkout is authorized by its session token alone: the
  -- digest computed above, never anything a client hashed itself.
  IF v_actor IS NULL AND v_token_hash IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='guest_token_required';
  END IF;
  -- A previous order from the same checkout context (same guest token) that
  -- is already paid or still being verified is returned instead. The context
  -- is also the same shopper: a tab keeps its token across sign-in, sign-out
  -- and account switches, and one shopper's order must never be answered,
  -- nor closed, for another.
  IF v_token_hash IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(20261222,hashtext('token:'||v_token_hash));
    SELECT * INTO v_prev FROM public.orders o
      WHERE o.payment_session_token_hash=v_token_hash
        AND o.user_id IS NOT DISTINCT FROM v_actor
        AND o.payment_status IN ('paid','pending_status_update','refunded','partially_refunded')
        AND EXISTS(SELECT 1 FROM private.checkout_sessions s WHERE s.order_id=o.id AND s.superseded_at IS NULL
          AND s.customer_id IS NOT DISTINCT FROM v_actor)
      ORDER BY o.created_at DESC LIMIT 1;
    IF FOUND THEN RETURN private.checkout_order_result('previous_order_open',v_prev); END IF;
  END IF;

  v_priced:=private.checkout_price_items(v_norm);
  v_subtotal:=(v_priced->>'subtotal')::numeric;
  v_quote:=private.checkout_coupon_quote(v_code,v_subtotal);
  v_discount:=coalesce((v_quote->>'discount')::numeric,0);
  v_total:=round(v_subtotal-v_discount,3);

  -- Quote drift, or a coupon that stopped being valid, needs a fresh confirmation.
  IF NOT (v_quote->>'ok')::boolean AND v_code IS NOT NULL THEN
    RETURN private.checkout_quote_delta(v_priced,v_subtotal,0,'coupon_changed');
  END IF;
  -- Prices moved: `price_changed`. The prices held and only the discount or
  -- the total moved: the coupon's terms changed (an edited, still valid
  -- coupon), which the shopper can only resolve by dropping the coupon. Said
  -- as `price_changed`, a shopper who keeps it is refused again and again.
  IF (v_subtotal*1000)::bigint IS DISTINCT FROM (v_exp->>'subtotal_millis')::bigint
    OR (v_discount*1000)::bigint IS DISTINCT FROM (v_exp->>'discount_millis')::bigint
    OR (v_total*1000)::bigint IS DISTINCT FROM (v_exp->>'total_millis')::bigint THEN
    RETURN private.checkout_quote_delta(v_priced,v_subtotal,v_discount,
      CASE WHEN (v_subtotal*1000)::bigint IS DISTINCT FROM (v_exp->>'subtotal_millis')::bigint
        THEN 'price_changed' ELSE 'coupon_changed' END);
  END IF;
  -- Nothing is collected for a zero or negative total.
  IF v_total<=0 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_total_not_positive';
  END IF;

  INSERT INTO public.orders(user_id,customer_name,customer_email,customer_phone,country,governorate,city,area,block,
    street,building,address_line,notes,subtotal,discount_amount,coupon_code,total,payment_method,payment_status,
    order_status,payment_currency,language,payment_session_token_hash)
    VALUES(v_actor,v_customer->>'name',v_customer->>'email',v_customer->>'phone',v_customer->>'country',
    coalesce(v_customer->>'governorate',''),coalesce(v_customer->>'city',''),coalesce(v_customer->>'area',''),
    coalesce(v_customer->>'block',''),coalesce(v_customer->>'street',''),coalesce(v_customer->>'building',''),
    coalesce(v_customer->>'address_line',''),coalesce(v_customer->>'notes',''),
    v_subtotal,v_discount,v_code,v_total,'pay_by_link'::public.payment_method,'pending_payment'::public.payment_status,
    'new'::public.order_status,'KWD',v_language,v_token_hash)
  RETURNING * INTO v_order;
  INSERT INTO public.order_items(order_id,product_id,product_name_snapshot,product_image_snapshot,brand_snapshot,
    quantity,unit_price,line_total)
    SELECT v_order.id,(l->>'product_id')::uuid,l->>'name',l->>'image',l->>'brand',(l->>'quantity')::int,
      (l->>'unit_price')::numeric,(l->>'line_total')::numeric
    FROM jsonb_array_elements(v_priced->'lines') l;
  INSERT INTO private.checkout_sessions(checkout_key,order_id,request_hash,customer_id,coupon_id,coupon_snapshot,
    created_at,expires_at)
    VALUES(p_checkout_key,v_order.id,v_hash,v_actor,(v_quote->>'coupon_id')::uuid,
      CASE WHEN v_code IS NOT NULL THEN v_quote END,now(),now()+interval '24 hours');

  -- Earlier unpaid orders of the same checkout context, and the same shopper,
  -- are superseded. Their invoices are not cancelled at the provider; a late
  -- payment on one of them still settles through the normal payment path.
  WITH closed AS (
    UPDATE private.checkout_sessions s SET superseded_at=now()
    WHERE s.superseded_at IS NULL AND s.checkout_key<>p_checkout_key AND v_token_hash IS NOT NULL
      AND s.customer_id IS NOT DISTINCT FROM v_actor
      AND EXISTS(SELECT 1 FROM public.orders o WHERE o.id=s.order_id
        AND o.payment_session_token_hash IS NOT DISTINCT FROM v_token_hash
        AND o.user_id IS NOT DISTINCT FROM v_actor
        AND o.payment_status NOT IN ('paid','pending_status_update','refunded','partially_refunded'))
    RETURNING s.order_id
  )
  SELECT array_agg(order_id) INTO v_stale_orders FROM closed;
  IF v_stale_orders IS NOT NULL THEN
    UPDATE public.payment_attempts pa SET checkout_state='superseded',claim_expires_at=NULL
      WHERE pa.provider='myfatoorah' AND pa.checkout_state IN ('creating','ready','unknown')
        AND pa.order_id=ANY(v_stale_orders);
  END IF;

  -- Internal notification for the signed-in customer, on first insert only.
  IF v_actor IS NOT NULL THEN
    BEGIN
      INSERT INTO public.notifications(user_id,title,body,type,link)
        VALUES(v_actor,'Order #'||v_order.order_number||' placed',
          'Thank you! We received your order and will contact you shortly.','order',
          '/order-confirmation/'||v_order.id::text);
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
  END IF;
  RETURN private.checkout_order_result('created',v_order);
END
$fn$;
COMMENT ON FUNCTION public.create_checkout_order(uuid,jsonb,jsonb,text,jsonb,text,text) IS
  'Atomic order creation. Returns status created | reused | quote_changed | previous_order_open with integer fils amounts.';

-- ---------------------------------------------------------------------------
-- 5. Order confirmation read (registered owner, admin, or matching guest token)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_checkout_confirmation(p_order_id uuid,p_payment_session_token text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v_order public.orders; v_items jsonb;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id=p_order_id;
  -- Not found and not authorized are indistinguishable on purpose.
  IF NOT FOUND OR NOT (
      public.has_role(auth.uid(),'admin'::public.app_role)
      OR (v_order.user_id IS NOT NULL AND v_order.user_id IS NOT DISTINCT FROM auth.uid())
      OR (v_order.user_id IS NULL AND nullif(p_payment_session_token,'') IS NOT NULL
        AND v_order.payment_session_token_hash IS NOT NULL
        AND v_order.payment_session_token_hash=encode(sha256(convert_to(p_payment_session_token,'UTF8')),'hex'))
    ) THEN
    RETURN NULL;
  END IF;
  -- Only what the confirmation page displays: no address, no tokens.
  SELECT coalesce(jsonb_agg(jsonb_build_object('product_id',product_id,'name',product_name_snapshot,
    'image',product_image_snapshot,'brand',brand_snapshot,'quantity',quantity,
    'unit_price_millis',(unit_price*1000)::bigint,'line_total_millis',(line_total*1000)::bigint) ORDER BY id),'[]')
    INTO v_items FROM public.order_items WHERE order_id=p_order_id;
  RETURN jsonb_build_object('order_id',v_order.id,'order_number',v_order.order_number,
    'payment_status',v_order.payment_status,'order_status',v_order.order_status,
    'payment_method',CASE WHEN v_order.payment_method='cod' THEN 'cod' ELSE 'online' END,
    'payment_online_method',v_order.payment_online_method,'currency',v_order.payment_currency,
    'subtotal_millis',(v_order.subtotal*1000)::bigint,'discount_millis',(v_order.discount_amount*1000)::bigint,
    'total_millis',(v_order.total*1000)::bigint,'coupon_code',v_order.coupon_code,'language',v_order.language,
    'created_at',v_order.created_at,'paid_at',v_order.paid_at,'items',v_items);
END
$fn$;

CREATE OR REPLACE FUNCTION private.checkout_claim_result(p_state text,p_order public.orders,
  p_attempt public.payment_attempts DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v_live boolean:=p_state IN ('created','replay');
BEGIN
  RETURN jsonb_build_object('state',p_state,'order_id',p_order.id,'attempt_id',p_attempt.id,
    'idempotency_key',CASE WHEN v_live THEN p_attempt.idempotency_key END,
    'request_payload',CASE WHEN v_live THEN p_attempt.request_payload END,
    'checkout_generation',CASE WHEN v_live THEN p_attempt.checkout_generation END,
    'checkout_state',p_attempt.checkout_state,
    'invoice_id',CASE WHEN p_state='ready' THEN p_attempt.invoice_id END,
    'payment_id',CASE WHEN p_state='ready' THEN p_attempt.payment_id END,
    'payment_url',CASE WHEN p_state='ready' THEN p_attempt.payment_url END,
    'payment_status',p_order.payment_status,'order_status',p_order.order_status);
END
$fn$;

-- ---------------------------------------------------------------------------
-- 6. Hosted-invoice claim / finish / error (service_role only)
-- ---------------------------------------------------------------------------
-- The Edge Function supplies the exact request body it will transmit. The body
-- is stored verbatim before the first provider call and returned on every
-- replay, so retries send identical JSON under the same Idempotency-Key
-- (MyFatoorah caches a key for 250 minutes). No HTTP happens in this
-- transaction: it always ends before the provider is called.
CREATE OR REPLACE FUNCTION public.checkout_claim_payment(p_order_id uuid,p_requested_method text,p_claim_token uuid,
  p_request_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE
  v_order public.orders; v_session private.checkout_sessions; v_attempt public.payment_attempts;
  v_method text:=nullif(upper(btrim(coalesce(p_requested_method,''))),'');
  v_now timestamptz:=clock_timestamp(); v_generation integer; v_attempt_id uuid;
  v_subtotal numeric; v_count integer; v_bad integer; v_quote jsonb;
BEGIN
  IF p_order_id IS NULL OR p_claim_token IS NULL
    OR (v_method IS NOT NULL AND v_method NOT IN ('KNET','CARD','APPLE_PAY','GOOGLE_PAY')) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_claim';
  END IF;
  -- One hosted multi-method invoice per attempt: the PaymentMethod key is
  -- absent (never null), the link is what comes back, and no customer mobile
  -- is ever sent.
  IF p_request_payload ? 'PaymentMethod'
    OR p_request_payload ? 'Customer' AND (jsonb_typeof(p_request_payload->'Customer') IS DISTINCT FROM 'object'
      OR p_request_payload->'Customer' ? 'Mobile') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_payload';
  END IF;
  PERFORM private.wa_check_keys(p_request_payload,
    ARRAY['Order','NotificationOption','IntegrationUrls','Customer','PaymentExpiry','UserDefinedField']);
  PERFORM private.wa_check_keys(p_request_payload->'Order',ARRAY['Amount','Currency','ExternalIdentifier']);
  IF p_request_payload ? 'Customer' THEN
    PERFORM private.wa_check_keys(p_request_payload->'Customer',ARRAY['Name','Email']);
  END IF;
  IF jsonb_typeof(p_request_payload->'Order') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_request_payload->'IntegrationUrls') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_payload';
  END IF;
  PERFORM private.wa_check_keys(p_request_payload->'IntegrationUrls',ARRAY['Redirection']);
  IF p_request_payload->>'NotificationOption' IS DISTINCT FROM 'LINK'
    OR jsonb_typeof(p_request_payload->'Order'->'Amount') IS DISTINCT FROM 'number'
    OR p_request_payload#>>'{Order,Currency}' IS DISTINCT FROM 'KWD'
    OR p_request_payload#>>'{Order,ExternalIdentifier}' IS DISTINCT FROM p_order_id::text
    OR coalesce(p_request_payload#>>'{IntegrationUrls,Redirection}','') !~ '^https?://[^[:space:]]+$'
    OR p_request_payload ? 'PaymentExpiry' AND (jsonb_typeof(p_request_payload->'PaymentExpiry') IS DISTINCT FROM 'string'
      OR p_request_payload->>'PaymentExpiry' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$')
    OR p_request_payload ? 'UserDefinedField' AND p_request_payload#>>'{UserDefinedField}' IS DISTINCT FROM p_order_id::text
    OR octet_length(p_request_payload::text)>8192 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_payload';
  END IF;
  -- A hold must also stop a link that is already live, not only new orders.
  IF NOT public.ecommerce_ordering_enabled() THEN
    RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='ordering_disabled';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='payment_order_missing'; END IF;
  IF v_order.order_status='cancelled' THEN RETURN private.checkout_claim_result('order_cancelled',v_order); END IF;
  IF v_order.payment_status IN ('paid','refunded','partially_refunded') THEN
    RETURN private.checkout_claim_result('already_paid',v_order);
  END IF;
  -- A payment is being verified: never hand out another way to pay.
  IF v_order.payment_status='pending_status_update' THEN
    RETURN private.checkout_claim_result('verification_pending',v_order);
  END IF;
  SELECT * INTO v_session FROM private.checkout_sessions WHERE order_id=p_order_id;
  IF FOUND AND v_session.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='checkout_superseded';
  END IF;

  -- The charge must equal the stored order total, itself rebuilt from items.
  SELECT count(*),count(*) FILTER (WHERE i.quantity<=0 OR i.unit_price IS NULL OR i.unit_price<0
      OR i.unit_price::text='NaN' OR i.line_total IS NULL OR i.line_total<0 OR i.line_total::text='NaN'
      OR i.line_total IS DISTINCT FROM round(i.quantity::numeric*i.unit_price,3)),coalesce(sum(i.line_total),0)
    INTO v_count,v_bad,v_subtotal FROM public.order_items i WHERE i.order_id=p_order_id;
  IF v_count=0 OR v_bad>0 OR v_subtotal IS DISTINCT FROM v_order.subtotal
    OR v_order.discount_amount IS NULL OR v_order.discount_amount::text='NaN' OR v_order.discount_amount<0
    OR v_order.discount_amount>v_subtotal
    OR v_order.total IS DISTINCT FROM round(v_subtotal-v_order.discount_amount,3)
    OR v_order.payment_currency IS DISTINCT FROM 'KWD'
    OR (p_request_payload#>>'{Order,Amount}')::numeric IS DISTINCT FROM v_order.total THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_amount_mismatch';
  END IF;
  IF v_order.total<=0 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_total_not_positive';
  END IF;

  SELECT * INTO v_attempt FROM public.payment_attempts
    WHERE order_id=p_order_id AND provider='myfatoorah' AND checkout_state IN ('creating','ready','unknown');
  IF FOUND THEN
    -- A managed ready attempt is closed only by a `payment_expired` outcome
    -- bound to its own row, which the payment owner records. Never by the
    -- order's status: that may describe an older invoice of the same order.
    IF v_attempt.checkout_state='ready' THEN
      RETURN private.checkout_claim_result('ready',v_order,v_attempt);
    ELSIF v_attempt.claim_expires_at>v_now THEN
      RETURN private.checkout_claim_result('in_progress',v_order,v_attempt);
    ELSIF v_attempt.request_payload IS NOT NULL AND v_attempt.provider_requested_at IS NOT NULL
      AND v_attempt.provider_requested_at+interval '250 minutes'>v_now THEN
      -- The previous caller died mid-request. Its outcome is unknown, so the
      -- same body goes out again under the same key: the provider answers
      -- with the invoice it already created, or creates it once.
      UPDATE public.payment_attempts SET checkout_state='unknown',status='failed',
        error_message='provider_outcome_unknown',claim_token=p_claim_token,claim_expires_at=v_now+interval '60 seconds'
        WHERE id=v_attempt.id;
      SELECT * INTO v_attempt FROM public.payment_attempts WHERE id=v_attempt.id;
      RETURN private.checkout_claim_result('replay',v_order,v_attempt);
    ELSE
      -- Beyond the provider's guaranteed window a new invoice is not opened
      -- automatically; this order needs reconciliation.
      RETURN private.checkout_claim_result('unresolved',v_order,v_attempt);
    END IF;
  END IF;

  -- Attempts written before this release keep their own link when it is still
  -- the payable one. This function only reads them: the payment owner closes
  -- one when its own invoice is proven expired. Once the order has a managed
  -- attempt, a pre-release row is never used again.
  IF v_order.payment_status IS DISTINCT FROM 'payment_expired' THEN
    SELECT * INTO v_attempt FROM public.payment_attempts
      WHERE order_id=p_order_id AND provider='myfatoorah' AND checkout_state IS NULL AND status='created'
        AND invoice_id IS NOT NULL AND payment_url IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM public.payment_attempts ma WHERE ma.order_id=p_order_id
          AND ma.provider='myfatoorah' AND ma.checkout_state IS NOT NULL)
      ORDER BY created_at DESC LIMIT 1;
    IF FOUND THEN RETURN private.checkout_claim_result('ready',v_order,v_attempt); END IF;
  END IF;

  SELECT max(checkout_generation) INTO v_generation FROM public.payment_attempts
    WHERE order_id=p_order_id AND provider='myfatoorah';
  v_generation:=coalesce(v_generation,0)+1;
  -- A later invoice for the same order needs the coupon to still be valid.
  -- The old order is never repriced in place.
  IF v_generation>1 AND v_session.order_id IS NOT NULL AND v_session.coupon_id IS NOT NULL THEN
    v_quote:=private.checkout_coupon_quote(v_order.coupon_code,v_order.subtotal);
    IF NOT (v_quote->>'ok')::boolean OR (v_quote->>'coupon_id')::uuid IS DISTINCT FROM v_session.coupon_id
      OR (v_quote->>'discount')::numeric IS DISTINCT FROM v_order.discount_amount THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='coupon_no_longer_valid';
    END IF;
  END IF;

  v_attempt_id:=gen_random_uuid();
  INSERT INTO public.payment_attempts(id,order_id,provider,payment_method,amount,currency,idempotency_key,status,
    request_payload,checkout_generation,checkout_state,claim_token,claim_expires_at,provider_requested_at)
    VALUES(v_attempt_id,p_order_id,'myfatoorah',v_method,v_order.total,'KWD','mf:checkout:'||v_attempt_id::text,
      'created',p_request_payload,v_generation,'creating',p_claim_token,v_now+interval '60 seconds',v_now);
  SELECT * INTO v_attempt FROM public.payment_attempts WHERE id=v_attempt_id;
  RETURN private.checkout_claim_result('created',v_order,v_attempt);
END
$fn$;

CREATE OR REPLACE FUNCTION public.checkout_finish_payment(p_attempt_id uuid,p_claim_token uuid,p_result jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_order_id uuid; v_order public.orders; v_attempt public.payment_attempts;
  v_invoice text; v_payment text; v_url text; v_state text;
BEGIN
  IF p_attempt_id IS NULL OR p_claim_token IS NULL OR jsonb_typeof(p_result) IS DISTINCT FROM 'object'
    OR NOT (p_result ?& ARRAY['invoice_id','payment_url']) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_result';
  END IF;
  PERFORM private.wa_check_keys(p_result,ARRAY['invoice_id','payment_id','payment_url','response']);
  v_invoice:=p_result->>'invoice_id';
  v_url:=p_result->>'payment_url';
  IF jsonb_typeof(p_result->'invoice_id') IS DISTINCT FROM 'string' OR length(v_invoice) NOT BETWEEN 1 AND 200
    OR v_invoice<>btrim(v_invoice) OR jsonb_typeof(p_result->'payment_url') IS DISTINCT FROM 'string'
    OR length(v_url) NOT BETWEEN 8 AND 2000 OR v_url !~ '^https?://[^[:space:]]+$'
    OR p_result ? 'payment_id' AND jsonb_typeof(p_result->'payment_id') NOT IN ('string','null') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_result';
  END IF;
  v_payment:=nullif(p_result->>'payment_id','');
  SELECT order_id INTO v_order_id FROM public.payment_attempts WHERE id=p_attempt_id AND provider='myfatoorah';
  IF v_order_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='payment_attempt_missing'; END IF;
  -- Same lock order as every payment writer: order first, then attempt.
  SELECT * INTO v_order FROM public.orders WHERE id=v_order_id FOR UPDATE;
  SELECT * INTO v_attempt FROM public.payment_attempts WHERE id=p_attempt_id FOR UPDATE;
  -- A caller whose lease was taken over may not write its late answer. Nor
  -- may a delayed answer make an attempt payable again that the provider
  -- reported expired, or that failed before anything was created.
  IF v_attempt.claim_token IS DISTINCT FROM p_claim_token
    OR v_attempt.checkout_state IN ('failed_before_create','expired') THEN
    RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='checkout_claim_lost';
  END IF;
  -- Never overwrite the invoice an attempt is already bound to.
  IF v_attempt.invoice_id IS NOT NULL AND v_attempt.invoice_id<>v_invoice THEN
    RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='checkout_invoice_conflict';
  END IF;

  -- The order is read again under its lock: a paid, refunded or cancelled
  -- order is never downgraded, and never gets a payable link back.
  v_state:=CASE
    WHEN v_attempt.checkout_state='superseded' OR EXISTS(SELECT 1 FROM private.checkout_sessions s
      WHERE s.order_id=v_order.id AND s.superseded_at IS NOT NULL) THEN 'checkout_superseded'
    WHEN v_order.order_status='cancelled' THEN 'order_cancelled'
    WHEN v_order.payment_status IN ('paid','refunded','partially_refunded') THEN 'already_paid'
    WHEN v_order.payment_status='pending_status_update' THEN 'verification_pending'
    WHEN NOT public.ecommerce_ordering_enabled() THEN 'ordering_disabled'
    ELSE 'ready' END;
  UPDATE public.payment_attempts SET invoice_id=v_invoice,payment_id=coalesce(v_payment,payment_id),payment_url=v_url,
    response_payload=coalesce(p_result->'response',response_payload),
    provider_expires_at=CASE WHEN request_payload ? 'PaymentExpiry'
      THEN (request_payload->>'PaymentExpiry')::timestamptz END,
    status=CASE WHEN v_state IN ('ready','ordering_disabled') THEN 'created' ELSE status END,
    -- An invoice was created: the earlier refusal of this attempt is history.
    error_message=CASE WHEN v_state IN ('ready','ordering_disabled') THEN NULL ELSE error_message END,
    checkout_state=CASE WHEN v_state IN ('ready','ordering_disabled') THEN 'ready' ELSE 'superseded' END,
    claim_expires_at=NULL
    WHERE id=v_attempt.id;
  IF v_state='ready' THEN
    UPDATE public.orders SET payment_provider='myfatoorah',payment_status='pending_payment',
      payment_amount=v_attempt.amount,payment_currency='KWD',myfatoorah_invoice_id=v_invoice,
      myfatoorah_payment_id=v_payment,myfatoorah_payment_url=v_url
      WHERE id=v_order.id AND payment_status NOT IN ('paid','refunded','partially_refunded','pending_status_update');
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id=v_order_id;
  RETURN jsonb_build_object('state',v_state,'order_id',v_order.id,'attempt_id',v_attempt.id,'invoice_id',v_invoice,
    'payment_id',v_payment,'payment_url',CASE WHEN v_state='ready' THEN v_url END,
    'payment_status',v_order.payment_status,'order_status',v_order.order_status);
END
$fn$;

CREATE OR REPLACE FUNCTION public.checkout_record_payment_error(p_attempt_id uuid,p_claim_token uuid,p_error_class text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_order_id uuid; v_attempt public.payment_attempts; v_state text;
BEGIN
  IF p_error_class IS NULL OR p_error_class NOT IN ('rejected_before_create','outcome_unknown','payload_invalid') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_error_class';
  END IF;
  SELECT order_id INTO v_order_id FROM public.payment_attempts WHERE id=p_attempt_id AND provider='myfatoorah';
  IF v_order_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='payment_attempt_missing'; END IF;
  PERFORM 1 FROM public.orders WHERE id=v_order_id FOR UPDATE;
  SELECT * INTO v_attempt FROM public.payment_attempts WHERE id=p_attempt_id FOR UPDATE;
  IF v_attempt.claim_token IS DISTINCT FROM p_claim_token OR v_attempt.checkout_state NOT IN ('creating','unknown') THEN
    RETURN jsonb_build_object('state','unchanged','attempt_id',p_attempt_id,'checkout_state',v_attempt.checkout_state);
  END IF;
  IF p_error_class='outcome_unknown' THEN
    -- The provider may have created an invoice. The attempt stays open with
    -- its key and body so the next claim replays it instead of opening another.
    v_state:='unknown';
    UPDATE public.payment_attempts SET checkout_state='unknown',status='failed',
      error_message='provider_outcome_unknown',claim_expires_at=NULL WHERE id=v_attempt.id;
  ELSE
    -- The provider refused the request before creating anything, so the order
    -- is free to start a new generation.
    v_state:='failed_before_create';
    UPDATE public.payment_attempts SET checkout_state='failed_before_create',status='failed',
      error_message=p_error_class,claim_token=NULL,claim_expires_at=NULL WHERE id=v_attempt.id;
  END IF;
  RETURN jsonb_build_object('state',v_state,'attempt_id',p_attempt_id);
END
$fn$;

-- ---------------------------------------------------------------------------
-- 7. Deferred coupon settlement
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.checkout_record_paid_coupon(p_order_id uuid,p_outcome_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_session private.checkout_sessions;
BEGIN
  -- Only orders created through the atomic checkout are deferred. Historical
  -- and direct-insert orders already counted at creation and are left alone.
  SELECT * INTO v_session FROM private.checkout_sessions WHERE order_id=p_order_id AND coupon_id IS NOT NULL;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO private.checkout_coupon_redemptions(order_id,coupon_id,outcome_id,state,discount_amount)
    SELECT p_order_id,v_session.coupon_id,p_outcome_id,'awaiting_evidence',coalesce(o.discount_amount,0)
    FROM public.orders o WHERE o.id=p_order_id
    ON CONFLICT(order_id) DO NOTHING;
END
$fn$;

CREATE OR REPLACE FUNCTION private.checkout_consume_verified_coupon(p_evidence_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_redemption private.checkout_coupon_redemptions; v_coupon public.coupons;
  v_state text; v_reason text; v_over_limit boolean:=false;
BEGIN
  -- Fixed lock order: the redemption row, then the coupon table's row-exclusive
  -- lock, then the coupon row.
  SELECT r.* INTO v_redemption FROM private.checkout_coupon_redemptions r
    WHERE r.outcome_id=(SELECT e.outcome_id FROM private.wa_payment_evidence e WHERE e.id=p_evidence_id)
    FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE private.checkout_coupon_redemptions SET evidence_id=p_evidence_id
    WHERE order_id=v_redemption.order_id AND evidence_id IS DISTINCT FROM p_evidence_id;
  -- Re-running evidence for an already settled order never counts twice.
  IF v_redemption.state<>'awaiting_evidence' THEN RETURN; END IF;
  -- The same order as every other coupon writer: the table's row-exclusive
  -- lock comes before the row lock. A legacy reader that holds the table in
  -- SHARE mode (an order without a session row) then either finishes first or
  -- waits for this transaction, so the two can never wait on each other.
  -- Concurrent consumers and the share lock of a session order are unaffected.
  LOCK TABLE public.coupons IN ROW EXCLUSIVE MODE;
  SELECT * INTO v_coupon FROM public.coupons WHERE id=v_redemption.coupon_id FOR UPDATE;
  IF NOT FOUND THEN
    v_state:='review'; v_reason:='coupon_missing';
  ELSE
    -- Counted exactly once, even when a concurrent settlement filled the limit
    -- while this order was being paid: the charge stands and the race is recorded.
    UPDATE public.coupons SET used_count=used_count+1,updated_at=now() WHERE id=v_coupon.id;
    IF v_coupon.max_uses IS NOT NULL AND v_coupon.used_count>=v_coupon.max_uses THEN
      v_state:='review'; v_reason:='max_uses_race'; v_over_limit:=true;
    ELSE
      v_state:='consumed'; v_reason:=NULL;
    END IF;
  END IF;
  UPDATE private.checkout_coupon_redemptions SET evidence_id=p_evidence_id,state=v_state,reason=v_reason,
    over_limit=v_over_limit,consumed_at=clock_timestamp() WHERE order_id=v_redemption.order_id;
END
$fn$;

-- Same contract and the same six result keys. Three changes: the hook that
-- opens one coupon redemption for a paid atomic-checkout order; an expired
-- invoice closes its own attempt row; and an unpaid outcome for an attempt that
-- is no longer the order's open one leaves the order as it is.
CREATE OR REPLACE FUNCTION public.wa_record_provider_payment_outcome(p_order_id uuid,p_attempt_id uuid,
  p_provider_status jsonb,p_source text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE ordered public.orders; attempt public.payment_attempts;
  outcome private.wa_payment_outcomes; mapped text; changed boolean;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM private.integration_payment_release WHERE singleton AND retention_ready) THEN
    RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='shared_payment_activation_required';
  END IF;
  PERFORM private.wa_require_retention();
  mapped:=private.integration_payment_status(p_provider_status,p_source);
  PERFORM private.integration_payment_details(p_provider_status->'details');
  IF p_source='admin_verification' THEN
    IF p_provider_status->>'actor_id' !~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='verified_admin_actor_required';
    END IF;
    PERFORM private.wa_require_admin((p_provider_status->>'actor_id')::uuid);
  END IF;
  PERFORM 1 FROM public.whatsapp_settings WHERE singleton FOR SHARE;
  PERFORM 1 FROM public.integrations WHERE provider='shipa' FOR SHARE;
  SELECT * INTO ordered FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='payment_order_missing'; END IF;
  attempt:=private.integration_bind_invoice(p_order_id,p_attempt_id,p_provider_status,p_source);
  -- Expiry is proven for this invoice, so it closes this attempt row alone:
  -- a managed one in any open state, or a row written before this release.
  -- `attempt` is not read again; what follows uses only its id and invoice_id.
  IF mapped='payment_expired' THEN
    UPDATE public.payment_attempts SET checkout_state='expired',claim_expires_at=NULL
      WHERE id=attempt.id AND (checkout_state IN ('creating','ready','unknown') OR checkout_state IS NULL);
  END IF;
  SELECT * INTO outcome FROM private.wa_payment_outcomes WHERE order_id=p_order_id;
  IF mapped='paid' AND outcome.id IS NULL THEN
    outcome:=private.integration_record_first_success(ordered,attempt,p_provider_status,p_source);
  END IF;
  IF mapped='paid' THEN PERFORM private.checkout_record_paid_coupon(p_order_id,outcome.id); END IF;
  -- An unpaid outcome for an attempt that is no longer the order's open one
  -- (an older invoice reported late) says nothing about the invoice that is
  -- payable now: the order keeps its status and its invoice. A paid outcome
  -- always applies, so a late real payment settles.
  IF mapped<>'paid' AND EXISTS(SELECT 1 FROM public.payment_attempts oa
    WHERE oa.order_id=p_order_id AND oa.provider='myfatoorah' AND oa.id<>attempt.id
      AND oa.checkout_state IN ('creating','ready','unknown')) THEN
    changed:=false;
  ELSE
    changed:=private.integration_order_payment_update(ordered,attempt,p_provider_status,mapped);
  END IF;
  IF mapped='paid' AND outcome.id IS NOT NULL THEN
    PERFORM private.integration_schedule_verification(outcome);
  END IF;
  SELECT * INTO ordered FROM public.orders WHERE id=p_order_id;
  RETURN jsonb_build_object('outcome_id',outcome.id,'owner_snapshot',outcome.input_snapshot,'changed',changed,
    'payment_status',ordered.payment_status,'order_status',ordered.order_status,
    'verification_pending',outcome.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM private.wa_payment_evidence WHERE outcome_id=outcome.id));
END
$fn$;

-- Same contract and the same three result keys. The coupon is consumed before
-- the Shipa receipt is recorded, so the integrity snapshot taken there already
-- sees this order's own use of the coupon.
CREATE OR REPLACE FUNCTION public.wa_apply_verified_payment(p_order_id uuid,p_attempt_id uuid,p_verified_result jsonb,p_source text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE ordered public.orders; attempt public.payment_attempts; outcome private.wa_payment_outcomes;
  pending private.wa_pending_payment_verifications; evidence private.wa_payment_evidence;
  event public.whatsapp_notification_events; status jsonb;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM private.integration_payment_release WHERE singleton AND retention_ready) THEN
    RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='shared_payment_activation_required';
  END IF;
  status:=private.integration_verified_status(p_verified_result,p_source);
  PERFORM 1 FROM public.whatsapp_settings WHERE singleton FOR SHARE;
  PERFORM 1 FROM public.integrations WHERE provider='shipa' FOR SHARE;
  SELECT * INTO ordered FROM public.orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='payment_order_missing'; END IF;
  attempt:=private.integration_bind_invoice(p_order_id,p_attempt_id,status,'verified_callback');
  SELECT * INTO outcome FROM private.wa_payment_outcomes WHERE order_id=p_order_id FOR UPDATE;
  IF outcome.id IS NULL OR ordered.total IS DISTINCT FROM attempt.amount
    OR (outcome.input_snapshot#>>'{facts,stored_order_total}')::numeric IS DISTINCT FROM attempt.amount THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='verified_order_amount_mismatch';
  END IF;
  SELECT * INTO pending FROM private.wa_pending_payment_verifications WHERE id=(p_verified_result->>'pending_id')::uuid FOR UPDATE;
  IF NOT FOUND OR pending.order_id IS DISTINCT FROM p_order_id OR pending.attempt_id IS DISTINCT FROM p_attempt_id
    OR pending.outcome_id IS DISTINCT FROM outcome.id OR pending.invoice_id IS DISTINCT FROM status->>'invoice_id'
    OR pending.transaction_payment_id IS DISTINCT FROM status->>'transaction_payment_id'
    OR pending.lease_token IS DISTINCT FROM (p_verified_result->>'lease_token')::uuid
    OR pending.attempt_count<1 OR pending.state NOT IN ('unresolved','resolved') THEN
    RAISE EXCEPTION USING ERRCODE='40001',MESSAGE='verification_lease_conflict';
  END IF;
  evidence:=private.integration_verified_evidence(outcome,attempt,status,p_source);
  event:=private.integration_verified_event(outcome,evidence,ordered,pending);
  PERFORM private.checkout_consume_verified_coupon(evidence.id);
  PERFORM private.integration_verified_shipa_receipt(outcome,evidence,ordered,pending);
  UPDATE private.wa_pending_payment_verifications SET state='resolved',safe_reason=NULL WHERE id=pending.id;
  RETURN jsonb_build_object('evidence_id',evidence.id,'event_id',event.id,
    'expansion_state',CASE WHEN outcome.owner='legacy' THEN 'legacy_owned' ELSE event.expansion_state END);
END
$fn$;

-- Atomic-checkout orders pin the coupon identity when the quote is approved.
-- For them the limit is judged from the order's own redemption record, with a
-- share lock on that one coupon row only (no table lock), so a later use of
-- the last valid slot cannot turn a paid order's shipment into a review.
-- Orders without a session row keep the previous behavior unchanged.
CREATE OR REPLACE FUNCTION private.shipa_coupon_snapshot(p_order public.orders)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_coupon public.coupons; v_coupon_facts jsonb:='null'::jsonb; v_discount numeric:=0; v_coupon_eligible boolean:=false; v_reasons text[]:='{}';
  v_session private.checkout_sessions; v_redemption private.checkout_coupon_redemptions; v_limit_ok boolean;
  v_approved jsonb; v_type text; v_value numeric; v_minimum numeric; v_max_uses integer; v_used_count integer;
  v_active boolean; v_expires_at timestamptz; v_code text;
BEGIN
  IF nullif(btrim(p_order.coupon_code),'') IS NOT NULL THEN
    SELECT * INTO v_session FROM private.checkout_sessions WHERE order_id=p_order.id AND coupon_id IS NOT NULL;
    IF FOUND THEN
      SELECT * INTO v_redemption FROM private.checkout_coupon_redemptions WHERE order_id=p_order.id;
      SELECT * INTO v_coupon FROM public.coupons WHERE id=v_session.coupon_id FOR SHARE;
      v_limit_ok:=v_redemption.order_id IS NULL OR v_redemption.state='awaiting_evidence';
      IF FOUND THEN
        v_type:=v_coupon.discount_type::text; v_value:=v_coupon.discount_value; v_minimum:=v_coupon.min_order_amount;
        v_max_uses:=v_coupon.max_uses; v_used_count:=v_coupon.used_count; v_active:=v_coupon.is_active;
        v_expires_at:=v_coupon.expires_at; v_code:=v_coupon.code;
        IF v_limit_ok THEN v_limit_ok:=v_coupon.max_uses IS NULL OR v_coupon.used_count<v_coupon.max_uses; END IF;
      ELSE
        -- Deleted after approval: the approved definition keeps its identity.
        v_approved:=coalesce(v_session.coupon_snapshot,'{}'::jsonb);
        v_type:=v_approved->>'discount_type'; v_value:=(v_approved->>'discount_value')::numeric;
        v_minimum:=coalesce((v_approved->>'min_order_amount')::numeric,0);
        v_max_uses:=(v_approved->>'max_uses')::integer; v_used_count:=NULL;
        v_active:=coalesce((v_approved->>'active')::boolean,false);
        v_expires_at:=(v_approved->>'expires_at')::timestamptz; v_code:=v_approved->>'code';
      END IF;
      IF v_redemption.state='consumed' THEN v_limit_ok:=NOT v_redemption.over_limit;
      ELSIF v_redemption.state='review' THEN v_limit_ok:=false; END IF;
      v_coupon_eligible:=v_active AND (v_expires_at IS NULL OR v_expires_at>=clock_timestamp())
        AND v_limit_ok AND p_order.subtotal>=v_minimum;
      v_coupon_facts:=jsonb_build_object('id',v_session.coupon_id,'code',v_code,'type',v_type,
        'value',v_value,'minimum',v_minimum,'max_uses',v_max_uses,
        'used_count',v_used_count,'expires_at',v_expires_at,'active',v_active,
        'eligible_now',v_coupon_eligible,'redemption_state',v_redemption.state,'over_limit',v_redemption.over_limit);
      v_discount:=CASE WHEN v_type='percent' THEN round(p_order.subtotal*v_value/100,3)
        ELSE least(p_order.subtotal,coalesce(v_value,0)) END;
    ELSE
      -- Historical and direct-insert orders: unchanged behavior.
      -- Row locks cannot fence insertion of a previously missing code. This
      -- short transaction lock also covers that phantom during enqueue/begin.
      LOCK TABLE public.coupons IN SHARE MODE;
      SELECT * INTO v_coupon FROM public.coupons WHERE code=upper(btrim(p_order.coupon_code)) FOR SHARE;
      IF FOUND THEN
        v_coupon_eligible:=v_coupon.is_active AND (v_coupon.expires_at IS NULL OR v_coupon.expires_at>=clock_timestamp())
          AND (v_coupon.max_uses IS NULL OR v_coupon.used_count<v_coupon.max_uses)
          AND p_order.subtotal>=v_coupon.min_order_amount;
        v_coupon_facts:=jsonb_build_object('id',v_coupon.id,'code',v_coupon.code,'type',v_coupon.discount_type,
          'value',v_coupon.discount_value,'minimum',v_coupon.min_order_amount,'max_uses',v_coupon.max_uses,
          'used_count',v_coupon.used_count,'expires_at',v_coupon.expires_at,'active',v_coupon.is_active,
          'eligible_now',v_coupon_eligible);
        v_discount:=CASE WHEN v_coupon.discount_type='percent' THEN round(p_order.subtotal*v_coupon.discount_value/100,3)
          ELSE least(p_order.subtotal,v_coupon.discount_value) END;
      END IF;
    END IF;
    IF NOT v_coupon_eligible THEN v_reasons:=array_append(v_reasons,'coupon_requires_review'); END IF;
  END IF;
  RETURN jsonb_build_object('facts',v_coupon_facts,'discount',v_discount,'reasons',to_jsonb(v_reasons));
END
$fn$;

-- ---------------------------------------------------------------------------
-- 8. Legacy lockdown (inert until the owner runs it, after the RPC storefront
--    is deployed). Idempotent; service_role only; the actor must be an admin.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.checkout_activate_legacy_lockdown(p_actor_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,private,pg_temp SET lock_timeout='5s' AS $fn$
DECLARE v_policy record; v_dropped integer:=0; v_created integer:=0; v_counter_open boolean;
BEGIN
  -- The endpoint must authenticate this actor; a supplied UUID is not identity.
  PERFORM private.wa_require_admin(p_actor_id);
  PERFORM pg_advisory_xact_lock(20261222,2);
  -- Each role's effective privilege already includes anything granted to PUBLIC.
  v_counter_open:=pg_catalog.has_function_privilege('anon','public.increment_coupon_usage(text)','EXECUTE')
    OR pg_catalog.has_function_privilege('authenticated','public.increment_coupon_usage(text)','EXECUTE')
    OR pg_catalog.has_function_privilege('service_role','public.increment_coupon_usage(text)','EXECUTE');

  -- Owner and admin reads exist before the public guest window is removed.
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.orders'::regclass AND polname='Users can view own orders') THEN
    CREATE POLICY "Users can view own orders" ON public.orders FOR SELECT
      USING ((user_id IS NOT NULL AND user_id = auth.uid()) OR public.has_role(auth.uid(),'admin'::public.app_role));
    v_created:=v_created+1;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.order_items'::regclass AND polname='Users can view own order items') THEN
    CREATE POLICY "Users can view own order items" ON public.order_items FOR SELECT
      USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id
        AND ((o.user_id IS NOT NULL AND o.user_id = auth.uid()) OR public.has_role(auth.uid(),'admin'::public.app_role))));
    v_created:=v_created+1;
  END IF;
  SELECT * INTO v_policy FROM pg_catalog.pg_policy
    WHERE polrelid='public.orders'::regclass AND polname='Users can view own or recent guest orders';
  IF FOUND THEN
    IF v_policy.polcmd IS DISTINCT FROM 'r'
      OR pg_catalog.pg_get_expr(v_policy.polqual,v_policy.polrelid) !~ 'created_at' THEN
      RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='checkout_lockdown_definition_mismatch';
    END IF;
    DROP POLICY "Users can view own or recent guest orders" ON public.orders; v_dropped:=v_dropped+1;
  END IF;
  SELECT * INTO v_policy FROM pg_catalog.pg_policy
    WHERE polrelid='public.order_items'::regclass AND polname='Users can view own or recent guest order items';
  IF FOUND THEN
    IF v_policy.polcmd IS DISTINCT FROM 'r'
      OR pg_catalog.pg_get_expr(v_policy.polqual,v_policy.polrelid) !~ 'created_at' THEN
      RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='checkout_lockdown_definition_mismatch';
    END IF;
    DROP POLICY "Users can view own or recent guest order items" ON public.order_items; v_dropped:=v_dropped+1;
  END IF;

  -- Direct INSERT by the storefront is replaced by an admin-only path, so
  -- support can still key in an order.
  SELECT * INTO v_policy FROM pg_catalog.pg_policy
    WHERE polrelid='public.orders'::regclass AND polname='Create orders while ordering is open';
  IF FOUND THEN
    IF v_policy.polcmd IS DISTINCT FROM 'a'
      OR pg_catalog.pg_get_expr(v_policy.polwithcheck,v_policy.polrelid) !~ 'ecommerce_ordering_enabled\(\)' THEN
      RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='checkout_lockdown_definition_mismatch';
    END IF;
    DROP POLICY "Create orders while ordering is open" ON public.orders; v_dropped:=v_dropped+1;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.orders'::regclass AND polname='Admins can create orders') THEN
    CREATE POLICY "Admins can create orders" ON public.orders FOR INSERT TO authenticated
      WITH CHECK (public.has_role(auth.uid(),'admin'::public.app_role));
    v_created:=v_created+1;
  END IF;
  SELECT * INTO v_policy FROM pg_catalog.pg_policy
    WHERE polrelid='public.order_items'::regclass AND polname='Insert order items for own/recent orders';
  IF FOUND THEN
    IF v_policy.polcmd IS DISTINCT FROM 'a'
      OR pg_catalog.pg_get_expr(v_policy.polwithcheck,v_policy.polrelid) !~ 'o\.user_id = auth\.uid\(\)' THEN
      RAISE EXCEPTION USING ERRCODE='55000',MESSAGE='checkout_lockdown_definition_mismatch';
    END IF;
    DROP POLICY "Insert order items for own/recent orders" ON public.order_items; v_dropped:=v_dropped+1;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='public.order_items'::regclass AND polname='Admins can create order items') THEN
    CREATE POLICY "Admins can create order items" ON public.order_items FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id
        AND public.has_role(auth.uid(),'admin'::public.app_role)));
    v_created:=v_created+1;
  END IF;

  -- The client-driven counter is closed for every role. Coupon usage is
  -- counted by the verified-payment path only.
  REVOKE ALL ON FUNCTION public.increment_coupon_usage(text) FROM PUBLIC,anon,authenticated,service_role;

  RETURN jsonb_build_object('checkout_lockdown_ready',true,'changed',v_dropped+v_created>0 OR v_counter_open,
    'policies_dropped',v_dropped,'policies_created',v_created,
    -- True only when no client role can call it: the same three roles as above.
    'increment_coupon_usage_revoked',NOT (pg_catalog.has_function_privilege('anon','public.increment_coupon_usage(text)','EXECUTE')
      OR pg_catalog.has_function_privilege('authenticated','public.increment_coupon_usage(text)','EXECUTE')
      OR pg_catalog.has_function_privilege('service_role','public.increment_coupon_usage(text)','EXECUTE')));
END
$fn$;

-- ---------------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.create_checkout_order(uuid,jsonb,jsonb,text,jsonb,text,text),
  public.get_checkout_confirmation(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_checkout_order(uuid,jsonb,jsonb,text,jsonb,text,text),
  public.get_checkout_confirmation(uuid,text) TO anon,authenticated;

REVOKE ALL ON FUNCTION public.checkout_claim_payment(uuid,text,uuid,jsonb),
  public.checkout_finish_payment(uuid,uuid,jsonb),public.checkout_record_payment_error(uuid,uuid,text),
  public.checkout_activate_legacy_lockdown(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_claim_payment(uuid,text,uuid,jsonb),
  public.checkout_finish_payment(uuid,uuid,jsonb),public.checkout_record_payment_error(uuid,uuid,text),
  public.checkout_activate_legacy_lockdown(uuid) TO service_role;

REVOKE ALL ON FUNCTION private.checkout_price_items(jsonb),private.checkout_coupon_quote(text,numeric),
  private.checkout_order_result(text,public.orders,text),private.checkout_quote_delta(jsonb,numeric,numeric,text),
  private.checkout_claim_result(text,public.orders,public.payment_attempts),
  private.checkout_close_open_attempts(uuid),private.checkout_record_paid_coupon(uuid,uuid),
  private.checkout_consume_verified_coupon(uuid),private.shipa_coupon_snapshot(public.orders)
  FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
