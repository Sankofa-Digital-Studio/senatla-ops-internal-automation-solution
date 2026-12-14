begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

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
select lives_ok($$select public.manage_assigned_site('archive','e4200000-0000-4000-8000-000000000001',null,null)$$,'manager can archive own sole-managed site');
select is((select is_active from public.sites where id='e4200000-0000-4000-8000-000000000001'),false,'archive preserves the inactive row');

select set_config('request.jwt.claims','{"sub":"e4100000-0000-4000-8000-000000000003","role":"authenticated","exp":4102444800}',true);
update public.sites set is_active=true where id='e4200000-0000-4000-8000-000000000001';
select is((select is_active from public.sites where id='e4200000-0000-4000-8000-000000000001'),true,'Office Admin can restore the site');
select is((select count(*) from public.admin_activity_log where entity_id='e4200000-0000-4000-8000-000000000001' and action in ('site_created','site_archived')),2::bigint,'writes are audited exactly once');
select * from finish();
rollback;
