-- Keep the existing Sites and assignment RLS policies in place.
create function private.manage_assigned_site(
  p_action text, p_site_id uuid, p_name text, p_location text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  org uuid := private.current_organization_id();
  site public.sites%rowtype;
  site_name text := btrim(p_name);
  site_location text := btrim(p_location);
begin
  if org is null or private.current_app_role() is distinct from 'site'
     or (auth.jwt() #>> '{app_metadata,must_change_password}') = 'true' then
    raise exception 'An active Site Manager session is required.' using errcode = '42501';
  end if;
  if p_action is null or p_action not in ('create', 'update', 'archive') or p_site_id is null then
    raise exception 'Choose a valid site action.' using errcode = '22023';
  end if;
  if p_action <> 'archive' and (
    site_name is null or site_location is null or char_length(site_name) not between 1 and 100
    or char_length(site_location) not between 1 and 200
  ) then
    raise exception 'Enter a site name of up to 100 characters and a location of up to 200.' using errcode = '22023';
  end if;

  if p_action = 'create' then
    insert into public.sites (id, organization_id, name, location, manager_profile_id)
    values (p_site_id, org, site_name, site_location, actor)
    on conflict (id) do nothing;
    if not found then
      if exists (
        select 1 from public.sites s
        where s.id=p_site_id and s.organization_id=org and s.manager_profile_id=actor and s.is_active
          and s.name=site_name and s.location=site_location and private.has_site_access(s.id, org)
      ) then return p_site_id; end if;
      raise exception 'This site reference is already in use.' using errcode = '23505';
    end if;
    insert into public.profile_site_access (profile_id, site_id, organization_id)
    values (actor, p_site_id, org);
  else
    select s.* into site from public.sites s
    where s.id=p_site_id and s.organization_id=org and private.has_site_access(s.id, org)
    for update;
    if not found then
      raise exception 'This site is outside your assignments.' using errcode = '42501';
    end if;
    if p_action = 'archive' then
      if site.manager_profile_id is distinct from actor or exists (
        select 1 from public.profile_site_access a
        where a.site_id=p_site_id and a.organization_id=org and a.profile_id<>actor
      ) then
        raise exception 'Office Admin handles archiving for shared sites or sites managed by someone else.' using errcode = '42501';
      end if;
      if not site.is_active then return p_site_id; end if;
      update public.sites set is_active=false, updated_at=now() where id=p_site_id;
    else
      if not site.is_active then
        raise exception 'Office Admin must reactivate this site before editing.' using errcode = '55000';
      end if;
      if (site.name, site.location) = (site_name, site_location) then return p_site_id; end if;
      update public.sites set name=site_name, location=site_location, updated_at=now() where id=p_site_id;
    end if;
  end if;

  insert into public.admin_activity_log (organization_id, actor_id, actor_name, action, entity_type, entity_id)
  select org, actor, coalesce(p.display_name, 'Site Manager'),
    case p_action when 'create' then 'site_created' when 'update' then 'site_updated' else 'site_archived' end,
    'site', p_site_id::text
  from public.profiles p where p.id=actor;
  return p_site_id;
end
$$;

revoke all on function private.manage_assigned_site(text, uuid, text, text) from public, anon, authenticated;
grant execute on function private.manage_assigned_site(text, uuid, text, text) to authenticated;

create function public.manage_assigned_site(p_action text, p_site_id uuid, p_name text, p_location text)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select private.manage_assigned_site(p_action, p_site_id, p_name, p_location)
$$;
revoke all on function public.manage_assigned_site(text, uuid, text, text) from public, anon;
grant execute on function public.manage_assigned_site(text, uuid, text, text) to authenticated;
notify pgrst, 'reload schema';
