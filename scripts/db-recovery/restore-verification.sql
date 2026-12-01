-- Assertions for a backup taken before the snapshot backfill in the synthetic lab.
do $$
begin
  if (select count(*) from supabase_migrations.schema_migrations) <> 42
    or not exists (select from supabase_migrations.schema_migrations
                   where version = '20260627' and name = 'immutable_audit_events')
    or to_regprocedure('public.office_workspace_snapshot_v1()') is not null
    or not exists (select from public.organizations
                   where slug = 'senatla-recovery-fixture' and name = 'Recovery fixture') then
    raise exception 'Restored data, migration ledger or pre-backfill schema failed verification';
  end if;
end
$$;
