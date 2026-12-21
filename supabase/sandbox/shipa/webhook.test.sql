-- Normalized synthetic GET observations; no native HTTP or booking occurs.
BEGIN;
INSERT INTO auth.users(id,email) VALUES('8a000000-0000-4000-8000-000000000001','tracking-admin@example.test');
INSERT INTO public.user_roles(user_id,role) VALUES('8a000000-0000-4000-8000-000000000001','admin');
SET LOCAL ROLE service_role;
SELECT public.integration_activate_payment_retention('8a000000-0000-4000-8000-000000000001');
RESET ROLE;
UPDATE public.integrations SET enabled=true,dispatch_mode='automatic_after_payment',configuration=jsonb_set(configuration,'{sandbox}',
  '{"appId":null,"serviceCode":"Next Day","autoConfirm":false,"pickupInstructions":"Synthetic call first",
    "origin":{"contactName":"Synthetic office","contactPhone":"+96550000002","address":{"countryCode":"KW",
      "governorate":"Hawally","area":"Hawally","block":"","street":"Synthetic street","building":"2","addressLine":""}},
    "parcel":{"count":1,"weightKg":1,"dimensionsCm":{"lengthCm":10,"widthCm":8,"heightCm":6}}}') WHERE provider='shipa';
INSERT INTO private.integration_credentials(integration_id,provider,environment,key_version,nonce,ciphertext,revision,updated_by)
  SELECT id,'shipa','sandbox',1,encode(decode(repeat('ab',12),'hex'),'base64'),encode(decode(repeat('cd',17),'hex'),'base64'),1,
    '8a000000-0000-4000-8000-000000000001' FROM public.integrations WHERE provider='shipa';
INSERT INTO public.site_settings(key,value) VALUES('ecommerce_mode','{"shoppingEnabled":true,"checkoutEnabled":true}')
  ON CONFLICT(key) DO UPDATE SET value=excluded.value;
CREATE TEMP TABLE tracking_cases(label text PRIMARY KEY,order_id uuid,attempt_id uuid,status jsonb,shipment_id uuid);
INSERT INTO tracking_cases SELECT label,md5('tracking-order:'||label)::uuid,md5('tracking-attempt:'||label)::uuid,
  jsonb_build_object('invoice_id','tracking-invoice-'||label,'external_identifier',md5('tracking-order:'||label)::uuid,
    'transaction_payment_id','tracking-payment-'||label,'invoice_status','PAID','transaction_status','SUCCESS','details','{}'::jsonb),NULL
  FROM unnest(ARRAY['created','unknown','batch1','batch2','batch3','batch4']) label;
INSERT INTO public.orders(id,customer_name,customer_email,customer_phone,governorate,city,address_line,subtotal,total,payment_method)
  SELECT order_id,'Synthetic buyer','tracking@example.test','50000001','Hawally','Hawally','Synthetic street',20,20,'pay_by_link' FROM tracking_cases;
INSERT INTO public.payment_attempts(id,order_id,amount,idempotency_key,invoice_id)
  SELECT attempt_id,order_id,20,'tracking-key-'||label,status->>'invoice_id' FROM tracking_cases;
INSERT INTO public.products(id,brand,name,price,sku,slug) VALUES
  ('8a000000-0000-4000-8000-000000000002','flexitol','Tracking item',10,'tracking-item','tracking-item');
INSERT INTO public.order_items(order_id,product_id,product_name_snapshot,quantity,unit_price,line_total)
  SELECT order_id,'8a000000-0000-4000-8000-000000000002','Tracking item',2,10,20 FROM tracking_cases;
