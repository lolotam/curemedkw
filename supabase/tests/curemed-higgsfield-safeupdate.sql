-- Run as postgres in a disposable database with both Higgsfield migrations applied.
\set ON_ERROR_STOP on
begin;

load 'safeupdate';

create temp table safeupdate_probe (id integer primary key);
insert into safeupdate_probe values (1);

do $$
begin
  begin
    delete from pg_temp.safeupdate_probe;
    raise exception 'safeupdate allowed a DELETE without WHERE';
  exception
    when sqlstate '21000' then
      if sqlerrm is distinct from 'DELETE requires a WHERE clause' then
        raise;
      end if;
  end;
end;
$$;

insert into auth.users (id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222');

set local role service_role;

do $$
declare
  first_owner constant uuid := '11111111-1111-4111-8111-111111111111';
  second_owner constant uuid := '22222222-2222-4222-8222-222222222222';
  first_connection constant uuid := '33333333-3333-4333-8333-333333333333';
  new_connection constant uuid := '44444444-4444-4444-8444-444444444444';
  job_id constant uuid := '55555555-5555-4555-8555-555555555555';
  previous_generation uuid;
  binding public.curemed_higgsfield_connection%rowtype;
  original_job public.curemed_higgsfield_jobs%rowtype;
  current_job public.curemed_higgsfield_jobs%rowtype;
begin
  select * into strict binding from public.curemed_higgsfield_connection where singleton;
  previous_generation := binding.generation;
  insert into public.curemed_higgsfield_states (id, owner_id, sealed, expires_at) values
    ('first-owner', first_owner, 'state', now() + interval '10 minutes'),
    ('second-owner', second_owner, 'state', now() + interval '10 minutes');

  if public.curemed_higgsfield_change_connection(previous_generation, null, first_connection, 'saved')
    is distinct from 'ok' then
    raise exception 'Initial connection save failed';
  end if;
  select * into strict binding from public.curemed_higgsfield_connection where singleton;
  if binding.connection_id is distinct from first_connection or binding.sealed is distinct from 'saved'
    or binding.generation = previous_generation or exists (select from public.curemed_higgsfield_states) then
    raise exception 'Save did not persist the binding and invalidate both owners'' states';
  end if;

  previous_generation := binding.generation;
  insert into public.curemed_higgsfield_states (id, owner_id, sealed, expires_at) values
    ('first-owner', first_owner, 'state', now() + interval '10 minutes'),
    ('second-owner', second_owner, 'state', now() + interval '10 minutes');
  insert into public.curemed_higgsfield_jobs (id, owner_id, connection_id, status, provider_ids)
  values (job_id, first_owner, first_connection, 'running', array['synthetic-provider-job'])
  returning * into original_job;

  if public.curemed_higgsfield_change_connection(previous_generation, first_connection, new_connection, 'replacement')
    is distinct from 'jobs_require_connection' then
    raise exception 'Replacement bypassed active-job protection';
  end if;
  if public.curemed_higgsfield_change_connection(previous_generation, first_connection, new_connection,
    'replacement', 'stale', 'reauthorized') is distinct from 'connection_changed' then
    raise exception 'Reauthorization accepted stale ciphertext';
  end if;
  select * into strict binding from public.curemed_higgsfield_connection where singleton;
  if binding.generation is distinct from previous_generation or binding.sealed is distinct from 'saved'
    or binding.connection_id is distinct from first_connection
    or (select count(distinct owner_id) from public.curemed_higgsfield_states) <> 2 then
    raise exception 'Refused changes altered the binding or invalidated pending states';
  end if;

  if public.curemed_higgsfield_change_connection(previous_generation, first_connection, new_connection,
    'replacement', 'saved', 'reauthorized') is distinct from 'reauthorized' then
    raise exception 'Same-account reauthorization failed with an active job';
  end if;
  select * into strict binding from public.curemed_higgsfield_connection where singleton;
  if binding.connection_id is distinct from first_connection or binding.sealed is distinct from 'reauthorized'
    or binding.generation = previous_generation or exists (select from public.curemed_higgsfield_states) then
    raise exception 'Reauthorization did not preserve the binding and invalidate both owners'' states';
  end if;
  if public.curemed_higgsfield_change_connection(previous_generation, first_connection, new_connection,
    'replacement', 'reauthorized', 'stale-callback') is distinct from 'connection_changed' then
    raise exception 'Reauthorization accepted an invalidated generation';
  end if;

  previous_generation := binding.generation;
  insert into public.curemed_higgsfield_states (id, owner_id, sealed, expires_at) values
    ('first-owner', first_owner, 'state', now() + interval '10 minutes'),
    ('second-owner', second_owner, 'state', now() + interval '10 minutes');
  if public.curemed_higgsfield_change_connection(previous_generation, first_connection, null, null)
    is distinct from 'jobs_require_connection' then
    raise exception 'Disconnect bypassed active-job protection';
  end if;
  select * into strict binding from public.curemed_higgsfield_connection where singleton;
  select * into strict current_job from public.curemed_higgsfield_jobs where id = job_id;
  if binding.connection_id is distinct from first_connection or binding.sealed is distinct from 'reauthorized'
    or binding.generation = previous_generation or exists (select from public.curemed_higgsfield_states)
    or current_job is distinct from original_job then
    raise exception 'Blocked disconnect failed to invalidate states or changed the binding or active job';
  end if;

  update public.curemed_higgsfield_jobs set status = 'succeeded', outputs = array['synthetic-result']
  where id = job_id returning * into original_job;
  previous_generation := binding.generation;
  insert into public.curemed_higgsfield_states (id, owner_id, sealed, expires_at) values
    ('first-owner', first_owner, 'state', now() + interval '10 minutes'),
    ('second-owner', second_owner, 'state', now() + interval '10 minutes');
  if public.curemed_higgsfield_change_connection(previous_generation, first_connection, null, null)
    is distinct from 'ok' then
    raise exception 'Disconnect failed after job completion';
  end if;
  select * into strict binding from public.curemed_higgsfield_connection where singleton;
  select * into strict current_job from public.curemed_higgsfield_jobs where id = job_id;
  if binding.connection_id is not null or binding.sealed is not null or binding.generation = previous_generation
    or exists (select from public.curemed_higgsfield_states) or current_job is distinct from original_job then
    raise exception 'Disconnect failed to clear the binding and states or changed the completed job';
  end if;
end;
$$;

rollback;
