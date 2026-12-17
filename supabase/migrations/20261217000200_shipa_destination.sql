-- Normalize the reviewed Shipa destination without rewriting orders or prior submissions.
BEGIN;
SELECT pg_advisory_xact_lock(20261217,2);
CREATE OR REPLACE FUNCTION private.shipa_delivery_snapshot(p_order public.orders,p_config jsonb,p_overrides jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public,private AS $fn$
DECLARE v_destination jsonb; v_parcel jsonb; v_field text;
BEGIN
  IF jsonb_typeof(p_overrides) IS DISTINCT FROM 'object' OR p_overrides-ARRAY['destination','parcel']<>'{}'::jsonb THEN
    RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='shipa_invalid_review_snapshot';
  END IF;
  v_destination:=jsonb_build_object('contactName',p_order.customer_name,'contactPhone',p_order.customer_phone,
    'countryCode',coalesce(p_order.country,''),'governorate',coalesce(p_order.governorate,''),'city',coalesce(p_order.city,''),
    'addressLine',coalesce(p_order.address_line,''),'area',coalesce(p_order.area,''),'block',coalesce(p_order.block,''),
    'street',coalesce(p_order.street,''),'building',coalesce(p_order.building,''));
  IF p_overrides ? 'destination' THEN
    IF jsonb_typeof(p_overrides->'destination') IS DISTINCT FROM 'object'
      OR (p_overrides->'destination')-ARRAY['contactName','contactPhone','countryCode','governorate','city',
        'addressLine','area','block','street','building']<>'{}'::jsonb THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='shipa_invalid_review_snapshot';
    END IF;
    v_destination:=v_destination||(p_overrides->'destination');
  END IF;
  FOR v_field IN SELECT jsonb_object_keys(v_destination) LOOP
    IF jsonb_typeof(v_destination->v_field) IS DISTINCT FROM 'string'
      OR length(v_destination->>v_field)>1000 THEN
      RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='shipa_invalid_review_snapshot';
    END IF;
  END LOOP;
  -- Kuwait delivery cities are areas. An explicit corrected city wins.
  IF NOT coalesce((p_overrides->'destination') ? 'city',false)
     AND NOT private.wa_blank(v_destination->>'area') THEN
    v_destination:=jsonb_set(v_destination,'{city}',to_jsonb(btrim(v_destination->>'area')));
  END IF;
  -- The rendered destination is part of the review fingerprint. Do not apply
  -- this formatting to pickup, or append private order notes. A replacement
  -- line supersedes stale address fields unless explicitly supplied together.
  IF NOT private.wa_blank(p_overrides#>>'{destination,addressLine}') THEN
    FOREACH v_field IN ARRAY ARRAY['block','street','building'] LOOP
      IF NOT (p_overrides->'destination' ? v_field) THEN
        v_destination:=jsonb_set(v_destination,ARRAY[v_field],'""'::jsonb);
      END IF;
    END LOOP;
  END IF;
  IF NOT private.wa_blank(v_destination->>'addressLine') OR
     (NOT private.wa_blank(v_destination->>'street') AND NOT private.wa_blank(v_destination->>'building')) THEN
    v_destination:=jsonb_set(v_destination,'{addressLine}',to_jsonb(concat_ws(', ',
      CASE WHEN NOT private.wa_blank(v_destination->>'block') THEN 'Block '||btrim(v_destination->>'block') END,
      CASE WHEN NOT private.wa_blank(v_destination->>'street') THEN 'Street '||btrim(v_destination->>'street') END,
      CASE WHEN NOT private.wa_blank(v_destination->>'building') THEN 'Building '||btrim(v_destination->>'building') END,
      CASE WHEN NOT private.wa_blank(v_destination->>'addressLine') THEN btrim(v_destination->>'addressLine') END)));
  END IF;
  v_destination:=jsonb_set(v_destination,'{contactPhone}',
    coalesce(to_jsonb(private.shipa_kuwait_phone(v_destination->>'contactPhone')),'null'::jsonb));
  v_parcel:=CASE WHEN p_overrides ? 'parcel' THEN p_overrides->'parcel' ELSE p_config->'parcel' END;
  -- Reuse the frozen settings shape; this validates overrides without saving them.
  PERFORM private.shipa_validate_environment(jsonb_set(p_config,'{parcel}',v_parcel));
  RETURN jsonb_build_object('destination',v_destination,'parcel',v_parcel);
END
$fn$;

CREATE OR REPLACE FUNCTION public.shipa_check_integrity(_order_id uuid,_review_snapshot jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE v_integration public.integrations; v_order public.orders;
  v_config jsonb; v_delivery jsonb; v_pricing jsonb; v_credential_fingerprint text;
  v_environment text; v_overrides jsonb; v_reasons text[]; v_fingerprint text;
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
-- Keep destination details out of automatic payment snapshots and dispatch receipts.
CREATE OR REPLACE FUNCTION private.shipa_integrity_or_review(p_order_id uuid,p_snapshot jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,public,private,pg_temp AS $fn$
BEGIN
  RETURN public.shipa_check_integrity(p_order_id,p_snapshot)-'destination';
EXCEPTION WHEN invalid_parameter_value THEN
  IF SQLERRM NOT IN ('shipa_invalid_review_snapshot','shipa_invalid_config','shipa_invalid_origin','shipa_invalid_parcel') THEN RAISE; END IF;
  RETURN jsonb_build_object('accepted',false,'reasons',jsonb_build_array('delivery_input_invalid'),'input_fingerprint',NULL);
END
$fn$;
COMMIT;
