-- Run in an isolated synthetic database with the shared payment migrations, inside a rollback.
BEGIN;
INSERT INTO auth.users(id,email) VALUES ('dc160000-0000-4000-8000-000000000001','dispatch@example.test');
INSERT INTO public.user_roles(user_id,role) VALUES ('dc160000-0000-4000-8000-000000000001','admin');
INSERT INTO public.site_settings(key,value) VALUES
 ('order_whatsapp','{"enabled":true}'),
 ('whatsapp_integration','{"enabled":true,"admin_numbers":["50000001","50000002","50000004","50000004"]}'),
 ('order_staff_whatsapp','{"enabled":true,"recipients":[{"phone":"96550000002"},{"phone":"96550000003"},{"phone":"96550000001"}]}')
 ON CONFLICT(key) DO UPDATE SET value=excluded.value;
INSERT INTO public.orders(id,customer_name,customer_email,customer_phone,governorate,city,address_line,subtotal,total,payment_method)
SELECT md5('test-'||n)::uuid,'Example Buyer','buyer@example.test','50000001','Hawally','Hawally','Test Building',20,20,
  CASE WHEN n<4 THEN 'pay_by_link' ELSE 'cod' END::public.payment_method FROM generate_series(1,8) n;
INSERT INTO public.order_items(order_id,product_name_snapshot,quantity,unit_price,line_total)
SELECT md5('test-'||n)::uuid,'Example Product',2,10,20 FROM generate_series(1,8) n;
INSERT INTO public.payment_attempts(id,order_id,amount,currency,idempotency_key,invoice_id)
VALUES (md5('example-attempt')::uuid,md5('test-1')::uuid,20,'KWD','test-key','test-invoice');
DO $proof$
DECLARE
  online uuid:=md5('test-1')::uuid; cod uuid:=md5('test-4')::uuid;
  proof jsonb:=jsonb_build_object('invoice_id','test-invoice','external_identifier',online,
    'transaction_payment_id','test-transaction','invoice_status','PAID','transaction_status','SUCCESS','details','{}'::jsonb);
  r jsonb; job jsonb; claim jsonb;
