-- Isolated fixture. Roles and payment tables must already be present.
BEGIN;
INSERT INTO auth.users(id,email) VALUES (md5('sender-admin')::uuid,'sender@example.test'),
  (md5('sender-other')::uuid,'other@example.test');
INSERT INTO public.user_roles(user_id,role) VALUES (md5('sender-admin')::uuid,'admin');
INSERT INTO public.site_settings(key,value) VALUES ('order_email','{"enabled":true,"notify_customer":true}')
  ON CONFLICT(key) DO UPDATE SET value=excluded.value;

DO $proof$
DECLARE
  actor uuid:=md5('sender-admin')::uuid; other uuid:=md5('sender-other')::uuid;
  req uuid:=gen_random_uuid(); mid text; tid uuid; sample jsonb; first_mail jsonb; reply jsonb; incoming jsonb;
  sample_hash text:=repeat('0',64);
  binding uuid:=(SELECT mailbox_id FROM private.order_mail_control);
BEGIN
  IF public.omi_provider(actor)-'mailbox_id' IS DISTINCT FROM '{"mode":"legacy","provider":"resend","revision":0}'::jsonb
    OR public.omi_set_provider(actor,'gmail',0,binding) IS NOT NULL
    OR public.omi_provider(other) IS NOT NULL OR public.omi_provider(null) IS NOT NULL
    THEN RAISE EXCEPTION 'Initial rollout state'; END IF;
  UPDATE private.order_mail_control SET mode='paused';
  IF public.omi_set_provider(actor,'gmail',0,binding) IS NOT NULL THEN RAISE EXCEPTION 'Changed while paused'; END IF;
  UPDATE private.order_mail_control SET mode='inbox';
  SET LOCAL ROLE service_role;
  IF public.omi_set_provider(other,'gmail',0,binding) IS NOT NULL OR public.omi_set_provider(actor,'other',0,binding) IS NOT NULL OR
    public.omi_set_provider(actor,'gmail',0,gen_random_uuid()) IS NOT NULL OR public.omi_set_provider(actor,'gmail',0,null) IS NOT NULL OR
    public.omi_set_provider(actor,'gmail',1,binding) IS NOT NULL THEN RAISE EXCEPTION 'Role, provider, binding or version'; END IF;
  first_mail:=public.omi_reserve(null,actor,gen_random_uuid(),'compose','buyer@example.test','Subject','Hello','[]');
  IF first_mail->>'provider' IS DISTINCT FROM 'resend' OR public.omi_set_provider(actor,'gmail',0,binding) IS NOT NULL
    THEN RAISE EXCEPTION 'Switch raced a reservation'; END IF;
  IF NOT public.omi_finish((first_mail->>'id')::uuid,'sent','resend-1') THEN RAISE EXCEPTION 'Missing receipt'; END IF;
  IF public.omi_set_provider(actor,'gmail',0,binding)-'mailbox_id' IS DISTINCT FROM '{"mode":"inbox","provider":"gmail","revision":1}'::jsonb
    OR public.omi_set_provider(actor,'resend',0,null) IS NOT NULL THEN RAISE EXCEPTION 'Change or CAS'; END IF;
  RESET ROLE;
  IF (SELECT count(*) FROM private.order_mail_provider_changes pc WHERE revision=1 AND pc.actor=md5('sender-admin')::uuid
    AND previous_provider='resend' AND provider='gmail')<>1 THEN RAISE EXCEPTION 'Audit'; END IF;
  UPDATE private.order_mail_messages SET next_lookup=now()-interval '1 second' WHERE provider_id='resend-1';
  SELECT thread_id INTO tid FROM private.order_mail_messages WHERE provider_id='resend-1';
  SET LOCAL ROLE service_role;
  IF public.omi_reconcile() IS DISTINCT FROM 'resend-1' OR NOT public.omi_link('resend-1','<first@example.test>')
    THEN RAISE EXCEPTION 'Resend read lost after switch'; END IF;
  IF public.omi_reserve(tid,actor,gen_random_uuid(),'reply',null,null,'Answer','[]',null,null,gen_random_uuid()) IS NOT NULL
    THEN RAISE EXCEPTION 'Accepted proof from a different environment'; END IF;
  reply:=public.omi_reserve(tid,actor,gen_random_uuid(),'reply',null,null,'Answer','[]',null,null,binding);
  IF reply->>'provider' IS DISTINCT FROM 'gmail' OR reply->>'parent' IS DISTINCT FROM '<first@example.test>'
    THEN RAISE EXCEPTION 'Gmail must reply to the original Resend message'; END IF;
  mid:='<'||(reply->>'id')||'@notify.curemedkw.com>';
  incoming:=jsonb_build_object('provider_id','early','sender','buyer@example.test','verified',true,
    'refs',jsonb_build_array(mid),'subject','Reply','body','Early','message_id','<early@example.test>','attachments','[]'::jsonb);
  PERFORM public.omi_receive(incoming);
  PERFORM public.omi_receive(incoming);
  BEGIN
    PERFORM public.omi_finish((reply->>'id')::uuid,'sent','<wrong@example.test>');
    RAISE EXCEPTION 'Accepted wrong Gmail message-id';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM<>'invalid_receipt' THEN RAISE; END IF;
  END;
  IF NOT public.omi_finish((reply->>'id')::uuid,'sent',mid) THEN RAISE EXCEPTION 'SMTP receipt'; END IF;
  IF jsonb_array_length(public.omi_open(tid,false)->'messages')<>3 OR public.omi_reconcile() IS NOT NULL
    THEN RAISE EXCEPTION 'Early incoming reply, duplicate or wrong provider lookup'; END IF;
  sample:=public.omi_reserve(null,actor,req,'test','sample@example.test','Subject','Body','[]',null,sample_hash,binding);
  IF sample->>'provider' IS DISTINCT FROM 'gmail' OR
    public.omi_reserve(null,actor,req,'test','sample@example.test','Subject','Body','[]',null,sample_hash) ? 'id'
    THEN RAISE EXCEPTION 'Duplicate test'; END IF;
  BEGIN
    PERFORM public.omi_reserve(null,actor,req,'test','sample@example.test','Subject','Body','[]',null,repeat('1',64));
    RAISE EXCEPTION 'Different HTML accepted';
  EXCEPTION WHEN invalid_parameter_value THEN
    IF SQLERRM<>'request_mismatch' THEN RAISE; END IF;
  END;
  PERFORM public.omi_finish((sample->>'id')::uuid,'uncertain',null);
  IF public.omi_finish((sample->>'id')::uuid,'deferred',null) OR public.omi_finish((reply->>'id')::uuid,'deferred',null)
    THEN RAISE EXCEPTION 'Released accepted or ambiguous attempt'; END IF;
  IF public.omi_set_provider(actor,'resend',1,null)->>'revision' IS DISTINCT FROM '2' THEN RAISE EXCEPTION 'Switch back'; END IF;
  IF public.omi_reserve(null,actor,req,'test','sample@example.test','Subject','Body','[]',null,sample_hash)
    IS DISTINCT FROM '{"status":"uncertain"}'::jsonb THEN RAISE EXCEPTION 'Replayed sample'; END IF;
  RESET ROLE;
  IF NOT EXISTS(SELECT FROM private.order_mail_messages WHERE message_id=mid AND provider_id=mid AND
    status='sent' AND provider='gmail' AND thread_id=tid AND next_lookup IS NULL)
    THEN RAISE EXCEPTION 'Gmail RFC ID or lookup'; END IF;
  IF has_table_privilege('authenticated','private.order_mail_provider_changes','SELECT')
    OR has_table_privilege('service_role','private.order_mail_control','UPDATE')
    THEN RAISE EXCEPTION 'Control privileges'; END IF;
END $proof$;
ROLLBACK;
