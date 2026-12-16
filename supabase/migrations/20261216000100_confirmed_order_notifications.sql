BEGIN;
SELECT pg_advisory_xact_lock(20261216,1);

-- Write one receipt at the transition, even if alerts are off. No scan of paid orders
-- on startup and no email or customer data in the browser-readable staff log.
CREATE TABLE IF NOT EXISTS private.order_confirmation_events (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  cod boolean NOT NULL,
  legacy_customer boolean NOT NULL DEFAULT false,
  legacy_admins text[] NOT NULL DEFAULT '{}',
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('verifying','pending','sending','finished','skipped','expired','uncertain')),
  customer_email text, admin_email text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
REVOKE ALL ON private.order_confirmation_events FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX IF NOT EXISTS oc_pending ON private.order_confirmation_events(created_at) WHERE state IN ('pending','sending');

CREATE TABLE IF NOT EXISTS public.order_staff_whatsapp_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  recipient text NOT NULL CHECK(recipient ~ '^[1-9][0-9]{8,14}$'),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','uncertain','skipped','expired')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(order_id,recipient)
);
ALTER TABLE public.order_staff_whatsapp_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_staff_whatsapp_alerts FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.order_staff_whatsapp_alerts TO authenticated;
DROP POLICY IF EXISTS "Admin staff alert history" ON public.order_staff_whatsapp_alerts;
CREATE POLICY "Admin staff alert history" ON public.order_staff_whatsapp_alerts
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(),'admin'::public.app_role));
CREATE INDEX IF NOT EXISTS osa_due ON public.order_staff_whatsapp_alerts(created_at) WHERE status IN ('pending','sending');
CREATE INDEX IF NOT EXISTS osa_recent ON public.order_staff_whatsapp_alerts(updated_at DESC);

-- site_settings is admin-only except for an explicit storefront key allowlist.
-- Validate writes as well as the form. Stored phones are canonical, international digits.
CREATE OR REPLACE FUNCTION private.osa_validate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $fn$
DECLARE entry jsonb; seen text[]:='{}'; phone text;
BEGIN
  IF jsonb_typeof(NEW.value->'enabled') IS DISTINCT FROM 'boolean' OR
     jsonb_typeof(NEW.value->'recipients') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid_staff_settings'; END IF;
  IF jsonb_array_length(NEW.value->'recipients')>20 OR
      (NEW.value->'enabled'='true' AND jsonb_array_length(NEW.value->'recipients')=0) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid_staff_recipient_count'; END IF;
  FOR entry IN SELECT * FROM jsonb_array_elements(NEW.value->'recipients') LOOP
    phone:=entry->>'phone';
    IF jsonb_typeof(entry->'phone') IS DISTINCT FROM 'string' OR phone !~ '^[1-9][0-9]{8,14}$'
      OR (left(phone,3)='965' AND phone !~ '^965[1-9][0-9]{7}$') OR phone=ANY(seen)
      OR (entry ? 'label' AND (jsonb_typeof(entry->'label')<>'string' OR length(entry->>'label')>60)) THEN
      RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='invalid_staff_recipient'; END IF;
    seen:=array_append(seen,phone);
  END LOOP;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS validate_order_staff_whatsapp ON public.site_settings;
CREATE TRIGGER validate_order_staff_whatsapp BEFORE INSERT OR UPDATE ON public.site_settings
  FOR EACH ROW WHEN (NEW.key='order_staff_whatsapp') EXECUTE FUNCTION private.osa_validate();

CREATE OR REPLACE FUNCTION private.osa_phones() RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public,pg_temp AS $fn$
  SELECT ARRAY(SELECT DISTINCT r->>'phone' FROM public.site_settings s,
      LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.value->'recipients')='array' THEN s.value->'recipients' ELSE '[]' END) r
    WHERE s.key='order_staff_whatsapp' AND s.value->'enabled'='true' AND r->>'phone' ~ '^[1-9][0-9]{8,14}$'
      AND (left(r->>'phone',3)<>'965' OR r->>'phone' ~ '^965[1-9][0-9]{7}$'))
$fn$;

