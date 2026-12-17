-- Internal clock, binding and redacted audit for read-only Sandbox polling.
create table private.shipa_poll (
 shipment_id uuid primary key references public.shipments(id),
 lease_id uuid, actor uuid, binding jsonb, due_at timestamptz not null,
 last_error text, terminal boolean not null default false
);
create table private.shipa_poll_log (
 shipment_id uuid references public.shipments(id), at timestamptz not null default clock_timestamp(),
 action text not null, code text
);
create index shipa_poll_history on private.shipa_poll_log(shipment_id,at desc);
-- Deliberately isolated from the production notification outboxes.
create table private.shipa_mock_notice (
 shipment_id uuid references public.shipments(id), stage text, channel text,
 primary key(shipment_id,stage,channel)
);
revoke all on private.shipa_poll,private.shipa_poll_log,private.shipa_mock_notice from public,anon,authenticated,service_role;

create function public.shipa_sandbox_due(_actor_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public,private,pg_temp as $$
declare sid uuid; token uuid; jobs jsonb:='[]'; ctx jsonb;
begin
 perform private.shipa_require_admin(_actor_id);
 for sid in
  select s.id from public.shipments s join public.integrations i on i.id=s.integration_id
  left join private.shipa_poll p on p.shipment_id=s.id
  where s.environment='sandbox' and s.state='created' and i.environment='sandbox' and i.enabled
   and upper(coalesce(s.provider_status,'')) not in ('DELIVERED','RETURNED','CANCELLED')
   and not coalesce(p.terminal,false) and coalesce(p.due_at,s.created_at)<=now()
  order by coalesce(p.due_at,s.created_at),s.id limit 3 for update of s skip locked
 loop
  ctx:=public.shipa_read_tracking_context(sid,_actor_id);
  token:=gen_random_uuid();
  insert into private.shipa_poll as current_poll(shipment_id,lease_id,actor,binding,due_at)
   values(sid,token,_actor_id,ctx,clock_timestamp()+interval '3 minutes')
   on conflict(shipment_id) do update set lease_id=excluded.lease_id,actor=excluded.actor,
     binding=excluded.binding,due_at=excluded.due_at
   where current_poll.due_at<=now() and not current_poll.terminal;
  if found then
   insert into private.shipa_poll_log(shipment_id,action) values(sid,'sync_started');
   jobs:=jobs||jsonb_build_array(jsonb_build_object('shipment_id',sid,'lease_id',token));
  end if;
 end loop;
 return jobs;
end $$;

create function public.shipa_sandbox_finish(_shipment_id uuid,_lease_id uuid,_actor_id uuid,_observation jsonb,_error text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public,private,pg_temp as $$
declare p private.shipa_poll; prior jsonb; merged jsonb; final_status text; problem text; stage text; chunk jsonb;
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
  and actor=_actor_id and due_at>clock_timestamp() for update;
 if not found or p.binding is distinct from public.shipa_read_tracking_context(_shipment_id,_actor_id) then return false; end if;
 if _error is not null then
  problem:=case when _error ~ '^[a-z_]{1,60}$' then _error else 'sync_failed' end;
 else
  if _observation is null then return false; end if;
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
  select coalesce(jsonb_agg(entry order by (entry->>'date')::numeric nulls last,entry::text),'[]') into merged
    from (select entry from (
      select entry,sum(octet_length(entry::text)+2) over(order by (entry->>'date')::numeric desc nulls last,entry::text) bytes
      from (select distinct value as entry from jsonb_array_elements(coalesce(prior->'story','[]')||(_observation->'story'))) unique_events
    ) sized where bytes<=510000 order by (entry->>'date')::numeric desc nulls last,entry::text limit 2000) t;
  final_status:=coalesce(_observation->>'status',prior->>'provider_status');
  -- Detail can lead the story. Allow progress at the same timestamp.
  if prior is not null and upper(replace(final_status,' ','_')) in ('CREATED','CONFIRMED','PICKED_UP','OUT_FOR_DELIVERY')
    and array_position(array['CREATED','CONFIRMED','PICKED_UP','OUT_FOR_DELIVERY'],upper(replace(final_status,' ','_'))) <
        array_position(array['CREATED','CONFIRMED','PICKED_UP','OUT_FOR_DELIVERY'],upper(replace(prior->>'provider_status',' ','_')))
    then final_status:=prior->>'provider_status'; end if;
  if prior is not null and (upper(prior->>'provider_status') in ('DELIVERED','RETURNED','CANCELLED')
    or (select max((value->>'date')::numeric) from jsonb_array_elements(prior->'story')) >
       coalesce((select max((value->>'date')::numeric) from jsonb_array_elements(_observation->'story')),'-Infinity'::numeric))
  then final_status:=prior->>'provider_status'; end if;
  perform public.shipa_record_tracking_observation(_shipment_id,(p.binding->>'attempt_token')::uuid,
    (p.binding->>'updated_at')::timestamptz,p.binding->>'credential_fingerprint',
    _observation||jsonb_build_object('story',merged,'status',final_status),_actor_id);
  stage:=upper(replace(final_status,' ','_'));
  if stage in ('CONFIRMED','PICKED_UP','OUT_FOR_DELIVERY','DELIVERED','RETURNED','DELIVERY_FAILED','CANCELLED') then
   insert into private.shipa_mock_notice values(_shipment_id,stage,'whatsapp'),(_shipment_id,stage,'email')
    on conflict do nothing;
  end if;
 end if;
 update private.shipa_poll set lease_id=null,binding=null,last_error=problem,
  terminal=coalesce(stage in ('DELIVERED','RETURNED','CANCELLED'),false),
  due_at=clock_timestamp()+interval '15 minutes' where shipment_id=_shipment_id;
 insert into private.shipa_poll_log(shipment_id,action,code) values(_shipment_id,
  case when problem is null then 'sync_completed' else 'sync_failed' end,problem);
 return true;
end $$;
revoke all on function public.shipa_sandbox_due(uuid), public.shipa_sandbox_finish(uuid,uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.shipa_sandbox_due(uuid), public.shipa_sandbox_finish(uuid,uuid,uuid,jsonb,text) to service_role;

create function public.shipa_sandbox_dashboard(_page integer default 1,_search text default '',_filter text default 'all')
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,private,pg_temp as $$
declare result jsonb;
begin
 perform private.shipa_require_admin(auth.uid());
 with base as (
  select o.id order_id,o.order_number::text,o.created_at,s.id shipment_id,s.customer_ref,s.shipa_ref,
   coalesce(s.state,'unshipped') state,s.provider_status,coalesce(p.last_error,s.last_error_code) last_error,
   coalesce(s.attempt_count,0) attempts,t.checked_at synced_at,
   (s.state in ('unknown','rejected','needs_review') or p.last_error is not null
    or upper(replace(s.provider_status,' ','_')) in ('DELIVERY_FAILED','RETURNED','CANCELLED')
    or (s.state='submitting' and s.lease_expires_at<now())) exceptional,
   (s.state='created' and upper(coalesce(s.provider_status,'')) not in ('DELIVERED','RETURNED','CANCELLED')
   and not coalesce(p.terminal,false) and
     (coalesce(t.checked_at,s.updated_at)<now()-interval '1 hour'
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
