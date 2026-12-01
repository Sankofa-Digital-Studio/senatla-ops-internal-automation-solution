begin read only;

select current_database(), current_setting('server_version');

select version, name
from supabase_migrations.schema_migrations
order by version;

select md5(btrim(replace(statements[1], chr(13), ''), E' \n\t')) as normalized_audit_sql_md5
from supabase_migrations.schema_migrations
where version = '20260627';

select tgrelid::regclass as relation, tgname, tgenabled
from pg_trigger
where not tgisinternal
  and tgrelid in ('public.admin_audit_events'::regclass, 'public.attendance_audit_events'::regclass)
order by tgrelid::regclass::text, tgname;

select p.oid::regprocedure as signature, p.prosecdef as security_definer, p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anonymous_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and p.proname = 'office_workspace_snapshot_v1';

commit;
