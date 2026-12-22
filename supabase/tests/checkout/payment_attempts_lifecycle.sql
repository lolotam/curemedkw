-- Verifies payment_attempts checkout columns, CHECK constraints, partial unique
-- indexes, and claim/finish/error RPC grant boundaries.
BEGIN;

DO $constraints_and_indexes$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.payment_attempts'::regclass
      AND conname = 'payment_attempts_checkout_state_check'
      AND convalidated
  ) THEN
    RAISE EXCEPTION 'Missing validated payment_attempts_checkout_state_check';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index
    WHERE indexrelid = to_regclass('public.checkout_attempt_generation_unique')
      AND indisunique AND indisvalid
  ) THEN
    RAISE EXCEPTION 'Missing valid unique index checkout_attempt_generation_unique';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_index
    WHERE indexrelid = to_regclass('public.checkout_one_open_attempt')
      AND indisunique AND indisvalid
  ) THEN
    RAISE EXCEPTION 'Missing valid unique index checkout_one_open_attempt';
  END IF;

  -- Browser roles must never execute payment claim/finish/error RPCs
  IF has_function_privilege('anon', 'public.checkout_claim_payment(uuid,text,uuid,jsonb)', 'EXECUTE')
    OR has_function_privilege('authenticated', 'public.checkout_claim_payment(uuid,text,uuid,jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.checkout_finish_payment(uuid,uuid,jsonb)', 'EXECUTE')
    OR has_function_privilege('anon', 'public.checkout_record_payment_error(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Browser role inherited payment attempt RPC privilege';
  END IF;

  IF NOT has_function_privilege('service_role', 'public.checkout_claim_payment(uuid,text,uuid,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.checkout_finish_payment(uuid,uuid,jsonb)', 'EXECUTE')
    OR NOT has_function_privilege('service_role', 'public.checkout_record_payment_error(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role missing payment attempt RPC privilege';
  END IF;
END
$constraints_and_indexes$;

-- Reject invalid checkout_state values via CHECK constraint
DO $invalid_state_rejected$
BEGIN
  INSERT INTO public.orders(id, customer_name, customer_email, customer_phone, governorate, city, address_line,
    subtotal, total, payment_method)
  VALUES ('94000000-0000-4000-8000-000000000001', 'Attempt Buyer', 'a@b.test', '50000001',
    'Capital', 'Sharq', 'St 1', 10, 10, 'pay_by_link');

  BEGIN
    INSERT INTO public.payment_attempts(id, order_id, amount, currency, idempotency_key, checkout_state, checkout_generation)
    VALUES ('94000000-0000-4000-8000-000000000011', '94000000-0000-4000-8000-000000000001', 10, 'KWD',
      'mf:checkout:invalid', 'bogus_state', 1);
    RAISE EXCEPTION 'Invalid checkout_state was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- Valid open attempt succeeds; second open attempt for same order is blocked by partial unique index
  INSERT INTO public.payment_attempts(id, order_id, amount, currency, idempotency_key, checkout_state, checkout_generation)
  VALUES ('94000000-0000-4000-8000-000000000012', '94000000-0000-4000-8000-000000000001', 10, 'KWD',
    'mf:checkout:gen1', 'creating', 1);

  BEGIN
    INSERT INTO public.payment_attempts(id, order_id, amount, currency, idempotency_key, checkout_state, checkout_generation)
    VALUES ('94000000-0000-4000-8000-000000000013', '94000000-0000-4000-8000-000000000001', 10, 'KWD',
      'mf:checkout:gen2', 'ready', 2);
    RAISE EXCEPTION 'Second open attempt bypassed checkout_one_open_attempt';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
END
$invalid_state_rejected$;

ROLLBACK;
