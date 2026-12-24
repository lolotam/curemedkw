-- 003 shipping fee modes: the store's delivery policy, the frozen
-- delivery quote on an order, and the checks that bind the two together.
--
-- Additive and zero-downtime. It adds three columns to public.orders, one
-- key in public.site_settings, a private geography table and the functions
-- that read them. It changes no gate that is in force today: the store
-- hold, the checkout hold, the payment hold and the carrier settings are
-- exactly as they were. The default policy is free Next Day delivery, so a
-- store that never touches the setting behaves as it did before.
--
-- Money rules (KWD, three decimals, integer fils on the wire):
--   product net  = subtotal - coupon discount      (the coupon never applies
--                                                   to the delivery)
--   threshold    = freeThresholdKwd x 1000
--   free         = free_all, or free_above_threshold with a positive
--                   threshold and product net >= threshold (inclusive)
--   fee          = 0 when free, else 1250 for Next Day, 1500 for Same Day
--   payable      = product net + fee
-- No tax, no cash on delivery, no weight charge and no distant-area
-- surcharge exists.
BEGIN;
-- Bounded: an interrupted apply never holds the migration lock forever.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(20261223,1);

-- ---------------------------------------------------------------------------
-- 1. The frozen delivery quote on an order
-- ---------------------------------------------------------------------------
-- delivery_fee              the delivery fee that was charged, in KWD
-- delivery_speed            next_day or same_day
-- shipping_policy_snapshot  the policy, the area, the far flag and the
--                           instant the order was authorized at
--
-- Historical orders keep a null speed, a null snapshot and a zero fee: they
-- were created before delivery was priced, they are never repriced and they
-- are never given an invented speed.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivery_fee numeric(10,3) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_speed text,
  ADD COLUMN IF NOT EXISTS shipping_policy_snapshot jsonb;

-- On re-apply the three columns have to be exactly the ones this migration
-- defines: another type, default or nullability means an incompatible
-- history, and the apply aborts instead of guessing.
DO $do$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid='public.orders'::regclass
      AND a.attname='delivery_fee' AND NOT a.attisdropped
      AND format_type(a.atttypid,a.atttypmod)='numeric(10,3)'
      AND a.attnotnull
      AND pg_get_expr(d.adbin,d.adrelid)='0'
  ) THEN
    RAISE EXCEPTION 'shipping_fee_modes: incompatible existing column delivery_fee (expected numeric(10,3) NOT NULL DEFAULT 0)';
  END IF;
  -- The two optional columns must carry no default either: a column with a
  -- default of its own writes a value this migration never defined.
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid='public.orders'::regclass
      AND a.attname='delivery_speed' AND NOT a.attisdropped
      AND format_type(a.atttypid,a.atttypmod)='text'
      AND NOT a.attnotnull
      AND NOT a.atthasdef
  ) THEN
    RAISE EXCEPTION 'shipping_fee_modes: incompatible existing column delivery_speed (expected nullable text without default)';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    WHERE a.attrelid='public.orders'::regclass
      AND a.attname='shipping_policy_snapshot' AND NOT a.attisdropped
      AND format_type(a.atttypid,a.atttypmod)='jsonb'
      AND NOT a.attnotnull
      AND NOT a.atthasdef
  ) THEN
    RAISE EXCEPTION 'shipping_fee_modes: incompatible existing column shipping_policy_snapshot (expected nullable jsonb without default)';
  END IF;
END
$do$;

-- Two shapes and nothing else. The constraint is NOT VALID so a scan of the
-- history is not needed here; it is enforced on every new write. A v2 shape
-- is also refused when its policy object is incomplete, any field has the
-- wrong JSON type, its area is blank or its accepted instant is not a real
-- UTC ISO-8601 second, so a half-written snapshot never even reaches the
-- frozen-order validator.
--
-- Every check is an inline expression, on purpose: a CHECK runs with the
-- inserting role's privileges, so a helper function here would need EXECUTE
-- for client roles — and no client role may hold EXECUTE on a private
-- function. A jsonb object cannot carry a duplicate key, so key-set presence
-- (?&) plus the empty difference (-) pins each object to exactly its five
-- keys.
--
-- The one canonical expression is held in `v_check_expr`, so the constraint
-- this migration adds and the reference it is verified against can never
-- drift apart.
DO $do$
DECLARE
  v_check_expr text := $chk$      (
        delivery_fee IS NOT NULL
        AND delivery_fee = 0
        AND delivery_speed IS NULL
        AND shipping_policy_snapshot IS NULL
        AND (subtotal IS NULL OR subtotal::text NOT IN ('NaN','Infinity','-Infinity'))
        AND (discount_amount IS NULL OR discount_amount::text NOT IN ('NaN','Infinity','-Infinity'))
        AND (total IS NULL OR total::text NOT IN ('NaN','Infinity','-Infinity'))
      )
      OR
      (
        delivery_fee IS NOT NULL
        AND delivery_fee IN (0,1.250,1.500)
        AND delivery_speed IS NOT NULL
        AND delivery_speed IN ('next_day','same_day')
        AND shipping_policy_snapshot IS NOT NULL
        AND jsonb_typeof(shipping_policy_snapshot) = 'object'
        AND shipping_policy_snapshot ?& ARRAY['version','policy','area','far','acceptedAt']
        AND shipping_policy_snapshot-ARRAY['version','policy','area','far','acceptedAt']='{}'::jsonb
        AND jsonb_typeof(shipping_policy_snapshot->'version') = 'number'
        AND (shipping_policy_snapshot->>'version') = '1'
        AND jsonb_typeof(shipping_policy_snapshot->'policy') = 'object'
        AND shipping_policy_snapshot->'policy' ?& ARRAY['mode','freeThresholdKwd','sameDayEnabled','sameDayCutoffTime','sameDayDays']
        -- Parenthesized on purpose: `-> 'k' - ARRAY[...]` would otherwise let
        -- the delete bind before the arrow reads the key.
        AND (shipping_policy_snapshot->'policy')-ARRAY['mode','freeThresholdKwd','sameDayEnabled','sameDayCutoffTime','sameDayDays']='{}'::jsonb
        AND jsonb_typeof(shipping_policy_snapshot->'policy'->'mode') = 'string'
        AND shipping_policy_snapshot->'policy'->>'mode' IN ('free_all','paid','free_above_threshold')
        -- CASE on purpose: PostgreSQL does not promise the order in which
        -- ANDed terms of a CHECK are evaluated, so the ::numeric casts below
        -- must never run on a value that is not a JSON number (that would
        -- raise 22P02 instead of failing the check as 23514). The bounds are
        -- the ones private.shipping_policy_canonical enforces, exactly:
        -- every mode keeps a threshold of 0..9999999.999 in multiples of
        -- 0.001, and only free_above_threshold requires one above zero, so
        -- an admin who switches modes never strands the stored value.
        AND (CASE WHEN jsonb_typeof(shipping_policy_snapshot->'policy'->'freeThresholdKwd') = 'number'
          THEN (shipping_policy_snapshot->'policy'->>'freeThresholdKwd')::numeric >= 0
           AND (shipping_policy_snapshot->'policy'->>'freeThresholdKwd')::numeric <= 9999999.999
           AND (shipping_policy_snapshot->'policy'->>'freeThresholdKwd')::numeric
             = round((shipping_policy_snapshot->'policy'->>'freeThresholdKwd')::numeric,3)
           AND (shipping_policy_snapshot->'policy'->>'mode' <> 'free_above_threshold'
             OR (shipping_policy_snapshot->'policy'->>'freeThresholdKwd')::numeric > 0)
          ELSE false END)
        AND jsonb_typeof(shipping_policy_snapshot->'policy'->'sameDayEnabled') = 'boolean'
        AND jsonb_typeof(shipping_policy_snapshot->'policy'->'sameDayCutoffTime') = 'string'
        AND shipping_policy_snapshot->'policy'->>'sameDayCutoffTime' ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'
        AND jsonb_typeof(shipping_policy_snapshot->'policy'->'sameDayDays') = 'array'
        -- The days: the exact text form jsonb prints arrays in, and one regex
        -- that is a bijection with the sorted subsets of 0..6 — each digit
        -- appears at most once, in strictly ascending order, and each is
        -- followed only by the end of the array or by a strictly larger
        -- digit. Unsorted [6,0] and [0,2,1], a repeated [1,1] and a
        -- multi-digit [12] are all refused, while every one of the 128
        -- sorted subsets — [] included — passes.
        AND (shipping_policy_snapshot->'policy'->'sameDayDays')::text
          ~ '^\[(0(?:(?=\])|, (?=[1-6])))?(1(?:(?=\])|, (?=[2-6])))?(2(?:(?=\])|, (?=[3-6])))?(3(?:(?=\])|, (?=[4-6])))?(4(?:(?=\])|, (?=[5-6])))?(5(?:(?=\])|, (?=6)))?(6(?=\]))?\]$'
        AND jsonb_typeof(shipping_policy_snapshot->'area') = 'string'
        AND length(btrim(shipping_policy_snapshot->>'area'))>0
        AND jsonb_typeof(shipping_policy_snapshot->'far') = 'boolean'
        -- CASE on purpose, the same AND-order hazard as above: the ::int
        -- casts below may only run once acceptedAt is a string of the exact
        -- digit shape, because on any other value substring lands outside
        -- the digits and ''::int raises 22P02 instead of failing the check.
        AND (CASE WHEN jsonb_typeof(shipping_policy_snapshot->'acceptedAt') = 'string'
           AND (shipping_policy_snapshot->>'acceptedAt') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$'
          THEN
           -- A real instant, not just digits in the shape of one: the month runs
           -- 1..12, the day exists in that month (leap years included) and the
           -- clock is a 0..23 / 0..59 / 0..59 one. 2026-02-31T10:00:00Z and
           -- 2026-13-01T00:00:00Z are refused here, at the insert.
           substring(shipping_policy_snapshot->>'acceptedAt',1,4)::int >= 1
           AND substring(shipping_policy_snapshot->>'acceptedAt',6,2)::int BETWEEN 1 AND 12
           AND substring(shipping_policy_snapshot->>'acceptedAt',9,2)::int BETWEEN 1 AND
             CASE substring(shipping_policy_snapshot->>'acceptedAt',6,2)::int
               WHEN 2 THEN CASE WHEN substring(shipping_policy_snapshot->>'acceptedAt',1,4)::int % 4 = 0
                                AND (substring(shipping_policy_snapshot->>'acceptedAt',1,4)::int % 100 <> 0
                                  OR substring(shipping_policy_snapshot->>'acceptedAt',1,4)::int % 400 = 0)
                           THEN 29 ELSE 28 END
               WHEN 4 THEN 30 WHEN 6 THEN 30 WHEN 9 THEN 30 WHEN 11 THEN 30
               ELSE 31 END
           AND substring(shipping_policy_snapshot->>'acceptedAt',12,2)::int BETWEEN 0 AND 23
           AND substring(shipping_policy_snapshot->>'acceptedAt',15,2)::int BETWEEN 0 AND 59
           AND substring(shipping_policy_snapshot->>'acceptedAt',18,2)::int BETWEEN 0 AND 59
          ELSE false END)
        AND subtotal IS NOT NULL
        AND subtotal::text NOT IN ('NaN','Infinity','-Infinity')
        AND subtotal >= 0
        AND discount_amount IS NOT NULL
        AND discount_amount::text NOT IN ('NaN','Infinity','-Infinity')
        AND total IS NOT NULL
        AND total::text NOT IN ('NaN','Infinity','-Infinity')
        AND discount_amount >= 0
        AND discount_amount <= subtotal
        AND total = round(subtotal - discount_amount + delivery_fee,3)
        AND total > 0
      )$chk$;
  v_ref_table text; v_expected_def text; v_existing_def text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conname='orders_shipping_shape_check' AND conrelid='public.orders'::regclass) THEN
    EXECUTE format('ALTER TABLE public.orders ADD CONSTRAINT orders_shipping_shape_check CHECK (%s) NOT VALID', v_check_expr);
  END IF;
  -- A constraint left over from an earlier shape of this file is refused:
  -- the tightened one is the only compatible definition. PostgreSQL's own
  -- deparse of the same expression is the reference: the expression is added
  -- to a uniquely named temp table that the commit clears on its own, and
  -- the two deparsed definitions must be byte-identical. A lookalike that
  -- merely mentions acceptedAt, or that kept an older day rule, never
  -- matches the full text.
  v_ref_table := '_shipping_shape_ref_' || substr(md5(clock_timestamp()::text || pg_backend_pid()::text || random()::text), 1, 16);
  EXECUTE format(
    'CREATE TEMP TABLE %I ON COMMIT DROP AS SELECT delivery_fee, delivery_speed, shipping_policy_snapshot, subtotal, discount_amount, total FROM public.orders WITH NO DATA',
    v_ref_table
  );
  EXECUTE format(
    'ALTER TABLE pg_temp.%I ADD CONSTRAINT orders_shipping_shape_check CHECK (%s) NOT VALID',
    v_ref_table,
    v_check_expr
  );
  SELECT regexp_replace(pg_get_constraintdef(oid), ' NOT VALID$', '') INTO v_expected_def
    FROM pg_catalog.pg_constraint
    WHERE conname = 'orders_shipping_shape_check' AND conrelid = format('pg_temp.%I', v_ref_table)::regclass;
  SELECT regexp_replace(pg_get_constraintdef(oid), ' NOT VALID$', '') INTO v_existing_def
    FROM pg_catalog.pg_constraint
    WHERE conname = 'orders_shipping_shape_check' AND conrelid = 'public.orders'::regclass;
  IF v_existing_def IS DISTINCT FROM v_expected_def THEN
    RAISE EXCEPTION 'shipping_fee_modes: incompatible existing orders_shipping_shape_check';
  END IF;
END
$do$;

-- The delivery quote is frozen once the order exists. A v2 order also
-- freezes the money and the destination it was priced for, so a correction
-- can never turn a paid order into a different one. Status, tracking, notes,
-- notifications, refunds and the packing review overrides stay writable.
CREATE OR REPLACE FUNCTION private.shipping_orders_freeze()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,private,pg_temp AS $fn$
BEGIN
  IF NEW.delivery_fee IS DISTINCT FROM OLD.delivery_fee
     OR NEW.delivery_speed IS DISTINCT FROM OLD.delivery_speed
     OR NEW.shipping_policy_snapshot IS DISTINCT FROM OLD.shipping_policy_snapshot THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='shipping_fields_immutable';
  END IF;
  IF OLD.shipping_policy_snapshot IS NOT NULL THEN
    IF NEW.subtotal IS DISTINCT FROM OLD.subtotal
       OR NEW.discount_amount IS DISTINCT FROM OLD.discount_amount
       OR NEW.total IS DISTINCT FROM OLD.total
       OR NEW.coupon_code IS DISTINCT FROM OLD.coupon_code
       OR NEW.payment_currency IS DISTINCT FROM OLD.payment_currency
       OR NEW.country IS DISTINCT FROM OLD.country
       OR NEW.governorate IS DISTINCT FROM OLD.governorate
       OR NEW.city IS DISTINCT FROM OLD.city
       OR NEW.area IS DISTINCT FROM OLD.area THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='shipping_fields_immutable';
    END IF;
  END IF;
  RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS orders_shipping_freeze ON public.orders;
CREATE TRIGGER orders_shipping_freeze BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.shipping_orders_freeze();

-- ---------------------------------------------------------------------------
-- 2. The shipping policy
-- ---------------------------------------------------------------------------
-- One key in public.site_settings holds the whole policy. The canonical
-- value has exactly five fields:
--   mode               free_all | paid | free_above_threshold
--   freeThresholdKwd   0 .. 9999999.999, a multiple of 0.001
--   sameDayEnabled     true | false
--   sameDayCutoffTime  "HH:MM", 00:00 to 23:59
--   sameDayDays        0 (Sunday) to 6 (Saturday), unique, sorted
CREATE OR REPLACE FUNCTION private.shipping_policy_default()
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $fn$
  SELECT jsonb_build_object('mode','free_all','freeThresholdKwd',0,'sameDayEnabled',false,
    'sameDayCutoffTime','13:00','sameDayDays',jsonb_build_array(0,1,2,3,4,5,6));
$fn$;

