\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.assert(ok boolean, label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'Assertion failed: %', label; END IF;
END;
$$;

INSERT INTO storage.objects VALUES
  ('landing-media', '00000000-0000-0000-0000-000000000001'),
  ('landing-media', '00000000-0000-0000-0000-000000000002'),
  ('landing-media', '00000000-0000-0000-0000-000000000003'),
  ('landing-media', '00000000-0000-0000-0000-000000000004'),
  ('landing-media', '00000000-0000-0000-0000-000000000005'),
  ('landing-media', '00000000-0000-0000-0000-000000000006');

CREATE FUNCTION pg_temp.draft()
RETURNS jsonb LANGUAGE sql AS $$
  SELECT '{"schemaVersion":1,"pageKey":"curemed","header":{},"footer":{},"theme":{}}'::jsonb ||
    jsonb_build_object('sections', jsonb_agg(jsonb_build_object(
      'id', id, 'type', type, 'enabled', true, 'settings', settings, 'items',
      (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', position::text, 'enabled', position <> 1, 'productId', 'fixture',
        'image', CASE
          WHEN position = 2 AND id = 'limited' THEN 'asset:00000000-0000-0000-0000-000000000001'
          WHEN position = 4 AND id = 'limited' THEN 'asset:00000000-0000-0000-0000-000000000002'
          WHEN position = 2 AND settings->'automatic' = 'true' AND type NOT IN ('reviews', 'recent')
            THEN 'asset:00000000-0000-0000-0000-000000000003'
        END
      )) ORDER BY position) FROM generate_series(1, 27) AS positions(position))
    ) ORDER BY id) || '[{
      "id":"reels","type":"reels","enabled":true,"settings":{"limit":7},"items":[
        {"id":"hidden","href":"https://instagram.com/reel/hidden","visible":false},
        {"id":"missing-link","image":"asset:00000000-0000-0000-0000-000000000003",
          "video":"asset:00000000-0000-0000-0000-000000000004"},
        {"id":"wrong-host","href":"https://instagram.com.example.invalid/reel/abc"},
        {"id":"wrong-path","href":"https://instagram.com/Reel/abc"},
        {"id":"wrong-port","href":"https://instagram.com:444/reel/abc"},
        {"id":"encoded-slug","href":"https://instagram.com/reel/a%62c"},
        {"id":"valid-default-port","href":"HTTPS://WWW.INSTAGRAM.COM:00443/reel/abc_1/?igsh=fixture#preview"},
        {"id":"valid-link","href":"https://instagram.com/reel/def-2",
          "image":"asset:00000000-0000-0000-0000-000000000006"},
        {"id":"overflow","href":"https://instagram.com/reel/overflow",
          "image":"asset:00000000-0000-0000-0000-000000000005"}
      ]
    }]'::jsonb)
  FROM (VALUES ('limited', 'hero', '{"limit":2}'::jsonb),
               ('upper', 'banners', '{"limit":24}'),
               ('invalid', 'spotlight', '{"limit":2.5}'),
               ('string', 'routine', '{"limit":"2"}'),
               ('default', 'sets', '{}'),
               ('out-of-range', 'journal', '{"limit":25}'),
               ('minimum', 'films', '{"limit":1}'),
               ('categories', 'categories', '{"automatic":true}'),
               ('needs', 'needs', '{"automatic":true}'),
               ('brands', 'brands', '{"automatic":true}'),
               ('finder', 'finder', '{"automatic":true}'),
               ('picks', 'picks', '{"automatic":true}'),
               ('arrivals', 'arrivals', '{"automatic":true}'),
               ('deals', 'deals', '{"automatic":true}'),
               ('reviews', 'reviews', '{"automatic":true}'),
               ('recent', 'recent', '{"automatic":true}')) AS sections(id, type, settings);
