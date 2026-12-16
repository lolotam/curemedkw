-- Synthetic fixture only. Never points at a live database.
BEGIN;
INSERT INTO auth.users(id,email) VALUES (md5('mail-admin')::uuid,'admin@example.test'),
  (md5('mail-other')::uuid,'other@example.test');
INSERT INTO public.user_roles(user_id,role) VALUES (md5('mail-admin')::uuid,'admin'),(md5('mail-other')::uuid,'admin');
INSERT INTO public.site_settings(key,value) VALUES ('order_email','{"enabled":true,"notify_customer":true}')
  ON CONFLICT(key) DO UPDATE SET value=excluded.value;
INSERT INTO public.orders(id,customer_name,customer_email,customer_phone,governorate,city,address_line,subtotal,total,payment_method)
SELECT md5('mail-'||n)::uuid,'Test Buyer','buyer@example.test','50000001','Hawally','Hawally','Building',10,10,
  CASE WHEN n IN (3,5) THEN 'pay_by_link' ELSE 'cod' END::public.payment_method FROM generate_series(1,5) n;
INSERT INTO public.order_items(order_id,product_name_snapshot,quantity,unit_price,line_total)
SELECT md5('mail-'||n)::uuid,'Product',2,5,10 FROM generate_series(1,5) n;

-- Keep the initial confirmation and scheduler reads in distinct statements.
SAVEPOINT initial_expiry;
DO $expiry$
DECLARE ord uuid:=md5('mail-1')::uuid; binding uuid; mail jsonb;
BEGIN
  UPDATE private.order_mail_control SET mode='inbox',provider='gmail' RETURNING mailbox_id INTO binding;
  UPDATE public.orders SET order_status='confirmed' WHERE id=ord;
  IF public.oc_claim(ord) IS NULL THEN RAISE EXCEPTION 'Missing event'; END IF;
  mail:=public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]',null,null,binding);
  IF NOT public.omi_finish((mail->>'id')::uuid,'deferred',null) THEN RAISE EXCEPTION 'Expired after reserve'; END IF;
  IF NOT public.oc_finish(ord,'skipped','skipped') THEN RAISE EXCEPTION 'Event receipt'; END IF;
  IF public.omi_due() IS DISTINCT FROM ord THEN RAISE EXCEPTION 'Never resumed'; END IF;
  mail:=public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]',null,null,binding);
  IF mail->>'id' IS NULL OR NOT public.omi_finish((mail->>'id')::uuid,'sent','<'||(mail->>'id')||'@notify.curemedkw.com>')
    THEN RAISE EXCEPTION 'Unrecorded'; END IF;
  IF (SELECT customer_email FROM private.order_confirmation_events WHERE order_id=ord)<>'sent' OR public.omi_due() IS NOT NULL
    THEN RAISE EXCEPTION 'Receipt or repeat'; END IF;
END $expiry$;
ROLLBACK TO initial_expiry;

DO $proof$
DECLARE
  ord uuid:=md5('mail-1')::uuid; actor uuid:=md5('mail-admin')::uuid; req uuid:=gen_random_uuid();
  other uuid:=md5('mail-other')::uuid; sent jsonb; page jsonb; inbound jsonb; tid uuid; msg uuid;
  files jsonb:='[{"filename":"example.pdf","content":"JVBERi0="}]';
