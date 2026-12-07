begin;
create extension if not exists pgtap with schema extensions;
select plan(43);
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

-- Reuse the exact boundary fixtures against the new contract.
select has_function('public', 'office_workspace_snapshot_v2', array['boolean']);
select has_function('public', 'workspace_pending_approvals_v1', array['text', 'boolean']);
select ok(not (select bool_or(prosecdef) from pg_proc where oid in (
  'public.office_workspace_snapshot_v2(boolean)'::regprocedure,
  'public.workspace_pending_approvals_v1(text,boolean)'::regprocedure
)), 'both reads use invoker rights');
select ok(not has_function_privilege('anon', 'public.office_workspace_snapshot_v2(boolean)', 'execute')
  and not has_function_privilege('anon', 'public.workspace_pending_approvals_v1(text,boolean)', 'execute'),
  'anonymous callers cannot execute either read');
select is((select count(*) from jsonb_object_keys(public.office_workspace_snapshot_v2()->'completeness')), 26::bigint,
  'every collection has a completeness indicator');
select is(public.office_workspace_snapshot_v2()->'completeness'->>'assets', 'truncated',
  'v2 reports assets above their cap');
select is(jsonb_array_length(public.office_workspace_snapshot_v2()->'collections'->'assets'), 1000,
  'the lookahead row is not returned');
select is(public.office_workspace_snapshot_v2()->'pendingApprovals'->'rows'->0->>'id',
  'e7400000-0000-4000-8000-000000000001', 'older pending approval appears ahead of completed history');
select is((public.office_workspace_snapshot_v2()->'pendingApprovals'->>'count')::integer, 1,
  '50 newer completed requests do not contribute to the pending count');
select is(public.office_workspace_snapshot_v2()->'completeness'->>'approval_requests', 'on-demand',
  'reviewer history is marked as on demand');
select is(public.office_workspace_snapshot_v2()->'collections'->'approval_requests', '[]'::jsonb,
  'reviewer snapshot does not send completed history');

