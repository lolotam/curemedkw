-- Rollback-only PostgreSQL proof script for public.products.is_offer_release
-- Initiative B (002-releases-and-sales) — T003
-- Run against an isolated disposable PostgreSQL fixture ONLY (never production):
--   psql -X 'service=curemed_disposable' -v ON_ERROR_STOP=1 -f supabase/tests/products/offer_release_column.sql

\set ON_ERROR_STOP on
BEGIN;

-- 1. Verify column exists with exact type, NOT NULL, and DEFAULT false
DO $$
DECLARE
  v_type text;
  v_not_null boolean;
  v_default text;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod),
         a.attnotnull,
         pg_get_expr(d.adbin, d.adrelid)
    INTO v_type, v_not_null, v_default
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
   WHERE n.nspname = 'public'
     AND c.relname = 'products'
     AND a.attname = 'is_offer_release'
     AND NOT a.attisdropped;

  IF v_type IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'Expected public.products.is_offer_release type boolean, got %', v_type;
  END IF;
  IF v_not_null IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected public.products.is_offer_release to be NOT NULL';
  END IF;
  IF v_default IS NULL OR lower(v_default) NOT IN ('false', '(false)') THEN
    RAISE EXCEPTION 'Expected public.products.is_offer_release DEFAULT false, got %', v_default;
  END IF;
END
$$;

-- 2. Verify no product row has NULL is_offer_release (rerun-safe: allows deliberately selected true rows)
DO $$
DECLARE
  v_null_count bigint;
BEGIN
  SELECT count(*) INTO v_null_count
    FROM public.products
   WHERE is_offer_release IS NULL;

  IF v_null_count <> 0 THEN
    RAISE EXCEPTION 'Expected zero NULL is_offer_release values on public.products, found %', v_null_count;
  END IF;
END
$$;

-- 3. Verify partial index idx_products_is_offer_release is valid on (created_at, id) WHERE is_offer_release = true
DO $$
DECLARE
  v_indexdef text;
  v_isvalid boolean;
BEGIN
  SELECT pg_get_indexdef(i.indexrelid), i.indisvalid
    INTO v_indexdef, v_isvalid
    FROM pg_index i
    JOIN pg_class ic ON ic.oid = i.indexrelid
    JOIN pg_class tc ON tc.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = tc.relnamespace
   WHERE n.nspname = 'public'
     AND tc.relname = 'products'
     AND ic.relname = 'idx_products_is_offer_release';

  IF v_indexdef IS NULL THEN
    RAISE EXCEPTION 'Expected partial index idx_products_is_offer_release on public.products';
  END IF;
  IF v_isvalid IS NOT TRUE THEN
    RAISE EXCEPTION 'Expected idx_products_is_offer_release to be valid (indisvalid = true)';
  END IF;
  IF v_indexdef !~* '\(\s*created_at\s*,\s*id\s*\)' THEN
    RAISE EXCEPTION 'Expected idx_products_is_offer_release key columns (created_at, id), got: %', v_indexdef;
  END IF;
  IF v_indexdef !~* 'WHERE\s+\(?\s*is_offer_release\s*=\s*true\s*\)?' THEN
    RAISE EXCEPTION 'Expected idx_products_is_offer_release predicate WHERE (is_offer_release = true), got: %', v_indexdef;
  END IF;
END
$$;

-- 4. Verify omitted insert defaults to false, explicit true/false accepted, explicit NULL rejected (23502)
DO $$
DECLARE
  v_default_id uuid := gen_random_uuid();
  v_true_id uuid := gen_random_uuid();
  v_false_id uuid := gen_random_uuid();
  v_null_id uuid := gen_random_uuid();
  v_val boolean;
  v_null_rejected boolean := false;
