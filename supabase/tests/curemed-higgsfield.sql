begin;

do $$
declare
  relation text;
  privilege text;
  routine regprocedure;
begin
  foreach relation in array array[
    'curemed_higgsfield_states', 'curemed_higgsfield_connection',
    'curemed_higgsfield_quotes', 'curemed_higgsfield_jobs'
  ] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || relation)::regclass) then
      raise exception 'Expected RLS on %', relation;
    end if;
    foreach privilege in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
      if has_table_privilege('anon', 'public.' || relation, privilege)
        or has_table_privilege('authenticated', 'public.' || relation, privilege)
        or not has_table_privilege('service_role', 'public.' || relation, privilege) then
        raise exception 'Unexpected grants on % for %', relation, privilege;
      end if;
    end loop;
  end loop;
  foreach routine in array array[
    'public.curemed_higgsfield_has_recoverable_jobs(uuid)'::regprocedure,
    'public.curemed_higgsfield_store_state(text,uuid,text,timestamptz,uuid,uuid)'::regprocedure,
    'public.curemed_higgsfield_change_connection(uuid,uuid,uuid,text,text,text)'::regprocedure,
    'public.curemed_higgsfield_reserve_job(uuid,uuid,uuid,uuid)'::regprocedure
  ] loop
    if has_function_privilege('anon', routine, 'EXECUTE')
      or has_function_privilege('authenticated', routine, 'EXECUTE')
      or not has_function_privilege('service_role', routine, 'EXECUTE') then
      raise exception 'Unexpected grants on %', routine;
    end if;
  end loop;
end;
$$;

insert into auth.users (id) values ('11111111-1111-4111-8111-111111111111');

set local role service_role;
insert into public.curemed_higgsfield_states (id, owner_id, sealed, expires_at) values (
  'state-id', '11111111-1111-4111-8111-111111111111', 'mock-encrypted', now() + interval '10 minutes'
);

do $$
declare
  count_deleted integer;
  first_generation uuid;
  current_generation uuid;
  next_generation uuid;
  first_owner constant uuid := '11111111-1111-4111-8111-111111111111';
  quote_id constant uuid := '33333333-3333-4333-8333-333333333333';
  other_quote_id constant uuid := '66666666-6666-4666-8666-666666666666';
  first_binding constant uuid := '44444444-4444-4444-8444-444444444444';
  second_binding constant uuid := '55555555-5555-4555-8555-555555555555';
