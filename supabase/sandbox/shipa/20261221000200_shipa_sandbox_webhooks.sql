-- Install only with the isolated Sandbox workers stopped.
begin;
-- Never apply this overlay to a production database via a general migration runner.
do $$ begin
 if current_setting('curemed.shipa_sandbox',true) is distinct from 'on' then
   raise exception 'explicit isolated Sandbox session required';
 end if;
end $$;
alter table private.shipa_poll add column if not exists lease_until timestamptz;
-- Keep the original observation time for Detail-only exceptions across repeated Story reads.
alter table private.shipa_tracking_snapshots add column if not exists legacy_failure_at timestamptz;
-- Keep the next quota slot separate from the lifetime of a single request.
update private.shipa_poll p set lease_id=null, binding=null, lease_until=null,
  due_at=greatest(p.due_at, (select max(at)+interval '6 hours'
    from private.shipa_poll_log l where l.shipment_id=p.shipment_id and action='sync_started'))
where p.lease_id is not null or exists (select from private.shipa_poll_log l
  where l.shipment_id=p.shipment_id and action='sync_started' and l.at>p.due_at-interval '6 hours');

create table if not exists private.shipa_callback_receipt (
 shipment_id uuid not null references public.shipments(id), event text not null,
 code integer not null, occurred_at timestamptz not null,
 primary key(shipment_id,event,code,occurred_at)
);
revoke all on private.shipa_callback_receipt from public, anon, authenticated, service_role;
alter table private.shipa_callback_receipt enable row level security;

-- Preserve provider timestamps in history. Only compare modern, unambiguous UTC units.
create or replace function private.shipa_event_ms(raw numeric) returns numeric
language sql immutable strict set search_path=pg_catalog as $$
 select case when raw>=946684800 and raw<4102444800 then raw*1000
             when raw>=946684800000 and raw<4102444800000 then raw end
$$;

create or replace function private.shipa_stage(code text) returns text
language sql immutable strict set search_path=pg_catalog as $$
 select case
 when code='1' then 'CREATED'
 when code in ('2','3','4') then 'CONFIRMED'
 when code in ('5','6','7') then 'OUT_FOR_PICKUP'
 when code in ('8','81') then 'PICKUP_FAILED'
 when code='11' then 'PICKED_UP'
 when code in ('16','17','18') then 'OUT_FOR_DELIVERY'
 when code in ('20','82') then 'DELIVERY_FAILED'
 when code in ('23','24','25') then 'RETURN_IN_PROGRESS'
 when code='26' then 'RETURNED'
 when code='19' then 'DELIVERED'
 when code='10' then 'CANCELLED'
 when code='60' then 'DAMAGED'
 when code='68' then 'DISPOSED'
 when code='69' then 'RELABELED'
 when code='70' then 'LOST'
 end
$$;

create or replace function private.shipa_final(stage text) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select coalesce(upper(stage) in ('DELIVERED','RETURNED','CANCELLED','DAMAGED','DISPOSED','RELABELED','LOST'),false)
$$;

create or replace function private.shipa_priority(stage text) returns integer
language sql immutable strict set search_path=pg_catalog as $$
 select array_position(array['CREATED','CONFIRMED','OUT_FOR_PICKUP','PICKUP_FAILED','PICKED_UP',
   'OUT_FOR_DELIVERY','DELIVERY_FAILED','RETURN_IN_PROGRESS','CANCELLED','DELIVERED','RETURNED',
   'DAMAGED','DISPOSED','RELABELED','LOST'],stage)
$$;

-- Both transports use the same locked projection. Order by event time, not receipt
-- time. At a tie prefer a final event, then a later milestone.
create or replace function private.shipa_apply_sandbox_history(
 _shipment_id uuid, _actor_id uuid, binding jsonb, _observation jsonb
) returns text language plpgsql set search_path=pg_catalog,public,private,pg_temp as $$
declare prior jsonb; merged jsonb; stage text; chunk jsonb; previous text;
 legacy_at timestamptz; winner_ms numeric; prior_stage text;
