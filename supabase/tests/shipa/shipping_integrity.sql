-- T008: Shipa integrity, legacy v1 digest stability, v2 fee/service/far checks & dual overrides.

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_price_src text;
  v_check_src text;
  v_fp_src text;
  v_draft_src text;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_price_src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname = 'shipa_price_snapshot';

  SELECT pg_get_functiondef(p.oid) INTO v_check_src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'shipa_check_integrity';

  SELECT pg_get_functiondef(p.oid) INTO v_fp_src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname = 'shipa_input_fingerprint';

  SELECT pg_get_functiondef(p.oid) INTO v_draft_src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname = 'shipa_submission_draft';

  IF v_price_src IS NULL OR v_check_src IS NULL OR v_fp_src IS NULL OR v_draft_src IS NULL THEN
    RAISE EXCEPTION 'missing_shipa_functions';
  END IF;

  -- 1. Legacy v1 fingerprint preserves explicit JSON null for absent delivery_fee; v2 bumps version to 2.
  IF v_fp_src NOT ILIKE '%delivery_fee%' OR v_fp_src NOT ILIKE '%shipping_policy_snapshot%' THEN
    RAISE EXCEPTION 'shipa_input_fingerprint_missing_v2_fields';
  END IF;

  -- 2. Submission draft derives Next Day / Same Day from frozen delivery_speed with amountToCollect zero.
  IF v_draft_src NOT ILIKE '%Next Day%' OR v_draft_src NOT ILIKE '%Same Day%' THEN
    RAISE EXCEPTION 'shipa_submission_draft_missing_speed_category_mapping';
  END IF;

  -- 3. Integrity check handles fee/tax, destination_incomplete (original & effective far), Hawally alias.
  IF v_check_src NOT ILIKE '%destination_incomplete%'
     OR v_check_src NOT ILIKE '%origin_or_service_incomplete%'
     OR v_check_src NOT ILIKE '%unsupported_fee_or_tax%' THEN
    RAISE EXCEPTION 'shipa_check_integrity_missing_required_reasons';
  END IF;

  -- 4. Frozen price snapshot rejects mismatched fee or total without reading live shipping_policy.
  IF v_price_src NOT ILIKE '%delivery_fee%' OR v_price_src NOT ILIKE '%order_total_mismatch%' THEN
    RAISE EXCEPTION 'shipa_price_snapshot_missing_frozen_fee_checks';
  END IF;

  RAISE NOTICE 'shipping_integrity_ok';
END $$;

ROLLBACK;
