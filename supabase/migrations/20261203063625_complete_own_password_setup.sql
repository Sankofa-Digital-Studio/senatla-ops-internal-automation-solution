create table private.password_setup_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_id uuid not null references auth.sessions(id) on delete cascade,
  prior_hash_digest bytea not null,
  started_at timestamptz not null default now()
);
alter table private.password_setup_attempts enable row level security;
revoke all on private.password_setup_attempts from public, anon, authenticated;

create function public.complete_own_password_setup(step text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  caller_session uuid := (auth.jwt()->>'session_id')::uuid;
  current_digest bytea;
  metadata jsonb;
  attempt private.password_setup_attempts%rowtype;
begin
  if step not in ('prepare', 'finish') or step is null then
    raise exception 'Invalid password setup step.' using errcode = '22023';
  end if;
  if not private.auth_session_is_current() or not exists (
    select 1 from auth.sessions s where s.id=caller_session and s.user_id=caller
  ) or private.current_organization_id() is null then
    raise exception 'A current account session is required.' using errcode = '42501';
  end if;

  select pg_catalog.sha256(pg_catalog.convert_to(u.encrypted_password, 'UTF8')), u.raw_app_meta_data
    into current_digest, metadata from auth.users u where u.id=caller for update;
  if metadata->'must_change_password' is distinct from 'true'::jsonb then return; end if;
  if current_digest is null then raise exception 'No password is available for setup.' using errcode = '55000'; end if;

  if step = 'prepare' then
    insert into private.password_setup_attempts (user_id, session_id, prior_hash_digest)
    values (caller, caller_session, current_digest)
    on conflict (user_id) do update
      set session_id=excluded.session_id, prior_hash_digest=excluded.prior_hash_digest, started_at=now();
    return;
  end if;

  select a.* into attempt from private.password_setup_attempts a
  where a.user_id=caller and a.session_id=caller_session and a.started_at > now() - interval '10 minutes';
  if not found or attempt.prior_hash_digest = current_digest then
    raise exception 'A completed password change in this session is required.' using errcode = '55000';
  end if;

  update auth.users set raw_app_meta_data = metadata ||
    jsonb_build_object('must_change_password',false,'password_changed_at',now())
  where id=caller;
  delete from private.password_setup_attempts where user_id=caller;
end;
$$;
revoke all on function public.complete_own_password_setup(text) from public, anon;
grant execute on function public.complete_own_password_setup(text) to authenticated;

notify pgrst, 'reload schema';