begin
  delete from public.curemed_higgsfield_states
  where id = 'state-id' and owner_id = '22222222-2222-4222-8222-222222222222' and expires_at > now();
  get diagnostics count_deleted = row_count;
  if count_deleted <> 0 then raise exception 'The wrong admin consumed the OAuth state'; end if;

  delete from public.curemed_higgsfield_states
  where id = 'state-id' and owner_id = '11111111-1111-4111-8111-111111111111' and expires_at > now();
  get diagnostics count_deleted = row_count;
  if count_deleted <> 1 then raise exception 'The OAuth state was not consumed'; end if;

  delete from public.curemed_higgsfield_states where id = 'state-id';
  get diagnostics count_deleted = row_count;
  if count_deleted <> 0 then raise exception 'The OAuth state was consumed twice'; end if;

  select generation into strict first_generation from public.curemed_higgsfield_connection where singleton;
  if public.curemed_higgsfield_change_connection(first_generation, null, null, null) <> 'ok' then
    raise exception 'Disconnect without credentials did not cancel pending OAuth';
  end if;
  if public.curemed_higgsfield_store_state('stale', first_owner, 'sealed', now(), first_generation, null) <> 'connection_changed' then
    raise exception 'State insert accepted a generation canceled by disconnect';
  end if;
  if public.curemed_higgsfield_change_connection(first_generation, null, first_binding, 'encrypted') <> 'connection_changed' then
    raise exception 'Old callback revived a disconnected binding';
  end if;
  select generation into strict current_generation from public.curemed_higgsfield_connection where singleton;
  if public.curemed_higgsfield_change_connection(current_generation, null, first_binding, 'encrypted') <> 'ok' then
    raise exception 'Fresh callback did not install a binding';
  end if;
  select generation into strict current_generation from public.curemed_higgsfield_connection where singleton;
  if public.curemed_higgsfield_change_connection(current_generation, null, null, null) <> 'connection_changed' then
    raise exception 'Disconnect with the wrong binding ID succeeded';
  end if;
  if public.curemed_higgsfield_store_state('pending', first_owner, 'sealed', now() + interval '10 minutes',
    current_generation, first_binding) <> 'ok' then
    raise exception 'Fresh state was not stored';
  end if;

  insert into public.curemed_higgsfield_quotes (id, owner_id, connection_id, params, expires_at)
  values (quote_id, first_owner, first_binding, '{}', now() + interval '5 minutes');
  if public.curemed_higgsfield_reserve_job(quote_id, first_owner, second_binding, current_generation) <> 'connection_changed' then
    raise exception 'Reservation used credentials from another binding';
  end if;
  if public.curemed_higgsfield_reserve_job(quote_id, first_owner, first_binding, current_generation) <> 'reserved' then
    raise exception 'First reservation did not acquire the quote';
  end if;
  if public.curemed_higgsfield_reserve_job(quote_id, first_owner, first_binding, current_generation) <> 'existing' then
    raise exception 'Second reservation acquired a previously claimed quote';
  end if;
  if public.curemed_higgsfield_change_connection(current_generation, first_binding, second_binding, 'replacement') <> 'jobs_require_connection' then
    raise exception 'Replacement orphaned a submitting job';
  end if;
  update public.curemed_higgsfield_jobs set status = 'running', provider_ids = array['remote'] where id = quote_id;
  if public.curemed_higgsfield_change_connection(current_generation, first_binding, null, null) <> 'jobs_require_connection' then
    raise exception 'Disconnect orphaned a running job';
  end if;
  select generation into strict next_generation from public.curemed_higgsfield_connection
  where singleton and connection_id = first_binding and sealed = 'encrypted';
  if next_generation = current_generation or exists (select from public.curemed_higgsfield_states) then
    raise exception 'Blocked disconnect did not invalidate pending OAuth';
  end if;
  if public.curemed_higgsfield_store_state('reconnect', first_owner, 'sealed', now() + interval '10 minutes',
    next_generation, first_binding) <> 'ok' then
    raise exception 'Running job prevented starting reauthorization';
  end if;
  if public.curemed_higgsfield_change_connection(current_generation, first_binding, second_binding,
    'replacement', 'encrypted', 'reauthorized') <> 'connection_changed' then
    raise exception 'A stale generation reauthorized the current binding';
  end if;
  if public.curemed_higgsfield_change_connection(next_generation, first_binding, second_binding,
    'replacement', 'stale ciphertext', 'reauthorized') <> 'connection_changed' then
    raise exception 'Reauthorization overwrote credentials changed since identity comparison';
  end if;
  update public.curemed_higgsfield_connection set refresh_lease = gen_random_uuid(),
    refresh_until = clock_timestamp() + interval '30 seconds' where singleton;
  if public.curemed_higgsfield_change_connection(next_generation, first_binding, second_binding,
    'replacement', 'encrypted', 'reauthorized') <> 'refresh_in_progress' then
    raise exception 'Reauthorization overwrote an active refresh';
  end if;
  update public.curemed_higgsfield_connection set refresh_until = clock_timestamp() - interval '1 second' where singleton;
  if public.curemed_higgsfield_change_connection(next_generation, first_binding, second_binding,
    'replacement', 'encrypted', 'reauthorized') <> 'reauthorized' then
    raise exception 'Verified reauthorization failed';
  end if;
  select generation into strict current_generation from public.curemed_higgsfield_connection
  where singleton and connection_id = first_binding and sealed = 'reauthorized'
    and refresh_lease is null and refresh_until is null;
  if current_generation = next_generation or exists (select from public.curemed_higgsfield_states) then
    raise exception 'Reauthorization did not invalidate pending OAuth';
  end if;
  if not exists (select from public.curemed_higgsfield_jobs where id = quote_id and connection_id = first_binding
    and status = 'running' and provider_ids = array['remote'])
    or public.curemed_higgsfield_reserve_job(quote_id, first_owner, first_binding, next_generation) <> 'existing' then
    raise exception 'Reauthorization changed the existing job reservation';
  end if;
  insert into public.curemed_higgsfield_quotes (id, owner_id, connection_id, params, expires_at)
  values (other_quote_id, first_owner, first_binding, '{}', now() + interval '5 minutes');
  if public.curemed_higgsfield_reserve_job(other_quote_id, first_owner, first_binding, next_generation) <> 'connection_changed' then
    raise exception 'Reauthorization allowed a new reservation under a stale generation';
  end if;
  update public.curemed_higgsfield_jobs set status = 'succeeded', outputs = array['result'] where id = quote_id;
  if public.curemed_higgsfield_change_connection(current_generation, first_binding, second_binding, 'replacement') <> 'ok' then
    raise exception 'Completed job unexpectedly blocked replacement';
  end if;
  if not exists (select from public.curemed_higgsfield_jobs where id = quote_id and outputs = array['result']) then
    raise exception 'Replacement lost a completed result';
  end if;
end;
$$;

rollback;
