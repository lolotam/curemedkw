BEGIN;
SELECT pg_advisory_xact_lock(20261216,2);

-- Only the release operator can change the mode. Pausing must never turn an
-- in-flight customer message into a legacy admin copy.
CREATE TABLE IF NOT EXISTS private.order_mail_control (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  mode text NOT NULL DEFAULT 'legacy' CHECK (mode IN ('legacy','inbox','paused'))
);
INSERT INTO private.order_mail_control DEFAULT VALUES ON CONFLICT DO NOTHING;
-- The release switch stays operator-only. A single outbound selection is
-- shared by every sender, including samples. No credentials live here.
ALTER TABLE private.order_mail_control
  ADD COLUMN IF NOT EXISTS mailbox_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'resend' CHECK(provider IN ('resend','gmail')),
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0 CHECK(revision>=0);
CREATE TABLE IF NOT EXISTS private.order_mail_provider_changes (
  revision integer PRIMARY KEY,
  actor uuid NOT NULL,
  previous_provider text NOT NULL CHECK(previous_provider IN ('resend','gmail')),
  provider text NOT NULL CHECK(provider IN ('resend','gmail') AND provider<>previous_provider),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON private.order_mail_provider_changes FROM PUBLIC,anon,authenticated,service_role;

CREATE TABLE IF NOT EXISTS private.order_mail_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid UNIQUE REFERENCES private.order_confirmation_events(order_id) ON DELETE CASCADE,
  recipient text NOT NULL,
  deferred_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  read_at timestamptz
);
CREATE TABLE IF NOT EXISTS private.order_mail_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid REFERENCES private.order_mail_threads(id) ON DELETE CASCADE,
  kind text NOT NULL,
  status text NOT NULL CHECK (status IN ('sending','sent','failed','uncertain','received','held')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  actor uuid,
  request_id uuid,
  draft_id uuid,
  reply_parent text,
  subject text NOT NULL,
  body text NOT NULL,
  sender text,
  verified boolean NOT NULL DEFAULT false,
  attachments text[] NOT NULL DEFAULT '{}',
  files jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(files)='array' AND jsonb_array_length(files)<=10),
  trashed_at timestamptz,
  refs text[] NOT NULL DEFAULT '{}',
  provider_id text UNIQUE,
  message_id text,
  next_lookup timestamptz,
  CHECK ((kind='inbound' AND sender IS NOT NULL AND provider_id IS NOT NULL
            AND ((status='held' AND thread_id IS NULL) OR (status='received' AND thread_id IS NOT NULL)))
      OR (kind<>'inbound' AND status NOT IN ('held','received') AND thread_id IS NOT NULL)),
  UNIQUE(actor,request_id)
);
ALTER TABLE private.order_mail_messages
  DROP CONSTRAINT IF EXISTS order_mail_messages_kind_check,
  ADD CONSTRAINT order_mail_messages_kind_check CHECK(kind IN ('confirmation','reply','inbound','compose','forward','test')),
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'resend' CHECK(provider IN ('gmail','resend')),
  ADD COLUMN IF NOT EXISTS sample_hash text;
REVOKE ALL ON private.order_mail_control,private.order_mail_threads,private.order_mail_messages
 FROM PUBLIC,anon,authenticated,service_role;
CREATE UNIQUE INDEX IF NOT EXISTS omi_one_confirmation ON private.order_mail_messages(thread_id) WHERE kind='confirmation';
CREATE UNIQUE INDEX IF NOT EXISTS omi_draft_once ON private.order_mail_messages(actor,draft_id)
 WHERE draft_id IS NOT NULL AND status<>'failed';
