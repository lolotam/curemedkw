-- Run against a fresh disposable database after bootstrap.sql and the landing migrations.
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert(ok boolean, label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN
    RAISE EXCEPTION 'Assertion failed: %', label;
  END IF;
END;
$$;

CREATE FUNCTION pg_temp.hero_draft()
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_set('{
    "schemaVersion":1,"pageKey":"curemed","header":{},"footer":{},"theme":{},
    "sections":[{"id":"hero","type":"hero","enabled":true,"settings":{"limit":10},"items":[]}]
  }'::jsonb, '{sections,0,items}', jsonb_agg(jsonb_build_object(
    'id', 'banner-' || n,
    'image', 'https://example.invalid/desktop-' || n || '.webp',
    'mobile', jsonb_build_object('image', CASE WHEN n = 10
      THEN 'asset:00000000-0000-0000-0000-000000000010'
      ELSE 'https://example.invalid/mobile-' || n || '.webp' END)
  ) ORDER BY n)) FROM generate_series(1, 10) AS n;
$$;

INSERT INTO storage.objects VALUES ('landing-media', '00000000-0000-0000-0000-000000000010');
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SELECT pg_temp.assert(public.landing_save_draft(0, pg_temp.hero_draft()) = 1, 'draft saved');
SELECT pg_temp.assert(public.landing_get_draft()->'document' = pg_temp.hero_draft(), 'all ten image pairs saved');
SELECT pg_temp.assert(public.landing_get_published() IS NULL, 'save does not publish');
SELECT pg_temp.assert(public.landing_publish(1) = 1, 'draft published explicitly');

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert(public.landing_get_published() #> '{sections,0}' = pg_temp.hero_draft() #> '{sections,0}',
  'all ten ordered hero pairs and the limit survive publication');
SELECT pg_temp.assert(EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'landing-media'
  AND name = '00000000-0000-0000-0000-000000000010'), 'the nested mobile asset is publicly readable after publication');

ROLLBACK;
