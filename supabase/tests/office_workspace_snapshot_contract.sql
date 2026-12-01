begin;
create extension if not exists pgtap with schema extensions;
select plan(15);
select has_function('public', 'office_workspace_snapshot_v1', array[]::text[]);
select is((select prosecdef from pg_proc where oid='public.office_workspace_snapshot_v1()'::regprocedure), false, 'snapshot uses invoker rights');
select ok(not has_function_privilege('anon', 'public.office_workspace_snapshot_v1()', 'execute'), 'anonymous callers cannot execute');
select ok(has_function_privilege('authenticated', 'public.office_workspace_snapshot_v1()', 'execute'), 'authenticated callers can execute');

set local session_replication_role = replica;
insert into public.profiles(id,username,display_name,role,is_active,organization_id) values
('e7000000-0000-4000-8000-000000000001','snapshot.office','Snapshot Office','office',true,'00000000-0000-4000-8000-000000000001'),
('e7000000-0000-4000-8000-000000000002','snapshot.site','Snapshot Site','site',true,'00000000-0000-4000-8000-000000000001');
insert into public.sites(id,name,location,manager_profile_id,is_active,organization_id) values
('e7100000-0000-4000-8000-000000000001','Snapshot Allowed','Yard','e7000000-0000-4000-8000-000000000002',true,'00000000-0000-4000-8000-000000000001'),
('e7100000-0000-4000-8000-000000000002','Snapshot Forbidden','Other',null,true,'00000000-0000-4000-8000-000000000001');
insert into public.profile_site_access(profile_id,site_id,organization_id) values
('e7000000-0000-4000-8000-000000000002','e7100000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001');
insert into public.assets(id,registration_number,make,model,type,license_expiry,status,assigned_site_id,organization_id) values
('e7200000-0000-4000-8000-000000000001','SNAP-ALLOW','Test','Asset','Light Vehicle',current_date,'Active','e7100000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001'),
('e7200000-0000-4000-8000-000000000002','SNAP-DENY','Test','Asset','Light Vehicle',current_date,'Active','e7100000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001');
set local session_replication_role = origin;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000001","role":"authenticated","exp":4102444800}';
select lives_ok('select public.office_workspace_snapshot_v1()', 'office snapshot reads all collections');
select is((select count(*) from jsonb_object_keys(public.office_workspace_snapshot_v1())),26::bigint,'all 26 datasets are present');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000002","role":"authenticated","exp":4102444800}';
select ok(exists(select 1 from jsonb_array_elements(public.office_workspace_snapshot_v1()->'assets') item where item->>'id'='e7200000-0000-4000-8000-000000000001'), 'site snapshot includes allowed asset');
select ok(not exists(select 1 from jsonb_array_elements(public.office_workspace_snapshot_v1()->'assets') item where item->>'id'='e7200000-0000-4000-8000-000000000002'), 'site snapshot excludes forbidden asset');
select is(
  (select array_agg(item->>'id' order by item->>'id') from jsonb_array_elements(public.office_workspace_snapshot_v1()->'assets') item),
  (select array_agg(id::text order by id::text) from public.assets),
  'snapshot asset visibility matches direct invoker reads'
);
-- Exercise the real v1 projections beyond both the REST and approval limits.
reset role;
set local session_replication_role = replica;
insert into public.assets(id,registration_number,make,model,type,license_expiry,status,assigned_site_id,organization_id)
select ('e7300000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
       'SNAP-CAP-' || i, 'Test', 'Asset', 'Light Vehicle', date '2000-01-01' + i, 'Active',
       'e7100000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001'
from generate_series(1, 1001) i;

insert into public.approval_requests(id,organization_id,request_type,status,requested_by,requested_by_name,created_at)
select ('e7400000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
       '00000000-0000-4000-8000-000000000001', 'asset_disposal',
       case when i = 1 then 'pending' else 'approved' end,
       'e7000000-0000-4000-8000-000000000001', 'Snapshot Office',
       timestamptz '2090-01-01T00:00:00Z' + i * interval '1 second'
from generate_series(1, 51) i;
set local session_replication_role = origin;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000001","role":"authenticated","exp":4102444800}';

select is((select count(*) from public.assets where registration_number like 'SNAP-CAP-%'), 1001::bigint,
          'office can read all 1,001 synthetic assets directly');
select is(jsonb_array_length(public.office_workspace_snapshot_v1()->'assets'), 1000,
          'v1 asset snapshot stops at the inherited cap');
select ok(not exists(select 1 from jsonb_array_elements(public.office_workspace_snapshot_v1()->'assets') item
                     where item->>'registration_number' = 'SNAP-CAP-1001'),
          'the asset beyond the cap is missing from client-side search');
select is((select status from public.approval_requests where id = 'e7400000-0000-4000-8000-000000000001'),
          'pending', 'office can still read the older pending approval directly');
select is(jsonb_array_length(public.office_workspace_snapshot_v1()->'approval_requests'), 50,
          'v1 approval snapshot stops at the inherited cap');
select ok(not exists(select 1 from jsonb_array_elements(public.office_workspace_snapshot_v1()->'approval_requests') item
                     where item->>'id' = 'e7400000-0000-4000-8000-000000000001'),
          'more recent completed approvals can displace an actionable approval');

select * from finish();
rollback;
