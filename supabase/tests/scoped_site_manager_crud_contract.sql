begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

set local session_replication_role = replica;
insert into public.organizations (id,name,slug,is_active)
values ('e4000000-0000-4000-8000-000000000001','Scoped Site Other Org','scoped-site-other',true);
insert into auth.users (id,email) values
 ('e4100000-0000-4000-8000-000000000001','site-crud-manager@senatlatrading.com'),
 ('e4100000-0000-4000-8000-000000000002','site-crud-peer@senatlatrading.com'),
 ('e4100000-0000-4000-8000-000000000003','site-crud-office@senatlatrading.com');
insert into public.profiles (id,username,display_name,role,is_active,organization_id) values
 ('e4100000-0000-4000-8000-000000000001','site-crud-manager','Site CRUD Manager','site',true,'00000000-0000-4000-8000-000000000001'),
 ('e4100000-0000-4000-8000-000000000002','site-crud-peer','Site CRUD Peer','site',true,'00000000-0000-4000-8000-000000000001'),
 ('e4100000-0000-4000-8000-000000000003','site-crud-office','Site CRUD Office','office',true,'00000000-0000-4000-8000-000000000001');
insert into public.sites (id,organization_id,name,location,manager_profile_id) values
 ('e4200000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001','Assigned shared site','Test location','e4100000-0000-4000-8000-000000000001'),
 ('e4200000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000001','Unassigned site','Test location','e4100000-0000-4000-8000-000000000002'),
 ('e4200000-0000-4000-8000-000000000004','e4000000-0000-4000-8000-000000000001','Other org site','Test location',null);
insert into public.profile_site_access (profile_id,site_id,organization_id) values
 ('e4100000-0000-4000-8000-000000000001','e4200000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001'),
 ('e4100000-0000-4000-8000-000000000002','e4200000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001');
set local session_replication_role = origin;

select ok(not has_function_privilege('anon','public.manage_assigned_site(text,uuid,text,text)','execute'),'anonymous cannot manage sites');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"e4100000-0000-4000-8000-000000000001","role":"authenticated","exp":4102444800}',true);
select lives_ok($$select public.manage_assigned_site('create','e4200000-0000-4000-8000-000000000001','New site','Test location')$$,'manager creates a site');
select is((select count(*) from public.profile_site_access where site_id='e4200000-0000-4000-8000-000000000001'),1::bigint,'created site is assigned atomically');
select lives_ok($$select public.manage_assigned_site('create','e4200000-0000-4000-8000-000000000001','New site','Test location')$$,'same create retry succeeds');
select is((select count(*) from public.sites where id='e4200000-0000-4000-8000-000000000001'),1::bigint,'retry creates one site');
select lives_ok($$select public.manage_assigned_site('update','e4200000-0000-4000-8000-000000000002','Assigned shared site','New location')$$,'assigned manager can edit site basics');
select throws_ok($$select public.manage_assigned_site('update','e4200000-0000-4000-8000-000000000003','Blocked','Test location')$$,'42501',null,'cannot edit an unassigned site');
select throws_ok($$select public.manage_assigned_site('update','e4200000-0000-4000-8000-000000000004','Blocked','Test location')$$,'42501',null,'cannot edit another organization');
select throws_ok($$select public.manage_assigned_site('archive','e4200000-0000-4000-8000-000000000002',null,null)$$,'42501',null,'cannot archive shared site');
select lives_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000001', 0,
    'e4200000-0000-4000-8000-000000000001', '2026-12-04',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, 'manager saves shift and readiness before archive');
insert into public.manager_shift_snapshots (id, site_id, work_date) values
  ('e4400000-0000-4000-8000-000000000001', 'e4200000-0000-4000-8000-000000000001', '2026-12-05'),
  ('e4400000-0000-4000-8000-000000000002', 'e4200000-0000-4000-8000-000000000002', '2026-12-05');
select lives_ok($$select public.set_manager_shift_status_v1('e4400000-0000-4000-8000-000000000002', 'submitted')$$,
  'manager submits a handover at the active shared site');
select lives_ok($$select public.manage_assigned_site('archive','e4200000-0000-4000-8000-000000000001',null,null)$$$,'manager can archive own sole-managed site');
select is((select is_active from public.sites where id='e4200000-0000-4000-8000-000000000001'),false,'archive preserves the inactive row');

-- Keep the same authenticated role and JWT across the sole-site archive.
select is((select count(*) from public.profile_site_access where site_id = 'e4200000-0000-4000-8000-000000000001'),
  1::bigint, 'archive retains the manager assignment');
select throws_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000001', 0,
    'e4200000-0000-4000-8000-000000000001', '2026-12-04',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, '42501', 'You cannot save manager control records for this site',
  'the existing session cannot replay a pre-archive save');
select throws_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000002', 0,
    'e4200000-0000-4000-8000-000000000001', '2026-12-06',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, '42501', 'You cannot save manager control records for this site',
  'the existing session cannot save a new shift and readiness');