$$;

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';
SELECT pg_temp.assert(public.landing_save_draft(0, pg_temp.draft()) = 1, 'full draft saved');
SELECT public.landing_list_revisions()->0->>'id' AS revision \gset
SELECT pg_temp.assert(public.landing_publish(1) = 1, 'publish current draft');
SELECT pg_temp.assert(
  jsonb_object_agg(section->>'id', jsonb_array_length(section->'items')) =
    '{"limited":2,"upper":24,"invalid":8,"string":8,"default":8,"out-of-range":8,"minimum":1,
      "categories":0,"needs":0,"brands":0,"finder":0,"picks":0,"arrivals":0,"deals":0,
      "reviews":8,"recent":8,"reels":2}',
  'snapshot drops disabled, overflow and ignored automatic items')
FROM jsonb_array_elements(public.landing_get_published()->'sections') AS published(section);
SELECT pg_temp.assert(section->'items'->0->>'id' = '2' AND section->'items'->1->>'id' = '3',
  'snapshot preserves visible item order')
FROM jsonb_array_elements(public.landing_get_published()->'sections') AS published(section)
WHERE section->>'id' = 'limited';
SELECT pg_temp.assert(jsonb_path_query_array(section, '$.items[*].id') = '["valid-default-port","valid-link"]',
  'reel links are checked after visibility filtering and the item limit')
FROM jsonb_array_elements(public.landing_get_published()->'sections') AS published(section)
WHERE section->>'type' = 'reels';
SELECT pg_temp.assert(public.landing_get_draft()->'document' = pg_temp.draft(), 'full draft retained');
SELECT pg_temp.assert(public.landing_restore_to_draft(:'revision', 1) = 2, 'restore full revision');
SELECT pg_temp.assert(public.landing_get_draft()->'document' = pg_temp.draft(), 'full revision retained');

SET LOCAL ROLE anon;
SET LOCAL request.jwt.claim.sub = '';
SELECT pg_temp.assert(
  (SELECT array_agg(name ORDER BY name) FROM storage.objects) =
    ARRAY['00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000006'],
  'visible hero and reel assets readable, invalid or overflow reel media private');
RESET ROLE;

SELECT pg_temp.assert(
  array_agg(jsonb_array_length(private.landing_public_section(
    jsonb_set(private.landing_public_node(section), '{type}', '"brands"'))->'items')) = ARRAY[12, 12],
  'manual brands use the 12-item limit with missing and out-of-range settings')
FROM jsonb_array_elements(pg_temp.draft()->'sections') AS sections(section)
WHERE section->>'id' IN ('default', 'out-of-range');

DO $$
DECLARE
  invalid text;
BEGIN
  FOREACH invalid IN ARRAY ARRAY[
    chr(9) || 'https://example.invalid/photo.png',
    'https://example.invalid/photo.png' || chr(133),
    'https://example.invalid/' || repeat('a', 2048),
    'https://example.invalid:65536/photo.png',
    'https:///example.invalid/photo.png',
    'https://example.invalid/photo%ZZ.png',
    'https://example.invalid/storage/v1/o%62ject/sign/image',
    'https://example.invalid/storage/v1/render%252fimage//sign/image',
    'https://example.invalid/storage//v1/object//SIGN/image',
    'https://example.invalid/storage/v1/object/x/../sign/image',
    'https://example.invalid/image.png?%2574oken=fixture',
    'https://example.invalid/image.png?signature'
  ] LOOP
    BEGIN
      PERFORM private.landing_validate_node(to_jsonb(invalid), 'image', 0);
      RAISE EXCEPTION 'Accepted invalid media: %', left(invalid, 100);
    EXCEPTION WHEN SQLSTATE '22023' THEN
      NULL;
    END;
  END LOOP;
  PERFORM private.landing_validate_node(
    to_jsonb('https://cdn.example.invalid:8443/images/photo%20one.png?%77idth=400#preview'::text), 'image', 0);
END;
$$;

ROLLBACK;