BEGIN
  UPDATE public.orders SET order_status='confirmed' WHERE id=online;
  UPDATE public.orders SET payment_status='paid' WHERE id=md5('test-2')::uuid;
  PERFORM private.owa_enqueue(md5('test-2')::uuid,'confirmation','50000001');
  IF public.oc_claim_customers(1)->'messages'<>'[]'::jsonb THEN RAISE EXCEPTION 'Pre-migration orphan sent'; END IF;
  DELETE FROM public.order_whatsapp_messages WHERE order_id=md5('test-2')::uuid;
  UPDATE public.orders SET payment_status='paid' WHERE id=md5('test-5')::uuid;
  IF EXISTS (SELECT FROM private.order_confirmation_events) THEN RAISE EXCEPTION 'Premature notification'; END IF;
  SET LOCAL ROLE service_role;
  PERFORM public.integration_activate_payment_retention('dc160000-0000-4000-8000-000000000001');
  PERFORM public.wa_record_provider_payment_outcome(online,md5('example-attempt')::uuid,proof,'signed_webhook');
  IF public.oc_claim(online) IS NOT NULL OR public.osa_claim() IS NOT NULL
    OR jsonb_array_length(public.oc_claim_customers(1)->'messages')<>0 THEN
    RAISE EXCEPTION 'Unverified webhook sent a notification'; END IF;
  PERFORM public.wa_record_provider_payment_outcome(online,md5('example-attempt')::uuid,
    proof||'{"amount_millis":20000,"currency":"KWD"}','verified_callback');
  claim:=public.wa_claim_pending_payment_verification(online,md5('test-lease')::uuid);
  proof:=proof||jsonb_build_object('amount_millis',20000,'currency','KWD','pending_id',claim->'id','lease_token',claim->'lease_token');
  BEGIN
    PERFORM public.wa_apply_verified_payment(online,md5('example-attempt')::uuid,
      proof||'{"amount_millis":19000}','signed_webhook');
    RAISE EXCEPTION 'Accepted a mismatched amount';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  IF public.oc_claim(online) IS NOT NULL OR public.osa_claim() IS NOT NULL THEN
    RAISE EXCEPTION 'Amount mismatch leaked a confirmation'; END IF;
  PERFORM public.wa_apply_verified_payment(online,md5('example-attempt')::uuid,proof,'signed_webhook');
  PERFORM public.wa_apply_verified_payment(online,md5('example-attempt')::uuid,proof,'signed_webhook');
  RESET ROLE;
  UPDATE public.orders SET order_status='confirmed' WHERE id=cod;
  UPDATE public.orders SET order_status='new' WHERE id=cod;
  UPDATE public.orders SET order_status='confirmed' WHERE id=cod;
  IF (SELECT count(*) FROM private.order_confirmation_events)<>2 OR
     (SELECT count(*) FROM public.order_staff_whatsapp_alerts)<>4 OR
     (SELECT count(*) FROM public.order_whatsapp_messages WHERE kind='confirmation')<>2 THEN
    RAISE EXCEPTION 'Expected exactly one event, customer and two staff per eligible order'; END IF;
  -- No retroactive delivery to newly added numbers. Removed numbers must not get old details.
  UPDATE public.site_settings SET value='{"enabled":true,"recipients":[{"phone":"96550000002"},{"phone":"96550000009"}]}'
    WHERE key='order_staff_whatsapp';
  SET LOCAL ROLE service_role;
  r:=public.oc_claim(online);
  IF r->'legacy_admins' IS DISTINCT FROM '["96550000004"]' OR (r->>'legacy_customer')::boolean
    OR public.oc_claim(online) IS NOT NULL THEN RAISE EXCEPTION 'Incorrect legacy routing or repeated claim'; END IF;
  IF NOT public.oc_finish(online,'sent','failed') OR public.oc_finish(online,'sent','sent') THEN
    RAISE EXCEPTION 'Email results must be final'; END IF;
  r:=public.oc_claim(NULL);
  IF r->>'order_id' IS DISTINCT FROM cod::text OR r->'legacy_admins'<>'[]' OR (r->>'legacy_customer')::boolean
    OR public.oc_claim(NULL) IS NOT NULL THEN RAISE EXCEPTION 'COD did not route cleanly'; END IF;
  r:=public.oc_claim_customers(10);
  IF jsonb_array_length(r->'messages')<>2 OR (SELECT count(*) FROM jsonb_array_elements(r->'messages') m WHERE m->>'cod'='true')<>1 THEN
    RAISE EXCEPTION 'Missing customer queue or COD marker'; END IF;
  FOR i IN 1..2 LOOP
    job:=public.osa_claim();
    IF job->>'recipient' IS DISTINCT FROM '96550000002' OR job->>'address_line' IS DISTINCT FROM 'Test Building'
      OR job#>>'{items,0,quantity}' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'Incorrect staff claim'; END IF;
    IF NOT public.osa_finish((job->>'id')::uuid,'uncertain') OR public.osa_finish((job->>'id')::uuid,'sent') THEN
      RAISE EXCEPTION 'Uncertain results must be final'; END IF;
  END LOOP;
  IF public.osa_claim() IS NOT NULL THEN RAISE EXCEPTION 'Duplicate or unauthorized staff delivery'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM public.order_staff_whatsapp_alerts WHERE status='skipped')<>2 THEN RAISE EXCEPTION 'Removed recipient'; END IF;
  UPDATE public.site_settings SET value='{"enabled":false,"recipients":[]}' WHERE key='order_staff_whatsapp';
  UPDATE public.orders SET order_status='confirmed' WHERE id=md5('test-6')::uuid;
  UPDATE public.site_settings SET value='{"enabled":true,"recipients":[{"phone":"96550000008"}]}' WHERE key='order_staff_whatsapp';
  UPDATE public.orders SET order_status='new' WHERE id=md5('test-6')::uuid;
  UPDATE public.orders SET order_status='confirmed' WHERE id=md5('test-6')::uuid;
  IF public.osa_claim() IS NOT NULL THEN RAISE EXCEPTION 'Backfill after enable'; END IF;
  UPDATE public.orders SET order_status='confirmed' WHERE id=md5('test-7')::uuid;
  UPDATE public.orders SET order_status='cancelled' WHERE id=md5('test-7')::uuid;
  IF public.osa_claim() IS NOT NULL OR public.oc_claim(md5('test-7')::uuid) IS NOT NULL THEN RAISE EXCEPTION 'Cancelled'; END IF;
  UPDATE public.orders SET order_status='confirmed' WHERE id=md5('test-8')::uuid;
  UPDATE public.order_staff_whatsapp_alerts SET created_at=now()-interval '25 hours' WHERE order_id=md5('test-8')::uuid;
  IF public.osa_claim() IS NOT NULL THEN RAISE EXCEPTION 'Expired'; END IF;
  BEGIN
    UPDATE public.site_settings SET value='{"enabled":true,"recipients":[{"phone":"96550000002"},{"phone":"96550000002"}]}'
      WHERE key='order_staff_whatsapp';
    RAISE EXCEPTION 'Duplicate numbers accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    UPDATE public.site_settings SET value='{"enabled":true,"recipients":[{"phone":"50000002"}]}' WHERE key='order_staff_whatsapp';
    RAISE EXCEPTION 'Unnormalized staff phone accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  UPDATE public.order_staff_whatsapp_alerts SET status='sending',updated_at=now()-interval '11 minutes'
    WHERE order_id=md5('test-8')::uuid;
  PERFORM public.osa_claim();
  IF NOT EXISTS (SELECT FROM public.order_staff_whatsapp_alerts WHERE order_id=md5('test-8')::uuid AND status='uncertain')
    THEN RAISE EXCEPTION 'Abandoned send not marked uncertain'; END IF;
  IF EXISTS(SELECT FROM public.oc_claim_customers(10) batch, jsonb_array_elements(batch->'messages') m
    JOIN public.order_whatsapp_messages w ON w.id=(m->>'id')::uuid WHERE w.order_id=md5('test-7')::uuid)
    THEN RAISE EXCEPTION 'Cancelled customer notification'; END IF;
  IF has_function_privilege('authenticated','public.osa_claim()','EXECUTE')
    OR has_function_privilege('anon','public.oc_claim(uuid)','EXECUTE')
    OR has_function_privilege('authenticated','public.oc_finish(uuid,text,text)','EXECUTE')
    OR has_table_privilege('authenticated','public.order_staff_whatsapp_alerts','INSERT') THEN
    RAISE EXCEPTION 'Browser can mutate dispatch'; END IF;
  SET LOCAL ROLE authenticated;
  IF EXISTS (SELECT FROM public.order_staff_whatsapp_alerts) OR EXISTS(SELECT FROM public.site_settings WHERE key='order_staff_whatsapp')
    THEN RAISE EXCEPTION 'Unauthorized browser read'; END IF;
  PERFORM set_config('request.jwt.claim.sub','dc160000-0000-4000-8000-000000000001',true);
  IF NOT EXISTS (SELECT FROM public.order_staff_whatsapp_alerts) OR NOT EXISTS(SELECT FROM public.site_settings WHERE key='order_staff_whatsapp')
    THEN RAISE EXCEPTION 'Missing admin access'; END IF;