select throws_ok($$select public.set_manager_shift_status_v1('e4400000-0000-4000-8000-000000000001', 'submitted')$$,
  '42501', 'Only the Site Manager can submit this handover', 'the existing session cannot submit a draft');
select throws_ok($$
  insert into public.manager_shift_snapshots (site_id, work_date)
  values ('e4200000-0000-4000-8000-000000000001', '2026-12-06')
$$, '42501', null, 'direct shift insert is denied');
select throws_ok($$
  insert into public.manager_workstation_readiness (site_id, work_date)
  values ('e4200000-0000-4000-8000-000000000001', '2026-12-06')
$$, '42501', null, 'readiness insert is denied by RLS');
with changed as (
  update public.manager_shift_snapshots set shift_objective = 'Must not persist'
  where id = 'e4400000-0000-4000-8000-000000000001' returning id
)
select is((select count(*) from changed), 0::bigint, 'archived draft is excluded by update RLS');
with changed as (
  update public.manager_workstation_readiness set machine_ready = false
  where site_id = 'e4200000-0000-4000-8000-000000000001' and work_date = '2026-12-04'
  returning id
)
select is((select count(*) from changed), 0::bigint, 'archived readiness is excluded by update RLS');
select is((select status from public.manager_shift_snapshots where id = 'e4400000-0000-4000-8000-000000000001'),
  'draft', 'the historical draft stays readable and unsubmitted');
select is((select machine_ready from public.manager_workstation_readiness
  where site_id = 'e4200000-0000-4000-8000-000000000001' and work_date = '2026-12-04'),
  true, 'the historical readiness row stays readable and unchanged');
select throws_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000001', 0,
    'e4200000-0000-4000-8000-000000000003', '2026-12-04',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, '42501', 'You cannot save manager control records for this site',
  'an active unassigned site remains outside write scope');
select throws_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000001', 0,
    'e4200000-0000-4000-8000-000000000004', '2026-12-04',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, '42501', 'You cannot save manager control records for this site',
  'an active site in another organization remains outside write scope');

select set_config('request.jwt.claims','{"sub":"e4100000-0000-4000-8000-000000000002","role":"authenticated","exp":4102444800}',true);
select lives_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000001', 0,
    'e4200000-0000-4000-8000-000000000002', '2026-12-04',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, 'the peer manager can save at the active shared site');

select set_config('request.jwt.claims','{"sub":"e4100000-0000-4000-8000-000000000003","role":"authenticated","exp":4102444800}',true);
update public.sites set is_active = false where id = 'e4200000-0000-4000-8000-000000000002';
select is((select is_active from public.sites where id = 'e4200000-0000-4000-8000-000000000002'),
  false, 'Office Admin can archive the shared site');
select lives_ok($$select public.set_manager_shift_status_v1('e4400000-0000-4000-8000-000000000002', 'accepted')$$,
  'Office Admin can still accept a previously submitted handover at an archived site');
select is((select status from public.manager_shift_snapshots where id = 'e4400000-0000-4000-8000-000000000002'),
  'accepted', 'the archived handover is accepted');
update public.sites set is_active=true where id='e4200000-0000-4000-8000-000000000001';
select is((select is_active from public.sites where id='e4200000-0000-4000-8000-000000000001'),true,'Office Admin can restore the site');
select is((select count(*) from public.admin_activity_log where entity_id='e4200000-0000-4000-8000-000000000001' and action in ('site_created','site_archived')),2::bigint,'writes are audited exactly once');

select set_config('request.jwt.claims','{"sub":"e4100000-0000-4000-8000-000000000001","role":"authenticated","exp":4102444800}',true);
select throws_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000001', 0,
    'e4200000-0000-4000-8000-000000000002', '2026-12-04',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, '42501', 'You cannot save manager control records for this site',
  'the assigned primary manager cannot write at the archived shared site');
select lives_ok($$select public.set_manager_shift_status_v1('e4400000-0000-4000-8000-000000000001', 'submitted')$$,
  'reactivation lets the original manager submit the preserved draft');
with changed as (
  update public.manager_workstation_readiness set machine_ready = false
  where site_id = 'e4200000-0000-4000-8000-000000000001' and work_date = '2026-12-04'
  returning id
)
select is((select count(*) from changed), 1::bigint, 'reactivation restores readiness editing for the original manager');

select set_config('request.jwt.claims','{"sub":"e4100000-0000-4000-8000-000000000002","role":"authenticated","exp":4102444800}',true);
select throws_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000001', 0,
    'e4200000-0000-4000-8000-000000000002', '2026-12-04',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, '42501', 'You cannot save manager control records for this site',
  'the assigned peer cannot replay a save at the archived shared site');
select throws_ok($save$
  select public.save_manager_control_state_v1(
    'e4300000-0000-4000-8000-000000000001', 0,
    'e4200000-0000-4000-8000-000000000001', '2026-12-04',
    '{"shiftObjective":"Archive contract","workstationReadiness":{"machine":true}}'::jsonb
  )
$save$, '42501', 'You cannot save manager control records for this site',
  'reactivating the sole site does not grant access to an unassigned peer');

select * from finish();
rollback;
