-- PostgREST loads pg-safeupdate for API sessions, so an unqualified DELETE
-- aborts landing_publish with "DELETE requires a WHERE clause" and nothing is
-- published. Qualify the delete, and add an admin-only way back to the classic
-- homepage: with no publication row, /curemed renders the legacy layout.
BEGIN;

CREATE OR REPLACE FUNCTION public.landing_publish(p_expected_version integer)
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
  DELETE FROM private.landing_published_assets WHERE true;
  INSERT INTO private.landing_published_assets (name) SELECT private.landing_asset_names(snapshot);
  RETURN draft.version;
END;
$$;

CREATE FUNCTION public.landing_unpublish()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  PERFORM private.landing_require_admin();
  -- Lock the singleton the same way landing_publish does so the two never interleave.
  PERFORM FROM private.landing_draft WHERE singleton FOR UPDATE;
  DELETE FROM private.landing_publication WHERE singleton;
  DELETE FROM private.landing_published_assets WHERE true;
END;
$$;

REVOKE ALL ON FUNCTION public.landing_unpublish() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.landing_unpublish() TO authenticated;

COMMIT;