CREATE UNIQUE INDEX IF NOT EXISTS omi_outbound_mid ON private.order_mail_messages(message_id)
 WHERE kind<>'inbound' AND message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS omi_timeline ON private.order_mail_messages(thread_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS omi_link_candidates ON private.order_mail_messages USING gin(refs) WHERE verified;
CREATE INDEX IF NOT EXISTS omi_lookup ON private.order_mail_messages(next_lookup) WHERE next_lookup IS NOT NULL;
CREATE INDEX IF NOT EXISTS omi_in_flight ON private.order_mail_messages(id) WHERE status='sending';

CREATE OR REPLACE FUNCTION public.omi_provider(p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT jsonb_build_object('mode',mode,'provider',provider,'revision',revision,'mailbox_id',mailbox_id)
    FROM private.order_mail_control WHERE singleton AND public.has_role(p_actor,'admin')
$fn$;

-- The Edge handler verifies readiness before this service-only operation.
-- A concurrent reservation either pins the new provider or blocks the change.
CREATE OR REPLACE FUNCTION public.omi_set_provider(p_actor uuid,p_provider text,p_revision integer,p_mailbox_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
DECLARE c private.order_mail_control;
BEGIN
  IF public.has_role(p_actor,'admin') IS NOT TRUE OR p_provider IS NULL OR p_provider NOT IN ('resend','gmail')
    THEN RETURN NULL; END IF;
  SELECT * INTO c FROM private.order_mail_control WHERE singleton FOR UPDATE;
  IF NOT FOUND OR c.mode<>'inbox' OR c.revision IS DISTINCT FROM p_revision OR
    (p_provider='gmail' AND c.mailbox_id IS DISTINCT FROM p_mailbox_id) THEN RETURN NULL; END IF;
  IF c.provider<>p_provider THEN
    IF EXISTS(SELECT FROM private.order_mail_messages WHERE status='sending') THEN RETURN NULL; END IF;
    UPDATE private.order_mail_control SET provider=p_provider,revision=c.revision+1 WHERE singleton;
    INSERT INTO private.order_mail_provider_changes(revision,actor,previous_provider,provider)
      VALUES(c.revision+1,p_actor,c.provider,p_provider);
  END IF;
  RETURN public.omi_provider(p_actor);
END $fn$;

CREATE OR REPLACE FUNCTION private.omi_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
BEGIN
  IF (TG_OP='INSERT' AND NEW.cod) OR
      (TG_OP='UPDATE' AND NOT NEW.cod AND OLD.state='verifying') THEN
    INSERT INTO private.order_mail_threads(id,order_id,recipient)
      SELECT o.id,o.id,lower(btrim(o.customer_email)) FROM public.orders o
      WHERE o.id=NEW.order_id AND EXISTS (SELECT FROM private.order_mail_control WHERE mode IN ('inbox','paused'))
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS order_inbox_capture ON private.order_confirmation_events;
CREATE TRIGGER order_inbox_capture AFTER INSERT OR UPDATE OF state ON private.order_confirmation_events
  FOR EACH ROW WHEN (NEW.state='pending') EXECUTE FUNCTION private.omi_capture();

CREATE OR REPLACE FUNCTION public.omi_route(p_order_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT CASE WHEN mode='legacy' AND NOT captured THEN 'legacy'
    WHEN (mode='inbox' AND p_order_id IS NULL) OR (mode IN ('inbox','paused') AND captured)
      THEN 'inbox' ELSE 'paused' END
  FROM private.order_mail_control CROSS JOIN
    (SELECT EXISTS(SELECT FROM private.order_mail_threads WHERE order_id=p_order_id) captured) t
$fn$;


CREATE TABLE IF NOT EXISTS private.order_mail_drafts (
  actor uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<=40960),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(actor,id)
);
REVOKE ALL ON private.order_mail_drafts FROM PUBLIC,anon,authenticated,service_role;

-- Realtime publishes only a refresh hint. Mail content stays in private tables.
CREATE TABLE IF NOT EXISTS public.order_inbox_signal (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.order_inbox_signal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_inbox_signal FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.order_inbox_signal TO authenticated;
DROP POLICY IF EXISTS admin_mail_signal ON public.order_inbox_signal;
CREATE POLICY admin_mail_signal ON public.order_inbox_signal FOR SELECT TO authenticated
  USING(public.has_role(auth.uid(),'admin'));
INSERT INTO public.order_inbox_signal DEFAULT VALUES ON CONFLICT DO NOTHING;
DO $realtime$
BEGIN
  IF EXISTS (SELECT FROM pg_publication WHERE pubname='supabase_realtime')
     AND NOT EXISTS (SELECT FROM pg_publication_tables WHERE pubname='supabase_realtime'
       AND schemaname='public' AND tablename='order_inbox_signal') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.order_inbox_signal;
  END IF;
END $realtime$;
CREATE OR REPLACE FUNCTION private.omi_signal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $fn$
BEGIN
  UPDATE public.order_inbox_signal SET changed_at=clock_timestamp() WHERE singleton;
  RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS omi_signal ON private.order_mail_messages;
-- Acquire the shared refresh row last, after all thread and receipt locks.
-- Otherwise an early reply and its SMTP receipt can wait on each other.
CREATE CONSTRAINT TRIGGER omi_signal AFTER INSERT OR UPDATE OF status,trashed_at,thread_id OR DELETE ON private.order_mail_messages
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION private.omi_signal();
DROP TRIGGER IF EXISTS omi_thread_signal ON private.order_mail_threads;
CREATE CONSTRAINT TRIGGER omi_thread_signal AFTER INSERT OR UPDATE OF read_at ON private.order_mail_threads
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION private.omi_signal();

-- A reply needs the subject and RFC ID from the same latest delivered message.
CREATE OR REPLACE FUNCTION private.omi_parent(p_id uuid)
RETURNS TABLE(subject text,message_id text) LANGUAGE sql STABLE SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT m.subject,CASE WHEN m.trashed_at IS NULL THEN m.message_id END FROM private.order_mail_messages m
    WHERE m.thread_id=p_id AND m.status IN ('received','sent')
    ORDER BY m.created_at DESC,m.id DESC LIMIT 1
$fn$;

-- Only the first reservation may send. Serialize new sends before creating
-- a thread so a double click cannot create an extra conversation.
DROP FUNCTION IF EXISTS public.omi_reserve(uuid,uuid,uuid,text,text,text,text,jsonb,uuid);
CREATE OR REPLACE FUNCTION public.omi_reserve(p_thread uuid,p_actor uuid,p_request_id uuid,p_kind text,
  p_to text,p_subject text,p_body text,p_files jsonb,p_draft_id uuid DEFAULT NULL,p_sample_hash text DEFAULT NULL,
  p_mailbox_id uuid DEFAULT NULL,p_resend_ready boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
DECLARE
  t private.order_mail_threads; m private.order_mail_messages;
  manual boolean:=p_kind<>'confirmation'; fresh boolean:=p_kind IN ('compose','forward','test');
  title text:=p_subject; parent text; delivery_mode text; selected_provider text; binding uuid; unavailable boolean;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('confirmation','reply','compose','forward','test')
    OR (p_kind='test')<>(p_sample_hash IS NOT NULL)
    OR (p_kind='test' AND (p_draft_id IS NOT NULL OR p_files<>'[]'::jsonb OR p_sample_hash !~ '^[0-9a-f]{64}$'))
    OR (p_actor IS NOT NULL)<>manual OR (p_request_id IS NOT NULL)<>manual OR (NOT manual AND p_draft_id IS NOT NULL)
    OR (p_thread IS NULL)<>fresh OR (p_to IS NOT NULL)<>fresh
    OR p_body IS NULL OR (manual AND (NOT public.has_role(p_actor,'admin')
        OR length(btrim(p_body))=0 OR length(p_body)>10000))
    OR (fresh AND (length(btrim(p_to))=0 OR length(btrim(p_subject))=0))
    OR octet_length(p_files::text)>13400000 THEN
    RAISE EXCEPTION 'invalid_request' USING ERRCODE='22023';
  END IF;
  IF manual THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_actor::text||p_request_id::text,0));
    IF p_draft_id IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('draft:'||p_actor::text||p_draft_id::text,0));
    END IF;
    SELECT * INTO m FROM private.order_mail_messages WHERE actor=p_actor AND
      (request_id=p_request_id OR (draft_id=p_draft_id AND status<>'failed'))
      ORDER BY (request_id=p_request_id) DESC LIMIT 1;
    IF FOUND THEN
      IF m.draft_id IS DISTINCT FROM p_draft_id OR m.kind<>p_kind OR m.body<>p_body OR m.files<>p_files OR
        m.sample_hash IS DISTINCT FROM p_sample_hash OR
        (NOT fresh AND m.thread_id<>p_thread) OR (fresh AND (p_subject<>m.subject OR NOT EXISTS(
          SELECT FROM private.order_mail_threads WHERE id=m.thread_id AND recipient=p_to))) THEN
        RAISE EXCEPTION 'request_mismatch' USING ERRCODE='22023';
      END IF;
      RETURN jsonb_build_object('status',m.status);
    END IF;
  END IF;
  SELECT mode,provider,mailbox_id INTO delivery_mode,selected_provider,binding FROM private.order_mail_control FOR SHARE;
  unavailable:=CASE WHEN selected_provider='gmail' THEN binding IS DISTINCT FROM p_mailbox_id
    ELSE p_resend_ready IS NOT TRUE END;
  IF manual AND unavailable THEN RETURN NULL; END IF;
  IF delivery_mode IS NULL OR delivery_mode='legacy' OR (manual AND delivery_mode<>'inbox')
    OR EXISTS(SELECT FROM public.site_settings WHERE key='order_email' AND value->'enabled'='false'::jsonb)
    THEN RETURN NULL; END IF;

  IF fresh THEN
    INSERT INTO private.order_mail_threads(recipient) VALUES(p_to) RETURNING * INTO t;
  ELSE
    SELECT * INTO t FROM private.order_mail_threads WHERE id=p_thread FOR UPDATE;
    IF NOT FOUND OR (t.order_id IS NOT NULL AND NOT EXISTS (
      SELECT FROM public.orders o WHERE o.id=t.order_id AND lower(btrim(o.customer_email))=t.recipient))
      THEN RETURN NULL; END IF;
  END IF;
  IF p_kind='reply' THEN
    SELECT message_id,left('Re: '||regexp_replace(subject,'^(re: *)+','','i'),240)
      INTO parent,title FROM private.omi_parent(t.id);
    IF parent IS NULL THEN RETURN NULL; END IF;
  ELSIF p_kind='confirmation' THEN
    IF NOT EXISTS(SELECT FROM private.order_confirmation_events e JOIN public.orders o ON o.id=e.order_id
      WHERE e.order_id=t.order_id AND private.oc_eligible(o) AND (e.state='sending' OR
        (t.deferred_at IS NOT NULL AND e.state='finished' AND e.customer_email='skipped'
          AND e.created_at>clock_timestamp()-interval '24 hours')))
      OR EXISTS(SELECT FROM public.site_settings WHERE key='order_email' AND value->'notify_customer'='false'::jsonb)
      THEN RETURN NULL; END IF;
    SELECT * INTO m FROM private.order_mail_messages WHERE thread_id=t.id AND kind='confirmation';
    IF FOUND THEN RETURN jsonb_build_object('status',m.status); END IF;
    -- No external attempt has begun. Reuse the bounded deferred queue when
    -- the selected sender is unavailable, including expired Gmail proof.
    IF delivery_mode='paused' OR unavailable THEN
      UPDATE private.order_mail_threads SET deferred_at=coalesce(deferred_at,clock_timestamp()) WHERE id=t.id;
      RETURN NULL;
    END IF;
  END IF;
  INSERT INTO private.order_mail_messages(thread_id,kind,status,actor,request_id,draft_id,reply_parent,subject,body,files,provider,sample_hash,attachments)
    VALUES(t.id,p_kind,'sending',p_actor,p_request_id,p_draft_id,parent,regexp_replace(title,'[[:cntrl:]]',' ','g'),p_body,p_files,selected_provider,p_sample_hash,
      ARRAY(SELECT a->>'filename' FROM jsonb_array_elements(p_files) a)) RETURNING * INTO m;
  RETURN jsonb_build_object('id',m.id,'to',t.recipient,'subject',m.subject,'text',m.body,'parent',parent,'provider',m.provider);
END $fn$;

CREATE OR REPLACE FUNCTION public.omi_delivery(p_actor uuid,p_request_id uuid,p_draft_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT jsonb_build_object('status',(SELECT status FROM private.order_mail_messages
    WHERE actor=p_actor AND (request_id=p_request_id OR (draft_id=p_draft_id AND status<>'failed'))
    ORDER BY (request_id=p_request_id) DESC LIMIT 1))
$fn$;

-- Resume only confirmations deliberately deferred by a pause, never a
-- pre-activation event, a disabled recipient or a prior delivery attempt.
CREATE OR REPLACE FUNCTION public.omi_due(p_exclude uuid[] DEFAULT '{}') RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT t.order_id FROM private.order_mail_threads t JOIN private.order_confirmation_events e USING(order_id)
    JOIN public.orders o ON o.id=t.order_id
    WHERE t.deferred_at IS NOT NULL AND e.state='finished' AND e.customer_email='skipped'
      AND NOT (t.order_id=ANY(p_exclude))
      AND e.created_at>clock_timestamp()-interval '24 hours' AND private.oc_eligible(o)
      AND lower(btrim(o.customer_email))=t.recipient AND t.recipient LIKE '_%@_%'
      AND EXISTS(SELECT FROM private.order_mail_control WHERE mode='inbox')
      AND NOT EXISTS(SELECT FROM public.site_settings WHERE key='order_email'
        AND (value->'enabled'='false'::jsonb OR value->'notify_customer'='false'::jsonb))
      AND NOT EXISTS(SELECT FROM private.order_mail_messages WHERE thread_id=t.id AND kind='confirmation')
    ORDER BY e.created_at,t.order_id LIMIT 1
$fn$;

-- A trusted incoming message must refer to our own outbound mail, not merely
-- carry a known subject, a customer-supplied Message-ID or an order number.
CREATE OR REPLACE FUNCTION private.omi_match(p_refs text[],p_sender text) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT CASE WHEN count(DISTINCT t.id)=1 AND bool_and(t.recipient=p_sender)
    THEN (array_agg(t.id))[1] END
    FROM private.order_mail_messages m JOIN private.order_mail_threads t ON t.id=m.thread_id
    WHERE m.kind<>'inbound' AND m.status='sent' AND m.message_id=ANY(p_refs)
$fn$;

CREATE OR REPLACE FUNCTION public.omi_receive(p_mail jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
DECLARE
  links text[]:=ARRAY(SELECT jsonb_array_elements_text(p_mail->'refs'));
  customer text:=lower(btrim(p_mail->>'sender'));
  trusted boolean:=(p_mail->'verified') IS NOT DISTINCT FROM 'true'::jsonb;
  target uuid;
BEGIN
  IF NOT EXISTS (SELECT FROM private.order_mail_control WHERE mode IN ('inbox','paused')) THEN RETURN false; END IF;
  -- Serialize matching with late provider IDs. The race is otherwise a permanently held reply.
  PERFORM pg_advisory_xact_lock(20261216,3);
  IF EXISTS(SELECT FROM private.order_mail_messages WHERE provider_id=p_mail->>'provider_id') THEN RETURN true; END IF;
  IF trusted THEN
    target:=private.omi_match(links,customer);
    IF target IS NULL THEN
      INSERT INTO private.order_mail_threads(recipient) VALUES(customer) RETURNING id INTO target;
    END IF;
  END IF;
  INSERT INTO private.order_mail_messages(thread_id,kind,status,subject,body,sender,verified,refs,attachments,files,provider_id,message_id)
  VALUES(target,'inbound',CASE WHEN target IS NULL THEN 'held' ELSE 'received' END,
    p_mail->>'subject',p_mail->>'body',customer,trusted,links,
    ARRAY(SELECT jsonb_array_elements_text(p_mail->'attachments')),coalesce(p_mail->'files','[]'),p_mail->>'provider_id',p_mail->>'message_id')
    ON CONFLICT (provider_id) DO NOTHING;
  RETURN true;
END $fn$;

CREATE OR REPLACE FUNCTION public.omi_finish(p_id uuid,p_status text,p_provider_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
DECLARE transport text; deferred_thread uuid;
BEGIN
  -- Only an unused reservation may return to the queue. No SMTP error,
  -- ambiguous result, completed receipt or user-authored mail qualifies.
  IF p_status='deferred' AND p_provider_id IS NULL THEN
    DELETE FROM private.order_mail_messages
      WHERE id=p_id AND kind='confirmation' AND provider='gmail' AND status='sending' AND provider_id IS NULL
      RETURNING thread_id INTO deferred_thread;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE private.order_mail_threads SET deferred_at=coalesce(deferred_at,clock_timestamp())
      WHERE id=deferred_thread AND order_id IS NOT NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid_confirmation'; END IF;
    RETURN true;
  END IF;
  IF p_status NOT IN ('sent','failed','uncertain') OR (p_status='sent')<>(p_provider_id IS NOT NULL)
    THEN RAISE EXCEPTION 'invalid_receipt'; END IF;
  SELECT provider INTO transport FROM private.order_mail_messages WHERE id=p_id AND status='sending';
  IF NOT FOUND THEN RETURN false; END IF;
  IF transport='gmail' AND p_status='sent' THEN
    IF p_provider_id IS DISTINCT FROM ('<'||p_id::text||'@notify.curemedkw.com>') THEN RAISE EXCEPTION 'invalid_receipt'; END IF;
    -- Follow the inbound/link lock order before modifying realtime signals.
    PERFORM pg_advisory_xact_lock(20261216,3);
  END IF;
  UPDATE private.order_mail_messages SET status=p_status,provider_id=p_provider_id,
    next_lookup=CASE WHEN p_status='sent' AND transport='resend' THEN clock_timestamp()+interval '30 seconds' END
    WHERE id=p_id AND status='sending';
  IF NOT FOUND THEN RETURN false; END IF;
  IF transport='gmail' AND p_status='sent' AND NOT public.omi_link(p_provider_id,p_provider_id)
    THEN RAISE EXCEPTION 'missing_gmail_receipt'; END IF;
  UPDATE private.order_confirmation_events e SET customer_email=p_status,updated_at=clock_timestamp()
    FROM private.order_mail_threads t JOIN private.order_mail_messages m ON m.thread_id=t.id
    WHERE m.id=p_id AND m.kind='confirmation' AND e.order_id=t.order_id AND t.deferred_at IS NOT NULL
      AND e.state='finished' AND e.customer_email='skipped';
  RETURN true;
END $fn$;

CREATE OR REPLACE FUNCTION public.omi_link(p_provider_id text,p_message_id text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
DECLARE t uuid; orphan uuid;
BEGIN
  IF p_message_id IS NULL OR length(p_message_id)>998 OR p_message_id !~ '^<[^<>[:space:]]+>$'
    THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(20261216,3);
  UPDATE private.order_mail_messages SET message_id=p_message_id,next_lookup=NULL
    WHERE provider_id=p_provider_id AND status='sent' AND message_id IS NULL RETURNING thread_id INTO t;
  IF NOT FOUND THEN RETURN false; END IF;
  -- Only move a still-isolated early reply. Never merge a conversation an
  -- admin has replied to, or move mail between two confirmed orders.
  FOR orphan IN SELECT c.id FROM private.order_mail_threads c JOIN private.order_mail_messages m ON m.thread_id=c.id
    WHERE c.order_id IS NULL AND c.id<>t AND m.verified AND m.refs @> ARRAY[p_message_id]
      AND private.omi_match(m.refs,m.sender)=t FOR UPDATE OF c
  LOOP
    IF (SELECT count(*) FROM private.order_mail_messages WHERE thread_id=orphan)=1 THEN
      UPDATE private.order_mail_messages SET thread_id=t,created_at=clock_timestamp() WHERE thread_id=orphan;
      DELETE FROM private.order_mail_threads WHERE id=orphan;
    END IF;
  END LOOP;
  RETURN true;
END $fn$;

CREATE OR REPLACE FUNCTION public.omi_reconcile() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
DECLARE candidate uuid;
BEGIN
  UPDATE private.order_mail_messages SET status='uncertain'
    WHERE status='sending' AND created_at<clock_timestamp()-interval '10 minutes';
  SELECT id INTO candidate FROM private.order_mail_messages WHERE provider='resend' AND next_lookup<=clock_timestamp()
    ORDER BY next_lookup LIMIT 1 FOR UPDATE SKIP LOCKED;
  UPDATE private.order_mail_messages SET next_lookup=CASE WHEN created_at>clock_timestamp()-interval '7 days'
      THEN clock_timestamp()+interval '5 minutes' END WHERE id=candidate;
  RETURN (SELECT provider_id FROM private.order_mail_messages WHERE id=candidate);
END $fn$;

-- Trash is a shared, reversible message state. Orders and delivery receipts survive.
CREATE OR REPLACE VIEW private.omi_summary AS
SELECT t.id,o.order_number,coalesce(o.customer_name,split_part(t.recipient,'@',1)) customer_name,t.recipient,
  coalesce(m.subject,'Order '||o.order_number) subject,coalesce(m.created_at,t.created_at) updated_at,
  (NOT folder.trashed AND ((t.order_id IS NOT NULL AND t.read_at IS NULL) OR EXISTS (
    SELECT FROM private.order_mail_messages incoming
    WHERE incoming.thread_id=t.id AND incoming.kind='inbound' AND incoming.trashed_at IS NULL
      AND (t.read_at IS NULL OR incoming.created_at>t.read_at)))) unread,
  coalesce(m.status,'confirmed') status,m.id last_id,folder.trashed
FROM private.order_mail_threads t LEFT JOIN public.orders o ON o.id=t.order_id
CROSS JOIN (VALUES(false),(true)) folder(trashed)
LEFT JOIN LATERAL (
  SELECT id,status,subject,created_at FROM private.order_mail_messages WHERE thread_id=t.id
    AND (trashed_at IS NOT NULL)=folder.trashed ORDER BY created_at DESC,id DESC LIMIT 1
) m ON true
WHERE m.id IS NOT NULL OR (NOT folder.trashed AND t.order_id IS NOT NULL)
UNION ALL
SELECT id,NULL,'Unverified sender',sender,subject,created_at,false,status,id,trashed_at IS NOT NULL
FROM private.order_mail_messages WHERE status='held';
REVOKE ALL ON private.omi_summary FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.omi_card(s private.omi_summary) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT (to_jsonb(s)-'recipient')||jsonb_build_object('email',
    CASE WHEN s.recipient LIKE '_%@_%' THEN left(s.recipient,1)||'***@'||split_part(s.recipient,'@',2) ELSE '—' END,
    'message_ids',ARRAY(SELECT m.id FROM private.order_mail_messages m
      WHERE (m.thread_id=s.id OR (m.thread_id IS NULL AND m.id=s.id))
        AND (m.trashed_at IS NOT NULL)=s.trashed ORDER BY m.created_at DESC,m.id DESC))
$fn$;

CREATE OR REPLACE FUNCTION public.omi_list(p_filter text,p_search text,p_offset integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
 WITH results AS MATERIALIZED (
  SELECT private.omi_card(s) card, s.updated_at,s.id FROM private.omi_summary s
  WHERE s.trashed=(p_filter='trash') AND CASE p_filter
    WHEN 'trash' THEN true WHEN 'held' THEN s.status='held' WHEN 'unread' THEN s.unread
    WHEN 'failed' THEN EXISTS (SELECT FROM private.order_mail_messages WHERE thread_id=s.id AND trashed_at IS NULL AND status IN ('failed','uncertain'))
    WHEN 'sent' THEN EXISTS (SELECT FROM private.order_mail_messages WHERE thread_id=s.id AND trashed_at IS NULL AND status='sent')
    WHEN 'inbox' THEN s.order_number IS NOT NULL OR EXISTS (
      SELECT FROM private.order_mail_messages WHERE thread_id=s.id AND trashed_at IS NULL AND kind='inbound')
    ELSE s.status<>'held' END
    AND (p_search='' OR strpos(lower(concat_ws(' ',s.order_number,s.customer_name,s.subject,s.recipient)),lower(p_search))>0
      OR EXISTS(SELECT FROM private.order_mail_messages x WHERE (x.thread_id=s.id OR (x.thread_id IS NULL AND x.id=s.id))
        AND (x.trashed_at IS NOT NULL)=s.trashed AND strpos(lower(x.subject||' '||x.body),lower(p_search))>0))
  ORDER BY s.updated_at DESC,s.id DESC LIMIT 31 OFFSET greatest(p_offset,0)
 )
 SELECT jsonb_build_object(
  'enabled',EXISTS(SELECT FROM private.order_mail_control WHERE mode='inbox') AND
    NOT EXISTS(SELECT FROM public.site_settings WHERE key='order_email' AND value->'enabled'='false'::jsonb),
  'threads',coalesce((SELECT jsonb_agg(card ORDER BY updated_at DESC,id DESC)
    FROM (SELECT * FROM results ORDER BY updated_at DESC,id DESC LIMIT 30) page),'[]'::jsonb),
  'more',(SELECT count(*)>30 FROM results),
  'unread',(SELECT count(*) FROM private.omi_summary WHERE unread),
  'held',(SELECT count(*) FROM private.order_mail_messages WHERE status='held' AND trashed_at IS NULL))
$fn$;

CREATE OR REPLACE FUNCTION public.omi_open(p_id uuid,p_trash boolean) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT jsonb_build_object('thread',private.omi_card(s),'email',s.recipient,
    'can_reply',NOT s.trashed AND s.status<>'held' AND (o.id IS NULL OR lower(btrim(o.customer_email))=s.recipient) AND
      EXISTS(SELECT FROM private.omi_parent(p_id) WHERE message_id IS NOT NULL) AND
      EXISTS(SELECT FROM private.order_mail_control WHERE mode='inbox') AND
      NOT EXISTS(SELECT FROM public.site_settings WHERE key='order_email' AND value->'enabled'='false'::jsonb),
    'order',CASE WHEN o.id IS NOT NULL THEN jsonb_build_object('total',o.total::text,
      'currency',coalesce(o.payment_currency,'KWD'),'cod',o.payment_method='cod',
      'items',coalesce((SELECT jsonb_agg(jsonb_build_object('name',product_name_snapshot,'quantity',quantity)
        ORDER BY created_at,id) FROM public.order_items WHERE order_id=o.id),'[]'::jsonb)) END,
    'messages',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'kind',m.kind,'status',m.status,'provider',m.provider,
      'subject',m.subject,'body',m.body,'attachments',m.attachments,'created_at',m.created_at,'request_id',m.request_id)
      ORDER BY m.created_at,m.id) FROM private.order_mail_messages m
      WHERE (m.thread_id=p_id OR (m.id=p_id AND m.status='held')) AND (m.trashed_at IS NOT NULL)=p_trash),'[]'::jsonb))
    FROM private.omi_summary s LEFT JOIN private.order_mail_threads t ON t.id=s.id
    LEFT JOIN public.orders o ON o.id=t.order_id WHERE s.id=p_id AND s.trashed=p_trash
$fn$;

CREATE OR REPLACE FUNCTION public.omi_read(p_id uuid,p_last_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
BEGIN
  UPDATE private.order_mail_threads t SET read_at=s.updated_at FROM private.omi_summary s
    WHERE s.id=p_id AND t.id=s.id AND s.unread AND s.last_id IS NOT DISTINCT FROM p_last_id;
  RETURN FOUND;
END $fn$;

CREATE OR REPLACE FUNCTION public.omi_trash(p_ids uuid[],p_trash boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
DECLARE affected integer;
BEGIN
  IF cardinality(p_ids) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'invalid_selection'; END IF;
  UPDATE private.order_mail_messages SET trashed_at=CASE WHEN p_trash THEN clock_timestamp() END
    WHERE id=ANY(p_ids) AND (trashed_at IS NULL)=p_trash;
  GET DIAGNOSTICS affected=ROW_COUNT;
  RETURN affected;
END $fn$;

CREATE OR REPLACE FUNCTION public.omi_download(p_id uuid,p_index integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT files->p_index FROM private.order_mail_messages
    WHERE id=p_id AND status<>'held' AND p_index BETWEEN 0 AND 9
$fn$;

CREATE OR REPLACE FUNCTION public.omi_ai_redactions(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
  SELECT to_jsonb(array_remove(ARRAY[s.recipient,o.customer_name,o.customer_email,o.customer_phone,
    o.order_number,o.address_line,o.governorate,o.city,o.area,o.block,o.street,o.building,o.notes],NULL))
  FROM private.omi_summary s LEFT JOIN private.order_mail_threads t ON t.id=s.id
  LEFT JOIN public.orders o ON o.id=t.order_id WHERE s.id=p_id LIMIT 1
$fn$;

CREATE OR REPLACE FUNCTION public.omi_draft(p_actor uuid,p_action text,p_id uuid,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
BEGIN
  IF NOT public.has_role(p_actor,'admin') THEN RAISE EXCEPTION 'forbidden'; END IF;
  IF p_action='drafts' THEN
    RETURN jsonb_build_object('drafts',coalesce((SELECT jsonb_agg(to_jsonb(d)-'actor' ORDER BY updated_at DESC)
      FROM private.order_mail_drafts d WHERE actor=p_actor),'[]'::jsonb));
  ELSIF p_action='deleteDraft' THEN
    DELETE FROM private.order_mail_drafts WHERE id=p_id AND actor=p_actor;
  ELSIF p_action='saveDraft' THEN
    INSERT INTO private.order_mail_drafts(actor,id,payload) VALUES(p_actor,p_id,p_payload)
    ON CONFLICT(actor,id) DO UPDATE SET payload=excluded.payload,updated_at=clock_timestamp();
  ELSE RAISE EXCEPTION 'invalid_action'; END IF;
  RETURN jsonb_build_object('ok',true);
END $fn$;

DO $permissions$
DECLARE signature regprocedure;
BEGIN
  FOREACH signature IN ARRAY ARRAY[
    'public.omi_route(uuid)'::regprocedure,'public.omi_list(text,text,integer)'::regprocedure,
    'public.omi_open(uuid,boolean)'::regprocedure,'public.omi_read(uuid,uuid)'::regprocedure,
    'public.omi_receive(jsonb)'::regprocedure,'public.omi_reserve(uuid,uuid,uuid,text,text,text,text,jsonb,uuid,text,uuid,boolean)'::regprocedure,
    'public.omi_provider(uuid)'::regprocedure,'public.omi_set_provider(uuid,text,integer,uuid)'::regprocedure,
    'public.omi_due(uuid[])'::regprocedure,'public.omi_delivery(uuid,uuid,uuid)'::regprocedure,
    'public.omi_finish(uuid,text,text)'::regprocedure,'public.omi_link(text,text)'::regprocedure,
    'public.omi_trash(uuid[],boolean)'::regprocedure,'public.omi_download(uuid,integer)'::regprocedure,
    'public.omi_draft(uuid,text,uuid,jsonb)'::regprocedure,'public.omi_ai_redactions(uuid)'::regprocedure,
    'public.omi_reconcile()'::regprocedure]
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',signature);
  END LOOP;
END $permissions$;
REVOKE ALL ON FUNCTION private.omi_signal(),private.omi_capture(),private.omi_parent(uuid),
  private.omi_match(text[],text),private.omi_card(private.omi_summary)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
