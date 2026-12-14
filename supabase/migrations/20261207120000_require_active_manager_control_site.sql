begin;

-- Archiving suspends operational writes while preserving assignments and reads.
create or replace function private.can_write_manager_control(target_site_id uuid, target_organization_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    target_organization_id = private.current_organization_id()
    and private.current_app_role() = 'site'
    and private.has_site_access(target_site_id, target_organization_id)
    and exists (
      select 1
      from public.sites site
      where site.id = target_site_id
        and site.organization_id = target_organization_id
        and site.is_active is true
    ), false
  )
$$;

-- Check the destination as well as the existing row on a shift update.
-- Office Admin and Director retain their existing review path.
alter policy manager_shift_update on public.manager_shift_snapshots
with check (
  private.can_read_manager_control(site_id, organization_id)
  and (
    private.can_write_manager_control(site_id, organization_id)
    or public.can_read_admin_workspace()
  )
);

commit;