-- The strict parser. It is the shape a save must have: every field present,
-- every field valid, the weekdays sorted. Anything else is refused with
-- invalid_shipping_policy, whether it arrives from the admin screen or from
-- a direct write.
CREATE OR REPLACE FUNCTION private.shipping_policy_canonical(p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE
  v_mode text; v_threshold numeric; v_enabled boolean; v_cutoff text;
  v_day jsonb; v_number integer; v_seen integer[]:='{}'; v_sorted integer[];
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  IF p_value-ARRAY['mode','freeThresholdKwd','sameDayEnabled','sameDayCutoffTime','sameDayDays']<>'{}'::jsonb
     OR NOT (p_value ?& ARRAY['mode','freeThresholdKwd','sameDayEnabled','sameDayCutoffTime','sameDayDays']) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  IF jsonb_typeof(p_value->'mode') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  v_mode:=p_value->>'mode';
  IF v_mode NOT IN ('free_all','paid','free_above_threshold') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  IF jsonb_typeof(p_value->'freeThresholdKwd') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  v_threshold:=(p_value->>'freeThresholdKwd')::numeric;
  IF v_threshold::text IN ('NaN','Infinity','-Infinity')
     OR v_threshold<0 OR v_threshold>9999999.999
     OR v_threshold<>round(v_threshold,3) THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  IF v_mode='free_above_threshold' AND v_threshold<=0 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  IF jsonb_typeof(p_value->'sameDayEnabled') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  v_enabled:=p_value->>'sameDayEnabled';
  IF jsonb_typeof(p_value->'sameDayCutoffTime') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  v_cutoff:=p_value->>'sameDayCutoffTime';
  IF v_cutoff !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  IF jsonb_typeof(p_value->'sameDayDays') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  FOR v_day IN SELECT * FROM jsonb_array_elements(p_value->'sameDayDays') LOOP
    IF jsonb_typeof(v_day) IS DISTINCT FROM 'number' OR (v_day#>>'{}') !~ '^[0-9]$' THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
    END IF;
    v_number:=(v_day#>>'{}')::integer;
    IF v_number<0 OR v_number>6 THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
    END IF;
    IF v_number=ANY(v_seen) THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
    END IF;
    v_seen:=array_append(v_seen,v_number);
  END LOOP;
  SELECT array_agg(d ORDER BY d) INTO v_sorted FROM unnest(v_seen) d;
  RETURN jsonb_build_object('mode',v_mode,'freeThresholdKwd',v_threshold,'sameDayEnabled',v_enabled,
    'sameDayCutoffTime',v_cutoff,'sameDayDays',coalesce(to_jsonb(v_sorted),'[]'::jsonb));
END
$fn$;

-- The stored-value reader. An absent field falls back to its default one
-- field at a time; a field that is there must still be valid. A row that
-- cannot be read this way is refused, never replaced by a default.
CREATE OR REPLACE FUNCTION private.shipping_policy_loose(p_value jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v_merged jsonb;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  IF p_value-ARRAY['mode','freeThresholdKwd','sameDayEnabled','sameDayCutoffTime','sameDayDays']<>'{}'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  v_merged:=private.shipping_policy_default()
    || CASE WHEN p_value ? 'mode' THEN jsonb_build_object('mode',p_value->'mode') ELSE '{}'::jsonb END
    || CASE WHEN p_value ? 'freeThresholdKwd' THEN jsonb_build_object('freeThresholdKwd',p_value->'freeThresholdKwd') ELSE '{}'::jsonb END
    || CASE WHEN p_value ? 'sameDayEnabled' THEN jsonb_build_object('sameDayEnabled',p_value->'sameDayEnabled') ELSE '{}'::jsonb END
    || CASE WHEN p_value ? 'sameDayCutoffTime' THEN jsonb_build_object('sameDayCutoffTime',p_value->'sameDayCutoffTime') ELSE '{}'::jsonb END
    || CASE WHEN p_value ? 'sameDayDays' THEN jsonb_build_object('sameDayDays',p_value->'sameDayDays') ELSE '{}'::jsonb END;
  RETURN private.shipping_policy_canonical(v_merged);
END
$fn$;

-- The current policy. An absent row is the default; a row that cannot be
-- read is an error, and the caller blocks the purchase rather than showing a
-- price it cannot stand behind.
CREATE OR REPLACE FUNCTION private.shipping_policy_read()
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_value jsonb;
BEGIN
  SELECT s.value INTO v_value FROM public.site_settings s WHERE s.key='shipping_policy';
  IF NOT FOUND THEN RETURN private.shipping_policy_default(); END IF;
  IF v_value IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_policy';
  END IF;
  RETURN private.shipping_policy_loose(v_value);
END
$fn$;

-- The validation trigger. It runs before the write, it validates only the
-- one key, and it takes no lock: a save that has to wait for a checkout
-- would make the storefront wait for a shopper. It is SECURITY DEFINER with
-- a fixed search path so an admin write under `authenticated` reaches the
-- strict parser, which no client role may call directly.
CREATE OR REPLACE FUNCTION private.site_settings_shipping_policy_validate()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,private,pg_temp AS $fn$
BEGIN
  IF NEW.key='shipping_policy' THEN
    NEW.value:=private.shipping_policy_canonical(NEW.value);
  END IF;
  RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS site_settings_shipping_policy_validate ON public.site_settings;
CREATE TRIGGER site_settings_shipping_policy_validate
  BEFORE INSERT OR UPDATE ON public.site_settings
  FOR EACH ROW EXECUTE FUNCTION private.site_settings_shipping_policy_validate();

-- The serialization trigger. It runs after the write and it only takes the
-- exclusive advisory lock that a checkout reads under. The row lock is
-- always taken before it, so a conflicting write waits for the row and never
-- for the other way round. SECURITY DEFINER keeps the lock path identical
-- for every writer, admin or service, under any role.
CREATE OR REPLACE FUNCTION private.site_settings_shipping_policy_lock()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,private,pg_temp AS $fn$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.key='shipping_policy' THEN
      PERFORM pg_advisory_xact_lock(20261223,3);
    END IF;
    RETURN NEW;
  ELSIF TG_OP='UPDATE' THEN
    IF OLD.key='shipping_policy' OR NEW.key='shipping_policy' THEN
      PERFORM pg_advisory_xact_lock(20261223,3);
    END IF;
    RETURN NEW;
  ELSIF TG_OP='DELETE' THEN
    IF OLD.key='shipping_policy' THEN
      PERFORM pg_advisory_xact_lock(20261223,3);
    END IF;
    RETURN OLD;
  END IF;
  RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS site_settings_shipping_policy_lock ON public.site_settings;
CREATE TRIGGER site_settings_shipping_policy_lock
  AFTER INSERT OR UPDATE OR DELETE ON public.site_settings
  FOR EACH ROW EXECUTE FUNCTION private.site_settings_shipping_policy_lock();
-- ---------------------------------------------------------------------------
-- 3. The geography of the delivery
-- ---------------------------------------------------------------------------
-- The mirror of src/lib/regionsData.ts: every country, governorate and area
-- of the eight supported countries, in English and Arabic, with the fifteen
-- distant Kuwait areas marked. The names are stored the way they are
-- displayed, so a stored order keeps the place the shopper chose.
--
-- The comparison form of a name is the one the storefront uses: NFC, trimmed,
-- one space between words, no hyphen, no Arabic tatweel or vowel marks, the
-- Arabic hamza forms folded onto the plain alef, and lower case.
CREATE OR REPLACE FUNCTION private.shipping_normalize_name(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $fn$
  SELECT lower(btrim(regexp_replace(
    translate(
      translate(
        translate(
          translate(
            translate(
              translate(
                translate(coalesce(p_text,''),
                  U&'\0640',''),
                U&'\064B\064C\064D\064E\064F\0650\0651\0652\0653\0654\0655\0656\0657\0658\0659\065A\065B\065C\065D\065E\065F',''),
              U&'\0622',U&'\0627'),
            U&'\0623',U&'\0627'),
          U&'\0625',U&'\0627'),
        U&'\00A0',' '),
      '-',' '),
    '[[:space:]]+',' ','g')));
$fn$;

CREATE TABLE IF NOT EXISTS private.shipping_country_lookup (
  country_code text PRIMARY KEY,
  country_en text NOT NULL,
  country_ar text NOT NULL,
  country_keys text[] NOT NULL
);

CREATE TABLE IF NOT EXISTS private.shipping_area_lookup (
  geo_version integer NOT NULL DEFAULT 1,
  country_code text NOT NULL,
  country_en text NOT NULL,
  country_ar text NOT NULL,
  governorate_en text NOT NULL,
  governorate_ar text NOT NULL,
  area_en text NOT NULL,
  area_ar text NOT NULL,
  country_key text NOT NULL,
  country_key_ar text NOT NULL,
  governorate_key text NOT NULL,
  governorate_key_ar text NOT NULL,
  area_key text NOT NULL,
  area_key_ar text NOT NULL,
  is_far boolean NOT NULL DEFAULT false,
  PRIMARY KEY (geo_version,country_code,governorate_en,area_en)
);

-- The spellings that are accepted for a place that is already in the table.
-- Only these exact spellings: there is no fuzzy and no substring matching.
CREATE TABLE IF NOT EXISTS private.shipping_governorate_alias (
  alias_key text NOT NULL,
  country_code text NOT NULL,
  governorate_en text NOT NULL,
  PRIMARY KEY (alias_key,country_code)
);

CREATE TABLE IF NOT EXISTS private.shipping_area_alias (
  alias_key text NOT NULL,
  country_code text NOT NULL,
  governorate_en text NOT NULL,
  area_en text NOT NULL,
  PRIMARY KEY (alias_key,country_code,governorate_en)
);

-- The eight countries, the 426 places and the accepted spellings.
-- Generated from src/lib/regionsData.ts: the two sides have to agree.
INSERT INTO private.shipping_country_lookup(country_code,country_en,country_ar,country_keys) VALUES
  ('KW','Kuwait','الكويت',ARRAY['kuwait','الكويت','kw','kwt']),
  ('AE','United Arab Emirates','الإمارات العربية المتحدة',ARRAY['united arab emirates','الامارات العربية المتحدة','ae','uae','u.a.e.','الامارات']),
  ('SA','Saudi Arabia','المملكة العربية السعودية',ARRAY['saudi arabia','المملكة العربية السعودية','sa','ksa','السعودية']),
  ('QA','Qatar','قطر',ARRAY['qatar','قطر','qa']),
  ('BH','Bahrain','البحرين',ARRAY['bahrain','البحرين','bh']),
  ('OM','Oman','عُمان',ARRAY['oman','عمان','om','سلطنة عمان']),
  ('LB','Lebanon','لبنان',ARRAY['lebanon','لبنان','lb']),
  ('JO','Jordan','الأردن',ARRAY['jordan','الاردن','jo'])
ON CONFLICT (country_code) DO UPDATE SET country_en=EXCLUDED.country_en,country_ar=EXCLUDED.country_ar,country_keys=EXCLUDED.country_keys;

INSERT INTO private.shipping_area_lookup(geo_version,country_code,country_en,country_ar,
  governorate_en,governorate_ar,area_en,area_ar,country_key,country_key_ar,
  governorate_key,governorate_key_ar,area_key,area_key_ar,is_far) VALUES
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Sharq','شرق','kuwait','الكويت','capital','العاصمة','sharq','شرق',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Mirqab','المرقاب','kuwait','الكويت','capital','العاصمة','mirqab','المرقاب',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Dasman','دسمان','kuwait','الكويت','capital','العاصمة','dasman','دسمان',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Qibla','القبلة','kuwait','الكويت','capital','العاصمة','qibla','القبلة',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Dasma','الدسمة','kuwait','الكويت','capital','العاصمة','dasma','الدسمة',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Daiya','الدعية','kuwait','الكويت','capital','العاصمة','daiya','الدعية',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Mansouriya','المنصورية','kuwait','الكويت','capital','العاصمة','mansouriya','المنصورية',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Adailiya','العديلية','kuwait','الكويت','capital','العاصمة','adailiya','العديلية',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Khaldiya','الخالدية','kuwait','الكويت','capital','العاصمة','khaldiya','الخالدية',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Shamiya','الشامية','kuwait','الكويت','capital','العاصمة','shamiya','الشامية',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Faiha','الفيحاء','kuwait','الكويت','capital','العاصمة','faiha','الفيحاء',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Nuzha','النزهة','kuwait','الكويت','capital','العاصمة','nuzha','النزهة',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Surra','السرة','kuwait','الكويت','capital','العاصمة','surra','السرة',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Yarmouk','اليرموك','kuwait','الكويت','capital','العاصمة','yarmouk','اليرموك',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Rawda','الروضة','kuwait','الكويت','capital','العاصمة','rawda','الروضة',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Qadsia','القادسية','kuwait','الكويت','capital','العاصمة','qadsia','القادسية',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Kaifan','كيفان','kuwait','الكويت','capital','العاصمة','kaifan','كيفان',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Qortuba','قرطبة','kuwait','الكويت','capital','العاصمة','qortuba','قرطبة',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Sulaibikhat','الصليبخات','kuwait','الكويت','capital','العاصمة','sulaibikhat','الصليبخات',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Doha','الدوحة','kuwait','الكويت','capital','العاصمة','doha','الدوحة',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Shuwaikh','الشويخ','kuwait','الكويت','capital','العاصمة','shuwaikh','الشويخ',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Granada','غرناطة','kuwait','الكويت','capital','العاصمة','granada','غرناطة',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','Jaber Al-Ahmad','جابر الأحمد','kuwait','الكويت','capital','العاصمة','jaber al ahmad','جابر الاحمد',false),
  (1,'KW','Kuwait','الكويت','Capital','العاصمة','North West Sulaibikhat','شمال غرب الصليبخات','kuwait','الكويت','capital','العاصمة','north west sulaibikhat','شمال غرب الصليبخات',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Hawalli','حولي','kuwait','الكويت','hawalli','حولي','hawalli','حولي',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Salmiya','السالمية','kuwait','الكويت','hawalli','حولي','salmiya','السالمية',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Rumaithiya','الرميثية','kuwait','الكويت','hawalli','حولي','rumaithiya','الرميثية',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Bayan','بيان','kuwait','الكويت','hawalli','حولي','bayan','بيان',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Mishref','مشرف','kuwait','الكويت','hawalli','حولي','mishref','مشرف',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Jabriya','الجابرية','kuwait','الكويت','hawalli','حولي','jabriya','الجابرية',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Salwa','سلوى','kuwait','الكويت','hawalli','حولي','salwa','سلوى',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Shaab','الشعب','kuwait','الكويت','hawalli','حولي','shaab','الشعب',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Hittin','حطين','kuwait','الكويت','hawalli','حولي','hittin','حطين',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Zahra','الزهراء','kuwait','الكويت','hawalli','حولي','zahra','الزهراء',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Anjafa','أنجفة','kuwait','الكويت','hawalli','حولي','anjafa','انجفة',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي',$n$Bida'a$n$,'البدع','kuwait','الكويت','hawalli','حولي',$n$bida'a$n$,'البدع',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Maidan Hawalli','ميدان حولي','kuwait','الكويت','hawalli','حولي','maidan hawalli','ميدان حولي',false),
  (1,'KW','Kuwait','الكويت','Hawalli','حولي','Nigra','النقرة','kuwait','الكويت','hawalli','حولي','nigra','النقرة',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Farwaniya','الفروانية','kuwait','الكويت','farwaniya','الفروانية','farwaniya','الفروانية',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Khaitan','خيطان','kuwait','الكويت','farwaniya','الفروانية','khaitan','خيطان',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Riggae','الرقعي','kuwait','الكويت','farwaniya','الفروانية','riggae','الرقعي',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Andalous','الأندلس','kuwait','الكويت','farwaniya','الفروانية','andalous','الاندلس',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Ardiya','العارضية','kuwait','الكويت','farwaniya','الفروانية','ardiya','العارضية',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Jleeb Al-Shuyoukh','جليب الشيوخ','kuwait','الكويت','farwaniya','الفروانية','jleeb al shuyoukh','جليب الشيوخ',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Sabah Al-Nasser','صباح الناصر','kuwait','الكويت','farwaniya','الفروانية','sabah al nasser','صباح الناصر',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Rabia','الرابية','kuwait','الكويت','farwaniya','الفروانية','rabia','الرابية',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Ishbiliya','إشبيلية','kuwait','الكويت','farwaniya','الفروانية','ishbiliya','اشبيلية',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Firdous','الفردوس','kuwait','الكويت','farwaniya','الفروانية','firdous','الفردوس',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Omariya','العمرية','kuwait','الكويت','farwaniya','الفروانية','omariya','العمرية',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Rehab','الرحاب','kuwait','الكويت','farwaniya','الفروانية','rehab','الرحاب',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Abdullah Al-Mubarak','عبدالله المبارك','kuwait','الكويت','farwaniya','الفروانية','abdullah al mubarak','عبدالله المبارك',false),
  (1,'KW','Kuwait','الكويت','Farwaniya','الفروانية','Abraq Khaitan','أبرق خيطان','kuwait','الكويت','farwaniya','الفروانية','abraq khaitan','ابرق خيطان',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Adan','العدان','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','adan','العدان',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Qurain','القرين','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','qurain','القرين',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Qusour','القصور','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','qusour','القصور',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Messila','المسيلة','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','messila','المسيلة',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Sabah Al-Salem','صباح السالم','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','sabah al salem','صباح السالم',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Funaitees','الفنيطيس','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','funaitees','الفنيطيس',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Abu Al Hasaniya','أبو الحصانية','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','abu al hasaniya','ابو الحصانية',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Abu Fatira','أبو فطيرة','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','abu fatira','ابو فطيرة',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','Mubarak Al-Kabeer','مبارك الكبير','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','mubarak al kabeer','مبارك الكبير',false),
  (1,'KW','Kuwait','الكويت','Mubarak Al-Kabeer','مبارك الكبير','South Wista','جنوب الوسطى','kuwait','الكويت','mubarak al kabeer','مبارك الكبير','south wista','جنوب الوسطى',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Fahaheel','الفحيحيل','kuwait','الكويت','ahmadi','الاحمدي','fahaheel','الفحيحيل',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Mahboula','المهبولة','kuwait','الكويت','ahmadi','الاحمدي','mahboula','المهبولة',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Mangaf','المنقف','kuwait','الكويت','ahmadi','الاحمدي','mangaf','المنقف',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Abu Halifa','أبو حليفة','kuwait','الكويت','ahmadi','الاحمدي','abu halifa','ابو حليفة',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Fintas','الفنطاس','kuwait','الكويت','ahmadi','الاحمدي','fintas','الفنطاس',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Egaila','العقيلة','kuwait','الكويت','ahmadi','الاحمدي','egaila','العقيلة',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Wafra','الوفرة','kuwait','الكويت','ahmadi','الاحمدي','wafra','الوفرة',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Wafra Farms','مزارع الوفرة','kuwait','الكويت','ahmadi','الاحمدي','wafra farms','مزارع الوفرة',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Ahmadi','الأحمدي','kuwait','الكويت','ahmadi','الاحمدي','ahmadi','الاحمدي',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Sabah Al Ahmed','صباح الأحمد','kuwait','الكويت','ahmadi','الاحمدي','sabah al ahmed','صباح الاحمد',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Ali Al-Salem','علي صباح السالم','kuwait','الكويت','ahmadi','الاحمدي','ali al salem','علي صباح السالم',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Hadiya','هدية','kuwait','الكويت','ahmadi','الاحمدي','hadiya','هدية',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Riqqa','الرقة','kuwait','الكويت','ahmadi','الاحمدي','riqqa','الرقة',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Sabahiya','الصباحية','kuwait','الكويت','ahmadi','الاحمدي','sabahiya','الصباحية',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Jaber Al-Ali','جابر العلي','kuwait','الكويت','ahmadi','الاحمدي','jaber al ali','جابر العلي',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Bnaider','بنيدر','kuwait','الكويت','ahmadi','الاحمدي','bnaider','بنيدر',false),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Khairan','الخيران','kuwait','الكويت','ahmadi','الاحمدي','khairan','الخيران',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Nuwaiseeb','النويصيب','kuwait','الكويت','ahmadi','الاحمدي','nuwaiseeb','النويصيب',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Zoor','الزور','kuwait','الكويت','ahmadi','الاحمدي','zoor','الزور',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Shuaiba','الشعيبة','kuwait','الكويت','ahmadi','الاحمدي','shuaiba','الشعيبة',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Mina Abdullah','ميناء عبدالله','kuwait','الكويت','ahmadi','الاحمدي','mina abdullah','ميناء عبدالله',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Abdullah Port','ميناء عبدالله (الميناء)','kuwait','الكويت','ahmadi','الاحمدي','abdullah port','ميناء عبدالله (الميناء)',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Julaia','الجليعة','kuwait','الكويت','ahmadi','الاحمدي','julaia','الجليعة',true),
  (1,'KW','Kuwait','الكويت','Ahmadi','الأحمدي','Dhaher','الظهر','kuwait','الكويت','ahmadi','الاحمدي','dhaher','الظهر',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Jahra','الجهراء','kuwait','الكويت','jahra','الجهراء','jahra','الجهراء',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Saad Al-Abdullah','سعد العبدالله','kuwait','الكويت','jahra','الجهراء','saad al abdullah','سعد العبدالله',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Naseem','النسيم','kuwait','الكويت','jahra','الجهراء','naseem','النسيم',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Oyoun','العيون','kuwait','الكويت','jahra','الجهراء','oyoun','العيون',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Qasr','القصر','kuwait','الكويت','jahra','الجهراء','qasr','القصر',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Taima','تيماء','kuwait','الكويت','jahra','الجهراء','taima','تيماء',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Sulaibiya','الصليبية','kuwait','الكويت','jahra','الجهراء','sulaibiya','الصليبية',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Waha','الواحة','kuwait','الكويت','jahra','الجهراء','waha','الواحة',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Naeem','النعيم','kuwait','الكويت','jahra','الجهراء','naeem','النعيم',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Amghara','أمغرة','kuwait','الكويت','jahra','الجهراء','amghara','امغرة',false),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Abdali','العبدلي','kuwait','الكويت','jahra','الجهراء','abdali','العبدلي',true),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Mutla','المطلع','kuwait','الكويت','jahra','الجهراء','mutla','المطلع',true),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Kabd','كبد','kuwait','الكويت','jahra','الجهراء','kabd','كبد',true),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Salmi','السالمي','kuwait','الكويت','jahra','الجهراء','salmi','السالمي',true),
  (1,'KW','Kuwait','الكويت','Jahra','الجهراء','Subiya','الصبية','kuwait','الكويت','jahra','الجهراء','subiya','الصبية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Corniche','الكورنيش','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','corniche','الكورنيش',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Khalidiya','الخالدية','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','khalidiya','الخالدية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Al Bateen','البطين','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','al bateen','البطين',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Al Reem Island','جزيرة الريم','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','al reem island','جزيرة الريم',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Yas Island','جزيرة ياس','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','yas island','جزيرة ياس',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Saadiyat Island','جزيرة السعديات','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','saadiyat island','جزيرة السعديات',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Mussafah','مصفح','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','mussafah','مصفح',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Al Ain','العين','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','al ain','العين',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Madinat Zayed','مدينة زايد','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','madinat zayed','مدينة زايد',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Khalifa City','مدينة خليفة','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','khalifa city','مدينة خليفة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Al Raha','الراحة','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','al raha','الراحة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Al Nahyan','آل نهيان','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','al nahyan','ال نهيان',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Al Mushrif','المشرف','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','al mushrif','المشرف',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Abu Dhabi','أبوظبي','Tourist Club Area','منطقة النادي السياحي','united arab emirates','الامارات العربية المتحدة','abu dhabi','ابوظبي','tourist club area','منطقة النادي السياحي',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Deira','ديرة','united arab emirates','الامارات العربية المتحدة','dubai','دبي','deira','ديرة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Bur Dubai','بر دبي','united arab emirates','الامارات العربية المتحدة','dubai','دبي','bur dubai','بر دبي',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Jumeirah','جميرا','united arab emirates','الامارات العربية المتحدة','dubai','دبي','jumeirah','جميرا',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Dubai Marina','دبي مارينا','united arab emirates','الامارات العربية المتحدة','dubai','دبي','dubai marina','دبي مارينا',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','JLT','أبراج بحيرات جميرا','united arab emirates','الامارات العربية المتحدة','dubai','دبي','jlt','ابراج بحيرات جميرا',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Downtown Dubai','وسط مدينة دبي','united arab emirates','الامارات العربية المتحدة','dubai','دبي','downtown dubai','وسط مدينة دبي',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Business Bay','الخليج التجاري','united arab emirates','الامارات العربية المتحدة','dubai','دبي','business bay','الخليج التجاري',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Al Barsha','البرشاء','united arab emirates','الامارات العربية المتحدة','dubai','دبي','al barsha','البرشاء',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Mirdif','مردف','united arab emirates','الامارات العربية المتحدة','dubai','دبي','mirdif','مردف',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Al Qusais','القصيص','united arab emirates','الامارات العربية المتحدة','dubai','دبي','al qusais','القصيص',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Discovery Gardens','ديسكفري جاردنز','united arab emirates','الامارات العربية المتحدة','dubai','دبي','discovery gardens','ديسكفري جاردنز',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','JVC','قرية جميرا الدائرية','united arab emirates','الامارات العربية المتحدة','dubai','دبي','jvc','قرية جميرا الدائرية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Silicon Oasis','واحة دبي للسيليكون','united arab emirates','الامارات العربية المتحدة','dubai','دبي','silicon oasis','واحة دبي للسيليكون',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Arabian Ranches','المرابع العربية','united arab emirates','الامارات العربية المتحدة','dubai','دبي','arabian ranches','المرابع العربية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Palm Jumeirah','نخلة جميرا','united arab emirates','الامارات العربية المتحدة','dubai','دبي','palm jumeirah','نخلة جميرا',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','DIFC','مركز دبي المالي العالمي','united arab emirates','الامارات العربية المتحدة','dubai','دبي','difc','مركز دبي المالي العالمي',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Al Karama','الكرامة','united arab emirates','الامارات العربية المتحدة','dubai','دبي','al karama','الكرامة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Al Satwa','السطوة','united arab emirates','الامارات العربية المتحدة','dubai','دبي','al satwa','السطوة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Dubai','دبي','Dubai Investment Park','مجمع دبي للاستثمار','united arab emirates','الامارات العربية المتحدة','dubai','دبي','dubai investment park','مجمع دبي للاستثمار',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Al Majaz','المجاز','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','al majaz','المجاز',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Al Nahda','النهدة','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','al nahda','النهدة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Al Khan','الخان','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','al khan','الخان',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Al Qasimia','القاسمية','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','al qasimia','القاسمية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Muwaileh','مويلح','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','muwaileh','مويلح',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','University City','المدينة الجامعية','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','university city','المدينة الجامعية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Al Taawun','التعاون','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','al taawun','التعاون',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Al Mamzar','الممزر','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','al mamzar','الممزر',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Khor Fakkan','خورفكان','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','khor fakkan','خورفكان',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Sharjah','الشارقة','Kalba','كلباء','united arab emirates','الامارات العربية المتحدة','sharjah','الشارقة','kalba','كلباء',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ajman','عجمان','Al Nuaimiya','النعيمية','united arab emirates','الامارات العربية المتحدة','ajman','عجمان','al nuaimiya','النعيمية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ajman','عجمان','Al Rashidiya','الراشدية','united arab emirates','الامارات العربية المتحدة','ajman','عجمان','al rashidiya','الراشدية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ajman','عجمان','Al Jurf','الجرف','united arab emirates','الامارات العربية المتحدة','ajman','عجمان','al jurf','الجرف',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ajman','عجمان','Al Hamidiyah','الحميدية','united arab emirates','الامارات العربية المتحدة','ajman','عجمان','al hamidiyah','الحميدية',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ajman','عجمان','Al Rawda','الروضة','united arab emirates','الامارات العربية المتحدة','ajman','عجمان','al rawda','الروضة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ajman','عجمان','Al Mowaihat','المويهات','united arab emirates','الامارات العربية المتحدة','ajman','عجمان','al mowaihat','المويهات',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ras Al Khaimah','رأس الخيمة','Al Nakheel','النخيل','united arab emirates','الامارات العربية المتحدة','ras al khaimah','راس الخيمة','al nakheel','النخيل',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ras Al Khaimah','رأس الخيمة','Al Hamra','الحمراء','united arab emirates','الامارات العربية المتحدة','ras al khaimah','راس الخيمة','al hamra','الحمراء',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ras Al Khaimah','رأس الخيمة','Al Marjan Island','جزيرة المرجان','united arab emirates','الامارات العربية المتحدة','ras al khaimah','راس الخيمة','al marjan island','جزيرة المرجان',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ras Al Khaimah','رأس الخيمة','Khuzam','خزام','united arab emirates','الامارات العربية المتحدة','ras al khaimah','راس الخيمة','khuzam','خزام',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ras Al Khaimah','رأس الخيمة','Julphar','جلفار','united arab emirates','الامارات العربية المتحدة','ras al khaimah','راس الخيمة','julphar','جلفار',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Ras Al Khaimah','رأس الخيمة','Mina Al Arab','ميناء العرب','united arab emirates','الامارات العربية المتحدة','ras al khaimah','راس الخيمة','mina al arab','ميناء العرب',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Umm Al Quwain','أم القيوين','Old Town','المدينة القديمة','united arab emirates','الامارات العربية المتحدة','umm al quwain','ام القيوين','old town','المدينة القديمة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Umm Al Quwain','أم القيوين','Al Salamah','السلامة','united arab emirates','الامارات العربية المتحدة','umm al quwain','ام القيوين','al salamah','السلامة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Umm Al Quwain','أم القيوين','Al Raas','الراس','united arab emirates','الامارات العربية المتحدة','umm al quwain','ام القيوين','al raas','الراس',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Umm Al Quwain','أم القيوين','Al Maidan','الميدان','united arab emirates','الامارات العربية المتحدة','umm al quwain','ام القيوين','al maidan','الميدان',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Fujairah','الفجيرة','Fujairah City','مدينة الفجيرة','united arab emirates','الامارات العربية المتحدة','fujairah','الفجيرة','fujairah city','مدينة الفجيرة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Fujairah','الفجيرة','Dibba','دبا','united arab emirates','الامارات العربية المتحدة','fujairah','الفجيرة','dibba','دبا',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Fujairah','الفجيرة','Al Aqah','العقة','united arab emirates','الامارات العربية المتحدة','fujairah','الفجيرة','al aqah','العقة',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Fujairah','الفجيرة','Masafi','مسافي','united arab emirates','الامارات العربية المتحدة','fujairah','الفجيرة','masafi','مسافي',false),
  (1,'AE','United Arab Emirates','الإمارات العربية المتحدة','Fujairah','الفجيرة','Al Bidya','البدية','united arab emirates','الامارات العربية المتحدة','fujairah','الفجيرة','al bidya','البدية',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Riyadh Province','منطقة الرياض','Riyadh','الرياض','saudi arabia','المملكة العربية السعودية','riyadh province','منطقة الرياض','riyadh','الرياض',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Riyadh Province','منطقة الرياض','Diriyah','الدرعية','saudi arabia','المملكة العربية السعودية','riyadh province','منطقة الرياض','diriyah','الدرعية',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Riyadh Province','منطقة الرياض','Al Kharj','الخرج','saudi arabia','المملكة العربية السعودية','riyadh province','منطقة الرياض','al kharj','الخرج',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Riyadh Province','منطقة الرياض',$n$Al Majma'ah$n$,'المجمعة','saudi arabia','المملكة العربية السعودية','riyadh province','منطقة الرياض',$n$al majma'ah$n$,'المجمعة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Riyadh Province','منطقة الرياض','Al Dawadmi','الدوادمي','saudi arabia','المملكة العربية السعودية','riyadh province','منطقة الرياض','al dawadmi','الدوادمي',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Riyadh Province','منطقة الرياض','Al Zulfi','الزلفي','saudi arabia','المملكة العربية السعودية','riyadh province','منطقة الرياض','al zulfi','الزلفي',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Riyadh Province','منطقة الرياض','Wadi Al-Dawasir','وادي الدواسر','saudi arabia','المملكة العربية السعودية','riyadh province','منطقة الرياض','wadi al dawasir','وادي الدواسر',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Riyadh Province','منطقة الرياض','Shaqra','شقراء','saudi arabia','المملكة العربية السعودية','riyadh province','منطقة الرياض','shaqra','شقراء',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Makkah Province','منطقة مكة المكرمة','Mecca','مكة المكرمة','saudi arabia','المملكة العربية السعودية','makkah province','منطقة مكة المكرمة','mecca','مكة المكرمة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Makkah Province','منطقة مكة المكرمة','Jeddah','جدة','saudi arabia','المملكة العربية السعودية','makkah province','منطقة مكة المكرمة','jeddah','جدة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Makkah Province','منطقة مكة المكرمة','Taif','الطائف','saudi arabia','المملكة العربية السعودية','makkah province','منطقة مكة المكرمة','taif','الطائف',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Makkah Province','منطقة مكة المكرمة','Rabigh','رابغ','saudi arabia','المملكة العربية السعودية','makkah province','منطقة مكة المكرمة','rabigh','رابغ',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Makkah Province','منطقة مكة المكرمة','Al Qunfudhah','القنفذة','saudi arabia','المملكة العربية السعودية','makkah province','منطقة مكة المكرمة','al qunfudhah','القنفذة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Makkah Province','منطقة مكة المكرمة','Al Lith','الليث','saudi arabia','المملكة العربية السعودية','makkah province','منطقة مكة المكرمة','al lith','الليث',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Makkah Province','منطقة مكة المكرمة','Khulais','خليص','saudi arabia','المملكة العربية السعودية','makkah province','منطقة مكة المكرمة','khulais','خليص',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Makkah Province','منطقة مكة المكرمة','Al Jumum','الجموم','saudi arabia','المملكة العربية السعودية','makkah province','منطقة مكة المكرمة','al jumum','الجموم',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Madinah Province','منطقة المدينة المنورة','Medina','المدينة المنورة','saudi arabia','المملكة العربية السعودية','madinah province','منطقة المدينة المنورة','medina','المدينة المنورة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Madinah Province','منطقة المدينة المنورة','Yanbu','ينبع','saudi arabia','المملكة العربية السعودية','madinah province','منطقة المدينة المنورة','yanbu','ينبع',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Madinah Province','منطقة المدينة المنورة','Al-Ula','العلا','saudi arabia','المملكة العربية السعودية','madinah province','منطقة المدينة المنورة','al ula','العلا',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Madinah Province','منطقة المدينة المنورة','Badr','بدر','saudi arabia','المملكة العربية السعودية','madinah province','منطقة المدينة المنورة','badr','بدر',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Madinah Province','منطقة المدينة المنورة','Khaybar','خيبر','saudi arabia','المملكة العربية السعودية','madinah province','منطقة المدينة المنورة','khaybar','خيبر',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Madinah Province','منطقة المدينة المنورة','Mahd Al Dhahab','مهد الذهب','saudi arabia','المملكة العربية السعودية','madinah province','منطقة المدينة المنورة','mahd al dhahab','مهد الذهب',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Eastern Province','المنطقة الشرقية','Dammam','الدمام','saudi arabia','المملكة العربية السعودية','eastern province','المنطقة الشرقية','dammam','الدمام',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Eastern Province','المنطقة الشرقية','Al Khobar','الخبر','saudi arabia','المملكة العربية السعودية','eastern province','المنطقة الشرقية','al khobar','الخبر',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Eastern Province','المنطقة الشرقية','Dhahran','الظهران','saudi arabia','المملكة العربية السعودية','eastern province','المنطقة الشرقية','dhahran','الظهران',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Eastern Province','المنطقة الشرقية','Al-Ahsa (Hofuf)','الأحساء (الهفوف)','saudi arabia','المملكة العربية السعودية','eastern province','المنطقة الشرقية','al ahsa (hofuf)','الاحساء (الهفوف)',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Eastern Province','المنطقة الشرقية','Jubail','الجبيل','saudi arabia','المملكة العربية السعودية','eastern province','المنطقة الشرقية','jubail','الجبيل',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Eastern Province','المنطقة الشرقية','Qatif','القطيف','saudi arabia','المملكة العربية السعودية','eastern province','المنطقة الشرقية','qatif','القطيف',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Eastern Province','المنطقة الشرقية','Ras Tanura','رأس تنورة','saudi arabia','المملكة العربية السعودية','eastern province','المنطقة الشرقية','ras tanura','راس تنورة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Eastern Province','المنطقة الشرقية','Hafr Al-Batin','حفر الباطن','saudi arabia','المملكة العربية السعودية','eastern province','المنطقة الشرقية','hafr al batin','حفر الباطن',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Qassim Province','منطقة القصيم','Buraidah','بريدة','saudi arabia','المملكة العربية السعودية','qassim province','منطقة القصيم','buraidah','بريدة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Qassim Province','منطقة القصيم','Unaizah','عنيزة','saudi arabia','المملكة العربية السعودية','qassim province','منطقة القصيم','unaizah','عنيزة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Qassim Province','منطقة القصيم','Al Rass','الرس','saudi arabia','المملكة العربية السعودية','qassim province','منطقة القصيم','al rass','الرس',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Qassim Province','منطقة القصيم','Al Mithnab','المذنب','saudi arabia','المملكة العربية السعودية','qassim province','منطقة القصيم','al mithnab','المذنب',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Qassim Province','منطقة القصيم','Al Bukayriyah','البكيرية','saudi arabia','المملكة العربية السعودية','qassim province','منطقة القصيم','al bukayriyah','البكيرية',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Asir Province','منطقة عسير','Abha','أبها','saudi arabia','المملكة العربية السعودية','asir province','منطقة عسير','abha','ابها',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Asir Province','منطقة عسير','Khamis Mushait','خميس مشيط','saudi arabia','المملكة العربية السعودية','asir province','منطقة عسير','khamis mushait','خميس مشيط',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Asir Province','منطقة عسير','Bisha','بيشة','saudi arabia','المملكة العربية السعودية','asir province','منطقة عسير','bisha','بيشة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Asir Province','منطقة عسير','Muhayil','محايل','saudi arabia','المملكة العربية السعودية','asir province','منطقة عسير','muhayil','محايل',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Asir Province','منطقة عسير','Sarat Abidah','سراة عبيدة','saudi arabia','المملكة العربية السعودية','asir province','منطقة عسير','sarat abidah','سراة عبيدة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Tabuk Province','منطقة تبوك','Tabuk','تبوك','saudi arabia','المملكة العربية السعودية','tabuk province','منطقة تبوك','tabuk','تبوك',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Tabuk Province','منطقة تبوك','Duba','ضباء','saudi arabia','المملكة العربية السعودية','tabuk province','منطقة تبوك','duba','ضباء',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Tabuk Province','منطقة تبوك','Umluj','أملج','saudi arabia','المملكة العربية السعودية','tabuk province','منطقة تبوك','umluj','املج',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Tabuk Province','منطقة تبوك','Haql','حقل','saudi arabia','المملكة العربية السعودية','tabuk province','منطقة تبوك','haql','حقل',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Tabuk Province','منطقة تبوك','NEOM','نيوم','saudi arabia','المملكة العربية السعودية','tabuk province','منطقة تبوك','neom','نيوم',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Hail Province','منطقة حائل','Hail','حائل','saudi arabia','المملكة العربية السعودية','hail province','منطقة حائل','hail','حائل',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Hail Province','منطقة حائل','Baqaa','بقعاء','saudi arabia','المملكة العربية السعودية','hail province','منطقة حائل','baqaa','بقعاء',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Hail Province','منطقة حائل','Al Ghazalah','الغزالة','saudi arabia','المملكة العربية السعودية','hail province','منطقة حائل','al ghazalah','الغزالة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Northern Borders','الحدود الشمالية','Arar','عرعر','saudi arabia','المملكة العربية السعودية','northern borders','الحدود الشمالية','arar','عرعر',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Northern Borders','الحدود الشمالية','Rafha','رفحاء','saudi arabia','المملكة العربية السعودية','northern borders','الحدود الشمالية','rafha','رفحاء',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Northern Borders','الحدود الشمالية','Turaif','طريف','saudi arabia','المملكة العربية السعودية','northern borders','الحدود الشمالية','turaif','طريف',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Jazan Province','منطقة جازان','Jazan','جازان','saudi arabia','المملكة العربية السعودية','jazan province','منطقة جازان','jazan','جازان',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Jazan Province','منطقة جازان','Sabya','صبيا','saudi arabia','المملكة العربية السعودية','jazan province','منطقة جازان','sabya','صبيا',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Jazan Province','منطقة جازان','Abu Arish','أبو عريش','saudi arabia','المملكة العربية السعودية','jazan province','منطقة جازان','abu arish','ابو عريش',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Jazan Province','منطقة جازان','Farasan','فرسان','saudi arabia','المملكة العربية السعودية','jazan province','منطقة جازان','farasan','فرسان',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Najran Province','منطقة نجران','Najran','نجران','saudi arabia','المملكة العربية السعودية','najran province','منطقة نجران','najran','نجران',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Najran Province','منطقة نجران','Sharurah','شرورة','saudi arabia','المملكة العربية السعودية','najran province','منطقة نجران','sharurah','شرورة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Najran Province','منطقة نجران','Habuna','حبونا','saudi arabia','المملكة العربية السعودية','najran province','منطقة نجران','habuna','حبونا',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Al Bahah Province','منطقة الباحة','Al Bahah','الباحة','saudi arabia','المملكة العربية السعودية','al bahah province','منطقة الباحة','al bahah','الباحة',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Al Bahah Province','منطقة الباحة','Baljurashi','بلجرشي','saudi arabia','المملكة العربية السعودية','al bahah province','منطقة الباحة','baljurashi','بلجرشي',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Al Bahah Province','منطقة الباحة','Al Mandaq','المندق','saudi arabia','المملكة العربية السعودية','al bahah province','منطقة الباحة','al mandaq','المندق',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Al Jouf Province','منطقة الجوف','Sakaka','سكاكا','saudi arabia','المملكة العربية السعودية','al jouf province','منطقة الجوف','sakaka','سكاكا',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Al Jouf Province','منطقة الجوف','Qurayyat','القريات','saudi arabia','المملكة العربية السعودية','al jouf province','منطقة الجوف','qurayyat','القريات',false),
  (1,'SA','Saudi Arabia','المملكة العربية السعودية','Al Jouf Province','منطقة الجوف','Dumat Al-Jandal','دومة الجندل','saudi arabia','المملكة العربية السعودية','al jouf province','منطقة الجوف','dumat al jandal','دومة الجندل',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','West Bay','الخليج الغربي','qatar','قطر','doha','الدوحة','west bay','الخليج الغربي',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','The Pearl','اللؤلؤة','qatar','قطر','doha','الدوحة','the pearl','اللؤلؤة',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Msheireb','مشيرب','qatar','قطر','doha','الدوحة','msheireb','مشيرب',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Al Sadd','السد','qatar','قطر','doha','الدوحة','al sadd','السد',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Bin Mahmoud','بن محمود','qatar','قطر','doha','الدوحة','bin mahmoud','بن محمود',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Al Waab','الوعب','qatar','قطر','doha','الدوحة','al waab','الوعب',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Aspire Zone','منطقة أسباير','qatar','قطر','doha','الدوحة','aspire zone','منطقة اسباير',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Old Airport','المطار القديم','qatar','قطر','doha','الدوحة','old airport','المطار القديم',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Najma','نجمة','qatar','قطر','doha','الدوحة','najma','نجمة',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Mansoura','المنصورة','qatar','قطر','doha','الدوحة','mansoura','المنصورة',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Al Mamoura','المعمورة','qatar','قطر','doha','الدوحة','al mamoura','المعمورة',false),
  (1,'QA','Qatar','قطر','Doha','الدوحة','Al Dafna','الدفنة','qatar','قطر','doha','الدوحة','al dafna','الدفنة',false),
  (1,'QA','Qatar','قطر','Al Rayyan','الريان','Al Rayyan','الريان','qatar','قطر','al rayyan','الريان','al rayyan','الريان',false),
  (1,'QA','Qatar','قطر','Al Rayyan','الريان','Education City','المدينة التعليمية','qatar','قطر','al rayyan','الريان','education city','المدينة التعليمية',false),
  (1,'QA','Qatar','قطر','Al Rayyan','الريان','Al Gharrafa','الغرافة','qatar','قطر','al rayyan','الريان','al gharrafa','الغرافة',false),
  (1,'QA','Qatar','قطر','Al Rayyan','الريان','Muaither','معيذر','qatar','قطر','al rayyan','الريان','muaither','معيذر',false),
  (1,'QA','Qatar','قطر','Al Rayyan','الريان','Bani Hajer','بني هاجر','qatar','قطر','al rayyan','الريان','bani hajer','بني هاجر',false),
  (1,'QA','Qatar','قطر','Al Rayyan','الريان','Al Luqta','اللقطة','qatar','قطر','al rayyan','الريان','al luqta','اللقطة',false),
  (1,'QA','Qatar','قطر','Al Wakrah','الوكرة','Al Wakrah','الوكرة','qatar','قطر','al wakrah','الوكرة','al wakrah','الوكرة',false),
  (1,'QA','Qatar','قطر','Al Wakrah','الوكرة','Al Wukair','الوكير','qatar','قطر','al wakrah','الوكرة','al wukair','الوكير',false),
  (1,'QA','Qatar','قطر','Al Wakrah','الوكرة','Mesaieed','مسيعيد','qatar','قطر','al wakrah','الوكرة','mesaieed','مسيعيد',false),
  (1,'QA','Qatar','قطر','Al Wakrah','الوكرة','Al Mashaf','المشاف','qatar','قطر','al wakrah','الوكرة','al mashaf','المشاف',false),
  (1,'QA','Qatar','قطر','Lusail','لوسيل','Lusail Marina','مارينا لوسيل','qatar','قطر','lusail','لوسيل','lusail marina','مارينا لوسيل',false),
  (1,'QA','Qatar','قطر','Lusail','لوسيل','Fox Hills','فوكس هيلز','qatar','قطر','lusail','لوسيل','fox hills','فوكس هيلز',false),
  (1,'QA','Qatar','قطر','Lusail','لوسيل','Qetaifan Island','جزيرة قطيفان','qatar','قطر','lusail','لوسيل','qetaifan island','جزيرة قطيفان',false),
  (1,'QA','Qatar','قطر','Al Khor','الخور','Al Khor','الخور','qatar','قطر','al khor','الخور','al khor','الخور',false),
  (1,'QA','Qatar','قطر','Al Khor','الخور','Al Thakhira','الذخيرة','qatar','قطر','al khor','الخور','al thakhira','الذخيرة',false),
  (1,'QA','Qatar','قطر','Umm Salal','أم صلال','Umm Salal Mohammed','أم صلال محمد','qatar','قطر','umm salal','ام صلال','umm salal mohammed','ام صلال محمد',false),
  (1,'QA','Qatar','قطر','Umm Salal','أم صلال','Umm Salal Ali','أم صلال علي','qatar','قطر','umm salal','ام صلال','umm salal ali','ام صلال علي',false),
  (1,'QA','Qatar','قطر','Al Daayen','الضعاين','Al Daayen','الضعاين','qatar','قطر','al daayen','الضعاين','al daayen','الضعاين',false),
  (1,'QA','Qatar','قطر','Al Daayen','الضعاين','Leabaib','لعبيب','qatar','قطر','al daayen','الضعاين','leabaib','لعبيب',false),
  (1,'QA','Qatar','قطر','Al Shamal','الشمال','Madinat Al Shamal','مدينة الشمال','qatar','قطر','al shamal','الشمال','madinat al shamal','مدينة الشمال',false),
  (1,'QA','Qatar','قطر','Al Shamal','الشمال',$n$Ar Ru'ays$n$,'الرويس','qatar','قطر','al shamal','الشمال',$n$ar ru'ays$n$,'الرويس',false),
  (1,'BH','Bahrain','البحرين','Capital','العاصمة','Manama','المنامة','bahrain','البحرين','capital','العاصمة','manama','المنامة',false),
  (1,'BH','Bahrain','البحرين','Capital','العاصمة','Juffair','الجفير','bahrain','البحرين','capital','العاصمة','juffair','الجفير',false),
  (1,'BH','Bahrain','البحرين','Capital','العاصمة','Adliya','العدلية','bahrain','البحرين','capital','العاصمة','adliya','العدلية',false),
  (1,'BH','Bahrain','البحرين','Capital','العاصمة','Seef','السيف','bahrain','البحرين','capital','العاصمة','seef','السيف',false),
  (1,'BH','Bahrain','البحرين','Capital','العاصمة','Hoora','الحورة','bahrain','البحرين','capital','العاصمة','hoora','الحورة',false),
  (1,'BH','Bahrain','البحرين','Capital','العاصمة','Gudaibiya','القضيبية','bahrain','البحرين','capital','العاصمة','gudaibiya','القضيبية',false),
  (1,'BH','Bahrain','البحرين','Capital','العاصمة','Salmaniya','السلمانية','bahrain','البحرين','capital','العاصمة','salmaniya','السلمانية',false),
  (1,'BH','Bahrain','البحرين','Capital','العاصمة','Diplomatic Area','المنطقة الدبلوماسية','bahrain','البحرين','capital','العاصمة','diplomatic area','المنطقة الدبلوماسية',false),
  (1,'BH','Bahrain','البحرين','Muharraq','المحرق','Muharraq City','مدينة المحرق','bahrain','البحرين','muharraq','المحرق','muharraq city','مدينة المحرق',false),
  (1,'BH','Bahrain','البحرين','Muharraq','المحرق','Hidd','الحد','bahrain','البحرين','muharraq','المحرق','hidd','الحد',false),
  (1,'BH','Bahrain','البحرين','Muharraq','المحرق','Arad','عراد','bahrain','البحرين','muharraq','المحرق','arad','عراد',false),
  (1,'BH','Bahrain','البحرين','Muharraq','المحرق','Galali','قلالي','bahrain','البحرين','muharraq','المحرق','galali','قلالي',false),
  (1,'BH','Bahrain','البحرين','Muharraq','المحرق','Busaiteen','البسيتين','bahrain','البحرين','muharraq','المحرق','busaiteen','البسيتين',false),
  (1,'BH','Bahrain','البحرين','Muharraq','المحرق','Amwaj Islands','جزر أمواج','bahrain','البحرين','muharraq','المحرق','amwaj islands','جزر امواج',false),
  (1,'BH','Bahrain','البحرين','Muharraq','المحرق','Dair','الدير','bahrain','البحرين','muharraq','المحرق','dair','الدير',false),
  (1,'BH','Bahrain','البحرين','Northern','الشمالية','Hamad Town','مدينة حمد','bahrain','البحرين','northern','الشمالية','hamad town','مدينة حمد',false),
  (1,'BH','Bahrain','البحرين','Northern','الشمالية','Budaiya','البديع','bahrain','البحرين','northern','الشمالية','budaiya','البديع',false),
  (1,'BH','Bahrain','البحرين','Northern','الشمالية','Saar','سار','bahrain','البحرين','northern','الشمالية','saar','سار',false),
  (1,'BH','Bahrain','البحرين','Northern','الشمالية','Janabiya','الجنبية','bahrain','البحرين','northern','الشمالية','janabiya','الجنبية',false),
  (1,'BH','Bahrain','البحرين','Northern','الشمالية','Jasra','الجسرة','bahrain','البحرين','northern','الشمالية','jasra','الجسرة',false),
  (1,'BH','Bahrain','البحرين','Northern','الشمالية','Diraz','الدراز','bahrain','البحرين','northern','الشمالية','diraz','الدراز',false),
  (1,'BH','Bahrain','البحرين','Northern','الشمالية','Bani Jamra','بني جمرة','bahrain','البحرين','northern','الشمالية','bani jamra','بني جمرة',false),
  (1,'BH','Bahrain','البحرين','Southern','الجنوبية','Riffa','الرفاع','bahrain','البحرين','southern','الجنوبية','riffa','الرفاع',false),
  (1,'BH','Bahrain','البحرين','Southern','الجنوبية','Isa Town','مدينة عيسى','bahrain','البحرين','southern','الجنوبية','isa town','مدينة عيسى',false),
  (1,'BH','Bahrain','البحرين','Southern','الجنوبية','Sitra','سترة','bahrain','البحرين','southern','الجنوبية','sitra','سترة',false),
  (1,'BH','Bahrain','البحرين','Southern','الجنوبية','Awali','عوالي','bahrain','البحرين','southern','الجنوبية','awali','عوالي',false),
  (1,'BH','Bahrain','البحرين','Southern','الجنوبية','Zallaq','الزلاق','bahrain','البحرين','southern','الجنوبية','zallaq','الزلاق',false),
  (1,'BH','Bahrain','البحرين','Southern','الجنوبية','Sakhir','الصخير','bahrain','البحرين','southern','الجنوبية','sakhir','الصخير',false),
  (1,'BH','Bahrain','البحرين','Southern','الجنوبية','Nuwaidrat','النويدرات','bahrain','البحرين','southern','الجنوبية','nuwaidrat','النويدرات',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Muttrah','مطرح','oman','عمان','muscat','مسقط','muttrah','مطرح',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Bawshar','بوشر','oman','عمان','muscat','مسقط','bawshar','بوشر',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Seeb','السيب','oman','عمان','muscat','مسقط','seeb','السيب',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Al Amerat','العامرات','oman','عمان','muscat','مسقط','al amerat','العامرات',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Qurum','القرم','oman','عمان','muscat','مسقط','qurum','القرم',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Madinat Sultan Qaboos','مدينة السلطان قابوس','oman','عمان','muscat','مسقط','madinat sultan qaboos','مدينة السلطان قابوس',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Al Khuwair','الخوير','oman','عمان','muscat','مسقط','al khuwair','الخوير',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Ruwi','روي','oman','عمان','muscat','مسقط','ruwi','روي',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Ghala','غلا','oman','عمان','muscat','مسقط','ghala','غلا',false),
  (1,'OM','Oman','عُمان','Muscat','مسقط','Al Mouj','الموج','oman','عمان','muscat','مسقط','al mouj','الموج',false),
  (1,'OM','Oman','عُمان','Dhofar','ظفار','Salalah','صلالة','oman','عمان','dhofar','ظفار','salalah','صلالة',false),
  (1,'OM','Oman','عُمان','Dhofar','ظفار','Mirbat','مرباط','oman','عمان','dhofar','ظفار','mirbat','مرباط',false),
  (1,'OM','Oman','عُمان','Dhofar','ظفار','Taqah','طاقة','oman','عمان','dhofar','ظفار','taqah','طاقة',false),
  (1,'OM','Oman','عُمان','Dhofar','ظفار','Thumrait','ثمريت','oman','عمان','dhofar','ظفار','thumrait','ثمريت',false),
  (1,'OM','Oman','عُمان','Musandam','مسندم','Khasab','خصب','oman','عمان','musandam','مسندم','khasab','خصب',false),
  (1,'OM','Oman','عُمان','Musandam','مسندم','Bukha','بخا','oman','عمان','musandam','مسندم','bukha','بخا',false),
  (1,'OM','Oman','عُمان','Musandam','مسندم','Dibba','دبا','oman','عمان','musandam','مسندم','dibba','دبا',false),
  (1,'OM','Oman','عُمان','Al Buraimi','البريمي','Al Buraimi','البريمي','oman','عمان','al buraimi','البريمي','al buraimi','البريمي',false),
  (1,'OM','Oman','عُمان','Al Buraimi','البريمي','Mahdah','محضة','oman','عمان','al buraimi','البريمي','mahdah','محضة',false),
  (1,'OM','Oman','عُمان','Ad Dakhiliyah','الداخلية','Nizwa','نزوى','oman','عمان','ad dakhiliyah','الداخلية','nizwa','نزوى',false),
  (1,'OM','Oman','عُمان','Ad Dakhiliyah','الداخلية','Bahla','بهلاء','oman','عمان','ad dakhiliyah','الداخلية','bahla','بهلاء',false),
  (1,'OM','Oman','عُمان','Ad Dakhiliyah','الداخلية','Izki','إزكي','oman','عمان','ad dakhiliyah','الداخلية','izki','ازكي',false),
  (1,'OM','Oman','عُمان','Ad Dakhiliyah','الداخلية','Samail','سمائل','oman','عمان','ad dakhiliyah','الداخلية','samail','سمائل',false),
  (1,'OM','Oman','عُمان','Ad Dakhiliyah','الداخلية','Adam','أدم','oman','عمان','ad dakhiliyah','الداخلية','adam','ادم',false),
  (1,'OM','Oman','عُمان','Al Batinah North','شمال الباطنة','Sohar','صحار','oman','عمان','al batinah north','شمال الباطنة','sohar','صحار',false),
  (1,'OM','Oman','عُمان','Al Batinah North','شمال الباطنة','Shinas','شناص','oman','عمان','al batinah north','شمال الباطنة','shinas','شناص',false),
  (1,'OM','Oman','عُمان','Al Batinah North','شمال الباطنة','Liwa','لوى','oman','عمان','al batinah north','شمال الباطنة','liwa','لوى',false),
  (1,'OM','Oman','عُمان','Al Batinah North','شمال الباطنة','Saham','صحم','oman','عمان','al batinah north','شمال الباطنة','saham','صحم',false),
  (1,'OM','Oman','عُمان','Al Batinah South','جنوب الباطنة','Rustaq','الرستاق','oman','عمان','al batinah south','جنوب الباطنة','rustaq','الرستاق',false),
  (1,'OM','Oman','عُمان','Al Batinah South','جنوب الباطنة','Barka','بركاء','oman','عمان','al batinah south','جنوب الباطنة','barka','بركاء',false),
  (1,'OM','Oman','عُمان','Al Batinah South','جنوب الباطنة','Nakhl','نخل','oman','عمان','al batinah south','جنوب الباطنة','nakhl','نخل',false),
  (1,'OM','Oman','عُمان','Al Batinah South','جنوب الباطنة','Al Awabi','العوابي','oman','عمان','al batinah south','جنوب الباطنة','al awabi','العوابي',false),
  (1,'OM','Oman','عُمان','Ash Sharqiyah North','شمال الشرقية','Ibra','إبراء','oman','عمان','ash sharqiyah north','شمال الشرقية','ibra','ابراء',false),
  (1,'OM','Oman','عُمان','Ash Sharqiyah North','شمال الشرقية','Bidiya','بدية','oman','عمان','ash sharqiyah north','شمال الشرقية','bidiya','بدية',false),
  (1,'OM','Oman','عُمان','Ash Sharqiyah North','شمال الشرقية','Al Mudhaibi','المضيبي','oman','عمان','ash sharqiyah north','شمال الشرقية','al mudhaibi','المضيبي',false),
  (1,'OM','Oman','عُمان','Ash Sharqiyah North','شمال الشرقية','Al Qabil','القابل','oman','عمان','ash sharqiyah north','شمال الشرقية','al qabil','القابل',false),
  (1,'OM','Oman','عُمان','Ash Sharqiyah South','جنوب الشرقية','Sur','صور','oman','عمان','ash sharqiyah south','جنوب الشرقية','sur','صور',false),
  (1,'OM','Oman','عُمان','Ash Sharqiyah South','جنوب الشرقية','Al Kamil Wal Wafi','الكامل والوافي','oman','عمان','ash sharqiyah south','جنوب الشرقية','al kamil wal wafi','الكامل والوافي',false),
  (1,'OM','Oman','عُمان','Ash Sharqiyah South','جنوب الشرقية','Jalan Bani Bu Ali','جعلان بني بو علي','oman','عمان','ash sharqiyah south','جنوب الشرقية','jalan bani bu ali','جعلان بني بو علي',false),
  (1,'OM','Oman','عُمان','Ash Sharqiyah South','جنوب الشرقية','Masirah','مصيرة','oman','عمان','ash sharqiyah south','جنوب الشرقية','masirah','مصيرة',false),
  (1,'OM','Oman','عُمان','Adh Dhahirah','الظاهرة','Ibri','عبري','oman','عمان','adh dhahirah','الظاهرة','ibri','عبري',false),
  (1,'OM','Oman','عُمان','Adh Dhahirah','الظاهرة','Yanqul','ينقل','oman','عمان','adh dhahirah','الظاهرة','yanqul','ينقل',false),
  (1,'OM','Oman','عُمان','Adh Dhahirah','الظاهرة','Dhank','ضنك','oman','عمان','adh dhahirah','الظاهرة','dhank','ضنك',false),
  (1,'OM','Oman','عُمان','Al Wusta','الوسطى','Haima','هيما','oman','عمان','al wusta','الوسطى','haima','هيما',false),
  (1,'OM','Oman','عُمان','Al Wusta','الوسطى','Duqm','الدقم','oman','عمان','al wusta','الوسطى','duqm','الدقم',false),
  (1,'OM','Oman','عُمان','Al Wusta','الوسطى','Mahout','محوت','oman','عمان','al wusta','الوسطى','mahout','محوت',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Achrafieh','الأشرفية','lebanon','لبنان','beirut','بيروت','achrafieh','الاشرفية',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Hamra','الحمراء','lebanon','لبنان','beirut','بيروت','hamra','الحمراء',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Verdun','فردان','lebanon','لبنان','beirut','بيروت','verdun','فردان',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Gemmayzeh','الجميزة','lebanon','لبنان','beirut','بيروت','gemmayzeh','الجميزة',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Mar Mikhael','مار مخايل','lebanon','لبنان','beirut','بيروت','mar mikhael','مار مخايل',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Badaro','بدارو','lebanon','لبنان','beirut','بيروت','badaro','بدارو',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Ras Beirut','رأس بيروت','lebanon','لبنان','beirut','بيروت','ras beirut','راس بيروت',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Downtown','وسط المدينة','lebanon','لبنان','beirut','بيروت','downtown','وسط المدينة',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Sodeco','السوديكو','lebanon','لبنان','beirut','بيروت','sodeco','السوديكو',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Mazraa','المزرعة','lebanon','لبنان','beirut','بيروت','mazraa','المزرعة',false),
  (1,'LB','Lebanon','لبنان','Beirut','بيروت','Tariq el Jdideh','طريق الجديدة','lebanon','لبنان','beirut','بيروت','tariq el jdideh','طريق الجديدة',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Jounieh','جونية','lebanon','لبنان','mount lebanon','جبل لبنان','jounieh','جونية',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Byblos (Jbeil)','جبيل','lebanon','لبنان','mount lebanon','جبل لبنان','byblos (jbeil)','جبيل',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Baabda','بعبدا','lebanon','لبنان','mount lebanon','جبل لبنان','baabda','بعبدا',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Aley','عاليه','lebanon','لبنان','mount lebanon','جبل لبنان','aley','عاليه',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Broummana','برمانا','lebanon','لبنان','mount lebanon','جبل لبنان','broummana','برمانا',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Beit Mery','بيت مري','lebanon','لبنان','mount lebanon','جبل لبنان','beit mery','بيت مري',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Dbayeh','ضبية','lebanon','لبنان','mount lebanon','جبل لبنان','dbayeh','ضبية',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Antelias','أنطلياس','lebanon','لبنان','mount lebanon','جبل لبنان','antelias','انطلياس',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Zalka','الزلقا','lebanon','لبنان','mount lebanon','جبل لبنان','zalka','الزلقا',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Jal el Dib','جل الديب','lebanon','لبنان','mount lebanon','جبل لبنان','jal el dib','جل الديب',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Hazmieh','الحازمية','lebanon','لبنان','mount lebanon','جبل لبنان','hazmieh','الحازمية',false),
  (1,'LB','Lebanon','لبنان','Mount Lebanon','جبل لبنان','Mansourieh','المنصورية','lebanon','لبنان','mount lebanon','جبل لبنان','mansourieh','المنصورية',false),
  (1,'LB','Lebanon','لبنان','North','الشمال','Tripoli','طرابلس','lebanon','لبنان','north','الشمال','tripoli','طرابلس',false),
  (1,'LB','Lebanon','لبنان','North','الشمال','Batroun','البترون','lebanon','لبنان','north','الشمال','batroun','البترون',false),
  (1,'LB','Lebanon','لبنان','North','الشمال','Koura','الكورة','lebanon','لبنان','north','الشمال','koura','الكورة',false),
  (1,'LB','Lebanon','لبنان','North','الشمال','Zgharta','زغرتا','lebanon','لبنان','north','الشمال','zgharta','زغرتا',false),
  (1,'LB','Lebanon','لبنان','North','الشمال','Bcharre','بشري','lebanon','لبنان','north','الشمال','bcharre','بشري',false),
  (1,'LB','Lebanon','لبنان','North','الشمال','Ehden','إهدن','lebanon','لبنان','north','الشمال','ehden','اهدن',false),
  (1,'LB','Lebanon','لبنان','Akkar','عكار','Halba','حلبا','lebanon','لبنان','akkar','عكار','halba','حلبا',false),
  (1,'LB','Lebanon','لبنان','Akkar','عكار','Bebnine','ببنين','lebanon','لبنان','akkar','عكار','bebnine','ببنين',false),
  (1,'LB','Lebanon','لبنان','Akkar','عكار','Qoubaiyat','القبيات','lebanon','لبنان','akkar','عكار','qoubaiyat','القبيات',false),
  (1,'LB','Lebanon','لبنان','Bekaa','البقاع','Zahlé','زحلة','lebanon','لبنان','bekaa','البقاع','zahlé','زحلة',false),
  (1,'LB','Lebanon','لبنان','Bekaa','البقاع','Chtaura','شتورا','lebanon','لبنان','bekaa','البقاع','chtaura','شتورا',false),
  (1,'LB','Lebanon','لبنان','Bekaa','البقاع','Anjar','عنجر','lebanon','لبنان','bekaa','البقاع','anjar','عنجر',false),
  (1,'LB','Lebanon','لبنان','Bekaa','البقاع','Rashaya','راشيا','lebanon','لبنان','bekaa','البقاع','rashaya','راشيا',false),
  (1,'LB','Lebanon','لبنان','Bekaa','البقاع','West Bekaa','البقاع الغربي','lebanon','لبنان','bekaa','البقاع','west bekaa','البقاع الغربي',false),
  (1,'LB','Lebanon','لبنان','Baalbek-Hermel','بعلبك الهرمل','Baalbek','بعلبك','lebanon','لبنان','baalbek hermel','بعلبك الهرمل','baalbek','بعلبك',false),
  (1,'LB','Lebanon','لبنان','Baalbek-Hermel','بعلبك الهرمل','Hermel','الهرمل','lebanon','لبنان','baalbek hermel','بعلبك الهرمل','hermel','الهرمل',false),
  (1,'LB','Lebanon','لبنان','South','الجنوب','Sidon (Saida)','صيدا','lebanon','لبنان','south','الجنوب','sidon (saida)','صيدا',false),
  (1,'LB','Lebanon','لبنان','South','الجنوب','Tyre (Sour)','صور','lebanon','لبنان','south','الجنوب','tyre (sour)','صور',false),
  (1,'LB','Lebanon','لبنان','South','الجنوب','Jezzine','جزين','lebanon','لبنان','south','الجنوب','jezzine','جزين',false),
  (1,'LB','Lebanon','لبنان','Nabatieh','النبطية','Nabatieh','النبطية','lebanon','لبنان','nabatieh','النبطية','nabatieh','النبطية',false),
  (1,'LB','Lebanon','لبنان','Nabatieh','النبطية','Hasbaya','حاصبيا','lebanon','لبنان','nabatieh','النبطية','hasbaya','حاصبيا',false),
  (1,'LB','Lebanon','لبنان','Nabatieh','النبطية','Marjayoun','مرجعيون','lebanon','لبنان','nabatieh','النبطية','marjayoun','مرجعيون',false),
  (1,'LB','Lebanon','لبنان','Nabatieh','النبطية','Bint Jbeil','بنت جبيل','lebanon','لبنان','nabatieh','النبطية','bint jbeil','بنت جبيل',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Abdoun','عبدون','jordan','الاردن','amman','عمان','abdoun','عبدون',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Sweifieh','الصويفية','jordan','الاردن','amman','عمان','sweifieh','الصويفية',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Jabal Amman','جبل عمان','jordan','الاردن','amman','عمان','jabal amman','جبل عمان',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Shmeisani','الشميساني','jordan','الاردن','amman','عمان','shmeisani','الشميساني',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Khalda','خلدا','jordan','الاردن','amman','عمان','khalda','خلدا',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Dabouq','دابوق','jordan','الاردن','amman','عمان','dabouq','دابوق',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Tla Al-Ali','تلاع العلي','jordan','الاردن','amman','عمان','tla al ali','تلاع العلي',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Marj Al-Hamam','مرج الحمام','jordan','الاردن','amman','عمان','marj al hamam','مرج الحمام',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Jubeiha','الجبيهة','jordan','الاردن','amman','عمان','jubeiha','الجبيهة',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Deir Ghbar','دير غبار','jordan','الاردن','amman','عمان','deir ghbar','دير غبار',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Um Uthaina','أم أذينة','jordan','الاردن','amman','عمان','um uthaina','ام اذينة',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Mecca Street','شارع مكة','jordan','الاردن','amman','عمان','mecca street','شارع مكة',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Wadi Saqra','وادي صقرة','jordan','الاردن','amman','عمان','wadi saqra','وادي صقرة',false),
  (1,'JO','Jordan','الأردن','Amman','عمّان','Rabieh','الرابية','jordan','الاردن','amman','عمان','rabieh','الرابية',false),
  (1,'JO','Jordan','الأردن','Zarqa','الزرقاء','Zarqa','الزرقاء','jordan','الاردن','zarqa','الزرقاء','zarqa','الزرقاء',false),
  (1,'JO','Jordan','الأردن','Zarqa','الزرقاء','Russeifa','الرصيفة','jordan','الاردن','zarqa','الزرقاء','russeifa','الرصيفة',false),
  (1,'JO','Jordan','الأردن','Zarqa','الزرقاء','Hashemiyah','الهاشمية','jordan','الاردن','zarqa','الزرقاء','hashemiyah','الهاشمية',false),
  (1,'JO','Jordan','الأردن','Irbid','إربد','Irbid','إربد','jordan','الاردن','irbid','اربد','irbid','اربد',false),
  (1,'JO','Jordan','الأردن','Irbid','إربد','Ramtha','الرمثا','jordan','الاردن','irbid','اربد','ramtha','الرمثا',false),
  (1,'JO','Jordan','الأردن','Irbid','إربد','Kura','الكورة','jordan','الاردن','irbid','اربد','kura','الكورة',false),
  (1,'JO','Jordan','الأردن','Irbid','إربد','Bani Kinanah','بني كنانة','jordan','الاردن','irbid','اربد','bani kinanah','بني كنانة',false),
  (1,'JO','Jordan','الأردن','Aqaba','العقبة','Aqaba City','مدينة العقبة','jordan','الاردن','aqaba','العقبة','aqaba city','مدينة العقبة',false),
  (1,'JO','Jordan','الأردن','Aqaba','العقبة','Quwayrah','القويرة','jordan','الاردن','aqaba','العقبة','quwayrah','القويرة',false),
  (1,'JO','Jordan','الأردن','Balqa','البلقاء','Salt','السلط','jordan','الاردن','balqa','البلقاء','salt','السلط',false),
  (1,'JO','Jordan','الأردن','Balqa','البلقاء','Fuheis','الفحيص','jordan','الاردن','balqa','البلقاء','fuheis','الفحيص',false),
  (1,'JO','Jordan','الأردن','Balqa','البلقاء','Mahis','ماحص','jordan','الاردن','balqa','البلقاء','mahis','ماحص',false),
  (1,'JO','Jordan','الأردن','Balqa','البلقاء','Deir Alla','دير علا','jordan','الاردن','balqa','البلقاء','deir alla','دير علا',false),
  (1,'JO','Jordan','الأردن','Madaba','مادبا','Madaba','مادبا','jordan','الاردن','madaba','مادبا','madaba','مادبا',false),
  (1,'JO','Jordan','الأردن','Madaba','مادبا','Dhiban','ذيبان','jordan','الاردن','madaba','مادبا','dhiban','ذيبان',false),
  (1,'JO','Jordan','الأردن','Karak','الكرك','Karak','الكرك','jordan','الاردن','karak','الكرك','karak','الكرك',false),
  (1,'JO','Jordan','الأردن','Karak','الكرك',$n$Mu'tah$n$,'مؤتة','jordan','الاردن','karak','الكرك',$n$mu'tah$n$,'مؤتة',false),
  (1,'JO','Jordan','الأردن','Karak','الكرك','Al Qasr','القصر','jordan','الاردن','karak','الكرك','al qasr','القصر',false),
  (1,'JO','Jordan','الأردن','Tafilah','الطفيلة','Tafilah','الطفيلة','jordan','الاردن','tafilah','الطفيلة','tafilah','الطفيلة',false),
  (1,'JO','Jordan','الأردن','Tafilah','الطفيلة','Bseira','بصيرا','jordan','الاردن','tafilah','الطفيلة','bseira','بصيرا',false),
  (1,'JO','Jordan','الأردن',$n$Ma'an$n$,'معان',$n$Ma'an$n$,'معان','jordan','الاردن',$n$ma'an$n$,'معان',$n$ma'an$n$,'معان',false),
  (1,'JO','Jordan','الأردن',$n$Ma'an$n$,'معان','Petra (Wadi Musa)','البتراء (وادي موسى)','jordan','الاردن',$n$ma'an$n$,'معان','petra (wadi musa)','البتراء (وادي موسى)',false),
  (1,'JO','Jordan','الأردن',$n$Ma'an$n$,'معان','Shoubak','الشوبك','jordan','الاردن',$n$ma'an$n$,'معان','shoubak','الشوبك',false),
  (1,'JO','Jordan','الأردن','Mafraq','المفرق','Mafraq','المفرق','jordan','الاردن','mafraq','المفرق','mafraq','المفرق',false),
  (1,'JO','Jordan','الأردن','Mafraq','المفرق','Northern Badia','البادية الشمالية','jordan','الاردن','mafraq','المفرق','northern badia','البادية الشمالية',false),
  (1,'JO','Jordan','الأردن','Jerash','جرش','Jerash','جرش','jordan','الاردن','jerash','جرش','jerash','جرش',false),
  (1,'JO','Jordan','الأردن','Jerash','جرش','Souf','سوف','jordan','الاردن','jerash','جرش','souf','سوف',false),
  (1,'JO','Jordan','الأردن','Ajloun','عجلون','Ajloun','عجلون','jordan','الاردن','ajloun','عجلون','ajloun','عجلون',false),
  (1,'JO','Jordan','الأردن','Ajloun','عجلون','Kufranja','كفرنجة','jordan','الاردن','ajloun','عجلون','kufranja','كفرنجة',false)
ON CONFLICT (geo_version,country_code,governorate_en,area_en) DO NOTHING;

INSERT INTO private.shipping_governorate_alias(alias_key,country_code,governorate_en) VALUES
  ('hawally','KW','Hawalli')
ON CONFLICT (alias_key,country_code) DO NOTHING;

INSERT INTO private.shipping_area_alias(alias_key,country_code,governorate_en,area_en) VALUES
  ('sabah al ahmad','KW','Ahmadi','Sabah Al Ahmed'),
  ('sabah al ahmad city','KW','Ahmadi','Sabah Al Ahmed'),
  ('al wafra','KW','Ahmadi','Wafra'),
  ('al wafra farms','KW','Ahmadi','Wafra Farms'),
  ('ali sabah al salem','KW','Ahmadi','Ali Al-Salem'),
  ('al khairan','KW','Ahmadi','Khairan'),
  ('shuaibah','KW','Ahmadi','Shuaiba'),
  ('shuaybah','KW','Ahmadi','Shuaiba'),
  ('zour','KW','Ahmadi','Zoor'),
  ('al zour','KW','Ahmadi','Zoor'),
  ('al zoor','KW','Ahmadi','Zoor'),
  ('mina abdulla','KW','Ahmadi','Mina Abdullah'),
  ('ميناء عبد الله','KW','Ahmadi','Mina Abdullah'),
  ('abdulla port','KW','Ahmadi','Abdullah Port'),
  ('ميناء عبد الله (الميناء)','KW','Ahmadi','Abdullah Port'),
  ('julia','KW','Ahmadi','Julaia'),
  ('julia (julaia)','KW','Ahmadi','Julaia'),
  ($n$julai'a$n$,'KW','Ahmadi','Julaia'),
  ('julaiya','KW','Ahmadi','Julaia'),
  ('nuwaseeb','KW','Ahmadi','Nuwaiseeb'),
  ('abdaly','KW','Jahra','Abdali'),
  ('al abdali','KW','Jahra','Abdali'),
  ('al mutla','KW','Jahra','Mutla'),
  ('mutlaa','KW','Jahra','Mutla'),
  ('al mutlaa','KW','Jahra','Mutla'),
  ('kabad','KW','Jahra','Kabd'),
  ('al salmi','KW','Jahra','Salmi'),
  ('hawally','KW','Hawalli','Hawalli')
ON CONFLICT (alias_key,country_code,governorate_en) DO NOTHING;

COMMENT ON TABLE private.shipping_area_lookup IS
  'The mirror of src/lib/regionsData.ts: country, governorate and area in English and Arabic, with the fifteen distant Kuwait areas marked.';
COMMENT ON TABLE private.shipping_area_alias IS
  'The accepted spellings of places that are already in the lookup. No fuzzy and no substring matching.';

-- The canonical destination of an address.
--
-- Kuwait sends the area as the city; the other seven countries send the
-- governorate as the city and keep the area beside it. A city that names
-- another place is refused rather than quietly corrected.
CREATE OR REPLACE FUNCTION private.shipping_resolve_destination(p_country text,p_governorate text,p_city text,p_area text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE
  v_country_code text; v_country_en text;
  v_gov_en text; v_area_en text; v_city_en text; v_far boolean;
  v_country_key text; v_gov_key text; v_area_key text; v_city_key text;
BEGIN
  v_country_key:=private.shipping_normalize_name(p_country);
  SELECT c.country_code,c.country_en INTO v_country_code,v_country_en
    FROM private.shipping_country_lookup c WHERE v_country_key=ANY(c.country_keys);
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','unknown_country'); END IF;

  v_gov_key:=private.shipping_normalize_name(p_governorate);
  SELECT l.governorate_en INTO v_gov_en FROM private.shipping_area_lookup l
    WHERE l.country_code=v_country_code
      AND (l.governorate_key=v_gov_key OR l.governorate_key_ar=v_gov_key)
    LIMIT 1;
  IF NOT FOUND THEN
    SELECT a.governorate_en INTO v_gov_en FROM private.shipping_governorate_alias a
      WHERE a.country_code=v_country_code AND a.alias_key=v_gov_key;
  END IF;
  IF v_gov_en IS NULL THEN RETURN jsonb_build_object('ok',false,'reason','unknown_governorate'); END IF;

  v_area_key:=private.shipping_normalize_name(p_area);
  v_far:=NULL;
  SELECT l.area_en,l.is_far INTO v_area_en,v_far FROM private.shipping_area_lookup l
    WHERE l.country_code=v_country_code AND l.governorate_en=v_gov_en
      AND (l.area_key=v_area_key OR l.area_key_ar=v_area_key)
    LIMIT 1;
  IF NOT FOUND THEN
    SELECT a.area_en INTO v_area_en FROM private.shipping_area_alias a
      WHERE a.country_code=v_country_code AND a.governorate_en=v_gov_en AND a.alias_key=v_area_key;
    IF FOUND THEN
      SELECT l.is_far INTO v_far FROM private.shipping_area_lookup l
        WHERE l.country_code=v_country_code AND l.governorate_en=v_gov_en AND l.area_en=v_area_en;
    END IF;
  END IF;
  IF v_area_en IS NULL THEN
    RETURN jsonb_build_object('ok',false,'reason','unknown_area');
  END IF;

  v_city_key:=private.shipping_normalize_name(p_city);
  IF v_country_code='KW' THEN
    SELECT l.area_en INTO v_city_en FROM private.shipping_area_lookup l
      WHERE l.country_code=v_country_code AND l.governorate_en=v_gov_en
        AND (l.area_key=v_city_key OR l.area_key_ar=v_city_key)
      LIMIT 1;
    IF NOT FOUND THEN
      SELECT a.area_en INTO v_city_en FROM private.shipping_area_alias a
        WHERE a.country_code=v_country_code AND a.governorate_en=v_gov_en AND a.alias_key=v_city_key;
    END IF;
    IF v_city_en IS NULL THEN
      RETURN jsonb_build_object('ok',false,'reason','invalid_city');
    END IF;
    IF v_city_en<>v_area_en THEN
      RETURN jsonb_build_object('ok',false,'reason','city_area_mismatch');
    END IF;
    v_city_en:=v_area_en;
  ELSE
    SELECT l.governorate_en INTO v_city_en FROM private.shipping_area_lookup l
      WHERE l.country_code=v_country_code
        AND (l.governorate_key=v_city_key OR l.governorate_key_ar=v_city_key)
      LIMIT 1;
    IF NOT FOUND THEN
      SELECT a.governorate_en INTO v_city_en FROM private.shipping_governorate_alias a
        WHERE a.country_code=v_country_code AND a.alias_key=v_city_key;
    END IF;
    IF v_city_en IS NULL THEN
      RETURN jsonb_build_object('ok',false,'reason','invalid_city');
    END IF;
    IF v_city_en<>v_gov_en THEN
      RETURN jsonb_build_object('ok',false,'reason','city_governorate_mismatch');
    END IF;
    v_city_en:=v_gov_en;
  END IF;

  RETURN jsonb_build_object('ok',true,'country',v_country_en,'country_code',v_country_code,
    'governorate',v_gov_en,'city',v_city_en,'area',v_area_en,'far',coalesce(v_far,false));
END
$fn$;

-- True when a place is one of the fifteen distant Kuwait areas.
CREATE OR REPLACE FUNCTION private.shipping_is_far_area(p_area text)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_key text; v_far boolean;
BEGIN
  v_key:=private.shipping_normalize_name(p_area);
  IF v_key IS NULL OR v_key='' THEN RETURN false; END IF;
  SELECT l.is_far INTO v_far FROM private.shipping_area_lookup l
    WHERE l.country_code='KW' AND (l.area_key=v_key OR l.area_key_ar=v_key)
    LIMIT 1;
  IF FOUND THEN RETURN coalesce(v_far,false); END IF;
  SELECT l.is_far INTO v_far FROM private.shipping_area_lookup l
    JOIN private.shipping_area_alias a ON a.country_code=l.country_code
      AND a.governorate_en=l.governorate_en AND a.area_en=l.area_en
    WHERE l.country_code='KW' AND a.alias_key=v_key
    LIMIT 1;
  RETURN coalesce(v_far,false);
END
$fn$;

-- ---------------------------------------------------------------------------
-- 4. The offer the storefront reads
-- ---------------------------------------------------------------------------
-- Read only, no arguments, no write. It returns the canonical policy and the
-- server instant, and nothing else: no purchaser data and no integration
-- access.
CREATE OR REPLACE FUNCTION public.get_shipping_offer()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_policy jsonb;
BEGIN
  v_policy:=private.shipping_policy_read();
  RETURN jsonb_build_object('shipping_policy',v_policy,
    'server_time',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'));
END
$fn$;
COMMENT ON FUNCTION public.get_shipping_offer() IS
  'The current shipping policy and the server instant. Read only: it takes no arguments and writes nothing.';

REVOKE ALL ON FUNCTION public.get_shipping_offer() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shipping_offer() TO anon, authenticated;

-- The shared policy lock. A checkout holds it while it prices an order, so
-- a policy save cannot slip between the read and the write. It is taken
-- before the product rows are locked, so a shopper never waits on an admin
-- save that is still waiting for a row.
CREATE OR REPLACE FUNCTION private.shipping_lock_policy_shared()
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
  PERFORM pg_advisory_xact_lock_shared(20261223,3);
END
$fn$;

-- The delivery fee of a frozen policy, in fils. The rates are part of the
-- frozen version of the quote, so a policy that changed later never changes
-- the fee of an order that already exists.
CREATE OR REPLACE FUNCTION private.shipping_fee_from_policy(p_policy jsonb,p_net_fils bigint,p_speed text)
RETURNS bigint LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v_threshold bigint;
BEGIN
  IF p_policy->>'mode'='free_all' THEN RETURN 0; END IF;
  IF p_policy->>'mode'='free_above_threshold' THEN
    v_threshold:=round(coalesce((p_policy->>'freeThresholdKwd')::numeric,0)*1000);
  ELSE
    v_threshold:=0;
  END IF;
  IF v_threshold>0 AND p_net_fils>=v_threshold THEN RETURN 0; END IF;
  IF p_speed='same_day' THEN RETURN 1500; END IF;
  RETURN 1250;
END
$fn$;

-- The stored order result. A legacy order answers with a null speed and a
-- zero fee; a v2 order answers with the speed and the fee it was frozen
-- with. No shipping_area and no policy are ever returned for a stored order.
CREATE OR REPLACE FUNCTION private.checkout_order_result(p_status text,p_order public.orders,p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v_result jsonb;
BEGIN
  v_result:=jsonb_build_object('status',p_status,'order_id',p_order.id,'order_number',p_order.order_number,
    'subtotal_millis',(p_order.subtotal*1000)::bigint,'discount_millis',(p_order.discount_amount*1000)::bigint,
    'total_millis',(p_order.total*1000)::bigint,'payment_status',p_order.payment_status,
    'delivery_speed',p_order.delivery_speed,
    'delivery_fee_millis',(coalesce(p_order.delivery_fee,0)*1000)::bigint);
  IF p_reason IS NOT NULL THEN v_result:=v_result||jsonb_build_object('reason',p_reason); END IF;
  RETURN v_result;
END
$fn$;

-- The one quote_changed builder. Both fresh creation and replay supersession
-- answer through it, so the two shapes cannot drift: the recalculated items
-- and amounts of the delta, then — for a v2 request only — the SQL-derived
-- delivery proposal with an explicit coupon_invalid boolean, and the
-- fee-inclusive total last, overriding the helper's net-only total. p_order
-- is NULL on the fresh path (nothing exists yet) and the stored order on the
-- replay path, which keeps the existing order fields on that answer.
CREATE OR REPLACE FUNCTION private.checkout_quote_changed(
  p_order public.orders,p_priced jsonb,p_subtotal numeric,p_discount numeric,p_reason text,
  p_coupon_invalid boolean,p_is_v2 boolean,p_policy jsonb,p_speed text,p_fee bigint,
  p_area text,p_server_time text,p_total_fils bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v_delta jsonb; v_result jsonb;
BEGIN
  v_delta:=private.checkout_quote_delta(p_priced,p_subtotal,p_discount,p_reason);
  IF p_order.id IS NULL THEN
    v_result:=v_delta;
  ELSE
    v_result:=private.checkout_order_result('quote_changed',p_order,p_reason)
      ||jsonb_build_object('subtotal_millis',(p_subtotal*1000)::bigint,
        'discount_millis',(p_discount*1000)::bigint,'items',v_delta->'items');
  END IF;
  IF p_is_v2 THEN
    v_result:=v_result||jsonb_build_object('coupon_invalid',coalesce(p_coupon_invalid,false),
      'delivery_speed',p_speed,'delivery_fee_millis',p_fee,'shipping_area',p_area,
      'shipping_policy',p_policy,'server_time',p_server_time);
  END IF;
  RETURN v_result||jsonb_build_object('total_millis',p_total_fils);
END
$fn$;
-- ---------------------------------------------------------------------------
-- 5. The offer that is on the table now
-- ---------------------------------------------------------------------------
-- The lawful speed under a policy, the fee that belongs to it and the total
-- that follows. The rates are fixed by the frozen version of the quote.
CREATE OR REPLACE FUNCTION private.shipping_current_offer(
  p_policy jsonb,p_country_code text,p_far boolean,p_requested_speed text,
  p_net_fils bigint,p_instant timestamptz)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_elig jsonb; v_threshold bigint:=0; v_free boolean; v_speed text; v_fee bigint;
BEGIN
  v_elig:=private.shipping_eligibility(p_policy,p_country_code,p_far,p_instant);
  IF p_policy->>'mode'='free_above_threshold' THEN
    v_threshold:=round(coalesce((p_policy->>'freeThresholdKwd')::numeric,0)*1000);
  END IF;
  v_free:=(p_policy->>'mode'='free_all') OR (v_threshold>0 AND p_net_fils>=v_threshold);
  v_speed:=CASE WHEN p_requested_speed='same_day' AND coalesce((v_elig->>'eligible')::boolean,false)
    THEN 'same_day' ELSE 'next_day' END;
  IF v_free THEN
    v_fee:=0;
  ELSE
    v_fee:=CASE WHEN v_speed='same_day' THEN 1500 ELSE 1250 END;
  END IF;
  RETURN jsonb_build_object('speed',v_speed,'fee_millis',v_fee,'total_millis',p_net_fils+v_fee,
    'threshold_millis',v_threshold,'free',v_free,
    'eligible',coalesce((v_elig->>'eligible')::boolean,false),'reason',v_elig->>'reason');
END
$fn$;

-- ---------------------------------------------------------------------------
-- 6. Atomic order creation
-- ---------------------------------------------------------------------------
-- One transaction: input validation, hold check, server-side pricing, coupon
-- quote, orders + order_items + session insert, internal notification.
--
-- A v1 request carries the three amounts only. A v2 request also carries the
-- delivery offer, and the server then knows which speed, which fee, which
-- policy and which area the shopper confirmed. An old client can still
-- create an order while delivery is free for everyone; under any other mode
-- it is told to upgrade, once, without a price-change loop.
CREATE OR REPLACE FUNCTION public.create_checkout_order(
  p_checkout_key uuid,p_customer jsonb,p_items jsonb,p_coupon_code text,
  p_expected_quote jsonb,p_payment_session_token text,p_language text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,pg_temp AS $$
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
  v_stale_orders uuid[]; v_stale_id uuid; v_reason text;
  -- The delivery offer of a v2 request.
  v_is_v2 boolean:=false;
  v_exp_policy jsonb; v_exp_area text; v_exp_speed text; v_exp_fee bigint:=0;
  v_policy jsonb; v_dest jsonb; v_offer jsonb; v_country_code text;
  v_area_canonical text; v_far boolean:=false; v_elig jsonb;
  v_fee bigint:=0; v_speed_out text:='next_day'; v_net_fils bigint:=0; v_total_fils bigint:=0;
  v_coupon_invalid boolean:=false; v_now timestamptz; v_snapshot jsonb; v_server_time text;
BEGIN
  -- Bounded: a shopper never waits on a lock for longer than this.
  SET LOCAL lock_timeout = '3s';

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

  -- A v2 request carries the delivery offer with the amounts. The four
  -- shipping fields travel together: a partial shape is refused.
  v_is_v2:=(p_expected_quote ? 'delivery_speed') OR (p_expected_quote ? 'delivery_fee_millis')
    OR (p_expected_quote ? 'shipping_policy') OR (p_expected_quote ? 'shipping_area');
  IF v_is_v2 THEN
    IF p_expected_quote-ARRAY['subtotal_millis','discount_millis','total_millis','delivery_speed',
        'delivery_fee_millis','shipping_policy','shipping_area']<>'{}'::jsonb
      OR NOT (p_expected_quote ?& ARRAY['delivery_speed','delivery_fee_millis','shipping_policy','shipping_area']) THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_quote';
    END IF;
    IF jsonb_typeof(p_expected_quote->'delivery_speed') IS DISTINCT FROM 'string'
      OR p_expected_quote->>'delivery_speed' NOT IN ('next_day','same_day')
      OR jsonb_typeof(p_expected_quote->'delivery_fee_millis') IS DISTINCT FROM 'number'
      OR (p_expected_quote->>'delivery_fee_millis') !~ '^[0-9]{1,9}$'
      OR jsonb_typeof(p_expected_quote->'shipping_area') IS DISTINCT FROM 'string'
      OR length(btrim(p_expected_quote->>'shipping_area'))=0
      OR length(btrim(p_expected_quote->>'shipping_area'))>200
      OR jsonb_typeof(p_expected_quote->'shipping_policy') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_quote';
    END IF;
    BEGIN
      v_exp_policy:=private.shipping_policy_canonical(p_expected_quote->'shipping_policy');
    EXCEPTION WHEN SQLSTATE '22023' THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_quote';
    END;
    v_exp_area:=btrim(p_expected_quote->>'shipping_area');
    v_exp_speed:=p_expected_quote->>'delivery_speed';
    v_exp_fee:=(p_expected_quote->>'delivery_fee_millis')::bigint;
  ELSE
    IF p_expected_quote-ARRAY['subtotal_millis','discount_millis','total_millis']<>'{}'::jsonb THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_quote';
    END IF;
  END IF;

  -- Server-side fingerprint over the normalized request. A v1 request keeps
  -- the digest it always had, so a session that is open across the upgrade
  -- still matches.
  IF v_is_v2 THEN
    v_hash:=encode(sha256(convert_to(jsonb_build_object('version',2,'actor',coalesce(v_actor::text,'guest'),
      'customer',v_customer,'items',v_norm,'coupon',coalesce(v_code,''),'quote',v_exp,
      'shipping',jsonb_build_object('speed',v_exp_speed,'fee_millis',v_exp_fee,'policy',v_exp_policy,
        'area',v_exp_area),'language',v_language,'token',coalesce(v_token_hash,''))::text,'UTF8')),'hex');
  ELSE
    v_hash:=encode(sha256(convert_to(jsonb_build_object('version',1,'actor',coalesce(v_actor::text,'guest'),
      'customer',v_customer,'items',v_norm,'coupon',coalesce(v_code,''),'quote',v_exp,
      'language',v_language,'token',coalesce(v_token_hash,''))::text,'UTF8')),'hex');
  END IF;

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
    -- The order is locked before anything is priced, so two replays of the
    -- same key cannot both decide what the order is worth.
    SELECT * INTO v_order FROM public.orders WHERE id=v_session.order_id FOR UPDATE;
    IF NOT FOUND OR (v_session.customer_id IS NULL
      AND (v_token_hash IS NULL OR v_order.payment_session_token_hash IS DISTINCT FROM v_token_hash)) THEN
      RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='checkout_key_conflict';
    END IF;
    -- The session is read again under the order lock, in the one lock order
    -- every path here follows (order, then session, then attempts). A
    -- supersession that committed in between is never answered with the
    -- stale row: an old copy saying otherwise cannot produce a reused reply.
    SELECT * INTO v_session FROM private.checkout_sessions WHERE checkout_key=p_checkout_key FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='checkout_key_conflict'; END IF;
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
    -- order can be paid again. The shared policy lock comes before the
    -- product rows. A drifted order is never repriced in place.
    PERFORM private.shipping_lock_policy_shared();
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
      -- Nothing moved: the stored terms stand, with the speed and the fee
      -- the order was frozen with.
      RETURN private.checkout_order_result('reused',v_order);
    END IF;
    -- The order has to be replaced. A legacy order cannot be replaced under
    -- a policy that charges for delivery: the shopper is told to upgrade
    -- instead of being shown a delta that is not true.
    v_policy:=private.shipping_policy_read();
    IF v_order.shipping_policy_snapshot IS NULL AND v_policy->>'mode'<>'free_all' THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_upgrade_required';
    END IF;
    -- A coupon that is refused now is said on the delta, priced at zero and
    -- recomputed into the delivery offer on that basis.
    v_coupon_invalid:=NOT (v_quote->>'ok')::boolean
      AND (v_session.coupon_id IS NOT NULL OR v_code IS NOT NULL);
    IF v_coupon_invalid THEN v_discount:=0; END IF;
    v_now:=clock_timestamp();
    v_server_time:=to_char(v_now AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
    IF v_is_v2 THEN
      v_dest:=private.shipping_resolve_destination(v_customer->>'country',v_customer->>'governorate',
        v_customer->>'city',v_customer->>'area');
      IF NOT coalesce((v_dest->>'ok')::boolean,false) THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_destination';
      END IF;
      v_country_code:=v_dest->>'country_code';
      v_area_canonical:=v_dest->>'area';
      v_far:=coalesce((v_dest->>'far')::boolean,false);
      v_net_fils:=(v_subtotal*1000)::bigint-(v_discount*1000)::bigint;
      -- A replacement is always offered as Next Day — the safe proposal the
      -- contract names for a supersession — with the fee-inclusive total.
      v_offer:=private.shipping_current_offer(v_policy,v_country_code,v_far,'next_day',v_net_fils,v_now);
      v_speed_out:=v_offer->>'speed';
      v_fee:=(v_offer->>'fee_millis')::bigint;
      v_total_fils:=v_net_fils+v_fee;
    ELSE
      v_fee:=0;
      v_total_fils:=(v_subtotal*1000)::bigint-(v_discount*1000)::bigint;
    END IF;
    -- The session is superseded before its attempts are closed: the one
    -- order of mutation every path here follows.
    UPDATE private.checkout_sessions SET superseded_at=now() WHERE checkout_key=p_checkout_key;
    PERFORM private.checkout_close_open_attempts(v_order.id);
    RETURN private.checkout_quote_changed(v_order,v_priced,v_subtotal,v_discount,v_reason,
      v_coupon_invalid,v_is_v2,v_policy,v_speed_out,v_fee,v_area_canonical,v_server_time,v_total_fils);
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

  -- The shared policy lock comes before the product rows, and the policy is
  -- read after it, in its own statement. A policy save that committed
  -- before the lock is taken is the one that counts.
  PERFORM private.shipping_lock_policy_shared();
  v_policy:=private.shipping_policy_read();

  -- An old client may only create an order while delivery is free for
  -- everyone. This is not a price change: the shopper is told to upgrade,
  -- once, and is not sent round a price-change loop.
  IF NOT v_is_v2 AND v_policy->>'mode'<>'free_all' THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_upgrade_required';
  END IF;

  -- The destination of a v2 request. Kuwait sends the area as the city, the
  -- other seven countries send the governorate; a city that names another
  -- place is refused.
  IF v_is_v2 THEN
    v_dest:=private.shipping_resolve_destination(v_customer->>'country',v_customer->>'governorate',
      v_customer->>'city',v_customer->>'area');
    IF NOT coalesce((v_dest->>'ok')::boolean,false) THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_destination';
    END IF;
    v_country_code:=v_dest->>'country_code';
    v_area_canonical:=v_dest->>'area';
    v_far:=coalesce((v_dest->>'far')::boolean,false);
  END IF;

  v_priced:=private.checkout_price_items(v_norm);
  v_subtotal:=(v_priced->>'subtotal')::numeric;
  v_quote:=private.checkout_coupon_quote(v_code,v_subtotal);
  -- The discount is the one the server priced for the coupon, valid or not:
  -- a valid coupon keeps its discount (a 100% coupon with a paid fee still
  -- owes the fee), and a coupon that is not valid any more prices at zero
  -- from here on. Every delta carries the real coupon_invalid boolean and
  -- the offer is recomputed on that basis, so a simultaneous policy change
  -- cannot hide a rejected zero-value coupon.
  v_coupon_invalid:=NOT (v_quote->>'ok')::boolean AND v_code IS NOT NULL;
  v_discount:=CASE WHEN (v_quote->>'ok')::boolean THEN coalesce((v_quote->>'discount')::numeric,0) ELSE 0 END;
  v_total:=round(v_subtotal-v_discount,3);
  v_net_fils:=(v_subtotal*1000)::bigint-(v_discount*1000)::bigint;

  -- The instant the order is authorized at: after every lock and every price.
  v_now:=clock_timestamp();
  v_server_time:=to_char(v_now AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"');

  -- The offer that is on the table now, on the effective discount.
  IF v_is_v2 THEN
    v_offer:=private.shipping_current_offer(v_policy,v_country_code,v_far,v_exp_speed,v_net_fils,v_now);
    v_speed_out:=v_offer->>'speed';
    v_fee:=(v_offer->>'fee_millis')::bigint;
    v_total_fils:=v_net_fils+v_fee;
  ELSE
    v_total_fils:=v_net_fils;
  END IF;

  IF v_is_v2 THEN
    -- (a) The policy and the area are compared first, whatever the clock
    -- says: a threshold, a switch, a weekday or a closing time that moved —
    -- or a quoted area that drifted — is a quote change, not a clock refusal.
    IF v_policy IS DISTINCT FROM v_exp_policy
       OR v_area_canonical IS DISTINCT FROM v_exp_area THEN
      RETURN private.checkout_quote_changed(NULL,v_priced,v_subtotal,v_discount,'shipping_changed',
        v_coupon_invalid,true,v_policy,v_speed_out,v_fee,v_area_canonical,v_server_time,v_total_fils);
    END IF;
    -- (b) Only on the confirmed policy and area does the clock decide: an
    -- eligible weekday that has closed is a cutoff refusal, anything else is
    -- an unavailable one.
    IF v_exp_speed='same_day' THEN
      v_elig:=private.shipping_eligibility(v_policy,v_country_code,v_far,v_now);
      IF NOT coalesce((v_elig->>'eligible')::boolean,false) THEN
        IF (v_elig->>'reason')='cutoff' THEN
          RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='same_day_cutoff_passed';
        END IF;
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='same_day_unavailable';
      END IF;
    END IF;
  END IF;

  -- (c) The item price first, then the coupon, then the delivery fee and the
  -- total. A moved total with held prices and a held coupon is still a fresh
  -- confirmation.
  IF (v_subtotal*1000)::bigint IS DISTINCT FROM (v_exp->>'subtotal_millis')::bigint THEN
    v_reason:='price_changed';
  ELSIF v_coupon_invalid
    OR (v_discount*1000)::bigint IS DISTINCT FROM (v_exp->>'discount_millis')::bigint THEN
    v_reason:='coupon_changed';
  ELSIF v_total_fils IS DISTINCT FROM (v_exp->>'total_millis')::bigint
    OR (v_is_v2 AND v_fee IS DISTINCT FROM v_exp_fee) THEN
    v_reason:=CASE WHEN v_is_v2 THEN 'shipping_changed' ELSE 'coupon_changed' END;
  END IF;
  IF v_reason IS NOT NULL THEN
    RETURN private.checkout_quote_changed(NULL,v_priced,v_subtotal,v_discount,v_reason,
      v_coupon_invalid,v_is_v2,v_policy,v_speed_out,v_fee,v_area_canonical,v_server_time,v_total_fils);
  END IF;

  -- Nothing is collected for a zero or negative total. A basket that is
  -- free because of a coupon but still pays for its delivery is allowed.
  IF v_total_fils<=0 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_total_not_positive';
  END IF;

  IF v_is_v2 THEN
    v_snapshot:=jsonb_build_object('version',1,'policy',v_policy,'area',v_area_canonical,'far',v_far,
      'acceptedAt',v_server_time);
    v_total:=round(v_subtotal-v_discount+(v_fee::numeric/1000),3);
  ELSE
    v_snapshot:=NULL;
    v_total:=round(v_subtotal-v_discount,3);
  END IF;

  -- No amount is written beyond what the columns can hold: a computed total
  -- above the stored bounds is refused as a quote error, not rounded or
  -- overflowed into the table.
  IF v_subtotal IS NULL OR v_subtotal::text IN ('NaN','Infinity','-Infinity')
    OR v_subtotal<0 OR v_subtotal>9999999.999
    OR v_discount IS NULL OR v_discount::text IN ('NaN','Infinity','-Infinity')
    OR v_discount<0 OR v_discount>9999999.999
    OR (v_fee::numeric/1000)>9999999.999
    OR v_total IS NULL OR v_total::text IN ('NaN','Infinity','-Infinity')
    OR v_total<=0 OR v_total>9999999.999 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_checkout_quote';
  END IF;

  -- A v2 order stores the resolved canonical address (so 'KWT' and the
  -- Arabic spellings persist as 'Kuwait' and its English places); a v1 order
  -- keeps the historical address exactly as it always did, and its legacy
  -- shape: a null speed, a null snapshot and a zero fee.
  INSERT INTO public.orders(user_id,customer_name,customer_email,customer_phone,country,governorate,city,area,block,
    street,building,address_line,notes,subtotal,discount_amount,coupon_code,total,payment_method,payment_status,
    order_status,payment_currency,language,payment_session_token_hash,delivery_fee,delivery_speed,
    shipping_policy_snapshot)
    VALUES(v_actor,v_customer->>'name',v_customer->>'email',v_customer->>'phone',
    CASE WHEN v_is_v2 THEN v_dest->>'country' ELSE v_customer->>'country' END,
    CASE WHEN v_is_v2 THEN coalesce(v_dest->>'governorate','') ELSE coalesce(v_customer->>'governorate','') END,
    CASE WHEN v_is_v2 THEN coalesce(v_dest->>'city','') ELSE coalesce(v_customer->>'city','') END,
    CASE WHEN v_is_v2 THEN coalesce(v_dest->>'area','') ELSE coalesce(v_customer->>'area','') END,
    coalesce(v_customer->>'block',''),coalesce(v_customer->>'street',''),coalesce(v_customer->>'building',''),
    coalesce(v_customer->>'address_line',''),coalesce(v_customer->>'notes',''),
    v_subtotal,v_discount,v_code,v_total,'pay_by_link'::public.payment_method,'pending_payment'::public.payment_status,
    'new'::public.order_status,'KWD',v_language,v_token_hash,
    CASE WHEN v_is_v2 THEN v_fee::numeric/1000 ELSE 0 END,
    CASE WHEN v_is_v2 THEN v_speed_out END,
    CASE WHEN v_is_v2 THEN v_snapshot END)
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
  -- The orders are locked first, in one deterministic order, then their
  -- sessions, then their attempts: the same order of locks every other path
  -- follows, so no two writers can hold them the other way round.
  v_stale_orders:='{}'::uuid[];
  IF v_token_hash IS NOT NULL THEN
    FOR v_stale_id IN SELECT o.id FROM public.orders o
      WHERE o.payment_session_token_hash IS NOT DISTINCT FROM v_token_hash
        AND o.user_id IS NOT DISTINCT FROM v_actor
        AND o.payment_status NOT IN ('paid','pending_status_update','refunded','partially_refunded')
        AND EXISTS(SELECT 1 FROM private.checkout_sessions s WHERE s.order_id=o.id
          AND s.superseded_at IS NULL AND s.checkout_key<>p_checkout_key
          AND s.customer_id IS NOT DISTINCT FROM v_actor)
      ORDER BY o.id FOR UPDATE
    LOOP
      v_stale_orders:=v_stale_orders||v_stale_id;
    END LOOP;
  END IF;
  IF cardinality(v_stale_orders)>0 THEN
    UPDATE private.checkout_sessions s SET superseded_at=now()
      WHERE s.superseded_at IS NULL AND s.order_id=ANY(v_stale_orders)
        AND s.customer_id IS NOT DISTINCT FROM v_actor;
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
$$;
COMMENT ON FUNCTION public.create_checkout_order(uuid,jsonb,jsonb,text,jsonb,text,text) IS
  'Atomic order creation. Returns status created | reused | quote_changed | previous_order_open with integer fils amounts.';

-- ---------------------------------------------------------------------------
-- 7. The order confirmation read
-- ---------------------------------------------------------------------------
-- The same authorized read as before, with the delivery facts the receipt
-- needs: the speed, the fee in fils and whether the destination is a distant
-- one. The far flag is derived by the server, so the address is never
-- disclosed to find it out.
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
      OR (v_order.user_id IS NOT DISTINCT FROM NULL AND nullif(p_payment_session_token,'') IS NOT NULL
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
    'created_at',v_order.created_at,'paid_at',v_order.paid_at,'items',v_items,
    'delivery_speed',v_order.delivery_speed,
    'delivery_fee_millis',(coalesce(v_order.delivery_fee,0)*1000)::bigint,
    'shipping_far',coalesce((v_order.shipping_policy_snapshot->>'far')::boolean,false));
END
$fn$;

-- ---------------------------------------------------------------------------
-- 7a. The frozen-order shipping validator
-- ---------------------------------------------------------------------------
-- The one validator for the delivery facts an order was created with. Both
-- the payment claim and the carrier price snapshot call it, and neither ever
-- reprices from the current clock or the current policy. It answers
-- {ok:true} or {ok:false,reason:...}: every structural check runs before any
-- unsafe cast, so malformed state fails closed.
CREATE OR REPLACE FUNCTION private.validate_frozen_order_shipping(p_order public.orders)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE
  v_snapshot jsonb; v_policy jsonb; v_dest jsonb; v_elig jsonb;
  v_at timestamptz; v_net bigint; v_expected_fee bigint; v_tax numeric;
  v_subtotal numeric; v_discount numeric; v_total numeric;
BEGIN
  v_subtotal:=p_order.subtotal; v_discount:=p_order.discount_amount; v_total:=p_order.total;
  -- Finite money first, shared by both shapes.
  IF v_subtotal IS NULL OR v_subtotal::text IN ('NaN','Infinity','-Infinity') OR v_subtotal<0
    OR v_discount IS NULL OR v_discount::text IN ('NaN','Infinity','-Infinity') OR v_discount<0
    OR v_discount>v_subtotal
    OR v_total IS NULL OR v_total::text IN ('NaN','Infinity','-Infinity') THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_facts');
  END IF;
  -- An optional tax column is never supported, in either shape.
  v_tax:=coalesce((to_jsonb(p_order)->>'tax_amount')::numeric,0);
  IF v_tax::text IN ('NaN','Infinity','-Infinity') OR v_tax<>0 THEN
    RETURN jsonb_build_object('ok',false,'reason','unsupported_fee_or_tax');
  END IF;
  v_snapshot:=p_order.shipping_policy_snapshot;
  IF v_snapshot IS NULL THEN
    -- Legacy: no speed, no snapshot, a zero fee and the plain money equation.
    IF p_order.delivery_speed IS NOT NULL
      OR p_order.delivery_fee IS NULL OR p_order.delivery_fee<>0
      OR v_total IS DISTINCT FROM round(v_subtotal-v_discount,3) THEN
      RETURN jsonb_build_object('ok',false,'reason','invalid_legacy_shipping');
    END IF;
    RETURN jsonb_build_object('ok',true);
  END IF;
  -- v2: every structural check is strict, before any cast.
  IF jsonb_typeof(v_snapshot) IS DISTINCT FROM 'object'
    OR v_snapshot-ARRAY['version','policy','area','far','acceptedAt']<>'{}'::jsonb
    OR NOT (v_snapshot ?& ARRAY['version','policy','area','far','acceptedAt']) THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_snapshot');
  END IF;
  IF (v_snapshot->>'version') IS DISTINCT FROM '1' THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_snapshot');
  END IF;
  IF jsonb_typeof(v_snapshot->'policy') IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_snapshot');
  END IF;
  BEGIN
    v_policy:=private.shipping_policy_canonical(v_snapshot->'policy');
  EXCEPTION WHEN SQLSTATE '22023' THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_policy');
  END;
  IF v_policy IS DISTINCT FROM v_snapshot->'policy' THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_policy');
  END IF;
  IF jsonb_typeof(v_snapshot->'area') IS DISTINCT FROM 'string'
    OR length(btrim(v_snapshot->>'area'))=0
    OR jsonb_typeof(v_snapshot->'far') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(v_snapshot->'acceptedAt') IS DISTINCT FROM 'string'
    OR (v_snapshot->>'acceptedAt') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?Z$' THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_snapshot');
  END IF;
  BEGIN
    v_at:=(v_snapshot->>'acceptedAt')::timestamptz;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_snapshot');
  END;
  IF p_order.delivery_speed IS NULL OR p_order.delivery_speed NOT IN ('next_day','same_day')
    OR p_order.delivery_fee IS NULL OR p_order.delivery_fee<0 THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_snapshot');
  END IF;
  -- The destination is re-derived from the order's own address fields —
  -- never a hard-coded country — and must still be the one that was frozen.
  v_dest:=private.shipping_resolve_destination(p_order.country,p_order.governorate,p_order.city,p_order.area);
  IF NOT coalesce((v_dest->>'ok')::boolean,false) THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_destination');
  END IF;
  IF (v_dest->>'area') IS DISTINCT FROM (v_snapshot->>'area')
    OR (v_dest->>'far') IS DISTINCT FROM (v_snapshot->>'far') THEN
    RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_snapshot');
  END IF;
  -- Same Day is re-checked at the frozen instant, under the frozen policy.
  IF p_order.delivery_speed='same_day' THEN
    v_elig:=private.shipping_eligibility(v_policy,v_dest->>'country',
      coalesce((v_snapshot->>'far')::boolean,false),v_at);
    IF NOT coalesce((v_elig->>'eligible')::boolean,false) THEN
      RETURN jsonb_build_object('ok',false,'reason','invalid_shipping_snapshot');
    END IF;
  END IF;
  -- The fee is the one the frozen policy derives at the frozen rates, and
  -- the total is the money equation the order promised.
  v_net:=(v_subtotal*1000)::bigint-(v_discount*1000)::bigint;
  v_expected_fee:=private.shipping_fee_from_policy(v_policy,v_net,p_order.delivery_speed);
  IF (p_order.delivery_fee*1000)::bigint IS DISTINCT FROM v_expected_fee THEN
    RETURN jsonb_build_object('ok',false,'reason','checkout_amount_mismatch');
  END IF;
  IF v_total IS DISTINCT FROM round(v_subtotal-v_discount+p_order.delivery_fee,3)
    OR v_total<=0 THEN
    RETURN jsonb_build_object('ok',false,'reason','order_total_mismatch');
  END IF;
  RETURN jsonb_build_object('ok',true);
END
$fn$;

-- True when a stored attempt charges exactly this order: the amount and the
-- currency of the row, and the amount, the currency and the external
-- identifier of its stored body, must all match before any link leaves the
-- server and before any stored body is replayed.
CREATE OR REPLACE FUNCTION private.checkout_attempt_matches_order(
  p_attempt public.payment_attempts,p_order public.orders,p_order_id uuid)
RETURNS boolean LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
  IF p_attempt.amount IS DISTINCT FROM p_order.total
    OR p_attempt.currency IS DISTINCT FROM p_order.payment_currency THEN
    RETURN false;
  END IF;
  IF p_attempt.request_payload IS NULL
    OR jsonb_typeof(p_attempt.request_payload->'Order') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_attempt.request_payload#>'{Order,Amount}') IS DISTINCT FROM 'number' THEN
    RETURN false;
  END IF;
  IF (p_attempt.request_payload#>>'{Order,Amount}')::numeric IS DISTINCT FROM p_order.total
    OR p_attempt.request_payload#>>'{Order,Currency}' IS DISTINCT FROM p_order.payment_currency
    OR p_attempt.request_payload#>>'{Order,ExternalIdentifier}' IS DISTINCT FROM p_order_id::text THEN
    RETURN false;
  END IF;
  RETURN true;
END
$fn$;

-- The claim answer. The same fields the atomic-checkout migration defined,
-- with the additions a stored link needs: a `ready` answer also carries the
-- amount and the currency stored on the attempt — so the payment handler
-- verifies them against the order it read before any link leaves — and its
-- stored body travels with it, exactly as on a live answer, so the handler
-- can verify that body too. Nothing else of the shape moves.
CREATE OR REPLACE FUNCTION private.checkout_claim_result(p_state text,p_order public.orders,
  p_attempt public.payment_attempts DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE v_live boolean:=p_state IN ('created','replay');
BEGIN
  RETURN jsonb_build_object('state',p_state,'order_id',p_order.id,'attempt_id',p_attempt.id,
    'idempotency_key',CASE WHEN v_live THEN p_attempt.idempotency_key END,
    'request_payload',CASE WHEN v_live OR p_state='ready' THEN p_attempt.request_payload END,
    'checkout_generation',CASE WHEN v_live THEN p_attempt.checkout_generation END,
    'checkout_state',p_attempt.checkout_state,
    'invoice_id',CASE WHEN p_state='ready' THEN p_attempt.invoice_id END,
    'payment_id',CASE WHEN p_state='ready' THEN p_attempt.payment_id END,
    'payment_url',CASE WHEN p_state='ready' THEN p_attempt.payment_url END,
    'amount',CASE WHEN p_state='ready' THEN p_attempt.amount END,
    'currency',CASE WHEN p_state='ready' THEN p_attempt.currency END,
    'payment_status',p_order.payment_status,'order_status',p_order.order_status);
END
$fn$;

-- ---------------------------------------------------------------------------
-- 8. The hosted-invoice claim
-- ---------------------------------------------------------------------------
-- The claim does not reprice anything and it does not read the current
-- policy: it checks the frozen facts of the order against the stored total
-- and the payload. The cutoff is never re-applied here: an order confirmed
-- before the closing time is still payable after it.
CREATE OR REPLACE FUNCTION public.checkout_claim_payment(p_order_id uuid,p_requested_method text,p_claim_token uuid,
  p_request_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE
  v_order public.orders; v_session private.checkout_sessions; v_attempt public.payment_attempts;
  v_method text:=nullif(upper(btrim(coalesce(p_requested_method,''))),'');
  v_now timestamptz:=clock_timestamp(); v_generation integer; v_attempt_id uuid;
  v_subtotal numeric; v_count integer; v_bad integer; v_quote jsonb;
  v_frozen jsonb;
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
  SELECT * INTO v_session FROM private.checkout_sessions WHERE order_id=p_order_id FOR UPDATE;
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
    OR v_order.total IS DISTINCT FROM round(v_subtotal-v_order.discount_amount+coalesce(v_order.delivery_fee,0),3)
    OR v_order.payment_currency IS DISTINCT FROM 'KWD'
    OR (p_request_payload#>>'{Order,Amount}')::numeric IS DISTINCT FROM v_order.total THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_amount_mismatch';
  END IF;
  IF v_order.total<=0 THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_total_not_positive';
  END IF;

  -- The frozen delivery quote. The one shared validator checks it against
  -- the frozen policy, at the instant the order was authorized at: the
  -- current policy and the current clock are never read here.
  v_frozen:=private.validate_frozen_order_shipping(v_order);
  IF NOT coalesce((v_frozen->>'ok')::boolean,false) THEN
    IF (v_frozen->>'reason')='checkout_amount_mismatch' THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_amount_mismatch';
    END IF;
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='invalid_shipping_snapshot';
  END IF;

  SELECT * INTO v_attempt FROM public.payment_attempts
    WHERE order_id=p_order_id AND provider='myfatoorah' AND checkout_state IN ('creating','ready','unknown');
  IF FOUND THEN
    -- A managed ready attempt is closed only by a `payment_expired` outcome
    -- bound to its own row, which the payment owner records. Never by the
    -- order's status: that may describe an older invoice of the same order.
    IF v_attempt.checkout_state='ready' THEN
      -- Before a stored link is handed back, the attempt and its stored body
      -- have to charge exactly this order. A mismatch is a refusal, never an
      -- automatic fork of a new invoice.
      IF NOT private.checkout_attempt_matches_order(v_attempt,v_order,p_order_id) THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_amount_mismatch';
      END IF;
      RETURN private.checkout_claim_result('ready',v_order,v_attempt);
    ELSIF v_attempt.claim_expires_at>v_now THEN
      RETURN private.checkout_claim_result('in_progress',v_order,v_attempt);
    ELSIF v_attempt.request_payload IS NOT NULL AND v_attempt.provider_requested_at IS NOT NULL
      AND v_attempt.provider_requested_at+interval '250 minutes'>v_now THEN
      -- The previous caller died mid-request. Its outcome is unknown, so the
      -- same body goes out again under the same key: the provider answers
      -- with the invoice it already created, or creates it once. The stored
      -- body is verified against the order again before the replay.
      IF NOT private.checkout_attempt_matches_order(v_attempt,v_order,p_order_id) THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_amount_mismatch';
      END IF;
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
  -- attempt, a pre-release row is never used again. A pre-release row is
  -- verified against the order before its link is handed back, too.
  IF v_order.payment_status IS DISTINCT FROM 'payment_expired' THEN
    SELECT * INTO v_attempt FROM public.payment_attempts
      WHERE order_id=p_order_id AND provider='myfatoorah' AND checkout_state IS NULL AND status='created'
        AND invoice_id IS NOT NULL AND payment_url IS NOT NULL
        AND NOT EXISTS(SELECT 1 FROM public.payment_attempts ma WHERE ma.order_id=p_order_id
          AND ma.provider='myfatoorah' AND ma.checkout_state IS NOT NULL)
      ORDER BY created_at DESC LIMIT 1;
    IF FOUND THEN
      IF NOT private.checkout_attempt_matches_order(v_attempt,v_order,p_order_id) THEN
        RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='checkout_amount_mismatch';
      END IF;
      RETURN private.checkout_claim_result('ready',v_order,v_attempt);
    END IF;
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
-- ---------------------------------------------------------------------------
-- 9. The carrier boundary
-- ---------------------------------------------------------------------------
-- The carrier checks the frozen facts of the order, never the policy that
-- happens to be in force now. A v2 order carries a delivery fee and a
-- speed, and both are read from the frozen snapshot.
CREATE OR REPLACE FUNCTION private.shipa_price_snapshot(p_order public.orders)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_items jsonb; v_coupon jsonb; v_sum numeric; v_discount numeric; v_reasons text[]; v_frozen jsonb;
BEGIN
  v_items:=private.shipa_item_snapshot(p_order.id);
  v_coupon:=private.shipa_coupon_snapshot(p_order);
  v_sum:=(v_items->>'sum')::numeric; v_discount:=(v_coupon->>'discount')::numeric;
  SELECT coalesce(array_agg(reason),'{}') INTO v_reasons FROM jsonb_array_elements_text((v_items->'reasons')||(v_coupon->'reasons')) reason;
  IF p_order.subtotal::text='NaN' OR p_order.subtotal<0 OR p_order.subtotal IS DISTINCT FROM v_sum THEN
    v_reasons:=array_append(v_reasons,'subtotal_mismatch');
  END IF;
  IF p_order.discount_amount::text='NaN' OR v_discount::text='NaN' OR p_order.discount_amount<0
    OR v_discount<0 OR v_discount>p_order.subtotal OR p_order.discount_amount IS DISTINCT FROM v_discount THEN
    v_reasons:=array_append(v_reasons,'discount_mismatch');
  END IF;
  IF p_order.total::text='NaN' OR p_order.total<=0
    OR p_order.total IS DISTINCT FROM round(p_order.subtotal-p_order.discount_amount+coalesce(p_order.delivery_fee,0),3) THEN
    v_reasons:=array_append(v_reasons,'order_total_mismatch');
  END IF;
  -- The frozen delivery facts of the order, through the one shared
  -- validator: the frozen policy at the frozen instant, never the current
  -- clock or the current policy. A bad fact here blocks the carrier, and
  -- both the fee and the tax are part of the same answer.
  v_frozen:=private.validate_frozen_order_shipping(p_order);
  IF NOT coalesce((v_frozen->>'ok')::boolean,false) THEN
    v_reasons:=array_append(v_reasons,'unsupported_fee_or_tax');
  END IF;
  IF p_order.payment_currency<>'KWD' THEN v_reasons:=array_append(v_reasons,'unsupported_currency'); END IF;
  RETURN jsonb_build_object('items',v_items->'items','coupon',v_coupon->'facts','reasons',to_jsonb(v_reasons));
END
$fn$;

-- The review digest. A legacy order keeps the digest it always had: the
-- delivery_fee key was absent when the digest was defined, and it stays a
-- JSON null. A v2 order binds the speed, the fee, the whole snapshot and the
-- effective category to the same document, under version 2.
CREATE OR REPLACE FUNCTION private.shipa_input_fingerprint(p_order public.orders,p_integration public.integrations,p_context jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_document jsonb; v_version integer; v_delivery_fee jsonb;
BEGIN
  v_version:=CASE WHEN p_order.shipping_policy_snapshot IS NULL THEN 1 ELSE 2 END;
  v_delivery_fee:=CASE WHEN v_version=1 THEN 'null'::jsonb ELSE to_jsonb(p_order.delivery_fee) END;
  v_document:=jsonb_build_object('version',v_version,'order_id',p_order.id,'order_number',p_order.order_number,
    'customer_email',p_order.customer_email,'notes',p_order.notes,'subtotal',p_order.subtotal,
    'discount',p_order.discount_amount,'total',p_order.total,'currency',p_order.payment_currency,
    'coupon_code',p_order.coupon_code,'delivery_fee',v_delivery_fee,
    'tax_amount',to_jsonb(p_order)->'tax_amount',
    'original_destination',jsonb_build_object('name',p_order.customer_name,'phone',p_order.customer_phone,
      'country',p_order.country,'governorate',p_order.governorate,'city',p_order.city,'address',p_order.address_line,
      'area',p_order.area,'block',p_order.block,'street',p_order.street,'building',p_order.building),
    'delivery',p_context->'delivery','items',p_context#>'{pricing,items}','coupon',p_context#>'{pricing,coupon}',
    'integration_id',p_integration.id,'settings_revision',p_integration.revision,
    'environment',p_context->>'environment','configuration',p_context->'configuration','credential_fingerprint',p_context->>'credential_fingerprint',
    'review_reasons',p_context->'reasons');
  IF v_version=2 THEN
    v_document:=v_document||jsonb_build_object('delivery_speed',p_order.delivery_speed,
      'shipping_policy_snapshot',p_order.shipping_policy_snapshot,
      'shipping_category',CASE p_order.delivery_speed WHEN 'same_day' THEN 'Same Day' ELSE 'Next Day' END);
  END IF;
  RETURN encode(sha256(convert_to(v_document::text,'UTF8')),'hex');
END
$fn$;

-- The carrier draft. The category comes from the frozen speed of a v2 order
-- and from the saved service code of a legacy one. The saved service code
-- stays the source of the legacy behaviour, including On Demand.
CREATE OR REPLACE FUNCTION private.shipa_submission_draft(p_order public.orders,p_config jsonb,p_delivery jsonb,p_reference text)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public,private AS $fn$
  SELECT jsonb_build_object('customerRef',p_reference,'orderType','Delivery',
    'category',CASE WHEN p_order.shipping_policy_snapshot IS NOT NULL
      THEN to_jsonb(CASE p_order.delivery_speed WHEN 'same_day' THEN 'Same Day' ELSE 'Next Day' END)
      ELSE p_config->'serviceCode' END,
    'autoConfirm',p_config->'autoConfirm','pickupInstructions',CASE WHEN private.wa_blank(p_config->>'pickupInstructions')
      THEN NULL ELSE p_config->>'pickupInstructions' END,
    'origin',jsonb_build_object('country','KWT','contactName',p_config#>'{origin,contactName}',
      'contactNo',private.shipa_kuwait_phone(p_config#>>'{origin,contactPhone}'),'city',p_config#>'{origin,address,area}',
      'address',private.shipa_delivery_address(p_config#>'{origin,address}')),
    'destination',jsonb_build_object('country','KWT','contactName',p_delivery#>'{destination,contactName}',
      'contactNo',p_delivery#>'{destination,contactPhone}','city',p_delivery#>'{destination,city}',
      'address',private.shipa_delivery_address(p_delivery->'destination')),
    'package',jsonb_build_object('customerRef',p_reference||'-1','name','CureMed order','description','Order '||p_order.order_number,
      'weightKg',p_delivery#>'{parcel,weightKg}','lengthCm',p_delivery#>'{parcel,dimensionsCm,lengthCm}',
      'widthCm',p_delivery#>'{parcel,dimensionsCm,widthCm}','heightCm',p_delivery#>'{parcel,dimensionsCm,heightCm}'))
$fn$;

-- The integrity check of a reviewed order. For a v2 order it also checks
-- the destination: the original place and the effective place both have to
-- be valid, and a distant place never carries Same Day, not even after a
-- packing correction.
CREATE OR REPLACE FUNCTION public.shipa_check_integrity(_order_id uuid,_review_snapshot jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_integration public.integrations; v_order public.orders;
  v_config jsonb; v_delivery jsonb; v_pricing jsonb; v_credential_fingerprint text;
  v_environment text; v_overrides jsonb; v_reasons text[]; v_fingerprint text;
  v_original jsonb; v_effective jsonb;
BEGIN
  IF _order_id IS NULL OR jsonb_typeof(_review_snapshot) IS DISTINCT FROM 'object'
    OR octet_length(_review_snapshot::text)>16384
    OR NOT (_review_snapshot ? 'environment')
    OR _review_snapshot-ARRAY['environment','overrides']<>'{}'::jsonb
    OR jsonb_typeof(_review_snapshot->'environment') IS DISTINCT FROM 'string'
    OR _review_snapshot->>'environment' NOT IN ('sandbox','live') THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='shipa_invalid_review_snapshot';
  END IF;
  v_environment:=_review_snapshot->>'environment';
  v_overrides:=CASE WHEN _review_snapshot ? 'overrides' THEN _review_snapshot->'overrides' ELSE '{}'::jsonb END;
  SELECT * INTO STRICT v_integration FROM public.integrations WHERE provider='shipa' FOR SHARE;
  SELECT * INTO v_order FROM public.orders WHERE id=_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='P0002',MESSAGE='shipa_order_missing'; END IF;
  v_config:=v_integration.configuration->v_environment;
  v_delivery:=private.shipa_delivery_snapshot(v_order,v_config,v_overrides);
  v_pricing:=private.shipa_price_snapshot(v_order);
  SELECT coalesce(array_agg(DISTINCT reason ORDER BY reason),'{}') INTO v_reasons
    FROM (SELECT jsonb_array_elements_text(v_pricing->'reasons') reason UNION ALL
      SELECT unnest(private.shipa_delivery_issues(v_delivery,v_config))) reasons;
  -- The JS preview and carrier count UTF-16 units. PostgreSQL counts scalar
  -- values, so count each supplementary character twice. Refuse before
  -- preparation so automatic work enters needs_review without a send attempt.
  IF NOT ('destination_incomplete'=ANY(v_reasons)) AND EXISTS (
    SELECT 1 FROM (VALUES
      (v_delivery#>>'{destination,city}',120),
      (private.shipa_delivery_address(v_delivery->'destination'),1000)
    ) AS fields(value,maximum)
    WHERE private.wa_blank(value)
      OR value COLLATE "C" ~ '[\x01-\x1f\x7f]'
      OR length(regexp_replace(value COLLATE "C",U&'[\+010000-\+10FFFF]','xx','g'))>maximum
  ) THEN
    v_reasons:=array_append(v_reasons,'destination_incomplete');
  END IF;
  -- The service and the origin have to be complete before anything is sent.
  IF nullif(btrim(coalesce(v_config#>>'{origin,contactName}','')),'') IS NULL
     OR v_config->>'serviceCode' IS NULL THEN
    v_reasons:=array_append(v_reasons,'origin_or_service_incomplete');
  END IF;
  IF v_order.shipping_policy_snapshot IS NOT NULL THEN
    -- A tax is never supported.
    IF coalesce((to_jsonb(v_order)->>'tax_amount')::numeric,0)<>0 THEN
      v_reasons:=array_append(v_reasons,'unsupported_fee_or_tax');
    END IF;
    -- The original place and the effective place both have to be valid, and
    -- the country rule has to hold for both of them.
    v_original:=private.shipping_resolve_destination(v_order.country,v_order.governorate,v_order.city,v_order.area);
    v_effective:=private.shipping_resolve_destination(v_delivery#>>'{destination,countryCode}',
      v_delivery#>>'{destination,governorate}',v_delivery#>>'{destination,city}',v_delivery#>>'{destination,area}');
    IF NOT coalesce((v_original->>'ok')::boolean,false) OR NOT coalesce((v_effective->>'ok')::boolean,false) THEN
      v_reasons:=array_append(v_reasons,'destination_incomplete');
    END IF;
    -- A distant place never carries Same Day, and a packing correction
    -- cannot remove that restriction.
    IF v_order.delivery_speed='same_day'
      AND (coalesce((v_order.shipping_policy_snapshot->>'far')::boolean,false)
        OR private.shipping_is_far_area(v_order.city)
        OR private.shipping_is_far_area(v_order.area)
        OR private.shipping_is_far_area(v_delivery#>>'{destination,city}')
        OR private.shipping_is_far_area(v_delivery#>>'{destination,area}')) THEN
      v_reasons:=array_append(v_reasons,'destination_incomplete');
    END IF;
    -- Only Kuwait is dispatched: both the original place and the effective
    -- place have to resolve to the same country code, not to a spelling.
    IF (v_original->>'country_code') IS DISTINCT FROM 'KW'
      OR (v_effective->>'country_code') IS DISTINCT FROM 'KW' THEN
      v_reasons:=array_append(v_reasons,'destination_incomplete');
    END IF;
  END IF;
  -- Every reason is said once, in one order, so the review answer and the
  -- digest below are stable however the checks overlapped.
  SELECT coalesce(array_agg(DISTINCT r ORDER BY r),'{}') INTO v_reasons FROM unnest(v_reasons) r;
  SELECT encode(sha256(convert_to(jsonb_build_object('integration_id',c.integration_id,
    'environment',c.environment,'key_version',c.key_version,'nonce',c.nonce,'ciphertext',c.ciphertext)::text,'UTF8')),'hex')
    INTO v_credential_fingerprint FROM private.integration_credentials c
    WHERE c.integration_id=v_integration.id AND c.environment=v_environment FOR SHARE;
  v_fingerprint:=private.shipa_input_fingerprint(v_order,v_integration,jsonb_build_object(
    'environment',v_environment,'configuration',v_config,'delivery',v_delivery,'pricing',v_pricing,
    'credential_fingerprint',v_credential_fingerprint,'reasons',to_jsonb(v_reasons)));
  RETURN jsonb_build_object('accepted',cardinality(v_reasons)=0,'reasons',to_jsonb(v_reasons),
    'input_fingerprint',v_fingerprint,'settings_revision',v_integration.revision)
    || CASE WHEN v_reasons <@ ARRAY['catalog_price_mismatch','coupon_requires_review','discount_mismatch']
      THEN jsonb_build_object('destination',jsonb_build_object(
      'city',v_delivery#>>'{destination,city}',
      'address',private.shipa_delivery_address(v_delivery->'destination'))) ELSE '{}'::jsonb END;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 10. Access
-- ---------------------------------------------------------------------------
-- The geography tables are private: they are read by the server only.
ALTER TABLE private.shipping_country_lookup ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.shipping_area_lookup ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.shipping_governorate_alias ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.shipping_area_alias ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.shipping_country_lookup,private.shipping_area_lookup,
  private.shipping_governorate_alias,private.shipping_area_alias
  FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION private.shipping_policy_default(),private.shipping_policy_canonical(jsonb),
  private.shipping_policy_loose(jsonb),private.shipping_policy_read(),private.shipping_lock_policy_shared(),
  private.shipping_resolve_destination(text,text,text,text),private.shipping_is_far_area(text),
  private.shipping_normalize_name(text),private.shipping_fee_from_policy(jsonb,bigint,text),
  private.shipping_current_offer(jsonb,text,boolean,text,bigint,timestamptz),
  private.shipping_orders_freeze(),private.site_settings_shipping_policy_validate(),
  private.site_settings_shipping_policy_lock(),private.validate_frozen_order_shipping(public.orders),
  private.checkout_quote_changed(public.orders,jsonb,numeric,numeric,text,boolean,boolean,jsonb,text,bigint,text,text,bigint),
  private.checkout_attempt_matches_order(public.payment_attempts,public.orders,uuid),
  private.checkout_claim_result(text,public.orders,public.payment_attempts)
  FROM PUBLIC,anon,authenticated,service_role;


-- The storefront reads the offer and nothing else of the policy.
REVOKE ALL ON FUNCTION public.get_shipping_offer() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shipping_offer() TO anon, authenticated;

-- The storefront also reads the policy row itself, and only that one key:
-- the dedicated permissive SELECT stays restricted to shipping_policy, so
-- no other setting of the table becomes readable.
DROP POLICY IF EXISTS "Read shipping policy" ON public.site_settings;
CREATE POLICY "Read shipping policy" ON public.site_settings
  FOR SELECT TO anon,authenticated
  USING (key='shipping_policy');

-- The policy is read by the server functions above, which run as their
-- owner. No client role may call them.
REVOKE ALL ON FUNCTION public.create_checkout_order(uuid,jsonb,jsonb,text,jsonb,text,text),
  public.get_checkout_confirmation(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_checkout_order(uuid,jsonb,jsonb,text,jsonb,text,text),
  public.get_checkout_confirmation(uuid,text) TO anon,authenticated;

REVOKE ALL ON FUNCTION public.checkout_claim_payment(uuid,text,uuid,jsonb)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_claim_payment(uuid,text,uuid,jsonb) TO service_role;

-- ---------------------------------------------------------------------------
-- 11. The Same Day clock
-- ---------------------------------------------------------------------------
-- Whether Same Day can be chosen at an instant. The exclusions are checked
-- in one order, so the reason a shopper is given is always the first one that
-- applies: the mode, the switch, a country that has no Same Day, a distant
-- area, a closed weekday and finally the clock.
--
-- The instant is passed in, never taken from the caller of a public
-- function: only the server decides when an order is authorized. Kuwait is
-- UTC+3 with no daylight saving, so the wall clock is the instant itself
-- read in Kuwait time.
CREATE OR REPLACE FUNCTION private.shipping_eligibility(
  p_policy jsonb,p_country text,p_far boolean,p_at timestamptz DEFAULT clock_timestamp())
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE
  v_local timestamp; v_dow integer;
BEGIN
  IF coalesce(p_policy->>'mode','free_all')='free_all' THEN
    RETURN jsonb_build_object('eligible',false,'reason','mode');
  END IF;
  IF NOT coalesce((p_policy->>'sameDayEnabled')::boolean,false) THEN
    RETURN jsonb_build_object('eligible',false,'reason','disabled');
  END IF;
  IF NOT EXISTS(SELECT 1 FROM private.shipping_country_lookup c
    WHERE c.country_code='KW' AND private.shipping_normalize_name(p_country)=ANY(c.country_keys)) THEN
    RETURN jsonb_build_object('eligible',false,'reason','non_kuwait');
  END IF;
  IF coalesce(p_far,false) THEN
    RETURN jsonb_build_object('eligible',false,'reason','far');
  END IF;
  v_local:=p_at AT TIME ZONE 'Asia/Kuwait';
  v_dow:=extract(dow FROM v_local)::integer;
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(p_policy->'sameDayDays','[]'::jsonb)) d
    WHERE CASE WHEN d ~ '^[0-9]$' THEN d::integer=v_dow ELSE false END) THEN
    RETURN jsonb_build_object('eligible',false,'reason','weekday');
  END IF;
  -- The wall clock has to be strictly before the closing time. The two sides
  -- are compared as times of day, so 12:59:59.600 is still open and
  -- 13:00:00.000 is closed: no whole-second rounding decides an order.
  IF (v_local)::time >= coalesce(p_policy->>'sameDayCutoffTime','13:00')::time THEN
    RETURN jsonb_build_object('eligible',false,'reason','cutoff');
  END IF;
  RETURN jsonb_build_object('eligible',true);
END
$fn$;

REVOKE ALL ON FUNCTION private.shipping_eligibility(jsonb,text,boolean,timestamptz)
  FROM PUBLIC,anon,authenticated,service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