BEGIN
  IF public.omi_route(ord)<>'legacy' THEN RAISE EXCEPTION 'Enabled without release'; END IF;
  UPDATE public.orders SET order_status='confirmed' WHERE id=md5('mail-4')::uuid;
  UPDATE private.order_mail_control SET mode='inbox';
  UPDATE public.orders SET payment_status='paid' WHERE id=md5('mail-3')::uuid;
  UPDATE public.orders SET order_status='confirmed' WHERE id=ord;
  UPDATE public.orders SET order_status='new' WHERE id=ord;
  UPDATE public.orders SET order_status='confirmed' WHERE id=ord;
  IF (SELECT count(*) FROM private.order_mail_threads)<>1 OR public.omi_route(ord)<>'inbox' OR
    public.omi_route(md5('mail-4')::uuid)<>'paused' THEN RAISE EXCEPTION 'Historical, manual or duplicate'; END IF;

  SET LOCAL ROLE service_role;
  page:=public.omi_list('inbox','Test buyer',0);
  IF page#>>'{threads,0,id}' IS DISTINCT FROM ord::text OR page->>'unread'<>'1'
    OR page#>>'{threads,0,email}'<>'b***@example.test' THEN RAISE EXCEPTION 'Card missing %',page; END IF;
  IF NOT public.omi_read(ord,null) OR public.omi_open(ord,false)#>>'{order,items,0,name}' IS DISTINCT FROM 'Product'
    THEN RAISE EXCEPTION 'Cannot read confirmed order'; END IF;
  IF public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]') IS NOT NULL
    THEN RAISE EXCEPTION 'Unclaimed confirmation'; END IF;
  PERFORM public.oc_claim(ord);
  sent:=public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]');
  IF sent->>'to' IS DISTINCT FROM 'buyer@example.test' OR
    public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]') ? 'id'
    THEN RAISE EXCEPTION 'Recipient or claim'; END IF;
  IF NOT public.omi_finish((sent->>'id')::uuid,'sent','mail-transport-id') OR
    public.omi_finish((sent->>'id')::uuid,'failed',null) THEN RAISE EXCEPTION 'Receipt must be unique'; END IF;
  IF public.omi_open(ord,false)->>'can_reply'<>'false' OR
    public.omi_reserve(ord,actor,gen_random_uuid(),'reply',null,null,'Too early','[]') IS NOT NULL
    THEN RAISE EXCEPTION 'Reply allowed before RFC ID'; END IF;
  inbound:='{"provider_id":"received-1","sender":"buyer@example.test","verified":true,"refs":["<sent@mail.test>"],
    "subject":"Re: Order","body":"Message","message_id":"<r@example.test>","attachments":[]}';
  PERFORM public.omi_receive(inbound);
  PERFORM public.omi_receive(inbound);
  IF NOT public.omi_link('mail-transport-id','<sent@mail.test>') THEN RAISE EXCEPTION 'Link failed'; END IF;
  page:=public.omi_open(ord,false);
  IF jsonb_array_length(page->'messages')<>2 OR page#>>'{messages,1,body}' IS DISTINCT FROM 'Message'
    OR public.omi_read(ord,(sent->>'id')::uuid) THEN RAISE EXCEPTION 'Late link or stale read failed %',page; END IF;
  msg:=(page#>>'{messages,1,id}')::uuid;
  PERFORM public.omi_trash(ARRAY[msg],true);
  IF public.omi_open(ord,false)->>'can_reply'<>'false' OR
    public.omi_reserve(ord,actor,gen_random_uuid(),'reply',null,null,'Wrong reference','[]') IS NOT NULL
    THEN RAISE EXCEPTION 'Trashed parent fell back to older ID'; END IF;
  PERFORM public.omi_trash(ARRAY[(sent->>'id')::uuid],true);
  IF public.omi_open(ord,false)#>>'{order,items,0,name}' IS DISTINCT FROM 'Product'
    OR public.omi_open(ord,false)->'messages'<>'[]'::jsonb THEN RAISE EXCEPTION 'Order hidden by trash'; END IF;
  PERFORM public.omi_trash(ARRAY[msg,(sent->>'id')::uuid],false);
  PERFORM public.omi_receive(inbound||'{"provider_id":"received-2","verified":false}'||jsonb_build_object('files',files));
  tid:=(public.omi_list('held','',0)#>>'{threads,0,id}')::uuid;
  IF tid IS NULL OR public.omi_download(tid,0) IS NOT NULL OR public.omi_open(tid,false)->>'can_reply'<>'false'
    THEN RAISE EXCEPTION 'Held must be read only'; END IF;
  PERFORM public.omi_receive(inbound||'{"provider_id":"received-3","sender":"someone@example.test"}');
  IF jsonb_array_length(public.omi_open(ord,false)->'messages')<>2 OR
    public.omi_list('held','',0)->>'held'<>'1' THEN RAISE EXCEPTION 'Wrong or unverified sender linked'; END IF;

  sent:=public.omi_reserve(ord,actor,req,'reply',null,null,'Reply','[]');
  IF sent->>'parent' IS DISTINCT FROM '<r@example.test>' OR sent->>'to'<>'buyer@example.test'
    THEN RAISE EXCEPTION 'Wrong reply envelope'; END IF;
  PERFORM public.omi_finish((sent->>'id')::uuid,'uncertain',null);
  IF public.omi_reserve(ord,actor,req,'reply',null,null,'Reply','[]')->>'status' IS DISTINCT FROM 'uncertain'
    THEN RAISE EXCEPTION 'Replayed ambiguous mail'; END IF;
  req:=gen_random_uuid();
  sent:=public.omi_reserve(null,actor,req,'forward','third@example.test','Fwd: Order','Copy',files);
  msg:=(sent->>'id')::uuid;
  IF sent->>'to' IS DISTINCT FROM 'third@example.test' OR sent->>'parent' IS NOT NULL OR
    public.omi_reserve(null,actor,req,'forward','third@example.test','Fwd: Order','Copy',files) ? 'id'
    THEN RAISE EXCEPTION 'Forward must be independent and reserved once'; END IF;
  BEGIN
    PERFORM public.omi_reserve(null,actor,req,'forward','someone@example.test','Fwd: Order','Copy',files);
    RAISE EXCEPTION 'Request collision';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  PERFORM public.omi_finish(msg,'sent','forwarded');
  PERFORM public.omi_link('forwarded','<new@mail.test>');
  PERFORM public.omi_receive(inbound||'{"provider_id":"mixed","refs":["<new@mail.test>","<sent@mail.test>"]}');
  IF jsonb_array_length(public.omi_open(ord,false)->'messages')<>3 THEN RAISE EXCEPTION 'Conflicting references'; END IF;
  tid:=(public.omi_list('sent','third@example.test',0)#>>'{threads,0,id}')::uuid;
  IF tid IS NULL OR tid=ord OR public.omi_open(tid,false)#>>'{thread,unread}' IS DISTINCT FROM 'false' OR
    public.omi_download(msg,0) IS DISTINCT FROM files->0 OR
    public.omi_open(tid,false)::text LIKE '%JVBERi0=%' THEN RAISE EXCEPTION 'Files leaked into list or unavailable'; END IF;
  IF public.omi_trash(ARRAY[msg],true)<>1 THEN RAISE EXCEPTION 'Trash failed'; END IF;
  IF public.omi_open(tid,false) IS NOT NULL OR public.omi_open(tid,true) IS NULL
    THEN RAISE EXCEPTION 'Trash separation failed'; END IF;
  PERFORM public.omi_trash(ARRAY[msg],false);
  IF public.omi_open(tid,false) IS NULL THEN RAISE EXCEPTION 'Restore failed'; END IF;
  PERFORM public.omi_draft(actor,'saveDraft',req,'{"body":"private draft"}');
  PERFORM public.omi_draft(other,'deleteDraft',req,null);
  IF public.omi_draft(other,'drafts',null,null)->'drafts'<>'[]'::jsonb OR
     public.omi_draft(actor,'drafts',null,null)#>>'{drafts,0,payload,body}' IS DISTINCT FROM 'private draft'
    THEN RAISE EXCEPTION 'Cross-admin drafts'; END IF;
  RESET ROLE;
  UPDATE private.order_mail_control SET mode='legacy';
  IF public.omi_route(ord)<>'paused' OR
    public.omi_reserve(ord,actor,gen_random_uuid(),'reply',null,null,'reply','[]') IS NOT NULL
    THEN RAISE EXCEPTION 'Routed captured order to legacy SMTP'; END IF;
  IF EXISTS(SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname IN ('public','private') AND p.proname LIKE 'omi\_%' AND
      (has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('anon',p.oid,'EXECUTE')))
    OR has_table_privilege('authenticated','private.order_mail_messages','SELECT')
    OR has_table_privilege('anon','public.order_inbox_signal','SELECT')
    THEN RAISE EXCEPTION 'Client privilege leak'; END IF;
END $proof$;

INSERT INTO public.payment_attempts(id,order_id,amount,currency,idempotency_key,invoice_id)
VALUES (md5('mail-attempt')::uuid,md5('mail-5')::uuid,10,'KWD','mail-key','mail-invoice');
UPDATE private.order_mail_control SET mode='inbox';
SET LOCAL ROLE service_role;
DO $payment$
DECLARE
  online uuid:=md5('mail-5')::uuid; attempt uuid:=md5('mail-attempt')::uuid;
  proof jsonb:=jsonb_build_object('invoice_id','mail-invoice','external_identifier',online,
    'transaction_payment_id','mail-transaction','invoice_status','PAID','transaction_status','SUCCESS','details','{}'::jsonb);
  claim jsonb;
BEGIN
  PERFORM public.integration_activate_payment_retention(md5('mail-admin')::uuid);
  PERFORM public.wa_record_provider_payment_outcome(online,attempt,proof,'signed_webhook');
  IF public.omi_open(online,false) IS NOT NULL THEN RAISE EXCEPTION 'Captured before amount verification'; END IF;
  claim:=public.wa_claim_pending_payment_verification(online,gen_random_uuid());
  proof:=proof||jsonb_build_object('amount_millis',10000,'currency','KWD','pending_id',claim->'id','lease_token',claim->'lease_token');
  PERFORM public.wa_apply_verified_payment(online,attempt,proof,'signed_webhook');
  PERFORM public.wa_apply_verified_payment(online,attempt,proof,'signed_webhook');
  IF public.omi_route(online) IS DISTINCT FROM 'inbox' OR
    public.omi_open(online,false)#>>'{order,cod}' IS DISTINCT FROM 'false'
    THEN RAISE EXCEPTION 'Missing online confirmation'; END IF;
END $payment$;
RESET ROLE;

DO $pause$
DECLARE ord uuid:=md5('mail-2')::uuid; actor uuid:=md5('mail-admin')::uuid;
  draft uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); first_send jsonb; send_again jsonb;
BEGIN
  UPDATE private.order_mail_control SET mode='paused';
  UPDATE public.orders SET order_status='confirmed' WHERE id=ord;
  IF public.omi_open(ord,false) IS NULL OR public.oc_claim(ord) IS NULL
    THEN RAISE EXCEPTION 'Confirmation lost during pause'; END IF;
  IF public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]') IS NOT NULL
    OR NOT public.oc_finish(ord,'skipped','skipped') OR public.omi_due() IS NOT NULL
    THEN RAISE EXCEPTION 'Dispatch during pause'; END IF;
  UPDATE private.order_mail_control SET mode='inbox';
  IF public.omi_due() IS DISTINCT FROM ord OR public.omi_due(ARRAY[ord]) IS NOT NULL
    THEN RAISE EXCEPTION 'Deferred email lost or repeated'; END IF;
  UPDATE private.order_mail_control SET provider='gmail';
  IF public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]') IS NOT NULL
    OR public.omi_due() IS DISTINCT FROM ord THEN RAISE EXCEPTION 'Expired proof consumed confirmation'; END IF;
  first_send:=public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]',null,null,
    (SELECT mailbox_id FROM private.order_mail_control));
  IF first_send->>'provider' IS DISTINCT FROM 'gmail' OR
    NOT public.omi_finish((first_send->>'id')::uuid,'deferred',null)
    THEN RAISE EXCEPTION 'Pre-SMTP proof expiry'; END IF;
  IF public.omi_due() IS DISTINCT FROM ord OR public.omi_finish((first_send->>'id')::uuid,'deferred',null)
    THEN RAISE EXCEPTION 'Unused reservation not released exactly once'; END IF;
  UPDATE private.order_mail_control SET provider='resend';
  IF public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]',null,null,null,false) IS NOT NULL
    OR public.omi_due() IS DISTINCT FROM ord THEN RAISE EXCEPTION 'Unready Resend consumed confirmation'; END IF;
  first_send:=public.omi_reserve(ord,null,null,'confirmation',null,'Order','Body','[]');
  IF first_send->>'id' IS NULL OR public.omi_due() IS NOT NULL OR
    NOT public.omi_finish((first_send->>'id')::uuid,'sent','after-pause')
    THEN RAISE EXCEPTION 'Resume claim'; END IF;
  IF (SELECT customer_email FROM private.order_confirmation_events WHERE order_id=ord)<>'sent'
    THEN RAISE EXCEPTION 'Resume receipt'; END IF;

  first_send:=public.omi_reserve(null,actor,req,'compose','sample@example.test','Draft','Text','[]',draft);
  send_again:=public.omi_reserve(null,actor,gen_random_uuid(),'compose','sample@example.test','Draft','Text','[]',draft);
  IF first_send->>'id' IS NULL OR send_again->>'status' IS DISTINCT FROM 'sending' OR send_again ? 'id'
    OR public.omi_delivery(actor,req,draft)->>'status' IS DISTINCT FROM 'sending'
    OR public.omi_delivery(md5('mail-other')::uuid,req,draft)->>'status' IS NOT NULL
    THEN RAISE EXCEPTION 'Cross-tab duplicate or cross-actor receipt'; END IF;
  PERFORM public.omi_finish((first_send->>'id')::uuid,'failed',null);
  send_again:=public.omi_reserve(null,actor,gen_random_uuid(),'compose','sample@example.test','Draft','Text','[]',draft);
  IF send_again->>'id' IS NULL THEN RAISE EXCEPTION 'Definite failure not retryable'; END IF;
END $pause$;
ROLLBACK;
