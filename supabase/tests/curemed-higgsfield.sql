begin;

do $$
declare
  relation text;
  privilege text;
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
  count_reserved integer;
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

  insert into public.curemed_higgsfield_jobs (id, owner_id, connection_id, status) values (
    '33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444444', 'submitting'
  ) on conflict (id) do nothing;
  get diagnostics count_reserved = row_count;
  if count_reserved <> 1 then raise exception 'First reservation did not acquire the quote'; end if;

  insert into public.curemed_higgsfield_jobs (id, owner_id, connection_id, status) values (
    '33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111',
    '44444444-4444-4444-8444-444444444444', 'submitting'
  ) on conflict (id) do nothing;
  get diagnostics count_reserved = row_count;
  if count_reserved <> 0 then raise exception 'Second reservation acquired a previously claimed quote'; end if;
end;
$$;

rollback;
