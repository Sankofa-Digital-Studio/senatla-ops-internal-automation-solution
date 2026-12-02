begin;

create table private.uat_feedback_testers (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  organization_id uuid not null references public.organizations (id) on delete cascade,
  app_role public.app_role not null check (app_role in ('director', 'office'))
);
create index uat_feedback_testers_organization_idx on private.uat_feedback_testers (organization_id);
alter table private.uat_feedback_testers enable row level security;
revoke all on table private.uat_feedback_testers from public, anon, authenticated;
grant select on private.uat_feedback_testers to authenticated;
create policy uat_feedback_tester_self on private.uat_feedback_testers
for select to authenticated using (profile_id = (select auth.uid()));

create table public.uat_feedback_reports (
  id uuid primary key,
  submitted_by uuid default auth.uid() references public.profiles (id) on delete set null,
  organization_id uuid default private.current_organization_id() references public.organizations (id) on delete set null,
  app_role public.app_role not null default private.current_app_role(),
  schema_version smallint not null default 1,
  scenario_id text not null,
  scenario_type text generated always as (
    case
      when scenario_id in ('director-summary', 'office-test-record') then 'positive'
      when scenario_id in ('director-office-access', 'office-no-match') then 'negative'
      when scenario_id in ('director-status', 'office-status') then 'false_positive'
    end
  ) stored not null,
  observed_outcome text not null check (observed_outcome in (
    'as_expected', 'unexpected_block', 'unexpected_allow', 'misleading_status', 'other_difference', 'unable_to_test'
  )),
  result text generated always as (
    case observed_outcome when 'as_expected' then 'pass' when 'unable_to_test' then 'blocked' else 'fail' end
  ) stored not null,
  surface text not null check (surface in ('browser', 'installed_web_app', 'android_app', 'ios_app')),
  device text not null check (device = btrim(device) and char_length(device) between 3 and 80),
  observed_detail text not null check (observed_detail = btrim(observed_detail) and char_length(observed_detail) between 12 and 500),
  repeatability text not null check (repeatability in ('once', 'repeated', 'intermittent', 'not_attempted')),
  evidence_ref text check (evidence_ref ~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,59}$'),
  build_sha text check (build_sha ~ '^[0-9a-f]{40}$'),
  submitted_at timestamptz not null default now(),
  constraint uat_feedback_scenario_role check (
    (app_role = 'director' and scenario_id in ('director-summary', 'director-office-access', 'director-status'))
    or (app_role = 'office' and scenario_id in ('office-test-record', 'office-no-match', 'office-status'))
  )
);

create index uat_feedback_owner_history_idx on public.uat_feedback_reports (submitted_by, submitted_at desc);
create index uat_feedback_organization_idx on public.uat_feedback_reports (organization_id);

alter table public.uat_feedback_reports enable row level security;
revoke all on table public.uat_feedback_reports from public, anon, authenticated;
grant select on public.uat_feedback_reports to authenticated;
grant insert (id, scenario_id, observed_outcome, surface, device, observed_detail, repeatability, evidence_ref, build_sha)
  on public.uat_feedback_reports to authenticated;

create function private.can_submit_uat_feedback()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select lower(auth.jwt() ->> 'email') ~ '^[^@]+@senatlatrading[.]com$'
    and (auth.jwt() #>> '{app_metadata,must_change_password}') is distinct from 'true'
    and exists (
      select 1 from private.uat_feedback_testers tester
      where tester.profile_id = auth.uid()
        and tester.organization_id = private.current_organization_id()
        and tester.app_role = private.current_app_role()
    )
$$;

revoke all on function private.can_submit_uat_feedback() from public, anon;
grant execute on function private.can_submit_uat_feedback() to authenticated;

create function public.can_submit_uat_feedback()
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(private.can_submit_uat_feedback(), false)
$$;

revoke all on function public.can_submit_uat_feedback() from public, anon;
grant execute on function public.can_submit_uat_feedback() to authenticated;

create policy uat_feedback_read_own on public.uat_feedback_reports
for select to authenticated
using (
  submitted_by = (select auth.uid())
  and organization_id = (select private.current_organization_id())
  and app_role = (select private.current_app_role())
  and (select private.can_submit_uat_feedback())
);

create policy uat_feedback_insert_own on public.uat_feedback_reports
for insert to authenticated
with check (
  submitted_by = (select auth.uid())
  and organization_id = (select private.current_organization_id())
  and app_role = (select private.current_app_role())
  and (select private.can_submit_uat_feedback())
);

create function public.submit_uat_feedback(
  request_id uuid,
  report_scenario text,
  report_outcome text,
  report_surface text,
  report_device text,
  report_detail text,
  report_repeatability text,
  report_evidence text,
  report_build text
)
returns table (id uuid, scenario_id text, result text, submitted_at timestamptz)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.can_submit_uat_feedback() is distinct from true then
    raise insufficient_privilege using message = 'UAT feedback requires an active UAT account.';
  end if;

  insert into public.uat_feedback_reports (
    id, scenario_id, observed_outcome, surface, device, observed_detail, repeatability, evidence_ref, build_sha
  ) values (
    request_id, report_scenario, report_outcome, report_surface, btrim(report_device), btrim(report_detail),
    report_repeatability, report_evidence, report_build
  )
  on conflict on constraint uat_feedback_reports_pkey do nothing;

  return query
    select r.id, r.scenario_id, r.result, r.submitted_at
    from public.uat_feedback_reports as r
    where r.id = request_id
      and (r.scenario_id, r.observed_outcome, r.surface, r.device, r.observed_detail, r.repeatability, r.evidence_ref, r.build_sha)
        is not distinct from
        (report_scenario, report_outcome, report_surface, btrim(report_device), btrim(report_detail), report_repeatability, report_evidence, report_build);

  if not found then
    raise unique_violation using message = 'The submission reference is already in use.';
  end if;
end
$$;

revoke all on function public.submit_uat_feedback(uuid, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.submit_uat_feedback(uuid, text, text, text, text, text, text, text, text) to authenticated;

commit;
