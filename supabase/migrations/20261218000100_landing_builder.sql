BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE private.landing_draft (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version integer NOT NULL DEFAULT 0,
  document jsonb
);
INSERT INTO private.landing_draft DEFAULT VALUES;

CREATE TABLE private.landing_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version integer NOT NULL UNIQUE,
  document jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE private.landing_publication (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version integer NOT NULL REFERENCES private.landing_revisions(version),
  document jsonb NOT NULL
);

CREATE TABLE private.landing_published_assets (name text PRIMARY KEY);

ALTER TABLE private.landing_draft ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.landing_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.landing_publication ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.landing_published_assets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.landing_draft, private.landing_revisions, private.landing_publication,
  private.landing_published_assets FROM PUBLIC, anon, authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('landing-media', 'landing-media', false, 52428800,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif', 'video/mp4', 'video/webm']);

CREATE FUNCTION private.landing_asset_is_published(p_name text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (SELECT FROM private.landing_published_assets WHERE name = p_name);
$$;

CREATE POLICY landing_media_read ON storage.objects FOR SELECT TO anon, authenticated
USING (bucket_id = 'landing-media' AND
  (public.has_role(auth.uid(), 'admin') OR private.landing_asset_is_published(name)));

CREATE POLICY landing_media_insert ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id = 'landing-media' AND public.has_role(auth.uid(), 'admin')
  AND name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$');

-- Keep this bucket isolated even if another feature adds a broad policy.
CREATE POLICY landing_media_read_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO anon, authenticated
USING (bucket_id <> 'landing-media' OR
  public.has_role(auth.uid(), 'admin') OR private.landing_asset_is_published(name));

CREATE POLICY landing_media_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO anon, authenticated
WITH CHECK (bucket_id <> 'landing-media' OR
  (public.has_role(auth.uid(), 'admin') AND name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'));

CREATE POLICY landing_media_no_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO anon, authenticated
USING (bucket_id <> 'landing-media') WITH CHECK (bucket_id <> 'landing-media');

CREATE POLICY landing_media_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO anon, authenticated
USING (bucket_id <> 'landing-media');

CREATE FUNCTION private.landing_require_admin()
RETURNS void LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
BEGIN
  IF public.has_role(auth.uid(), 'admin') IS NOT TRUE THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Landing administrator required';
  END IF;
END;
$$;

CREATE FUNCTION private.landing_asset_names(p_document jsonb)
RETURNS SETOF text LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT DISTINCT substr(entry #>> '{}', 7)
  FROM jsonb_path_query(p_document, 'strict $.** ? (@.type() == "string")') AS entries(entry)
  WHERE (entry #>> '{}') ~ '^asset:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
$$;

-- Decode printable ASCII for inspection without rewriting the stored URL.
CREATE FUNCTION private.landing_decode_url_ascii(p_value text)
RETURNS text LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = ''
AS $$
DECLARE
  decoded text := p_value;
  previous text;
BEGIN
  WHILE decoded ~* '%([2-6][0-9a-f]|7[0-9a-e])' LOOP
    previous := decoded;
    SELECT string_agg(
      CASE WHEN left(part[1], 1) = '%' AND length(part[1]) = 3
        THEN chr(get_byte(decode(substr(part[1], 2), 'hex'), 0)) ELSE part[1] END,
      '' ORDER BY position)
    INTO decoded
    FROM regexp_matches(previous, '(%(?:[2-6][0-9a-f]|7[0-9a-e])|.)', 'gi')
      WITH ORDINALITY AS matches(part, position);
  END LOOP;
  RETURN decoded;
END;
$$;

CREATE FUNCTION private.landing_safe_url(p_value text, p_relative boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = ''
AS $$
DECLARE
  authority text[];
  target text;
  path text;
  query_start integer;
BEGIN
  IF length(p_value) > 2048
    OR p_value ~ U&'[\0001-\0020\007F-\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF<>"\005C\005C]'
    OR p_value ~* '%((0|1)[0-9a-f]|7f|c2%[89][0-9a-f])|%(?![0-9a-f]{2})'
  THEN
    RETURN false;
  END IF;

  IF p_relative AND p_value ~ '^#[-a-zA-Z0-9_]+$' THEN
    RETURN true;
  ELSIF p_relative AND left(p_value, 1) = '/' THEN
    target := p_value;
  ELSE
    authority := regexp_match(p_value, '^https://([a-z0-9]([a-z0-9.-]*[a-z0-9])?)(:([0-9]{1,5}))?([/?#].*)?$', 'i');
    IF authority IS NULL OR authority[4]::integer > 65535 THEN
      RETURN false;
    END IF;
    IF authority[1] ~* '(^|\.)(0x[0-9a-f]*|[0-9]+)$' AND (
      authority[1] !~ '^(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){3}$'
      OR EXISTS (SELECT FROM unnest(string_to_array(authority[1], '.')) AS parts(part)
                 WHERE CASE WHEN part ~ '^[0-9]{1,3}$' THEN part::integer > 255 ELSE true END)
    ) THEN
      RETURN false;
    END IF;
    target := coalesce(authority[5], '');
  END IF;

  target := split_part(target, '#', 1);
  query_start := strpos(target, '?');
  path := private.landing_decode_url_ascii(split_part(target, '?', 1));
  RETURN path !~* '^//|\\|/\.{1,2}(/|$)|/+(object|render/+image)/+sign(/|$)'
    AND (query_start = 0 OR NOT EXISTS (
      SELECT FROM unnest(string_to_array(substr(target, query_start + 1), '&')) AS pairs(pair)
      WHERE private.landing_decode_url_ascii(split_part(pair, '=', 1)) ~*
        '^(token|signature|sig|policy|key-pair-id|expires|access_token|jwt|key|api_key|apikey|x-amz-.+|x-goog-.+)$'
    ));
END;
$$;

CREATE FUNCTION private.landing_validate_node(p_node jsonb, p_key text, p_depth integer)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
DECLARE
  child record;
  value_text text;
  media_key boolean := p_key ~* '^(image|video|poster|logo|media|backgroundImage|icon)(Url|Src|Ref)?$';
  link_key boolean := p_key ~* '^(href|url|link|ctaHref|instagramUrl|reelUrl)$';
  asset_pattern constant text := '^asset:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
BEGIN
  IF p_depth > 16 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Landing document nesting limit exceeded';
  END IF;

  CASE jsonb_typeof(p_node)
    WHEN 'object' THEN
      FOR child IN SELECT key, value FROM jsonb_each(p_node) LOOP
        IF child.key !~ '^[a-zA-Z][a-zA-Z0-9_-]{0,63}$'
          OR regexp_replace(lower(child.key), '[-_]', '', 'g') ~
            '(password|secret|apikey|token|authorization|credential|cookie|privatekey|html|css|^style$|^srcdoc$|^constructor$|^prototype$)'
        THEN
          RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid landing document field';
        END IF;
        PERFORM private.landing_validate_node(child.value, child.key, p_depth + 1);
      END LOOP;
    WHEN 'array' THEN
      FOR child IN SELECT value FROM jsonb_array_elements(p_node) LOOP
        PERFORM private.landing_validate_node(child.value, p_key, p_depth + 1);
      END LOOP;
    WHEN 'string' THEN
      value_text := p_node #>> '{}';
      IF length(value_text) > 8192
        OR value_text ~* '<[[:space:]]*(/?[a-z]|!|\?)|^[[:space:]]*(data|javascript|vbscript|blob):|url[[:space:]]*\(|@import|expression[[:space:]]*\('
        OR (value_text ~* '^asset:' AND (value_text !~ asset_pattern OR NOT media_key))
        OR (value_text ~* '^[[:space:]]*https?://' AND NOT private.landing_safe_url(value_text, false))
        OR (value_text <> '' AND media_key AND value_text !~ asset_pattern
          AND NOT private.landing_safe_url(value_text, false))
        OR (value_text <> '' AND link_key AND NOT private.landing_safe_url(value_text, true))
      THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid landing document value';
      END IF;
    ELSE
      NULL;
  END CASE;
END;
$$;

CREATE FUNCTION private.landing_validate_document(p_document jsonb)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = ''
AS $$
DECLARE
  section jsonb;
  item jsonb;
BEGIN
  IF jsonb_typeof(p_document) IS DISTINCT FROM 'object'
    OR octet_length(p_document::text) > 524288
    OR (p_document - ARRAY['schemaVersion','pageKey','header','footer','theme','sections']) <> '{}'::jsonb
    OR p_document->'schemaVersion' IS DISTINCT FROM '1'::jsonb
    OR p_document->'pageKey' IS DISTINCT FROM '"curemed"'::jsonb
    OR jsonb_typeof(p_document->'header') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_document->'footer') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_document->'theme') IS DISTINCT FROM 'object'
    OR jsonb_typeof(p_document->'sections') IS DISTINCT FROM 'array'
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid landing document';
  END IF;

  PERFORM private.landing_validate_node(p_document, '', 0);
  FOR section IN SELECT value FROM jsonb_array_elements(p_document->'sections') LOOP
    IF jsonb_typeof(section) IS DISTINCT FROM 'object'
      OR jsonb_typeof(section->'id') IS DISTINCT FROM 'string'
      OR (section->>'id') COLLATE "C" !~ '^[A-Za-z0-9_-]{1,128}$'
      OR jsonb_typeof(section->'type') IS DISTINCT FROM 'string'
      OR section->>'type' NOT IN ('hero', 'categories', 'picks', 'banners', 'needs', 'arrivals',
        'brands', 'spotlight', 'deals', 'routine', 'finder', 'films', 'reels', 'sets', 'reviews',
        'recent', 'journal', 'faq', 'benefits', 'cta')
      OR jsonb_typeof(section->'enabled') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(section->'settings') IS DISTINCT FROM 'object'
      OR jsonb_typeof(section->'items') IS DISTINCT FROM 'array'
    THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid landing section';
    END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(section->'items') LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object'
        OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string'
        OR (item->>'id') COLLATE "C" !~ '^[A-Za-z0-9_-]{1,128}$'
        OR (item ? 'productId' AND jsonb_typeof(item->'productId') NOT IN ('string', 'null'))
        OR (item ? 'image' AND jsonb_typeof(item->'image') NOT IN ('string', 'null'))
        OR (item ? 'video' AND jsonb_typeof(item->'video') NOT IN ('string', 'null'))
        OR (item ? 'href' AND jsonb_typeof(item->'href') NOT IN ('string', 'null'))
      THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid landing item';
      END IF;
    END LOOP;
    IF EXISTS (SELECT FROM jsonb_array_elements(section->'items') AS items(entry)
      GROUP BY entry->>'id' HAVING count(*) > 1)
    THEN
      RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Duplicate landing item ID';
    END IF;
  END LOOP;

  IF EXISTS (SELECT FROM jsonb_array_elements(p_document->'sections') AS sections(entry)
    GROUP BY entry->>'id' HAVING count(*) > 1)
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Duplicate landing section ID';
  END IF;

  IF EXISTS (SELECT FROM jsonb_array_elements(p_document->'sections') AS sections(entry)
    GROUP BY entry->>'type' HAVING count(*) > 1)
  THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Duplicate landing section type';
  END IF;

  IF EXISTS (
    SELECT FROM private.landing_asset_names(p_document) AS assets(name)
    WHERE NOT EXISTS (
      SELECT FROM storage.objects WHERE bucket_id = 'landing-media' AND objects.name = assets.name
    )
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unknown landing media asset';
  END IF;
END;
$$;

CREATE FUNCTION private.landing_public_node(p_node jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = ''
AS $$
BEGIN
  CASE jsonb_typeof(p_node)
    WHEN 'object' THEN
      IF p_node->'enabled' = 'false'::jsonb OR p_node->'visible' = 'false'::jsonb THEN
        RETURN NULL;
      END IF;
      RETURN (
        SELECT coalesce(jsonb_object_agg(key, filtered), '{}'::jsonb)
        FROM jsonb_each(p_node)
        CROSS JOIN LATERAL (SELECT private.landing_public_node(value) AS filtered) AS content
        WHERE filtered IS NOT NULL
          AND NOT (key = 'logo' AND coalesce(p_node->'showLogo' = 'false'::jsonb, false))
          AND NOT (key = 'links' AND coalesce(p_node->'showMenu' = 'false'::jsonb, false))
      );
    WHEN 'array' THEN
      RETURN (
        SELECT coalesce(jsonb_agg(filtered ORDER BY position), '[]'::jsonb)
        FROM jsonb_array_elements(p_node) WITH ORDINALITY AS entries(value, position)
        CROSS JOIN LATERAL (SELECT private.landing_public_node(value) AS filtered) AS content
        WHERE filtered IS NOT NULL
      );
    ELSE
      RETURN p_node;
  END CASE;
END;
$$;

CREATE FUNCTION private.landing_public_section(p_section jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = ''
AS $$
DECLARE
  section_type text := p_section->>'type';
  configured_limit numeric;
  item_limit integer := CASE WHEN section_type = 'brands' THEN 12 ELSE 8 END;
BEGIN
  IF p_section #> '{settings,automatic}' = 'true'::jsonb
    AND section_type IN ('categories', 'needs', 'brands', 'finder', 'picks', 'arrivals', 'deals')
  THEN
    RETURN jsonb_set(p_section, '{items}', '[]');
  END IF;

  IF jsonb_typeof(p_section #> '{settings,limit}') = 'number' THEN
    configured_limit := (p_section #>> '{settings,limit}')::numeric;
    IF configured_limit BETWEEN 1 AND 24 AND configured_limit = trunc(configured_limit) THEN
      item_limit := configured_limit::integer;
    END IF;
  END IF;

  -- Visibility is filtered first. The renderer applies the limit before checking reel links.
  RETURN jsonb_set('{"settings":{}}'::jsonb || p_section, '{items}', (
    SELECT coalesce(jsonb_agg(item ORDER BY position), '[]'::jsonb)
    FROM jsonb_array_elements(p_section->'items') WITH ORDINALITY AS items(item, position)
    WHERE position <= item_limit
      AND (section_type <> 'reels' OR (
        lower(split_part(item->>'href', '/', 3) COLLATE "C") ~ '^(www\.)?instagram\.com(:0{0,2}443)?$'
        AND (item->>'href') COLLATE "C" ~* '^https://'
        AND substring(item->>'href' FROM '^[^/]+//[^/?#]+(/[^?#]*)') COLLATE "C" ~ '^/reel/[A-Za-z0-9_-]+/?$'
      ))
  ));
END;
$$;

CREATE FUNCTION public.landing_get_draft()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM private.landing_require_admin();
  RETURN (SELECT jsonb_build_object('version', version, 'document', document)
    FROM private.landing_draft WHERE singleton);
END;
$$;

CREATE FUNCTION public.landing_get_published()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT document FROM private.landing_publication WHERE singleton;
$$;

CREATE FUNCTION public.landing_save_draft(p_expected_version integer, p_document jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  saved_version integer;
BEGIN
  PERFORM private.landing_require_admin();
  PERFORM private.landing_validate_document(p_document);
  UPDATE private.landing_draft SET version = version + 1, document = p_document
    WHERE singleton AND version = p_expected_version RETURNING version INTO saved_version;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'Landing draft version conflict';
  END IF;
  INSERT INTO private.landing_revisions (version, document) VALUES (saved_version, p_document);
  RETURN saved_version;
END;
$$;

CREATE FUNCTION public.landing_list_revisions()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM private.landing_require_admin();
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'createdAt', created_at)
    ORDER BY version DESC), '[]'::jsonb) FROM private.landing_revisions);
END;
$$;

CREATE FUNCTION public.landing_restore_to_draft(p_id uuid, p_expected_version integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  restored_document jsonb;
BEGIN
  PERFORM private.landing_require_admin();
  SELECT document INTO restored_document FROM private.landing_revisions WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'PT404', MESSAGE = 'Landing revision not found';
  END IF;
  RETURN public.landing_save_draft(p_expected_version, restored_document);
END;
$$;

CREATE FUNCTION public.landing_publish(p_expected_version integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  draft private.landing_draft%ROWTYPE;
  snapshot jsonb;
BEGIN
  PERFORM private.landing_require_admin();
  SELECT * INTO STRICT draft FROM private.landing_draft WHERE singleton FOR UPDATE;
  IF draft.version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'Landing draft version conflict';
  END IF;
  IF draft.document IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Save a landing draft before publishing';
  END IF;
  PERFORM private.landing_validate_document(draft.document);

  snapshot := private.landing_public_node(draft.document);
  IF jsonb_array_length(snapshot->'sections') = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'At least one visible landing section is required';
  END IF;
  snapshot := jsonb_set(snapshot, '{sections}', (
    SELECT coalesce(jsonb_agg(private.landing_public_section(section) ORDER BY position), '[]'::jsonb)
    FROM jsonb_array_elements(snapshot->'sections') WITH ORDINALITY AS sections(section, position)
  ));
  -- Preserve required containers when their visible content is removed.
  IF NOT snapshot ? 'header' THEN
    snapshot := jsonb_set(snapshot, '{header}', '{"visible":false}');
  END IF;
  IF NOT snapshot ? 'footer' THEN
    snapshot := jsonb_set(snapshot, '{footer}', '{"visible":false}');
  END IF;
  IF NOT snapshot ? 'theme' THEN
    snapshot := jsonb_set(snapshot, '{theme}', '{}');
  END IF;

  INSERT INTO private.landing_publication (version, document) VALUES (draft.version, snapshot)
    ON CONFLICT (singleton) DO UPDATE SET version = EXCLUDED.version, document = EXCLUDED.document;
  DELETE FROM private.landing_published_assets;
  INSERT INTO private.landing_published_assets (name) SELECT private.landing_asset_names(snapshot);
  RETURN draft.version;
END;
$$;

REVOKE ALL ON FUNCTION private.landing_asset_is_published(text), private.landing_require_admin(),
  private.landing_asset_names(jsonb), private.landing_decode_url_ascii(text),
  private.landing_safe_url(text, boolean), private.landing_public_section(jsonb), private.landing_validate_node(jsonb, text, integer),
  private.landing_validate_document(jsonb), private.landing_public_node(jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.landing_asset_is_published(text) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.landing_get_draft(), public.landing_get_published(),
  public.landing_save_draft(integer, jsonb), public.landing_list_revisions(),
  public.landing_restore_to_draft(uuid, integer), public.landing_publish(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.landing_get_draft(), public.landing_save_draft(integer, jsonb),
  public.landing_list_revisions(), public.landing_restore_to_draft(uuid, integer), public.landing_publish(integer)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.landing_get_published() TO anon, authenticated;

COMMIT;
