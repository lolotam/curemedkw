-- Run with psql -v ON_ERROR_STOP=1 in a disposable database as the migration owner.
begin;

do $$
declare
  relation regclass;
  privilege text;
  privileges text[] := array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
  expected boolean;
  routine regprocedure;
begin
  if current_setting('server_version_num')::integer >= 170000 then
    privileges := array_append(privileges, 'MAINTAIN');
  end if;

  foreach relation in array array['public.product_atlas_quotes'::regclass, 'public.product_atlas_jobs'::regclass] loop
    if not (select relrowsecurity from pg_class where oid = relation) then
      raise exception 'Expected RLS on %', relation;
    end if;
    foreach privilege in array privileges loop
      if has_table_privilege('anon', relation, privilege) or has_table_privilege('authenticated', relation, privilege) then
        raise exception 'Browser roles have % on %', privilege, relation;
      end if;

      expected := privilege in ('SELECT', 'INSERT')
        or (relation = 'public.product_atlas_jobs'::regclass and privilege = 'UPDATE');
      if has_table_privilege('service_role', relation, privilege) is distinct from expected then
        raise exception 'Unexpected service_role % on % (expected %)', privilege, relation, expected;
      end if;
      if has_table_privilege('service_role', relation, privilege || ' WITH GRANT OPTION') then
        raise exception 'Service role has grant option for % on %', privilege, relation;
      end if;
    end loop;
  end loop;

  foreach routine in array array[
    'public.reserve_product_atlas_job(uuid,uuid)'::regprocedure,
    'public.prune_expired_product_atlas_quotes()'::regprocedure
  ] loop
    if has_function_privilege('anon', routine, 'EXECUTE') or has_function_privilege('authenticated', routine, 'EXECUTE') then
      raise exception 'Browser roles can execute %', routine;
    end if;
  end loop;
  if has_function_privilege('service_role', 'public.prune_expired_product_atlas_quotes()', 'EXECUTE') then
    raise exception 'Service role can invoke cleanup directly';
  end if;
end;
$$;

insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002');

set local role service_role;
do $$
declare
  owner_id constant uuid := '10000000-0000-4000-8000-000000000001';
  other_owner constant uuid := '10000000-0000-4000-8000-000000000002';
  product_id constant uuid := '10000000-0000-4000-8000-000000000003';
  used_quote constant uuid := '10000000-0000-4000-8000-000000000004';
  live_quote constant uuid := '10000000-0000-4000-8000-000000000005';
  new_quote constant uuid := '10000000-0000-4000-8000-000000000006';
  expired_quote constant uuid := '10000000-0000-4000-8000-000000000007';
  job public.product_atlas_jobs;
begin
  insert into public.product_atlas_quotes (id, owner_id, product_id, params, expires_at) values
    (used_quote, owner_id, product_id, '{}', now() + interval '10 minutes'),
    (live_quote, owner_id, product_id, '{}', now() + interval '10 minutes'),
    (expired_quote, owner_id, product_id, '{}', now());

  if exists (select from public.reserve_product_atlas_job(used_quote, other_owner)) then
    raise exception 'Wrong owner reserved a quote';
  end if;
  if exists (select from public.reserve_product_atlas_job(expired_quote, owner_id)) then
    raise exception 'Expired quote was reserved';
  end if;
  select * into strict job from public.reserve_product_atlas_job(used_quote, owner_id);
  if job.id <> used_quote or job.owner_id <> owner_id or job.product_id <> product_id or job.status <> 'submitting' then
    raise exception 'Reservation lost quote ownership or product binding';
  end if;
  if exists (select from public.reserve_product_atlas_job(used_quote, owner_id)) then
    raise exception 'Duplicate reservation won';
  end if;
  update public.product_atlas_jobs set status = 'succeeded', provider_id = 'mock-receipt', outputs = array['mock-output']
  where id = used_quote;

  -- Expire the used quote and seed a backlog before exercising one cleanup batch.
  reset role;
  insert into public.product_atlas_quotes (owner_id, product_id, params, expires_at)
  select owner_id, product_id, '{}', now() - interval '1 day' from generate_series(1, 101);
  update public.product_atlas_quotes set expires_at = now() - interval '2 days' where id = used_quote;
  set local role service_role;
  insert into public.product_atlas_quotes (id, owner_id, product_id, params, expires_at)
  values (new_quote, owner_id, product_id, '{}', now() + interval '10 minutes');

  if (select count(*) from public.product_atlas_quotes where expires_at <= now()) <> 2
    or exists (select from public.product_atlas_quotes where id = used_quote)
    or (select count(*) from public.product_atlas_quotes where id in (live_quote, new_quote)) <> 2 then
    raise exception 'Cleanup must delete at most 100 expired quotes and preserve live quotes';
  end if;
  select * into strict job from public.product_atlas_jobs where id = used_quote;
  if job.status <> 'succeeded' or job.provider_id is distinct from 'mock-receipt'
    or job.outputs <> array['mock-output'] or job.owner_id <> owner_id or job.product_id <> product_id then
    raise exception 'Quote cleanup changed the durable job';
  end if;
end;
$$;
reset role;

-- Separate sessions exercise the actual unique-index contention.
create extension if not exists dblink;
do $$
declare
  actor_id uuid := gen_random_uuid();
  quote_id uuid := gen_random_uuid();
  conn text := format('dbname=%L port=%s', current_database(), current_setting('port'));
  reserve_sql text := format('select count(*) from public.reserve_product_atlas_job(%L, %L)', quote_id, actor_id);
  first_pid integer;
  second_pid integer;
  winners bigint;
  deadline timestamptz;
begin
  perform dblink_connect('atlas_first', conn);
  perform dblink_connect('atlas_second', conn);
  perform dblink_exec('atlas_first', format(
    'insert into auth.users (id) values (%L); '
    'insert into public.product_atlas_quotes (id, owner_id, product_id, params, expires_at) '
    'values (%L, %L, gen_random_uuid(), ''{}'', now() + interval ''10 minutes'')',
    actor_id, quote_id, actor_id
  ));
  select pid into strict first_pid from dblink('atlas_first', 'select pg_backend_pid()') as t(pid integer);
  select pid into strict second_pid from dblink('atlas_second', 'select pg_backend_pid()') as t(pid integer);
  perform dblink_exec('atlas_first', 'begin; set local role service_role');
  perform dblink_exec('atlas_second', 'set role service_role; set statement_timeout = ''10s''');
  select total into strict winners from dblink('atlas_first', reserve_sql) as t(total bigint);
  if winners <> 1 then raise exception 'First concurrent transaction did not reserve'; end if;
  if dblink_send_query('atlas_second', reserve_sql) <> 1 then raise exception 'Second reservation did not start'; end if;

  deadline := clock_timestamp() + interval '5 seconds';
  while not (first_pid = any(pg_blocking_pids(second_pid))) loop
    if clock_timestamp() > deadline then raise exception 'Reservations did not contend'; end if;
    perform pg_sleep(0.01);
  end loop;

  perform dblink_exec('atlas_first', 'commit');
  select total into strict winners from dblink_get_result('atlas_second') as t(total bigint);
  if winners <> 0 then raise exception 'Second concurrent transaction also reserved'; end if;
  perform dblink_exec('atlas_first', format('delete from auth.users where id = %L', actor_id));
  perform dblink_disconnect('atlas_second');
  perform dblink_disconnect('atlas_first');
end;
$$;

rollback;
