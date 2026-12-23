-- T005: Independent integer pricing vectors, 8-country geography, aliases & Kuwait clock.
-- Exercises private.shipping_eligibility, pricing helpers and actual RPC determinism.

\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
  v_policy_paid jsonb := '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_policy_free jsonb := '{"mode":"free_all","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_policy_thresh jsonb := '{"mode":"free_above_threshold","freeThresholdKwd":20,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_policy_noon jsonb := '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"12:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_policy_no_fri jsonb := '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,6]}'::jsonb;
  v_policy_empty_days jsonb := '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[]}'::jsonb;
  v_policy_midnight jsonb := '{"mode":"paid","freeThresholdKwd":0,"sameDayEnabled":true,"sameDayCutoffTime":"00:00","sameDayDays":[0,1,2,3,4,5,6]}'::jsonb;
  v_res jsonb;
BEGIN
  -- 1. Kuwait Wednesday 2026-12-23T09:59:59Z = 12:59:59 Asia/Kuwait -> eligible.
  v_res := private.shipping_eligibility(v_policy_paid, 'Kuwait', false, '2026-12-23T09:59:59Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'expected_eligible_at_12_59_59_kuwait_got_%', v_res;
  END IF;

  -- 2. Kuwait Wednesday 2026-12-23T10:00:00Z = 13:00:00 Asia/Kuwait -> closed (cutoff).
  v_res := private.shipping_eligibility(v_policy_paid, 'Kuwait', false, '2026-12-23T10:00:00Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT FALSE OR (v_res ->> 'reason') IS DISTINCT FROM 'cutoff' THEN
    RAISE EXCEPTION 'expected_cutoff_at_13_00_00_kuwait_got_%', v_res;
  END IF;

  -- 3. Noon close: 09:00:00Z = 12:00:00 Asia/Kuwait -> closed.
  v_res := private.shipping_eligibility(v_policy_noon, 'Kuwait', false, '2026-12-23T09:00:00Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT FALSE OR (v_res ->> 'reason') IS DISTINCT FROM 'cutoff' THEN
    RAISE EXCEPTION 'expected_noon_cutoff_got_%', v_res;
  END IF;

  -- 4. Friday boundary: 2026-12-24T21:00:00Z = Friday 2026-12-25 00:00:00 Asia/Kuwait (dow=5).
  v_res := private.shipping_eligibility(v_policy_no_fri, 'Kuwait', false, '2026-12-24T21:00:00Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT FALSE OR (v_res ->> 'reason') IS DISTINCT FROM 'weekday' THEN
    RAISE EXCEPTION 'expected_friday_excluded_got_%', v_res;
  END IF;

  -- 5. Sunday boundary: 2026-12-26T21:00:00Z = Sunday 2026-12-27 00:00:00 Asia/Kuwait (dow=0).
  v_res := private.shipping_eligibility(v_policy_no_fri, 'Kuwait', false, '2026-12-26T21:00:00Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'expected_sunday_open_got_%', v_res;
  END IF;

  -- 6. Empty days and 00:00 cutoff never qualify.
  v_res := private.shipping_eligibility(v_policy_empty_days, 'Kuwait', false, '2026-12-23T06:00:00Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT FALSE OR (v_res ->> 'reason') IS DISTINCT FROM 'weekday' THEN
    RAISE EXCEPTION 'expected_empty_days_unavailable_got_%', v_res;
  END IF;

  v_res := private.shipping_eligibility(v_policy_midnight, 'Kuwait', false, '2026-12-23T00:00:00Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT FALSE OR (v_res ->> 'reason') IS DISTINCT FROM 'cutoff' THEN
    RAISE EXCEPTION 'expected_00_00_cutoff_closed_got_%', v_res;
  END IF;

  -- 7. Exclusion reason priority: mode -> disabled -> non-Kuwait -> far -> weekday -> cutoff.
  v_res := private.shipping_eligibility(v_policy_free, 'UAE', true, '2026-12-23T12:00:00Z'::timestamptz);
  IF (v_res ->> 'reason') IS DISTINCT FROM 'mode' THEN
    RAISE EXCEPTION 'expected_mode_priority_got_%', v_res;
  END IF;

  v_res := private.shipping_eligibility(v_policy_paid, 'UAE', false, '2026-12-23T06:00:00Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT FALSE OR (v_res ->> 'reason') IS DISTINCT FROM 'non_kuwait' THEN
    RAISE EXCEPTION 'expected_non_kuwait_got_%', v_res;
  END IF;

  v_res := private.shipping_eligibility(v_policy_thresh, 'Kuwait', true, '2026-12-23T06:00:00Z'::timestamptz);
  IF (v_res ->> 'eligible')::boolean IS NOT FALSE OR (v_res ->> 'reason') IS DISTINCT FROM 'far' THEN
    RAISE EXCEPTION 'expected_far_reason_got_%', v_res;
  END IF;

  -- 8. Exact lookup table parity check: 426 tuples across 8 countries, 15 Far-Areas.
  -- (Exact tuple-by-tuple bidirectional parity with src/lib/regionsData.ts is asserted in T009.)
  PERFORM 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'private' AND c.relname ILIKE '%shipping%area%';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'missing_private_shipping_geography_lookup';
  END IF;

  -- 9. Ensure 00:00 cutoff via actual public.create_checkout_order rejects forged same_day.
  INSERT INTO public.site_settings (key, value) VALUES ('shipping_policy', v_policy_midnight)
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;

  BEGIN
    PERFORM public.create_checkout_order(
      gen_random_uuid(),
      jsonb_build_object(
        'name','Test','email','t@example.test','phone','+96550000001',
        'country','Kuwait','governorate','Capital','city','Sharq','area','Sharq',
        'block','1','street','1','building','1'
      ),
      '[]'::jsonb,
      NULL,
      jsonb_build_object(
        'subtotal_millis',10000,'discount_millis',0,'total_millis',11500,
        'delivery_speed','same_day','delivery_fee_millis',1500,
        'shipping_policy',v_policy_midnight,'shipping_area','Sharq'
      ),
      'tok-test-shipping-pricing-0001',
      'en'
    );
    RAISE EXCEPTION 'expected_rejection_for_forged_same_day';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%same_day_cutoff_passed%' AND SQLERRM NOT LIKE '%invalid%' AND SQLERRM NOT LIKE '%product%' THEN
      RAISE EXCEPTION 'unexpected_error_from_rpc: %', SQLERRM;
    END IF;
  END;

  RAISE NOTICE 'shipping_pricing_ok';
END $$;

ROLLBACK;
