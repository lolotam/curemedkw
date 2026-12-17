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
  FROM unnest(ARRAY['created','unknown']) label;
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
        ELSE '{"outcome":"uncertain","code":"timeout"}'::jsonb END);
  END LOOP;
END
$accepted_and_unknown$;
RESET ROLE;
CREATE TEMP TABLE tracking_before AS SELECT
  (SELECT jsonb_agg(to_jsonb(o) ORDER BY id) FROM public.orders o) orders,
  (SELECT jsonb_agg(to_jsonb(m) ORDER BY shipment_id) FROM private.shipa_submission_markers m) markers,
  (SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM public.shipment_events e) events;
-- New worker cannot poll while disabled or in Live.
DO $operations$
DECLARE actor uuid:='8a000000-0000-4000-8000-000000000001'; job jsonb; sid uuid; token uuid; obs jsonb; result jsonb;
BEGIN
  UPDATE public.integrations SET enabled=false,environment='live' WHERE provider='shipa';
  IF public.shipa_sandbox_due(actor)<>'[]' THEN RAISE EXCEPTION 'live poll'; END IF;
  UPDATE public.integrations SET enabled=true,environment='sandbox' WHERE provider='shipa';
  SELECT shipment_id INTO sid FROM tracking_cases WHERE label='created';
  SELECT jsonb_build_object('shipaRef',shipa_ref,'customerRef',customer_ref) INTO obs FROM public.shipments WHERE id=sid;
  obs:=obs||'{"status":"CONFIRMED","tracking":null,"story":[{"date":1800000000,"status":"Scheduled For Pickup","statusCode":"4"}]}'::jsonb;
  FOR n IN 1..5 LOOP
    UPDATE private.shipa_poll SET due_at=now()-interval '1 minute';
    job:=public.shipa_sandbox_due(actor)->0;
    token:=(job->>'lease_id')::uuid;
    IF token IS NULL OR public.shipa_sandbox_due(actor)<>'[]' THEN RAISE EXCEPTION 'bad claim'; END IF;
    IF n=4 THEN obs:=obs||'{"status":"Created","story":[{"date":1800000000,"status":"Created","statusCode":"1"}]}'::jsonb; END IF;
    IF n=5 THEN
      obs:=obs||jsonb_build_object('status','CONFIRMED','story',(select jsonb_agg(jsonb_build_object(
        'date',i,'status',repeat('x',120),'statusCode',repeat('y',120))) from generate_series(1,1900) i));
      IF octet_length(obs::text)<=524288 THEN RAISE EXCEPTION 'undersized fixture'; END IF;
    END IF;
    IF n=3 THEN obs:=obs||'{"status":"RETURNED","story":[{"date":1700000000,"status":"Late","statusCode":"2"}]}'::jsonb; END IF;
    IF NOT public.shipa_sandbox_finish(sid,token,actor,obs,NULL)
      OR public.shipa_sandbox_finish(sid,token,actor,obs,NULL) THEN RAISE EXCEPTION 'bad finish'; END IF;
  END LOOP;
  IF (SELECT count(*) FROM private.shipa_mock_notice)<>2 OR
    (SELECT provider_status FROM public.shipments WHERE id=sid)<>'CONFIRMED' THEN RAISE EXCEPTION 'duplicate or regression'; END IF;
  UPDATE private.shipa_poll SET due_at=now()-interval '1 minute';
  token:=(public.shipa_sandbox_due(actor)#>>'{0,lease_id}')::uuid;
  obs:=obs||'{"status":"DELIVERED","story":[{"date":1800000000,"status":"Scheduled For Pickup","statusCode":"4"}]}'::jsonb;
  IF NOT public.shipa_sandbox_finish(sid,token,actor,obs,NULL) THEN RAISE EXCEPTION 'terminal finish'; END IF;
  IF (SELECT provider_status FROM public.shipments WHERE id=sid)<>'DELIVERED' OR
    (SELECT count(*) FROM private.shipa_mock_notice)<>4 THEN RAISE EXCEPTION 'equal-time progress'; END IF;
  PERFORM set_config('request.jwt.claim.sub',actor::text,true);
  IF public.shipa_sandbox_dashboard(1,(SELECT order_id::text FROM public.shipments WHERE id=sid),'order')#>>'{rows,0,shipment_id}' IS DISTINCT FROM sid::text THEN RAISE EXCEPTION 'lookup by order'; END IF;
  DELETE FROM private.shipa_poll WHERE shipment_id=sid;
  DELETE FROM private.shipa_tracking_snapshots WHERE shipment_id=sid;
  UPDATE public.shipments SET updated_at=now()-interval '2 days' WHERE id=sid;
  IF public.shipa_sandbox_due(actor)<>'[]' OR public.shipa_sandbox_dashboard()#>>'{counts,stale}'<>'0'
    THEN RAISE EXCEPTION 'terminal without snapshot'; END IF;
  result:=public.shipa_sandbox_dashboard();
  IF result#>>'{counts,booked}'<>'1' OR result#>>'{counts,unshipped}'<>'1'
   OR result::text ~ 'credential|payload|tracking@example' THEN RAISE EXCEPTION 'bad dashboard'; END IF;
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  BEGIN PERFORM public.shipa_sandbox_dashboard(); RAISE EXCEPTION 'non-admin dashboard';
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END
$operations$;
ROLLBACK;