begin
  _observation:=jsonb_set(_observation,'{tracking}','{"available":false}');
  -- Validate every event in bounded groups before trimming the merged snapshot.
  if octet_length(_observation::text)>524288 and jsonb_typeof(_observation->'story')='array'
     and jsonb_array_length(_observation->'story') between 1 and 2000 then
   for chunk in select jsonb_agg(value) from jsonb_array_elements(_observation->'story')
       with ordinality as items(value,idx) group by (idx-1)/200 loop
    perform private.shipa_validate_tracking_observation(jsonb_set(_observation,'{story}',chunk));
   end loop;
  else
   perform private.shipa_validate_tracking_observation(_observation);
  end if;
  prior:=coalesce(public.shipa_read_tracking_snapshot(_shipment_id,_actor_id),
    (select jsonb_build_object('provider_status',provider_status,'story','[]'::jsonb)
       from public.shipments where id=_shipment_id));
  previous:=coalesce(prior->>'provider_status',(select provider_status from public.shipments where id=_shipment_id));
  if private.shipa_final(previous) then return previous; end if;
  if upper(replace(previous,' ','_')) in ('DELIVERY_FAILED','PICKUP_FAILED') then
    select private.shipa_stage(value->>'statusCode') into prior_stage
      from jsonb_array_elements(prior->'story')
      where private.shipa_event_ms((value->>'date')::numeric) is not null
        and private.shipa_stage(value->>'statusCode') is not null
      order by private.shipa_event_ms((value->>'date')::numeric) desc,
        private.shipa_priority(private.shipa_stage(value->>'statusCode')) desc limit 1;
    select legacy_failure_at into legacy_at from private.shipa_tracking_snapshots where shipment_id=_shipment_id;
    if prior_stage is distinct from upper(replace(previous,' ','_')) then
      legacy_at:=coalesce(legacy_at,(prior->>'checked_at')::timestamptz,(binding->>'updated_at')::timestamptz);
    end if;
  end if;
  -- The provider may send the same transition through both channels with
  -- different text or units. Collapse matching code and instant.
  with events as (
    select distinct value as entry, private.shipa_event_ms((value->>'date')::numeric) as ms,
      private.shipa_stage(value->>'statusCode') as milestone
    from jsonb_array_elements(coalesce(prior->'story','[]')||(_observation->'story'))
  ), ranked as (
    select *, row_number() over(partition by ms,entry->>'statusCode',
       case when ms is null or milestone is null then entry end order by entry::text) as rn,
       private.shipa_priority(milestone) as priority
    from events
  ), ordered as (
    -- Reserve the first slot and bytes for the evidence behind the projection.
    select *,row_number() over(order by (ms is not null and milestone is not null) desc,
      ms desc nulls last,priority desc nulls last,entry::text) as pos from ranked where rn=1
  ), sized as (
    select *,sum(octet_length(entry::text)+2) over w as bytes
    from ordered window w as (order by (pos=1) desc,ms desc nulls last,priority desc nulls last,entry::text)
    order by (pos=1) desc,ms desc nulls last,priority desc nulls last,entry::text limit 2000
  )
  select coalesce(jsonb_agg(entry order by ms nulls last,priority nulls last,entry::text)
             filter(where bytes<=510000),'[]'),
    max(milestone) filter(where pos=1 and ms is not null),max(ms) filter(where pos=1 and milestone is not null)
  into merged,stage,winner_ms from sized;
  if legacy_at is not null and (winner_ms is null or winner_ms<=extract(epoch from legacy_at)*1000) then
    stage:=previous;
  else
    legacy_at:=null;
  end if;
  stage:=coalesce(stage,previous);
  -- Legacy detail snapshots sometimes led their Story list.
  if array_position(array['CREATED','CONFIRMED','OUT_FOR_PICKUP','PICKED_UP','OUT_FOR_DELIVERY'],stage)
    < array_position(array['CREATED','CONFIRMED','OUT_FOR_PICKUP','PICKED_UP','OUT_FOR_DELIVERY'],upper(replace(previous,' ','_')))
    then stage:=previous; end if;
  perform public.shipa_record_tracking_observation(_shipment_id,(binding->>'attempt_token')::uuid,
    (binding->>'updated_at')::timestamptz,binding->>'credential_fingerprint',
    _observation||jsonb_build_object('story',merged,'status',stage),_actor_id);
  update private.shipa_tracking_snapshots set legacy_failure_at=legacy_at
    where shipment_id=_shipment_id and legacy_failure_at is distinct from legacy_at;
  if stage in ('CONFIRMED','PICKED_UP','OUT_FOR_DELIVERY','DELIVERED','RETURNED','DELIVERY_FAILED','CANCELLED') then
    insert into private.shipa_mock_notice values(_shipment_id,stage,'whatsapp'),(_shipment_id,stage,'email')
      on conflict do nothing;
  end if;
  return stage;
