create or replace function public.curemed_higgsfield_change_connection(
  p_generation uuid, p_connection_id uuid, p_new_connection_id uuid, p_sealed text,
  p_expected_sealed text default null, p_reauthorized_sealed text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  binding public.curemed_higgsfield_connection%rowtype;
  blocked boolean;
begin
  select * into strict binding from public.curemed_higgsfield_connection where singleton for update;
  if binding.generation is distinct from p_generation or binding.connection_id is distinct from p_connection_id then
    return 'connection_changed';
  end if;
  blocked := public.curemed_higgsfield_has_recoverable_jobs(binding.connection_id);

  -- The service sends this ciphertext only after comparing the provider profile
  -- to the identity inside the exact credential it read. Keep the job binding.
  if blocked and p_new_connection_id is not null and p_reauthorized_sealed is not null then
    if binding.sealed is distinct from p_expected_sealed then
      return 'connection_changed';
    end if;
    if binding.refresh_until > clock_timestamp() then
      return 'refresh_in_progress';
    end if;
    update public.curemed_higgsfield_connection
    set generation = gen_random_uuid(), sealed = p_reauthorized_sealed, refresh_lease = null, refresh_until = null
    where singleton;
    delete from public.curemed_higgsfield_states where id is not null;
    return 'reauthorized';
  end if;

  -- Disconnect cancels outstanding OAuth for all admins even if paid jobs keep
  -- the credentials in place. A refused replacement leaves the generation alone.
  if p_new_connection_id is null or not blocked then
    update public.curemed_higgsfield_connection set generation = gen_random_uuid() where singleton;
    delete from public.curemed_higgsfield_states where id is not null;
  end if;
  if blocked then
    return 'jobs_require_connection';
  end if;
  update public.curemed_higgsfield_connection
  set connection_id = p_new_connection_id, sealed = p_sealed, refresh_lease = null, refresh_until = null
  where singleton;
  return 'ok';
end;
$$;