BEGIN
  INSERT INTO public.products (id, brand, slug, name, category, price, sku, stock_status)
  VALUES (v_default_id, 'flexitol', 'test-default-' || v_default_id, 'Test Default', 'Foot Care', 1.000, 'SKU-DEF-' || left(v_default_id::text, 8), 'in_stock');

  SELECT is_offer_release INTO v_val FROM public.products WHERE id = v_default_id;
  IF v_val IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Expected omitted insert to default is_offer_release to false, got %', v_val;
  END IF;

  INSERT INTO public.products (id, brand, slug, name, category, price, sku, stock_status, is_offer_release)
  VALUES (v_true_id, 'flexitol', 'test-true-' || v_true_id, 'Test True', 'Foot Care', 1.000, 'SKU-T-' || left(v_true_id::text, 8), 'in_stock', true);

  SELECT is_offer_release INTO v_val FROM public.products WHERE id = v_true_id;
  IF v_val IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Expected explicit true insert to persist true, got %', v_val;
  END IF;

  INSERT INTO public.products (id, brand, slug, name, category, price, sku, stock_status, is_offer_release)
  VALUES (v_false_id, 'flexitol', 'test-false-' || v_false_id, 'Test False', 'Foot Care', 1.000, 'SKU-F-' || left(v_false_id::text, 8), 'in_stock', false);

  SELECT is_offer_release INTO v_val FROM public.products WHERE id = v_false_id;
  IF v_val IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Expected explicit false insert to persist false, got %', v_val;
  END IF;

  BEGIN
    INSERT INTO public.products (id, brand, slug, name, category, price, sku, stock_status, is_offer_release)
    VALUES (v_null_id, 'flexitol', 'test-null-' || v_null_id, 'Test Null', 'Foot Care', 1.000, 'SKU-N-' || left(v_null_id::text, 8), 'in_stock', NULL);
  EXCEPTION WHEN not_null_violation THEN
    v_null_rejected := true;
  END;

  IF NOT v_null_rejected THEN
    RAISE EXCEPTION 'Expected explicit NULL for is_offer_release to raise SQLSTATE 23502 (not_null_violation)';
  END IF;
END
$$;

-- 5. Verify role matrix: anon/authenticated SELECT, admin INSERT/UPDATE, non-admin write denied or 0 rows
DO $$
DECLARE
  v_admin_uid uuid := '00000000-0000-4000-8000-00000000a001';
  v_user_uid  uuid := '00000000-0000-4000-8000-00000000b001';
  v_prod_id   uuid := '00000000-0000-4000-8000-00000000c001';
  v_rows      integer;
  v_flag      boolean;
  v_denied    boolean;
BEGIN
  IF NOT has_column_privilege('anon', 'public.products', 'is_offer_release', 'SELECT') THEN
    RAISE EXCEPTION 'Expected anon to have SELECT privilege on public.products.is_offer_release';
  END IF;
  IF NOT has_column_privilege('authenticated', 'public.products', 'is_offer_release', 'SELECT') THEN
    RAISE EXCEPTION 'Expected authenticated to have SELECT privilege on public.products.is_offer_release';
  END IF;

  -- Seed synthetic admin identity before user_roles to satisfy FK (23503) in fixture
  IF to_regclass('auth.users') IS NOT NULL THEN
    INSERT INTO auth.users (id, email)
    VALUES (v_admin_uid, 'offer-release-admin@example.test')
    ON CONFLICT DO NOTHING;
  END IF;

  IF to_regclass('public.user_roles') IS NOT NULL THEN
    INSERT INTO public.user_roles (user_id, role)
    VALUES (v_admin_uid, 'admin')
    ON CONFLICT DO NOTHING;
  END IF;

  -- Anon read
  SET LOCAL ROLE anon;
  PERFORM id, is_offer_release FROM public.products LIMIT 1;
  RESET ROLE;

  -- Authenticated admin insert & update
  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_uid::text, 'role', 'authenticated')::text, true);

  INSERT INTO public.products (id, brand, slug, name, category, price, sku, stock_status, is_offer_release)
  VALUES (v_prod_id, 'kapiva', 'role-test-' || v_prod_id, 'Role Test', 'Wellness', 5.000, 'SKU-ROLE', 'in_stock', false);

  UPDATE public.products SET is_offer_release = true WHERE id = v_prod_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'Expected admin UPDATE to affect 1 row, affected %', v_rows;
  END IF;

  SELECT is_offer_release INTO v_flag FROM public.products WHERE id = v_prod_id;
  IF v_flag IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Expected admin UPDATE to persist is_offer_release = true';
  END IF;

  -- Non-admin read succeeds, write must be denied or affect 0 rows with unchanged value
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_user_uid::text, 'role', 'authenticated')::text, true);
  PERFORM id, is_offer_release FROM public.products WHERE id = v_prod_id;

  v_denied := false;
  BEGIN
    UPDATE public.products SET is_offer_release = false WHERE id = v_prod_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      v_denied := true;
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;

  IF NOT v_denied THEN
    RAISE EXCEPTION 'Expected non-admin UPDATE on public.products.is_offer_release to be denied or affect 0 rows';
  END IF;

  RESET ROLE;

  SELECT is_offer_release INTO v_flag FROM public.products WHERE id = v_prod_id;
  IF v_flag IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Expected row is_offer_release to remain unchanged (true) after non-admin write attempt';
  END IF;
END
$$;

ROLLBACK;