end $$;

revoke all on function private.shipa_apply_sandbox_history(uuid,uuid,jsonb,jsonb),
 private.shipa_event_ms(numeric),private.shipa_stage(text),private.shipa_final(text),private.shipa_priority(text)
 from public,anon,authenticated,service_role;

create or replace function public.shipa_sandbox_webhook(_actor_id uuid,_shipa_ref text,_customer_ref text,
 _event text,_code integer,_at timestamptz) returns boolean
language plpgsql security definer set search_path=pg_catalog,public,private,pg_temp as $$
declare sid uuid; ctx jsonb; stage text; booking_key text;
begin
 perform private.shipa_require_admin(_actor_id);
 if _at is null or _at<'2000-01-01 UTC' or _at>clock_timestamp()+interval '5 minutes'
    or not exists(select from (values
      ('order.pickup.initiated',5),('order.pickup.completed',11),('order.pickup.failed',8),('order.pickup.failed',81),
      ('order.dropoff.initiated',16),('order.dropoff.completed',19),('order.dropoff.failed',20),('order.dropoff.failed',82),
      ('order.return.initiated',23),('order.return.completed',26),('order.cancelled',10)
    ) allowed(event,code) where allowed.event=_event and allowed.code=_code)
 then return false; end if;
 perform 1 from public.integrations i where i.provider='shipa' and i.environment='sandbox' and i.enabled for share;
 if not found then return false; end if;
 select s.id,s.credential_fingerprint into sid,booking_key from public.shipments s
 join public.integrations i on i.id=s.integration_id
 where s.environment='sandbox' and s.state='created' and i.environment='sandbox' and i.enabled
 and i.provider='shipa' and s.provider='shipa' and s.shipa_ref=_shipa_ref and s.customer_ref=_customer_ref
 and not private.shipa_final(s.provider_status) for update of s;
 if not found then return false; end if;
 ctx:=public.shipa_read_tracking_context(sid,_actor_id);
 if booking_key is distinct from ctx->>'credential_fingerprint' then return false; end if;
 insert into private.shipa_callback_receipt values(sid,_event,_code,_at) on conflict do nothing;
 if not found then return false; end if;
 -- Retain late evidence without refreshing the snapshot or disturbing a Story worker.
 if exists(select from private.shipa_tracking_snapshots t cross join lateral jsonb_array_elements(t.story) e
   where t.shipment_id=sid and private.shipa_stage(e->>'statusCode') is not null
    and (private.shipa_event_ms((e->>'date')::numeric),private.shipa_priority(private.shipa_stage(e->>'statusCode')))
      >= (extract(epoch from _at)*1000,private.shipa_priority(private.shipa_stage(_code::text)))) then
   insert into private.shipa_poll_log(shipment_id,action,code) values(sid,'webhook_historical',_code::text);
   return true;
 end if;
 stage:=private.shipa_apply_sandbox_history(sid,_actor_id,ctx,jsonb_build_object(
   'shipaRef',_shipa_ref,'customerRef',_customer_ref,'status',null,'tracking',null,
   'story',jsonb_build_array(jsonb_build_object('date',extract(epoch from _at)*1000,
    'statusCode',_code::text,'status',private.shipa_stage(_code::text)))));
 -- Only a terminal transition ends an active lease. Refresh the exact matching
 -- pre-write binding so an in-flight Story can merge newer events under lock.
 insert into private.shipa_poll as p(shipment_id,terminal,due_at)
 values(sid,private.shipa_final(stage),clock_timestamp()+interval '6 hours')
 on conflict(shipment_id) do update set terminal=p.terminal or excluded.terminal,
   lease_id=case when not excluded.terminal then p.lease_id end,
   lease_until=case when not excluded.terminal then p.lease_until end,
   binding=case when excluded.terminal then null
     when p.binding=ctx then public.shipa_read_tracking_context(sid,_actor_id) else p.binding end,
   last_error=case when not excluded.terminal then p.last_error end;
 insert into private.shipa_poll_log(shipment_id,action,code) values(sid,'webhook_received',_code::text);
 return true;