GRANT SELECT,UPDATE ON tracking_cases TO service_role;
CREATE TEMP TABLE tracking_receipts(label text PRIMARY KEY,document jsonb);
GRANT SELECT,INSERT,UPDATE ON tracking_receipts TO service_role;
SET LOCAL ROLE service_role;
DO $accepted_and_unknown$
DECLARE c record; claim jsonb; prepared jsonb; started jsonb;
BEGIN
  FOR c IN SELECT * FROM pg_temp.tracking_cases LOOP
    PERFORM public.wa_record_provider_payment_outcome(c.order_id,c.attempt_id,c.status,'signed_webhook');
    claim:=public.wa_claim_pending_payment_verification(c.order_id,'8a000000-0000-4000-8000-000000000003');
    PERFORM public.wa_apply_verified_payment(c.order_id,c.attempt_id,c.status||jsonb_build_object('amount_millis',20000,
      'currency','KWD','pending_id',claim->'id','lease_token',claim->'lease_token'),'signed_webhook');
    prepared:=public.shipa_prepare_submission((public.shipa_enqueue_automatic(
      (public.wa_read_payment_owner(c.order_id)->>'outcome_id')::uuid)->>'shipment_id')::uuid);
    started:=public.shipa_begin_submission((prepared->>'shipment_id')::uuid,md5('tracking-token:'||c.label)::uuid,
      prepared-ARRAY['ready','shipment_id','integration_id','environment','draft']);
    UPDATE pg_temp.tracking_cases SET shipment_id=(prepared->>'shipment_id')::uuid WHERE label=c.label;
    PERFORM public.shipa_complete((prepared->>'shipment_id')::uuid,(started->>'attempt_token')::uuid,
      CASE c.label WHEN 'created' THEN '{"outcome":"accepted","shipaRef":"tracking-accepted","orderStatus":"Created"}'::jsonb
        WHEN 'unknown' THEN '{"outcome":"uncertain","code":"timeout"}'::jsonb
        ELSE jsonb_build_object('outcome','accepted','shipaRef','tracking-'||c.label,'orderStatus','Created') END);
  END LOOP;
END
$accepted_and_unknown$;
RESET ROLE;
CREATE TEMP TABLE tracking_before AS SELECT
  (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM public.orders o) orders,
  (SELECT jsonb_agg(to_jsonb(m) ORDER BY shipment_id) FROM private.shipa_submission_markers m) markers,
  (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM public.shipment_events e) events;