END
$proof$;
RESET ROLE;

-- The general payment workflow can target the same buyer/admin. The dedicated
-- Evolution routes win whether the other admin audience is on or off.
DO $durable$
DECLARE
  config jsonb:=private.wa_legacy_config('{"enabled":true,"language":"en","admin_numbers":["50000008","50000009"]}');
  ord uuid; attempt uuid; proof jsonb; claim jsonb;
BEGIN
  UPDATE private.wa_release_state SET state='active';
  FOR i IN 1..3 LOOP
    IF i=3 THEN
      UPDATE public.site_settings SET value='{"enabled":true,"confirmation_enabled":false}' WHERE key='order_whatsapp';
    END IF;
    UPDATE public.whatsapp_settings SET integration_enabled=true,automation_enabled=true,cutover_version=1,
      account_identity='postora:synthetic',recipients=config->'recipients',
      audiences=jsonb_set(config->'audiences','{admins,enabled}',to_jsonb(i=1));
    ord:=md5('durable-case-'||i)::uuid; attempt:=md5('durable-attempt-'||i)::uuid;
    INSERT INTO public.orders(id,customer_name,customer_email,customer_phone,subtotal,total,payment_method)
      VALUES(ord,'Example','buyer@example.test','50000001',20,20,'pay_by_link');
    INSERT INTO public.order_items(order_id,product_name_snapshot,quantity,unit_price,line_total)
      VALUES(ord,'Example item',1,20,20);
    INSERT INTO public.payment_attempts(id,order_id,amount,currency,idempotency_key,invoice_id)
      VALUES(attempt,ord,20,'KWD','durable-test-'||i,'durable-invoice-'||i);
    proof:=jsonb_build_object('invoice_id','durable-invoice-'||i,'external_identifier',ord,
      'transaction_payment_id','durable-payment-'||i,'invoice_status','PAID','transaction_status','SUCCESS','details','{}'::jsonb);
    SET LOCAL ROLE service_role;
    PERFORM public.wa_record_provider_payment_outcome(ord,attempt,proof,'signed_webhook');
    claim:=public.wa_claim_pending_payment_verification(ord,gen_random_uuid());
    PERFORM public.wa_apply_verified_payment(ord,attempt,proof||jsonb_build_object('amount_millis',20000,'currency','KWD',
      'pending_id',claim->'id','lease_token',claim->'lease_token'),'signed_webhook');
    RESET ROLE;
    IF (SELECT count(*) FROM public.order_staff_whatsapp_alerts WHERE order_id=ord AND recipient='96550000008')<>1
      OR (SELECT count(*) FROM public.order_whatsapp_messages WHERE order_id=ord AND recipient='96550000001')
        <>(CASE WHEN i=3 THEN 0 ELSE 1 END)
      OR EXISTS (SELECT FROM public.whatsapp_delivery_jobs WHERE order_id=ord
        AND normalized_recipient IN ('96550000001','96550000008') AND state<>'skipped') THEN
      RAISE EXCEPTION 'Duplicate or missing dedicated delivery, case %',i; END IF;
    IF i=1 AND NOT EXISTS(SELECT FROM public.whatsapp_delivery_jobs WHERE order_id=ord
        AND normalized_recipient='96550000009' AND state='queued') THEN
      RAISE EXCEPTION 'Other durable admin lost'; END IF;
  END LOOP;
  UPDATE public.site_settings SET value='{"enabled":true}' WHERE key='order_whatsapp';
  UPDATE public.whatsapp_settings SET automation_enabled=false;
  IF public.osa_claim() IS NOT NULL OR public.oc_claim_customers(10)->'messages'<>'[]'::jsonb THEN
    RAISE EXCEPTION 'Durable pause ignored'; END IF;
END
$durable$;
ROLLBACK;
