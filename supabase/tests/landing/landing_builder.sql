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

CREATE FUNCTION pg_temp.reject(statement text, expected_code text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE statement;
  RAISE EXCEPTION 'Expected SQLSTATE %', expected_code;
EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE <> expected_code THEN RAISE; END IF;
END;
$$;

CREATE FUNCTION pg_temp.draft()
RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{
    "schemaVersion":1,"pageKey":"curemed",
    "header":{"visible":false,"logo":"asset:00000000-0000-0000-0000-000000000003"},
    "footer":{"showLogo":false,"logo":"asset:00000000-0000-0000-0000-000000000002"},"theme":{},
    "sections":[
      {"id":"hero","type":"hero","enabled":true,"settings":{},"items":[
        {"id":"first","image":"asset:00000000-0000-0000-0000-000000000001","href":"/products/first"},
        {"id":"hidden-item","enabled":false,"image":"asset:00000000-0000-0000-0000-000000000002"},
        {"id":"last","image":"https://example.invalid/photo.png"}
      ]},
      {"id":"hidden-section","type":"films","enabled":false,"settings":{},"items":[
        {"id":"hidden-video","video":"asset:00000000-0000-0000-0000-000000000003"}
      ]}
    ]
  }'::jsonb;
$$;

CREATE FUNCTION pg_temp.duplicate_type_draft()
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_set(pg_temp.draft(), '{sections,1,type}', '"hero"');
$$;

-- A broad policy simulates other features expanding Storage access in the future.
CREATE POLICY fixture_broad_policy ON storage.objects FOR ALL TO anon, authenticated
USING (true) WITH CHECK (true);

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert(public.landing_get_published() IS NULL, 'public starts on legacy');
SELECT pg_temp.reject('SELECT public.landing_get_draft()', '42501');
SELECT pg_temp.reject('SELECT public.landing_list_revisions()', '42501');
SELECT pg_temp.reject('SELECT public.landing_publish(0)', '42501');
SELECT pg_temp.reject($q$INSERT INTO storage.objects VALUES
  ('landing-media', '00000000-0000-0000-0000-000000000004')$q$, '42501');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000002';
SELECT pg_temp.reject('SELECT public.landing_get_draft()', '42501');
SELECT pg_temp.reject('SELECT public.landing_list_revisions()', '42501');
SELECT pg_temp.reject('SELECT public.landing_save_draft(0, pg_temp.draft())', '42501');
SELECT pg_temp.reject('SELECT public.landing_publish(0)', '42501');
SELECT pg_temp.reject($q$SELECT public.landing_restore_to_draft(
  '00000000-0000-0000-0000-000000000001', 0)$q$, '42501');
SELECT pg_temp.reject($q$INSERT INTO storage.objects VALUES
  ('landing-media', '00000000-0000-0000-0000-000000000004')$q$, '42501');

SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SELECT pg_temp.assert(public.landing_get_draft() = '{"version":0,"document":null}', 'initial draft');
SELECT pg_temp.assert(public.landing_list_revisions() = '[]', 'initial history');
SELECT pg_temp.reject('SELECT public.landing_publish(0)', '22023');
SELECT pg_temp.reject('SELECT * FROM private.landing_draft', '42501');
SELECT pg_temp.reject('SELECT public.landing_save_draft(0, pg_temp.draft())', '22023');
SELECT pg_temp.reject($q$INSERT INTO storage.objects VALUES ('landing-media', '../unsafe')$q$, '42501');

INSERT INTO storage.objects VALUES
  ('landing-media', '00000000-0000-0000-0000-000000000001'),
  ('landing-media', '00000000-0000-0000-0000-000000000002'),
  ('landing-media', '00000000-0000-0000-0000-000000000003');
SELECT pg_temp.assert((SELECT count(*) FROM storage.objects) = 3, 'admin preview');
WITH changed AS (UPDATE storage.objects SET name = 'other' RETURNING name)
SELECT pg_temp.assert(NOT EXISTS (SELECT FROM changed), 'immutable update');
WITH changed AS (DELETE FROM storage.objects RETURNING name)
SELECT pg_temp.assert(NOT EXISTS (SELECT FROM changed), 'immutable delete');

SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0, pg_temp.draft() || '{"pageKey":"flexitol"}')$q$, '22023');
SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0, pg_temp.draft() || '{"header":{"apiKey":"fixture"}}')$q$, '22023');
SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0, pg_temp.draft() || '{"theme":{"customCss":"body{}"}}')$q$, '22023');
SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0, pg_temp.draft() || '{"footer":{"text":"<b>html</b>"}}')$q$, '22023');
SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0, pg_temp.draft() || '{"header":{"logo":"data:image/png;base64,aa"}}')$q$, '22023');
SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0, pg_temp.draft() || '{"header":{"logo":"https://a.invalid/x?token=fixture"}}')$q$, '22023');
SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0, pg_temp.draft() || '{"footer":{"href":"//a.invalid"}}')$q$, '22023');
SELECT pg_temp.reject('SELECT public.landing_save_draft(0, pg_temp.duplicate_type_draft())', '22023');
SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0,
  jsonb_set(pg_temp.draft(), '{sections,0,type}', '"unsupported"'))$q$, '22023');
SELECT pg_temp.reject($q$SELECT public.landing_save_draft(0,
  jsonb_set(pg_temp.draft(), '{sections,0,id}', '"unsupported id"'))$q$, '22023');