DO $capacity$
DECLARE actor uuid:='8a000000-0000-4000-8000-000000000001'; jobs jsonb; sid uuid; token uuid;
BEGIN
 jobs:=public.shipa_sandbox_due(actor);
 IF jsonb_array_length(jobs)<>3 OR jsonb_array_length(public.shipa_sandbox_due(actor))<>2
  OR public.shipa_sandbox_due(actor)<>'[]' THEN RAISE EXCEPTION 'batch capacity or repeated claim'; END IF;
 sid:=(jobs#>>'{0,shipment_id}')::uuid;
 token:=(jobs#>>'{0,lease_id}')::uuid;
 UPDATE private.shipa_poll SET lease_until=now()-interval '1 minute';
 IF public.shipa_sandbox_finish(sid,token,actor,NULL,'timeout') OR public.shipa_sandbox_due(actor)<>'[]'
   THEN RAISE EXCEPTION 'lease expiry reset the six-hour quota'; END IF;
 UPDATE public.shipments SET provider_status='DELIVERED' WHERE shipa_ref LIKE 'tracking-batch%';
 DELETE FROM private.shipa_poll;
END $capacity$;

SAVEPOINT before_callbacks;
DO $callbacks$
DECLARE actor uuid:='8a000000-0000-4000-8000-000000000001';
 sid uuid; ref text; ship text; token uuid; t timestamptz:=date_trunc('second',now()-interval '5 minutes');
BEGIN
 SELECT id,customer_ref,shipa_ref INTO sid,ref,ship FROM public.shipments WHERE shipa_ref='tracking-accepted';
 IF has_function_privilege('anon','public.shipa_sandbox_webhook(uuid,text,text,text,integer,timestamptz)','execute')
   OR has_function_privilege('authenticated','public.shipa_sandbox_webhook(uuid,text,text,text,integer,timestamptz)','execute')
   OR has_table_privilege('service_role','private.shipa_callback_receipt','select')
   THEN RAISE EXCEPTION 'unexpected callback access'; END IF;
 BEGIN
   PERFORM public.shipa_sandbox_webhook(gen_random_uuid(),ship,ref,'order.dropoff.completed',19,t);
   RAISE EXCEPTION 'non-admin actor';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE public.integrations SET enabled=false,environment='live' WHERE provider='shipa';
 IF public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.completed',19,t) THEN RAISE EXCEPTION 'live callback'; END IF;
 UPDATE public.integrations SET enabled=true,environment='sandbox' WHERE provider='shipa';
 IF public.shipa_sandbox_webhook(actor,ship,'foreign','order.dropoff.completed',19,t)
   OR public.shipa_sandbox_webhook(actor,'foreign',ref,'order.dropoff.completed',19,t)
   OR public.shipa_sandbox_webhook(actor,ship,ref,'order.return.completed',19,t)
   OR public.shipa_sandbox_webhook(actor,ship,(select customer_ref from public.shipments where state='unknown'),'order.dropoff.completed',19,t)
   OR EXISTS (SELECT FROM private.shipa_callback_receipt) THEN RAISE EXCEPTION 'invalid identity or pair'; END IF;
 token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
 IF token IS NULL OR NOT EXISTS (SELECT FROM private.shipa_poll WHERE shipment_id=sid
    AND due_at>=now()+interval '6 hours' AND lease_until<now()+interval '4 minutes') THEN RAISE EXCEPTION 'lease vs budget'; END IF;
 IF NOT public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.failed',82,t) THEN RAISE EXCEPTION 'failed attempt not recorded'; END IF;
 IF public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.failed',82,t)
   OR (SELECT count(*) FROM private.shipa_callback_receipt)<>1
   OR (SELECT terminal FROM private.shipa_poll WHERE shipment_id=sid) THEN RAISE EXCEPTION 'failure duplicate or terminal'; END IF;
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.initiated',16,t-interval '1 minute');
 IF (SELECT provider_status FROM public.shipments WHERE id=sid)<>'DELIVERY_FAILED' THEN RAISE EXCEPTION 'old callback'; END IF;
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.initiated',16,t+interval '1 minute');
 IF (SELECT provider_status FROM public.shipments WHERE id=sid)<>'OUT_FOR_DELIVERY' THEN RAISE EXCEPTION 'reattempt'; END IF;
 UPDATE private.shipa_poll SET due_at=now()-interval '1 minute';
 token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.completed',19,t+interval '2 minutes');
 IF token IS NULL OR public.shipa_sandbox_finish(sid,token,actor,NULL,'sync_failed')
   OR public.shipa_sandbox_finish(sid,token,actor,'{}',NULL)
   OR public.shipa_sandbox_webhook(actor,ship,ref,'order.return.completed',26,t+interval '3 minutes')
   OR (SELECT provider_status FROM public.shipments WHERE id=sid)<>'DELIVERED'
   OR (SELECT count(*) FROM private.shipa_mock_notice)<>6
   OR public.shipa_sandbox_due(actor)<>'[]' THEN RAISE EXCEPTION 'stale lease or terminal replay'; END IF;
END $callbacks$;
ROLLBACK TO before_callbacks;
DO $returns$
DECLARE actor uuid:='8a000000-0000-4000-8000-000000000001';
 sid uuid; ref text; ship text; token uuid; t timestamptz:=date_trunc('second',now()-interval '5 minutes'); obs jsonb;
BEGIN
 SELECT id,customer_ref,shipa_ref INTO sid,ref,ship FROM public.shipments WHERE shipa_ref='tracking-accepted';
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.failed',20,t);
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.return.initiated',23,t+interval '1 minute');
 IF (SELECT provider_status FROM public.shipments WHERE id=sid)<>'RETURN_IN_PROGRESS' THEN RAISE EXCEPTION 'false cancellation'; END IF;
 UPDATE private.shipa_poll SET due_at=now()-interval '1 minute';
 token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
 obs:=jsonb_build_object('shipaRef',ship,'customerRef',ref,'status','DELIVERED','tracking',null,
  'story',jsonb_build_array(jsonb_build_object('date',extract(epoch from t),'statusCode','20','status','Attempt failed'),
                            jsonb_build_object('date',extract(epoch from t)+10,'statusCode','19','status','Old'),
                            jsonb_build_object('date',extract(epoch from t)+90,'statusCode','999','status','Unmapped')));
 IF NOT public.shipa_sandbox_finish(sid,token,actor,obs,NULL) THEN RAISE EXCEPTION 'story not recorded'; END IF;
 IF (SELECT provider_status FROM public.shipments WHERE id=sid)<>'RETURN_IN_PROGRESS'
  OR (SELECT jsonb_array_length(story) FROM private.shipa_tracking_snapshots WHERE shipment_id=sid)<>4
  THEN RAISE EXCEPTION 'mixed timestamp units, duplicate or unknown code'; END IF;
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.return.completed',26,t+interval '2 minutes');
 IF (SELECT provider_status FROM public.shipments WHERE id=sid)<>'RETURNED'
  OR (SELECT count(*) FROM private.shipa_mock_notice)<>4
  OR (SELECT count(*) FROM private.shipa_mock_notice WHERE stage='DELIVERED')<>0
  THEN RAISE EXCEPTION 'return mapped to delivery'; END IF;
 IF (SELECT orders FROM tracking_before) IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM public.orders o)
   OR (SELECT markers FROM tracking_before) IS DISTINCT FROM (SELECT jsonb_agg(to_jsonb(m) ORDER BY shipment_id) FROM private.shipa_submission_markers m)
   THEN RAISE EXCEPTION 'changed orders or submission authority'; END IF;
END $returns$;
ROLLBACK TO before_callbacks;
DO $bounded_history$
DECLARE actor uuid:='8a000000-0000-4000-8000-000000000001'; sid uuid; ref text; ship text;
 token uuid; obs jsonb; t timestamptz:=date_trunc('second',now()-interval '1 hour');
 checked timestamptz; n integer; history jsonb;
BEGIN
 SELECT id,customer_ref,shipa_ref INTO sid,ref,ship FROM public.shipments WHERE shipa_ref='tracking-accepted';
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.failed',82,t);
 FOREACH n IN ARRAY ARRAY[1,120] LOOP
   UPDATE private.shipa_poll SET due_at=now()-interval '1 minute';
   token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
   obs:=jsonb_build_object('shipaRef',ship,'customerRef',ref,'status',null,'tracking',null,
     'story',(select jsonb_agg(jsonb_build_object('date',extract(epoch from t)+i,'statusCode',repeat('x',n),
        'status',repeat('y',n))) from generate_series(1,2000) i));
   IF NOT public.shipa_sandbox_finish(sid,token,actor,obs,NULL) THEN RAISE EXCEPTION 'large Story refused'; END IF;
   SELECT story,checked_at INTO history,checked FROM private.shipa_tracking_snapshots WHERE shipment_id=sid;
   IF NOT history @> '[{"statusCode":"82"}]' OR jsonb_array_length(history)>2000 OR octet_length(history::text)>510000
      THEN RAISE EXCEPTION 'trim lost exception or exceeded budget %',n; END IF;
 END LOOP;
 UPDATE private.shipa_poll SET due_at=now()-interval '1 minute',last_error='timeout';
 token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.initiated',16,t-interval '1 minute');
 IF (SELECT provider_status FROM public.shipments WHERE id=sid) IS DISTINCT FROM 'DELIVERY_FAILED'
    OR (SELECT checked_at FROM private.shipa_tracking_snapshots WHERE shipment_id=sid) IS DISTINCT FROM checked
    OR NOT EXISTS(SELECT FROM private.shipa_poll WHERE shipment_id=sid AND lease_id=token AND last_error='timeout')
    THEN RAISE EXCEPTION 'delayed callback suppressed a failure or superseded Story'; END IF;
 obs:=jsonb_set(obs,'{story}',jsonb_build_array(jsonb_build_object('date',extract(epoch from t)+30,
     'statusCode','16','status','New attempt')));
 IF NOT public.shipa_sandbox_finish(sid,token,actor,obs,NULL) THEN RAISE EXCEPTION 'lost Story lease'; END IF;
 IF (SELECT provider_status FROM public.shipments WHERE id=sid) IS DISTINCT FROM 'OUT_FOR_DELIVERY'
    THEN RAISE EXCEPTION 'lost in-flight reconciliation'; END IF;
 UPDATE private.shipa_poll SET due_at=now()-interval '1 minute';
 token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.failed',82,t+interval '1 minute');
 obs:=jsonb_set(obs,'{story}',jsonb_build_array(jsonb_build_object('date',extract(epoch from t)+90,
     'statusCode','19','status','Delivered')));
 IF NOT public.shipa_sandbox_finish(sid,token,actor,obs,NULL) THEN RAISE EXCEPTION 'nonterminal callback displaced Story'; END IF;
 IF (SELECT provider_status FROM public.shipments WHERE id=sid) IS DISTINCT FROM 'DELIVERED'
    THEN RAISE EXCEPTION 'newer Story lost to nonterminal callback'; END IF;
END $bounded_history$;
ROLLBACK TO before_callbacks;
DO $legacy_failure$
DECLARE actor uuid:='8a000000-0000-4000-8000-000000000001'; sid uuid; ref text; ship text;
 token uuid; obs jsonb; t timestamptz:=date_trunc('second',now()-interval '5 minutes');
BEGIN
 SELECT id,customer_ref,shipa_ref INTO sid,ref,ship FROM public.shipments WHERE shipa_ref='tracking-accepted';
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.initiated',16,t);
 UPDATE private.shipa_tracking_snapshots SET provider_status='Delivery Failed',checked_at=t+interval '1 minute'
   WHERE shipment_id=sid;
 UPDATE public.shipments SET provider_status='Delivery Failed' WHERE id=sid;
 UPDATE private.shipa_poll SET due_at=now()-interval '1 minute';
 token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
 obs:=jsonb_build_object('shipaRef',ship,'customerRef',ref,'status',null,'tracking',null,
    'story',(SELECT story FROM private.shipa_tracking_snapshots WHERE shipment_id=sid));
 IF NOT public.shipa_sandbox_finish(sid,token,actor,obs,NULL) THEN RAISE EXCEPTION 'legacy merge refused'; END IF;
 IF upper(replace((SELECT provider_status FROM public.shipments WHERE id=sid),' ','_')) IS DISTINCT FROM 'DELIVERY_FAILED'
    THEN RAISE EXCEPTION 'unchanged Story erased Detail failure'; END IF;
 PERFORM public.shipa_sandbox_webhook(actor,ship,ref,'order.dropoff.initiated',16,t+interval '2 minutes');
 IF (SELECT provider_status FROM public.shipments WHERE id=sid) IS DISTINCT FROM 'OUT_FOR_DELIVERY'
    THEN RAISE EXCEPTION 'new attempt after legacy failure'; END IF;
END $legacy_failure$;
ROLLBACK TO before_callbacks;
-- Failed attempts and exceptional terminal outcomes must be visible to operators.
DO $exceptions$
DECLARE actor uuid:='8a000000-0000-4000-8000-000000000001'; stage text;
BEGIN
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 FOREACH stage IN ARRAY ARRAY['PICKUP_FAILED','DELIVERY_FAILED','DAMAGED','DISPOSED','RELABELED','LOST','RETURNED','CANCELLED','DELIVERED'] LOOP
   UPDATE public.shipments SET provider_status=stage WHERE shipa_ref='tracking-batch1';
   IF (public.shipa_sandbox_dashboard(1,'tracking-batch1','exceptions')->>'total')::int
       IS DISTINCT FROM (stage<>'DELIVERED')::int THEN
     RAISE EXCEPTION 'wrong operator exception classification for %',stage;
   END IF;
 END LOOP;
END $exceptions$;
-- Recover progress without a callback or any detail endpoint status.
DO $fallback$
DECLARE actor uuid:='8a000000-0000-4000-8000-000000000001';
 sid uuid; ref text; ship text; token uuid; obs jsonb;
BEGIN
 SELECT id,customer_ref,shipa_ref INTO sid,ref,ship FROM public.shipments WHERE shipa_ref='tracking-accepted';
 token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
 obs:=jsonb_build_object('shipaRef',ship,'customerRef',ref,'status',null,'tracking',null,
   'story','[{"date":1700000000,"status":"Pickup Completed","statusCode":"11"},
             {"date":1700000050,"status":"Failed","statusCode":"82"},
             {"date":1700000100,"status":"Delivered","statusCode":"19"}]'::jsonb);
 IF NOT public.shipa_sandbox_finish(sid,token,actor,obs,NULL) THEN RAISE EXCEPTION 'fallback failed'; END IF;
 IF (SELECT provider_status FROM public.shipments WHERE id=sid) IS DISTINCT FROM 'DELIVERED'
   OR (SELECT terminal FROM private.shipa_poll WHERE shipment_id=sid) IS DISTINCT FROM true
   OR (SELECT count(*) FROM private.shipa_mock_notice WHERE stage='DELIVERED')<>2
   THEN RAISE EXCEPTION 'Story alone did not recover delivery'; END IF;
END $fallback$;
ROLLBACK;