reset role;
set local session_replication_role = replica;
delete from public.assets where registration_number in ('SNAP-CAP-999', 'SNAP-CAP-1000', 'SNAP-CAP-1001');
insert into public.organizations(id,name,slug,is_active) values
('e7700000-0000-4000-8000-000000000001','Other fixture tenant','other-fixture-tenant',true);
insert into auth.users(id,email) values ('e7000000-0000-4000-8000-000000000005','thosontula+tag@gmail.com');
insert into public.profiles(id,username,display_name,role,is_active,organization_id) values
('e7000000-0000-4000-8000-000000000005','snapshot.developer','Snapshot Developer','director',true,'00000000-0000-4000-8000-000000000001'),
('e7000000-0000-4000-8000-000000000003','snapshot.director','Snapshot Director','director',true,'00000000-0000-4000-8000-000000000001'),
('e7000000-0000-4000-8000-000000000004','snapshot.other','Snapshot Other','office',true,'e7700000-0000-4000-8000-000000000001');
insert into public.approval_requests(id,organization_id,request_type,status,requested_by,requested_by_name,created_at)
select ('e7500000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid,
       '00000000-0000-4000-8000-000000000001', 'asset_disposal', 'pending',
       'e7000000-0000-4000-8000-000000000001', 'Snapshot Office', timestamptz '2091-01-01T00:00:00.123456Z'
from generate_series(1, 21) i;
insert into public.approval_requests(id,organization_id,request_type,status,requested_by,requested_by_name,created_at) values
('e7600000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000001','vendor_invoice_approval','pending','e7000000-0000-4000-8000-000000000001','Snapshot Office','2092-01-01'),
('e7600000-0000-4000-8000-000000000002','e7700000-0000-4000-8000-000000000001','asset_disposal','pending','e7000000-0000-4000-8000-000000000004','Snapshot Other','2092-01-02');
set local session_replication_role = origin;
set local role authenticated;
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000001","role":"authenticated","exp":4102444800}';
select is(public.office_workspace_snapshot_v2()->'completeness'->>'assets', 'complete',
  'exactly 1,000 visible assets are complete');
select is((public.workspace_pending_approvals_v1()->>'count')::integer, 23, 'Office count includes its vendor request and excludes the other organization');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000003","role":"authenticated","exp":4102444800}';
select is((public.workspace_pending_approvals_v1(null, true)->>'count')::integer, 22,
  'ordinary Directors cannot expand their inbox to the Office view');
with changed as (
  update public.approval_requests set status = 'approved', reviewed_by = 'e7000000-0000-4000-8000-000000000003'
  where id = 'e7600000-0000-4000-8000-000000000002' returning id
) select is((select count(*) from changed), 0::bigint, 'Director cannot decide an approval in another organization');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000005","email":"thosontula+tag@gmail.com","role":"authenticated","exp":4102444800}';
select is((public.office_workspace_snapshot_v2(true)->'pendingApprovals'->>'count')::integer, 23,
  'authorized developer Director can retain the Office approval workflow');
select is((public.office_workspace_snapshot_v2()->'pendingApprovals'->>'count')::integer, 22,
  'the developer Director still receives the restricted Director inbox by default');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000003","role":"authenticated","exp":1}';
select is(public.workspace_pending_approvals_v1(), '{"count":0,"rows":[],"nextCursor":null}'::jsonb,
  'an expired session cannot read the queue');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000001","role":"authenticated","exp":4102444800}';
with changed as (
  update public.approval_requests set status = 'approved', reviewed_by = 'e7000000-0000-4000-8000-000000000001'
  where id = 'e7400000-0000-4000-8000-000000000001' returning id
) select is((select count(*) from changed), 0::bigint, 'Office cannot decide a pending request');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000003","role":"authenticated","exp":4102444800}';
select is((public.workspace_pending_approvals_v1()->>'count')::bigint,
  (select count(*) from public.approval_requests where status='pending' and request_type not in
    ('full_id_payroll_export','director_executive_report','vendor_invoice_approval')),
  'Director total agrees with the scoped pending predicate before paging');
with first_page as (select public.workspace_pending_approvals_v1() as page),
     pages as (select page as first, public.workspace_pending_approvals_v1(page->>'nextCursor') as second from first_page)
select ok(
  jsonb_array_length(first->'rows') = 20
  and jsonb_array_length(second->'rows') = 2
  and first->>'count' = second->>'count'
  and first->'rows'->19->>'id' = 'e7500000-0000-4000-8000-000000000002'
  and second->'rows'->0->>'id' = 'e7500000-0000-4000-8000-000000000001'
  and second->'rows'->1->>'id' = 'e7400000-0000-4000-8000-000000000001'
  and second->>'nextCursor' is null,
  'cursor crosses identical microsecond timestamps without omission or duplication'
) from pages;
update public.approval_requests set status = 'rejected', reviewed_by = 'e7000000-0000-4000-8000-000000000003'
where id = 'e7400000-0000-4000-8000-000000000001';
select is((public.workspace_pending_approvals_v1()->>'count')::integer, 21,
  'authorized rejection and subsequent refresh remove the approval from the count');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000004","role":"authenticated","exp":4102444800}';
select is((public.workspace_pending_approvals_v1()->>'count')::integer, 1, 'other organization sees only its own queue');
select is((select count(*) from public.approval_requests where status <> 'pending'
    and id = 'e7400000-0000-4000-8000-000000000001'),
  0::bigint, 'recent completed approval is invisible to another organization');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000003","role":"authenticated","exp":4102444800}';
select is((select count(*) from public.approval_requests where status <> 'pending'
    and id = 'e7400000-0000-4000-8000-000000000001'),
  1::bigint, 'Director sees the completed approval in the same organization');
set local "request.jwt.claims" = '{"sub":"e7000000-0000-4000-8000-000000000002","role":"authenticated","exp":4102444800}';
select is(public.workspace_pending_approvals_v1(null, true), '{"count":0,"rows":[],"nextCursor":null}'::jsonb,
  'Site cannot request either operations approval inbox');
select is((select count(*) from public.approval_requests where status <> 'pending'
    and id = 'e7400000-0000-4000-8000-000000000001'),
  0::bigint, 'Site cannot read the completed approval');
select ok(exists(select 1 from jsonb_array_elements(public.office_workspace_snapshot_v2()->'collections'->'assets') item
    where item->>'id' = 'e7200000-0000-4000-8000-000000000001') = exists(
    select 1 from public.assets where id = 'e7200000-0000-4000-8000-000000000001')
  and not exists(select 1 from jsonb_array_elements(public.office_workspace_snapshot_v2()->'collections'->'assets') item
    where item->>'id' = 'e7200000-0000-4000-8000-000000000002'),
  'v2 keeps the existing Site asset isolation');

select * from finish();
rollback;