end $$;
revoke all on function public.shipa_sandbox_webhook(uuid,text,text,text,integer,timestamptz) from public,anon,authenticated;
grant execute on function public.shipa_sandbox_webhook(uuid,text,text,text,integer,timestamptz) to service_role;

create or replace function public.shipa_sandbox_due(_actor_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,private,pg_temp as $$
declare sid uuid; token uuid; jobs jsonb:='[]'; ctx jsonb;
begin
 perform private.shipa_require_admin(_actor_id);
 for sid in
  select s.id from public.shipments s join public.integrations i on i.id=s.integration_id
  left join private.shipa_poll p on p.shipment_id=s.id
  join private.integration_credentials c on c.integration_id=i.id and c.environment='sandbox'
  where s.environment='sandbox' and s.state='created' and i.environment='sandbox' and i.enabled
   and s.credential_fingerprint=private.shipa_credential_fingerprint(c)
   and not private.shipa_final(s.provider_status)
   and not coalesce(p.terminal,false) and coalesce(p.due_at,s.created_at)<=now()
  order by coalesce(p.due_at,s.created_at),s.id limit 3 for update of s skip locked
 loop
  ctx:=public.shipa_read_tracking_context(sid,_actor_id);
  token:=gen_random_uuid();
  insert into private.shipa_poll as current_poll(shipment_id,lease_id,actor,binding,due_at,lease_until)
   values(sid,token,_actor_id,ctx,clock_timestamp()+interval '6 hours',clock_timestamp()+interval '3 minutes')
   on conflict(shipment_id) do update set lease_id=excluded.lease_id,actor=excluded.actor,
     binding=excluded.binding,due_at=excluded.due_at,lease_until=excluded.lease_until
   where current_poll.due_at<=now() and not current_poll.terminal;
  if found then
   insert into private.shipa_poll_log(shipment_id,action) values(sid,'sync_started');
   jobs:=jobs||jsonb_build_array(jsonb_build_object('shipment_id',sid,'lease_id',token));
  end if;
 end loop;
 return jobs;
end $$;

create or replace function public.shipa_sandbox_finish(_shipment_id uuid,_lease_id uuid,_actor_id uuid,_observation jsonb,_error text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,private,pg_temp as $$
declare p private.shipa_poll; problem text; stage text;
begin
 perform private.shipa_require_admin(_actor_id);
 perform 1 from public.integrations i join public.shipments s on s.integration_id=i.id
  where s.id=_shipment_id and i.environment='sandbox' and i.enabled for share of i;
 if not found then return false; end if;
 perform 1 from public.shipments s join public.integrations i on s.integration_id=i.id
  where s.id=_shipment_id and s.environment='sandbox' and i.environment='sandbox' and i.enabled
    and s.state='created' for update of s;
 if not found then return false; end if;
 select * into p from private.shipa_poll where shipment_id=_shipment_id and lease_id=_lease_id
  and actor=_actor_id and lease_until>clock_timestamp() and not terminal for update;
 if not found or p.binding is distinct from public.shipa_read_tracking_context(_shipment_id,_actor_id) then return false; end if;
 if _error is not null then
  problem:=case when _error ~ '^[a-z_]{1,60}$' then _error else 'sync_failed' end;
 else
  if _observation is null then return false; end if;
  stage:=private.shipa_apply_sandbox_history(_shipment_id,_actor_id,p.binding,_observation);
 end if;
 update private.shipa_poll set lease_id=null,lease_until=null,binding=null,last_error=problem,
  terminal=terminal or private.shipa_final(stage) where shipment_id=_shipment_id;
 insert into private.shipa_poll_log(shipment_id,action,code) values(_shipment_id,
  case when problem is null then 'sync_completed' else 'sync_failed' end,problem);
 return true;
end $$;
revoke all on function public.shipa_sandbox_due(uuid), public.shipa_sandbox_finish(uuid,uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.shipa_sandbox_due(uuid), public.shipa_sandbox_finish(uuid,uuid,uuid,jsonb,text) to service_role;

create or replace function public.shipa_sandbox_dashboard(_page integer default 1,_search text default '',_filter text default 'all')
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,private,pg_temp as $$
declare result jsonb;
begin
 perform private.shipa_require_admin(auth.uid());
 with base as (
  select o.id order_id,o.order_number::text,o.created_at,s.id shipment_id,s.customer_ref,s.shipa_ref,
   coalesce(s.state,'unshipped') state,s.provider_status,coalesce(p.last_error,s.last_error_code) last_error,
   coalesce(s.attempt_count,0) attempts,t.checked_at synced_at,
   (s.state in ('unknown','rejected','needs_review') or p.last_error is not null
    or upper(replace(s.provider_status,' ','_')) in
      ('PICKUP_FAILED','DELIVERY_FAILED','RETURNED','CANCELLED','DAMAGED','DISPOSED','RELABELED','LOST')
    or (s.state='submitting' and s.lease_expires_at<now())) exceptional,
   (s.state='created' and not private.shipa_final(s.provider_status)
   and not coalesce(p.terminal,false) and
     (coalesce(t.checked_at,s.updated_at)<now()-interval '7 hours'
      or s.created_at<now()-interval '48 hours')) stale,
   (o.payment_status='paid' and o.order_status not in ('cancelled','delivered') and s.shipa_ref is null
     and not exists(select 1 from public.shipments l where l.order_id=o.id and l.environment='live' and l.state='created')) outstanding
  from public.orders o left join public.shipments s on s.order_id=o.id and s.environment='sandbox'
  left join private.shipa_poll p on p.shipment_id=s.id left join private.shipa_tracking_snapshots t on t.shipment_id=s.id
  where s.id is not null or (o.payment_status='paid' and o.order_status not in ('cancelled','delivered')
   and not exists(select 1 from public.shipments l where l.order_id=o.id and l.environment='live' and l.state='created'))
 ), filtered as (
  select * from base where case _filter when 'order' then order_id::text=_search when 'all' then true when 'exceptions' then exceptional
   when 'stale' then stale when 'unshipped' then outstanding else state=_filter end
   and strpos(lower(concat_ws(' ',order_id,order_number,customer_ref,shipa_ref)),lower(left(trim(coalesce(_search,'')),200)))>0
 ), page as (
  select * from filtered order by created_at desc,order_id limit 20 offset (greatest(1,_page)::bigint-1)*20
 )
 select jsonb_build_object('day',(now() at time zone 'Asia/Kuwait')::date,'total',(select count(*) from filtered),
  'counts',(select jsonb_build_object('booked',count(*) filter(where state='created'),
    'exceptions',count(*) filter(where exceptional),'unshipped',count(*) filter(where outstanding),
    'stale',count(*) filter(where stale)) from base),
  'rows',coalesce((select jsonb_agg(to_jsonb(b)||jsonb_build_object(
   'story',coalesce((select story from private.shipa_tracking_snapshots where shipment_id=b.shipment_id),'[]'),
   'notices',coalesce((select jsonb_agg(jsonb_build_object('channel',channel,'stage',stage))
    from private.shipa_mock_notice where shipment_id=b.shipment_id),'[]'),
   'events',coalesce((select jsonb_agg(to_jsonb(e) order by e.at desc) from (
    select recorded_at as at,event_type as action,code from public.shipment_events where shipment_id=b.shipment_id
    union all select at,action,code from private.shipa_poll_log where shipment_id=b.shipment_id
    order by 1 desc limit 50) e),'[]')) order by b.created_at desc,b.order_id) from page b),'[]')) into result;
 return result;
end $$;
revoke all on function public.shipa_sandbox_dashboard(integer,text,text) from public,anon;
grant execute on function public.shipa_sandbox_dashboard(integer,text,text) to authenticated;

commit;
