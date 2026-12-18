-- Run in a disposable supabase/postgres database after bootstrap.sql, the
-- Landing Builder migration and 20261219000400_landing_publish_safeupdate.sql.
-- PostgREST API sessions load pg-safeupdate; this suite loads it too.
\set ON_ERROR_STOP on
BEGIN;

LOAD 'safeupdate';

CREATE FUNCTION pg_temp.assert(ok boolean, label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'Assertion failed: %', label;
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.reject(statement text, expected_code text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE statement;
  RAISE EXCEPTION 'Expected SQLSTATE %', expected_code;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> expected_code THEN RAISE; END IF;
END;
$$;

-- Prove the guard is active, so a pass below means the functions comply with it.
CREATE TEMP TABLE safeupdate_probe (id integer);
INSERT INTO safeupdate_probe VALUES (1);
SELECT pg_temp.reject('DELETE FROM pg_temp.safeupdate_probe', '21000');

INSERT INTO storage.objects VALUES ('landing-media', '00000000-0000-0000-0000-000000000001');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000002';
SELECT pg_temp.reject('SELECT public.landing_unpublish()', '42501');

SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SELECT pg_temp.assert(public.landing_save_draft(0, '{
  "schemaVersion":1,"pageKey":"curemed","header":{"visible":false},"footer":{},"theme":{},
  "sections":[{"id":"hero","type":"hero","enabled":true,"settings":{},"items":[
    {"id":"first","image":"asset:00000000-0000-0000-0000-000000000001"}
  ]}]
}') = 1, 'draft saved');

SELECT pg_temp.assert(public.landing_publish(1) = 1, 'first publish');
SELECT pg_temp.assert(public.landing_publish(1) = 1, 'republish replaces the published assets');
SELECT pg_temp.assert(public.landing_get_published()->'sections'->0->>'id' = 'hero', 'published snapshot');
RESET ROLE;
SELECT pg_temp.assert(private.landing_asset_is_published('00000000-0000-0000-0000-000000000001'), 'asset published');
SET LOCAL ROLE authenticated;

SELECT public.landing_unpublish();
SELECT pg_temp.assert(public.landing_get_published() IS NULL, 'classic homepage restored');
RESET ROLE;
SELECT pg_temp.assert(NOT private.landing_asset_is_published('00000000-0000-0000-0000-000000000001'), 'asset hidden');
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert(public.landing_get_draft()->>'version' = '1', 'draft kept after unpublish');
SELECT public.landing_unpublish();
SELECT pg_temp.assert(public.landing_publish(1) = 1, 'publish again after unpublish');

ROLLBACK;