CREATE OR REPLACE FUNCTION private.oc_legacy_admins() RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
  SELECT ARRAY(SELECT DISTINCT private.owa_recipient(r.phone) FROM public.site_settings s,
    LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(s.value->'admin_numbers')='array'
      THEN s.value->'admin_numbers' ELSE '[]' END) r(phone)
    WHERE s.key='whatsapp_integration' AND s.value->'enabled' IS DISTINCT FROM 'false'::jsonb
      AND s.value#>'{events,admin_new_order}' IS DISTINCT FROM 'false'::jsonb
      AND private.owa_recipient(r.phone) IS NOT NULL LIMIT 10)
$fn$;

-- An order may already have been confirmed before the migration. Remember these COD
-- ids as suppressed so reopening them cannot generate historical notifications.
INSERT INTO private.order_confirmation_events(order_id,cod,state)
  SELECT id,true,'skipped' FROM public.orders WHERE payment_method='cod' AND order_status<>'new'
  ON CONFLICT DO NOTHING;

-- Recheck an existing durable owner's pause and account fences before enqueue
-- and at the actual send boundary. Legacy and COD retain their dedicated switches.
CREATE OR REPLACE FUNCTION private.oc_wa_allowed(p_order_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
  SELECT NOT EXISTS (SELECT FROM private.wa_payment_outcomes p WHERE p.order_id=p_order_id
    AND p.owner='durable' AND NOT EXISTS (SELECT FROM public.whatsapp_settings s
      WHERE s.singleton AND s.integration_enabled AND s.automation_enabled AND s.cutover_version=1
        AND s.provider=p.provider AND s.account_identity IS NOT DISTINCT FROM p.account_identity))
$fn$;

-- The paid status is written before the separate amount/currency verification.
-- Admission at this transition excludes old callbacks; only strict evidence releases an online event.
CREATE OR REPLACE FUNCTION private.oc_enqueue() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE
  ord public.orders; owner_record private.wa_payment_outcomes; cod boolean:=TG_TABLE_NAME='orders';
  customer text; settings jsonb; legacy text[]:='{}'; staff text[]:='{}'; legacy_customer_flag boolean:=false;
BEGIN
  IF cod THEN
    IF NEW.payment_method IS DISTINCT FROM OLD.payment_method OR NEW.order_notified_at IS NOT NULL
      OR NEW.order_status='cancelled' OR OLD.order_status='cancelled' THEN RETURN NEW; END IF;
    IF NEW.payment_method='pay_by_link' THEN
      IF OLD.payment_status<>'paid' AND NEW.payment_status='paid' AND EXISTS (
        SELECT FROM private.wa_payment_outcomes WHERE order_id=NEW.id AND
          input_snapshot#>'{whatsapp,manual_only}'='false'::jsonb) THEN
        INSERT INTO private.order_confirmation_events(order_id,cod,state)
          VALUES(NEW.id,false,'verifying') ON CONFLICT DO NOTHING;
      END IF;
      RETURN NEW;
    END IF;
    IF NEW.payment_method<>'cod' OR OLD.order_status<>'new' OR NEW.order_status<>'confirmed'
      OR NEW.payment_status::text IN ('refunded','partially_refunded')
      OR NOT EXISTS (SELECT FROM public.order_items WHERE order_id=NEW.id) THEN RETURN NEW; END IF;
    ord:=NEW;
    INSERT INTO private.order_confirmation_events(order_id,cod) VALUES(ord.id,true) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN NEW; END IF;
  ELSE
    SELECT * INTO STRICT ord FROM public.orders WHERE id=NEW.order_id;
    SELECT * INTO STRICT owner_record FROM private.wa_payment_outcomes WHERE id=NEW.outcome_id;
    IF ord.payment_method<>'pay_by_link' OR ord.payment_status<>'paid' OR ord.order_status='cancelled'
      OR ord.order_notified_at IS NOT NULL OR NEW.amount IS DISTINCT FROM ord.total
      OR NEW.currency IS DISTINCT FROM ord.payment_currency OR owner_record.order_id IS DISTINCT FROM ord.id
      OR owner_record.input_snapshot#>'{whatsapp,manual_only}' IS DISTINCT FROM 'false'::jsonb THEN RETURN NEW; END IF;
    UPDATE private.order_confirmation_events SET state='pending',updated_at=clock_timestamp()
      WHERE order_id=ord.id AND state='verifying' AND created_at>clock_timestamp()-interval '24 hours';
    IF NOT FOUND THEN RETURN NEW; END IF;
  END IF;

  customer:=private.owa_recipient(ord.customer_phone);
  settings:=private.owa_settings();
  IF cod OR owner_record.owner='legacy' OR (owner_record.integration_enabled AND owner_record.automation_enabled
      AND private.oc_wa_allowed(ord.id)
      AND owner_record.input_snapshot#>>'{whatsapp,configuration_error}' IS NULL) THEN
    staff:=private.osa_phones();
    IF private.owa_kind_enabled(settings,'confirmation') THEN
      PERFORM private.owa_enqueue(ord.id,'confirmation',ord.customer_phone);
    END IF;
    INSERT INTO public.order_staff_whatsapp_alerts(order_id,recipient)
      SELECT ord.id,phone FROM unnest(staff) phone WHERE phone IS DISTINCT FROM customer ON CONFLICT DO NOTHING;
  END IF;
  IF NOT cod AND owner_record.owner='legacy' THEN
    -- Respect the existing customer switch. Transport errors never enable Postora.
    legacy_customer_flag:=settings->'enabled' IS DISTINCT FROM 'true'::jsonb AND customer IS NOT NULL
      AND NOT EXISTS (SELECT FROM public.site_settings WHERE key='whatsapp_integration'
        AND (value->'enabled'='false' OR value#>'{events,order_paid}'='false'));
    legacy:=ARRAY(SELECT n FROM unnest(private.oc_legacy_admins()) n
      WHERE n IS DISTINCT FROM customer AND NOT n=ANY(staff));
    UPDATE private.order_confirmation_events SET legacy_customer=legacy_customer_flag,legacy_admins=legacy
      WHERE order_id=ord.id;
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS confirmed_order_notifications ON public.orders;
CREATE TRIGGER confirmed_order_notifications AFTER UPDATE OF payment_status,order_status ON public.orders
  FOR EACH ROW WHEN (OLD.payment_status IS DISTINCT FROM NEW.payment_status OR OLD.order_status IS DISTINCT FROM NEW.order_status)
  EXECUTE FUNCTION private.oc_enqueue();
DROP TRIGGER IF EXISTS verified_order_notifications ON private.wa_payment_evidence;
CREATE TRIGGER verified_order_notifications AFTER INSERT ON private.wa_payment_evidence
  FOR EACH ROW EXECUTE FUNCTION private.oc_enqueue();

-- Durable expansion follows strict evidence in the same transaction. Keep its receipt but
-- suppress only automatic jobs for which this order already has a dedicated Evolution route.
CREATE OR REPLACE FUNCTION private.oc_route_job() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
BEGIN
  IF EXISTS (SELECT FROM private.order_confirmation_events WHERE order_id=NEW.order_id AND NOT cod)
    AND ((NEW.audience='buyer' AND private.owa_settings()->'enabled'='true'::jsonb)
      OR EXISTS (SELECT FROM public.order_staff_whatsapp_alerts
                  WHERE order_id=NEW.order_id AND recipient=NEW.normalized_recipient)
      OR EXISTS (SELECT FROM public.order_whatsapp_messages
                  WHERE order_id=NEW.order_id AND kind='confirmation' AND recipient=NEW.normalized_recipient)) THEN
    NEW.state:='skipped';
    NEW.safe_reason:='order_evolution_route';
  END IF;
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS confirmed_order_route ON public.whatsapp_delivery_jobs;
CREATE TRIGGER confirmed_order_route BEFORE INSERT ON public.whatsapp_delivery_jobs
  FOR EACH ROW WHEN (NEW.job_class IN ('automation','legacy_event') AND NEW.outcome_id IS NOT NULL AND NEW.state='queued')
  EXECUTE FUNCTION private.oc_route_job();

CREATE OR REPLACE FUNCTION private.oc_eligible(o public.orders) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,public,private,pg_temp AS $fn$
  SELECT o.order_status<>'cancelled'
    AND EXISTS (SELECT FROM private.order_confirmation_events e WHERE e.order_id=o.id
      AND e.cod=(o.payment_method='cod') AND e.state NOT IN ('skipped','expired','verifying'))
    AND
    CASE WHEN o.payment_method='cod' THEN o.order_status IN ('confirmed','processing','shipped','delivered')
      AND o.payment_status::text NOT IN ('refunded','partially_refunded') ELSE o.payment_status='paid'
      AND EXISTS (SELECT FROM private.wa_payment_evidence v WHERE v.order_id=o.id
        AND v.amount=o.total AND v.currency=o.payment_currency) END
$fn$;

-- One atomic claim shared by immediate payment callbacks and scheduler recovery.
-- Only a new confirmation event can be claimed. Nothing here discovers historic payments.
CREATE OR REPLACE FUNCTION public.oc_claim(p_order_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE item record; admins text[]; current_admins text[]; customer text;
BEGIN
  IF p_order_id IS NULL THEN
    UPDATE private.order_confirmation_events SET state='uncertain',updated_at=clock_timestamp()
      WHERE state='sending' AND updated_at<clock_timestamp()-interval '10 minutes';
    UPDATE private.order_confirmation_events SET state='expired',updated_at=clock_timestamp()
      WHERE state IN ('pending','verifying') AND created_at<clock_timestamp()-interval '24 hours';
  END IF;
  FOR item IN SELECT e.*,o AS ord FROM private.order_confirmation_events e JOIN public.orders o ON e.order_id=o.id
    WHERE e.state='pending' AND (p_order_id IS NULL OR e.order_id=p_order_id)
    ORDER BY e.created_at LIMIT 20 FOR UPDATE OF o,e SKIP LOCKED
  LOOP
    IF NOT private.oc_eligible(item.ord) OR (item.ord).order_notified_at IS NOT NULL
        OR item.created_at<clock_timestamp()-interval '24 hours' THEN
      UPDATE private.order_confirmation_events SET state='skipped',updated_at=clock_timestamp() WHERE order_id=item.order_id;
      CONTINUE;
    END IF;
    UPDATE private.order_confirmation_events SET state='sending',updated_at=clock_timestamp() WHERE order_id=item.order_id;
    UPDATE public.orders SET order_notified_at=clock_timestamp() WHERE id=item.order_id;
    current_admins:=private.oc_legacy_admins();
    customer:=private.owa_recipient((item.ord).customer_phone);
    admins:=ARRAY(SELECT n FROM unnest(item.legacy_admins) n WHERE n=ANY(current_admins) AND n IS DISTINCT FROM customer);
    RETURN jsonb_build_object('order_id',item.order_id,'legacy_admins',admins,
      'legacy_customer',item.legacy_customer AND customer IS NOT NULL,
      'phone',customer,'customer_name',(item.ord).customer_name,'order_number',(item.ord).order_number,
      'total',to_char((item.ord).total,'FM999999990.000'),
      'storefront',(SELECT value->>'storefront_url' FROM public.site_settings WHERE key='order_email'),
      'items_summary',(SELECT string_agg('• '||product_name_snapshot||' ×'||quantity,chr(10) ORDER BY created_at,id)
        FROM public.order_items WHERE order_id=item.order_id));
  END LOOP;
  RETURN NULL;
END $fn$;

CREATE OR REPLACE FUNCTION public.oc_finish(p_order_id uuid,p_customer text,p_admin text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,private,pg_temp AS $fn$
BEGIN
  IF p_customer IS NULL OR p_admin IS NULL OR p_customer NOT IN ('sent','failed','skipped','uncertain')
    OR p_admin NOT IN ('sent','failed','skipped','uncertain') THEN RAISE EXCEPTION 'invalid_email_result'; END IF;
  UPDATE private.order_confirmation_events SET state='finished',customer_email=p_customer,admin_email=p_admin,
    updated_at=clock_timestamp() WHERE order_id=p_order_id AND state='sending';
  RETURN FOUND;
END $fn$;

-- Retain the original delivery/follow-up queue. Only confirmations need a COD copy
-- override and an eligibility check after a delay (cancelled/refunded orders).
CREATE OR REPLACE FUNCTION public.oc_claim_customers(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE batch jsonb:=public.owa_claim_due(p_limit); msg jsonb; result jsonb:='[]'; ord public.orders;
BEGIN
  FOR msg IN SELECT * FROM jsonb_array_elements(batch->'messages') LOOP
    IF msg->>'kind'='confirmation' THEN
      SELECT o.* INTO STRICT ord FROM public.orders o JOIN public.order_whatsapp_messages m ON m.order_id=o.id
        WHERE m.id=(msg->>'id')::uuid;
      IF NOT private.oc_eligible(ord) OR NOT private.oc_wa_allowed(ord.id)
        OR private.owa_recipient(ord.customer_phone) IS DISTINCT FROM msg->>'recipient' THEN
        UPDATE public.order_whatsapp_messages SET status='skipped',reason='order_changed',updated_at=clock_timestamp()
          WHERE id=(msg->>'id')::uuid;
        CONTINUE;
      END IF;
      msg:=msg||jsonb_build_object('cod',ord.payment_method='cod');
    END IF;
    result:=result||msg;
  END LOOP;
  RETURN jsonb_set(batch,'{messages}',result);
END $fn$;

-- Check the current allowlist immediately before each individual delivery. No address,
-- customer name, item or message body is copied to the staff history.
CREATE OR REPLACE FUNCTION public.osa_claim() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,private,pg_temp AS $fn$
DECLARE item record; phones text[]:=private.osa_phones(); reason_code text;
BEGIN
  UPDATE public.order_staff_whatsapp_alerts SET status='uncertain',reason='send_uncertain',updated_at=clock_timestamp()
    WHERE status='sending' AND updated_at<clock_timestamp()-interval '10 minutes';
  UPDATE public.order_staff_whatsapp_alerts SET status='expired',updated_at=clock_timestamp()
    WHERE status='pending' AND created_at<clock_timestamp()-interval '24 hours';
  FOR item IN SELECT a.id AS alert_id,a.recipient,o AS ord FROM public.order_staff_whatsapp_alerts a
    JOIN public.orders o ON o.id=a.order_id WHERE a.status='pending'
    ORDER BY a.created_at,a.id LIMIT 20 FOR UPDATE OF a SKIP LOCKED
  LOOP
    reason_code:=CASE WHEN NOT item.recipient=ANY(phones) THEN 'recipient_disabled'
      WHEN NOT private.oc_eligible(item.ord) OR NOT private.oc_wa_allowed((item.ord).id)
        OR private.owa_recipient((item.ord).customer_phone)=item.recipient THEN 'order_changed' END;
    IF reason_code IS NOT NULL THEN
      UPDATE public.order_staff_whatsapp_alerts SET status='skipped',reason=reason_code,updated_at=clock_timestamp()
        WHERE id=item.alert_id;
      CONTINUE;
    END IF;
    UPDATE public.order_staff_whatsapp_alerts SET status='sending',updated_at=clock_timestamp() WHERE id=item.alert_id;
    RETURN jsonb_build_object('id',item.alert_id,'recipient',item.recipient,'order_number',(item.ord).order_number,
      'customer_name',(item.ord).customer_name,'customer_phone',(item.ord).customer_phone,
      'country',(item.ord).country,'governorate',(item.ord).governorate,'city',(item.ord).city,'area',(item.ord).area,
      'block',(item.ord).block,'street',(item.ord).street,'building',(item.ord).building,'address_line',(item.ord).address_line,
      'total',to_char((item.ord).total,'FM999999990.000'),'currency',(item.ord).payment_currency,
      'cod',(item.ord).payment_method='cod',
      'items',coalesce((SELECT jsonb_agg(jsonb_build_object('name',product_name_snapshot,'quantity',quantity,
         'total',line_total) ORDER BY created_at,id) FROM public.order_items WHERE order_id=(item.ord).id),'[]'));
  END LOOP;
  RETURN NULL;
END $fn$;

CREATE OR REPLACE FUNCTION public.osa_finish(p_id uuid,p_status text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('sent','uncertain') THEN RAISE EXCEPTION 'invalid_staff_result'; END IF;
  UPDATE public.order_staff_whatsapp_alerts SET status=p_status,updated_at=clock_timestamp(),
    reason=CASE WHEN p_status='uncertain' THEN 'send_uncertain' END WHERE id=p_id AND status='sending';
  RETURN FOUND;
END $fn$;

REVOKE ALL ON FUNCTION private.oc_enqueue(),private.oc_route_job(),private.osa_validate(),private.osa_phones(),private.oc_legacy_admins(),
  private.oc_eligible(public.orders),private.oc_wa_allowed(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.oc_claim(uuid),public.oc_finish(uuid,text,text),public.oc_claim_customers(integer),
  public.osa_claim(),public.osa_finish(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.oc_claim(uuid),public.oc_finish(uuid,text,text),public.oc_claim_customers(integer),
  public.osa_claim(),public.osa_finish(uuid,text) TO service_role;
COMMIT;