SELECT pg_temp.assert(public.landing_save_draft(0, pg_temp.draft()) = 1, 'first revision');
SELECT pg_temp.reject('SELECT public.landing_save_draft(0, pg_temp.draft())', 'PT409');
SELECT pg_temp.reject('SELECT public.landing_publish(0)', 'PT409');
SELECT pg_temp.assert(public.landing_get_published() IS NULL, 'save has no publication');
SELECT pg_temp.assert(jsonb_array_length(public.landing_list_revisions()) = 1, 'one revision after rejected writes');
SELECT public.landing_list_revisions()->0->>'id' AS first_revision \gset

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert((SELECT count(*) FROM storage.objects) = 0, 'no pre-publication asset access');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000002';
SELECT pg_temp.assert(
  (SELECT count(*) FROM storage.objects WHERE bucket_id = 'landing-media') = 0,
  'authenticated non-admin cannot read unpublished landing assets');

SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SELECT pg_temp.assert(public.landing_publish(1) = 1, 'publish current version');
SELECT pg_temp.assert(public.landing_get_draft()->'document' = pg_temp.draft(), 'published snapshot leaves full draft');
SELECT pg_temp.assert(public.landing_get_published()->'header' = '{"visible":false}', 'hidden header content removed');
SELECT pg_temp.assert(public.landing_get_published()->'footer' = '{"showLogo":false}', 'hidden footer logo removed');
SELECT pg_temp.assert(jsonb_array_length(public.landing_get_published()->'sections') = 1, 'hidden section removed');
SELECT pg_temp.assert(
  public.landing_get_published() #> '{sections,0,items}' = '[
    {"id":"first","image":"asset:00000000-0000-0000-0000-000000000001","href":"/products/first"},
    {"id":"last","image":"https://example.invalid/photo.png"}
  ]', 'hidden item removed, original order retained');

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert(
  (SELECT array_agg(name) FROM storage.objects) = ARRAY['00000000-0000-0000-0000-000000000001'],
  'public can read only assets referenced in visible content');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000002';
SELECT pg_temp.assert(
  (SELECT array_agg(name) FROM storage.objects WHERE bucket_id = 'landing-media')
    = ARRAY['00000000-0000-0000-0000-000000000001'],
  'authenticated non-admin can read only the asset referenced in visible content');
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

SELECT public.landing_get_published() AS first_publication \gset
SELECT pg_temp.assert(public.landing_save_draft(1, pg_temp.draft() || '{"sections":[]}') = 2, 'empty draft saved');
SELECT pg_temp.reject('SELECT public.landing_publish(2)', '22023');
SELECT pg_temp.assert(public.landing_get_draft() = jsonb_build_object(
  'version', 2, 'document', pg_temp.draft() || '{"sections":[]}'), 'empty draft survives rejected publish');
SELECT pg_temp.assert(public.landing_get_published() = :'first_publication'::jsonb, 'publication survives empty draft');

SELECT pg_temp.assert(public.landing_save_draft(2,
  jsonb_set(pg_temp.draft(), '{sections,0,visible}', 'false')) = 3, 'all-hidden draft saved');
SELECT pg_temp.reject('SELECT public.landing_publish(3)', '22023');
SELECT pg_temp.assert(public.landing_get_draft() = jsonb_build_object(
  'version', 3, 'document', jsonb_set(pg_temp.draft(), '{sections,0,visible}', 'false')),
  'all-hidden draft survives rejected publish');
SELECT pg_temp.assert(public.landing_get_published() = :'first_publication'::jsonb, 'publication survives all-hidden draft');

-- Seed a legacy invalid revision and draft to exercise both RPCs independently of save.
RESET ROLE;
INSERT INTO private.landing_revisions (version, document) VALUES (-1, pg_temp.duplicate_type_draft())
  RETURNING id AS invalid_revision \gset
SET LOCAL ROLE authenticated;
SELECT pg_temp.reject(format('SELECT public.landing_restore_to_draft(%L, 3)', :'invalid_revision'), '22023');
SELECT pg_temp.assert(public.landing_get_draft()->>'version' = '3', 'invalid restore leaves draft version intact');
RESET ROLE;
UPDATE private.landing_draft SET document = pg_temp.duplicate_type_draft() WHERE singleton;
SET LOCAL ROLE authenticated;
SELECT pg_temp.reject('SELECT public.landing_publish(3)', '22023');
SELECT pg_temp.assert(public.landing_get_published() = :'first_publication'::jsonb, 'publication survives duplicate type');

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert(
  (SELECT array_agg(name) FROM storage.objects) = ARRAY['00000000-0000-0000-0000-000000000001'],
  'rejected publishes preserve the public asset grant');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SELECT pg_temp.assert(public.landing_save_draft(3, pg_temp.draft() || '{"sections":[
  {"id":"contact","type":"cta","enabled":true,"settings":{"visible":false},"items":[]}
]}') = 4, 'replacement draft saved');
SELECT pg_temp.assert(public.landing_publish(4) = 4, 'replacement publication');
SELECT pg_temp.assert(public.landing_get_published() #> '{sections,0,settings}' = '{}',
  'visible sections retain the settings object required by the storefront');
SELECT pg_temp.reject(format('SELECT public.landing_restore_to_draft(%L, 1)', :'first_revision'), 'PT409');
SELECT pg_temp.assert(public.landing_restore_to_draft(:'first_revision', 4) = 5, 'restore creates a new version');
SELECT pg_temp.assert(public.landing_get_draft()->'document' = pg_temp.draft(), 'restore retains hidden draft data');
SELECT pg_temp.assert(jsonb_array_length(public.landing_list_revisions()) = 6, 'history retained');
SELECT pg_temp.assert(public.landing_get_published() #>> '{sections,0,id}' = 'contact', 'restore does not publish');

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert((SELECT count(*) FROM storage.objects) = 0, 'replaced asset no longer publicly readable');

ROLLBACK;
