begin;
create extension if not exists pgtap with schema extensions;
select plan(26);

set local session_replication_role = replica;
insert into auth.users (id, email) values
  ('8c000000-0000-4000-8000-000000000001', 'uat-fixture-director@senatlatrading.com'),
  ('8c000000-0000-4000-8000-000000000002', 'uat-fixture-office@senatlatrading.com'),
  ('8c000000-0000-4000-8000-000000000003', 'uat-fixture-unenrolled@senatlatrading.com');
insert into public.profiles (id, username, display_name, role, is_active, organization_id) values
  ('8c000000-0000-4000-8000-000000000001', 'uat-fixture-director', 'UAT Director Fixture', 'director', true, '00000000-0000-4000-8000-000000000001'),
  ('8c000000-0000-4000-8000-000000000002', 'uat-fixture-office', 'UAT Office Fixture', 'office', true, '00000000-0000-4000-8000-000000000001'),
  ('8c000000-0000-4000-8000-000000000003', 'uat-fixture-unenrolled', 'Unenrolled UAT Fixture', 'office', true, '00000000-0000-4000-8000-000000000001');
insert into private.uat_feedback_testers (profile_id, organization_id, app_role) values
  ('8c000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001', 'director'),
  ('8c000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'office');
set local session_replication_role = origin;

select ok(not has_table_privilege('anon', 'public.uat_feedback_reports', 'select'), 'anonymous users cannot read');
select ok(not has_function_privilege('anon', 'public.can_submit_uat_feedback()', 'execute'), 'anonymous users cannot query enrollment');
select ok(not has_function_privilege('anon', 'public.submit_uat_feedback(uuid,text,text,text,text,text,text,text,text)', 'execute'), 'anonymous users cannot submit');

set local role authenticated;
select set_config('request.jwt.claims','{"sub":"8c000000-0000-4000-8000-000000000001","email":"uat-fixture-director@senatlatrading.com","role":"authenticated","exp":4102444800}',true);
select ok(public.can_submit_uat_feedback(), 'enrolled director can submit');
select is(
  (select result from public.submit_uat_feedback('8c000000-0000-4000-8000-000000000011', 'director-status',
    'misleading_status', 'browser', 'Fixture device', 'The pending test item showed approved.', 'once', 'UAT-01', null)),
  'fail', 'a misleading status receives a failing outcome'
);
select is(
  (select count(*) from public.submit_uat_feedback('8c000000-0000-4000-8000-000000000011', 'director-status',
    'misleading_status', 'browser', 'Fixture device', 'The pending test item showed approved.', 'once', 'UAT-01', null)),
  1::bigint, 'retry returns the same receipt'
);
select is((select count(*) from public.uat_feedback_reports), 1::bigint, 'retry creates no duplicate');
select is((select submitted_by from public.uat_feedback_reports), auth.uid(), 'server derives report owner');
select throws_ok(
  $$select public.submit_uat_feedback('8c000000-0000-4000-8000-000000000011', 'director-status',
    'as_expected', 'browser', 'Fixture device', 'The pending test item showed pending.', 'once', 'UAT-01', null)$$,
  '23505', 'The submission reference is already in use.', 'cannot reuse a reference for different answers'
);
select throws_ok(
  $$select public.submit_uat_feedback('8c000000-0000-4000-8000-000000000012', 'office-test-record',
    'as_expected', 'browser', 'Fixture device', 'The test detail opened normally.', 'once', null, null)$$,
  '23514', null, 'cannot submit a test for a different role'
);

select set_config('request.jwt.claims','{"sub":"8c000000-0000-4000-8000-000000000002","email":"uat-fixture-office@senatlatrading.com","role":"authenticated","exp":4102444800}',true);
select ok(public.can_submit_uat_feedback(), 'enrolled Office Admin can submit');
select is((select count(*) from public.uat_feedback_reports), 0::bigint, 'one tester cannot read another tester report');
select is(
  (select result from public.submit_uat_feedback('8c000000-0000-4000-8000-000000000013', 'office-no-match',
    'unable_to_test', 'installed_web_app', 'Fixture device', 'The test records were not available.', 'not_attempted', null, null)),
  'blocked', 'an incomplete test is neither a pass nor a failure'
);

select set_config('request.jwt.claims','{"sub":"8c000000-0000-4000-8000-000000000003","email":"uat-fixture-unenrolled@senatlatrading.com","role":"authenticated","exp":4102444800}',true);
select ok(not public.can_submit_uat_feedback(), 'an unenrolled user with the same role is denied');
select set_config('request.jwt.claims','{"sub":"8c000000-0000-4000-8000-000000000002","email":"uat-fixture-office@senatlatrading.com","role":"authenticated","app_metadata":{"must_change_password":true},"exp":4102444800}',true);
select ok(not public.can_submit_uat_feedback(), 'password setup must complete before reports are available');

select ok(not has_table_privilege('authenticated', 'private.uat_feedback_testers', 'insert'), 'testers cannot self-enroll');
select ok(not has_table_privilege('authenticated', 'private.uat_feedback_testers', 'update'), 'testers cannot change enrollment');
select ok(not has_table_privilege('authenticated', 'private.uat_feedback_testers', 'delete'), 'testers cannot revoke enrollment');
select is((select count(*) from private.uat_feedback_testers), 1::bigint, 'testers see only their own allowlist row');

select set_config('request.jwt.claims','{"sub":"8c000000-0000-4000-8000-000000000002","email":"uat-fixture-office@example.com","role":"authenticated","exp":4102444800}',true);
select ok(not public.can_submit_uat_feedback(), 'an enrolled subject with a non-corporate session is denied');
select set_config('request.jwt.claims','{"sub":"8c000000-0000-4000-8000-000000000002","email":"uat-fixture-office@senatlatrading.com","role":"authenticated","exp":1}',true);
select ok(not public.can_submit_uat_feedback(), 'an expired tester session is denied');

reset role;
insert into public.organizations (id, name, slug, is_active)
values ('8c000000-0000-4000-8000-000000000020', 'UAT alternate fixture', 'uat-alternate-fixture', true);
update private.uat_feedback_testers set organization_id = '8c000000-0000-4000-8000-000000000020'
where profile_id = '8c000000-0000-4000-8000-000000000002';
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"8c000000-0000-4000-8000-000000000002","email":"uat-fixture-office@senatlatrading.com","role":"authenticated","exp":4102444800}',true);
select ok(not public.can_submit_uat_feedback(), 'an enrolled subject in the wrong organization is denied');

reset role;
update private.uat_feedback_testers set organization_id = '00000000-0000-4000-8000-000000000001', app_role = 'director'
where profile_id = '8c000000-0000-4000-8000-000000000002';
set local role authenticated;
select ok(not public.can_submit_uat_feedback(), 'an enrolled subject with a mismatched role is denied');

reset role;
delete from private.uat_feedback_testers where profile_id = '8c000000-0000-4000-8000-000000000002';
set local role authenticated;
select ok(not public.can_submit_uat_feedback(), 'revocation denies an existing tester session');
select is((select count(*) from public.uat_feedback_reports), 0::bigint, 'the revoked tester cannot read prior reports');
select throws_ok(
  $revoked$select public.submit_uat_feedback('8c000000-0000-4000-8000-000000000014', 'office-no-match',
    'as_expected', 'browser', 'Fixture device', 'The list was empty.', 'once', null, null)$revoked$,
  '42501', 'UAT feedback requires an active UAT account.', 'revocation blocks direct submission'
);

select * from finish();
rollback;
