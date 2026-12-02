-- Keep v1 available for older clients and the hosted baseline in #160–161.
create index if not exists approval_requests_pending_cursor_idx
  on public.approval_requests (organization_id, created_at desc, id desc)
  where status = 'pending';

-- The caller passes the previous nextCursor back unchanged. Its timestamp retains
-- database precision, and the cursor never supplies the role or organization.
create function public.workspace_pending_approvals_v1(p_cursor text default null, p_office_view boolean default false)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  with scope as (
    select private.current_organization_id() as organization_id, private.current_app_role() as role
  ), pending as not materialized (
    select a.id, a.organization_id, a.request_type, a.status, a.requested_by, a.requested_by_name,
           a.reviewed_by, a.reviewed_by_name, a.payload, a.notes, a.created_at, a.reviewed_at
    from public.approval_requests a cross join scope s
    where a.organization_id = s.organization_id
      and s.role in ('office', 'director')
      and a.status = 'pending'
      and (s.role <> 'director'
        or (p_office_view and public.is_developer_director())
        or a.request_type not in ('full_id_payroll_export', 'director_executive_report', 'vendor_invoice_approval'))
  ), page as (
    select *
    from pending
    where p_cursor is null
      or (created_at, id) < (
        (p_cursor::jsonb ->> 'createdAt')::timestamptz,
        (p_cursor::jsonb ->> 'id')::uuid
      )
    order by created_at desc, id desc
    limit 21
  )
  select jsonb_build_object(
    'rows', (select coalesce(jsonb_agg(to_jsonb(a) order by created_at desc, id desc), '[]'::jsonb)
             from (select * from page order by created_at desc, id desc limit 20) a),
    'count', (select count(*) from pending),
    'nextCursor', case when (select count(*) from page) > 20 then
      (select jsonb_build_object('createdAt', created_at, 'id', id)::text
       from page order by created_at desc, id desc offset 19 limit 1)
    end
  );
$function$;

revoke all on function public.workspace_pending_approvals_v1(text, boolean) from public, anon;
grant execute on function public.workspace_pending_approvals_v1(text, boolean) to authenticated;

-- Each collection reads at most cap + 1 visible rows. The extra row proves
-- truncation without a separate count or increasing the returned payload cap.
create function public.office_workspace_snapshot_v2(p_office_view boolean default false)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  with collections(name, rows, row_cap) as (
    values
      ('profiles', (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc, id asc), '[]'::jsonb)
        from (select id, username, display_name, role, is_active, created_at
        from public.profiles
        order by created_at desc, id asc
        limit 1001) r), 1000),
      ('sites', (select coalesce(jsonb_agg(to_jsonb(r) order by name asc, id asc), '[]'::jsonb)
        from (select id, organization_id, name, location, manager_profile_id, team_name, job_number, estimated_duration, compliance_checklist, is_active
        from public.sites
        order by name asc, id asc
        limit 1001) r), 1000),
      ('employee_groups', (select coalesce(jsonb_agg(to_jsonb(r) order by name asc, id asc), '[]'::jsonb)
        from (select id, name, is_active
        from public.employee_groups
        order by name asc, id asc
        limit 1001) r), 1000),
      ('employees', (select coalesce(jsonb_agg(to_jsonb(r) order by surname asc, id asc), '[]'::jsonb)
        from (select id, organization_id, first_name, surname, id_number, company_number, role, designation, site_id, group_id, employment_status, start_date, basic_rate, pay_rate_unit, safety_qualifications, additional_fields, salary_advances, financials, logs, adjustments, tax_ref_number
        from public.employees
        order by surname asc, id asc
        limit 1001) r), 1000),
      ('employee_onboarding_records', (select coalesce(jsonb_agg(to_jsonb(r) order by updated_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, employee_id, criminal_check_status, fingerprint_check_status, medical_status, red_ticket_number, red_ticket_issued_at, red_ticket_expires_at, notes, updated_at
        from public.employee_onboarding_records
        order by updated_at desc, id asc
        limit 1001) r), 1000),
      ('ppe_issue_records', (select coalesce(jsonb_agg(to_jsonb(r) order by requested_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, employee_id, item_type, brand, size, unit_cost, order_date, collection_date, status, requested_at, office_confirmed_at, office_confirmed_by, employee_confirmed_at, employee_confirmed_by
        from public.ppe_issue_records
        order by requested_at desc, id asc
        limit 1001) r), 1000),
      ('financial_types', (select coalesce(jsonb_agg(to_jsonb(r) order by name asc, id asc), '[]'::jsonb)
        from (select id, name, category, is_active, is_system
        from public.financial_types
        order by name asc, id asc
        limit 1001) r), 1000),
      ('issues', (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, site_id, reported_by, category, description, status, severity, owner_profile_id, due_at, audit_trail, version, created_at
        from public.issues
        order by created_at desc, id asc
        limit 1001) r), 1000),
      ('assets', (select coalesce(jsonb_agg(to_jsonb(r) order by license_expiry asc, id asc), '[]'::jsonb)
        from (select id, organization_id, registration_number, serial_number, vin, make, model, type, license_expiry, status, assigned_site_id, notes, custodian_name, asset_class, lifecycle_state, retired_at
        from public.assets
        order by license_expiry asc, id asc
        limit 1001) r), 1000),
      ('admin_activity_log', (select coalesce(jsonb_agg(to_jsonb(r) order by occurred_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, action, entity_type, entity_id, actor_id, actor_name, details, occurred_at
        from public.admin_activity_log
        order by occurred_at desc, id asc
        limit 51) r), 50),
      ('payroll_periods', (select coalesce(jsonb_agg(to_jsonb(r) order by year desc, month desc, id asc), '[]'::jsonb)
        from (select id, organization_id, period_key, month, year, status, locked_at, locked_by
        from public.payroll_periods
        order by year desc, month desc, id asc
        limit 1001) r), 1000),
      ('payroll_exports', (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, period_key, include_full_ids, requested_by, file_name, created_at
        from public.payroll_exports
        order by created_at desc, id asc
        limit 26) r), 25),
      ('approval_requests', (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, request_type, status, requested_by, requested_by_name, reviewed_by, reviewed_by_name, payload, notes, created_at, reviewed_at
        from public.approval_requests
        where not public.can_read_admin_workspace()
        order by created_at desc, id asc
        limit 51) r), 50),
      ('saved_admin_views', (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, name, filters, created_by, created_at
        from public.saved_admin_views
        order by created_at desc, id asc
        limit 26) r), 25),
      ('organizations', (select coalesce(jsonb_agg(to_jsonb(r) order by name asc, id asc), '[]'::jsonb)
        from (select id, name, slug, is_active, created_at
        from public.organizations
        order by name asc, id asc
        limit 1001) r), 1000),
      ('asset_custody_events', (select coalesce(jsonb_agg(to_jsonb(r) order by occurred_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, asset_id, from_site_id, to_site_id, from_custodian, to_custodian, accepted_by, notes, occurred_at
        from public.asset_custody_events
        order by occurred_at desc, id asc
        limit 1001) r), 1000),
      ('asset_compliance_records', (select coalesce(jsonb_agg(to_jsonb(r) order by expires_at asc, id asc), '[]'::jsonb)
        from (select id, organization_id, asset_id, compliance_type, reference_number, issued_at, expires_at, status, document_path, notes
        from public.asset_compliance_records
        order by expires_at asc, id asc
        limit 1001) r), 1000),
      ('asset_meter_readings', (select coalesce(jsonb_agg(to_jsonb(r) order by recorded_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, asset_id, meter_type, reading, recorded_at, recorded_by, source
        from public.asset_meter_readings
        order by recorded_at desc, id asc
        limit 1001) r), 1000),
      ('asset_work_orders', (select coalesce(jsonb_agg(to_jsonb(r) order by due_at asc, id asc), '[]'::jsonb)
        from (select id, organization_id, asset_id, title, description, status, priority, due_at, completed_at, cost
        from public.asset_work_orders
        order by due_at asc, id asc
        limit 1001) r), 1000),
      ('asset_maintenance_plans', (select coalesce(jsonb_agg(to_jsonb(r) order by name asc, id asc), '[]'::jsonb)
        from (select id, organization_id, asset_id, name, interval_days, interval_meter, meter_type, next_due_at, next_due_meter, is_active
        from public.asset_maintenance_plans
        order by name asc, id asc
        limit 1001) r), 1000),
      ('asset_fuel_entries', (select coalesce(jsonb_agg(to_jsonb(r) order by fuel_date desc, id asc), '[]'::jsonb)
        from (select id, organization_id, asset_id, fuel_date, litres, unit_cost, total_cost, odometer_km, engine_hours, supplier, reference_number, recorded_by, created_at
        from public.asset_fuel_entries
        order by fuel_date desc, id asc
        limit 1001) r), 1000),
      ('vendor_accounts', (select coalesce(jsonb_agg(to_jsonb(r) order by name asc, id asc), '[]'::jsonb)
        from (select id, organization_id, name, description, tax_number, is_active, total_owing_amount, created_at, updated_at
        from public.vendor_accounts
        order by name asc, id asc
        limit 1001) r), 1000),
      ('vendor_invoice_records', (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, vendor_id, invoice_date, order_number, invoice_number, supplier_order_number, internal_order_number, items_purchased, total, responsible_person, status, requested_by, requested_by_name, director_reviewed_by, director_reviewed_at, created_at, updated_at
        from public.vendor_invoice_records
        order by created_at desc, id asc
        limit 1001) r), 1000),
      ('integration_outbox', (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, event_type, aggregate_type, aggregate_id, payload, status, idempotency_key, attempts, last_error, created_at, processed_at
        from public.integration_outbox
        order by created_at desc, id asc
        limit 101) r), 100),
      ('queued_sync_submissions', (select coalesce(jsonb_agg(to_jsonb(r) order by created_at desc, id asc), '[]'::jsonb)
        from (select id, organization_id, submitted_by, site_id, work_date, status, outcome, attempts, idempotency_key, last_error, diagnostic_context, created_at, processed_at
        from public.queued_sync_submissions
        order by created_at desc, id asc
        limit 101) r), 100),
      ('issue_events', (select coalesce(jsonb_agg(to_jsonb(r) order by occurred_at asc, id asc), '[]'::jsonb)
        from (select id, issue_id, event_type, from_status, to_status, reason, actor_id, actor_name, owner_profile_id, due_at, occurred_at
        from public.issue_events
        order by occurred_at asc, id asc
        limit 1001) r), 1000)
  )
  select jsonb_build_object(
    'collections', jsonb_object_agg(name, jsonb_path_query_array(rows, '$[0 to $last]', jsonb_build_object('last', row_cap - 1))),
    'completeness', jsonb_object_agg(name, case
      when name = 'approval_requests' and public.can_read_admin_workspace() then 'on-demand'
      when jsonb_array_length(rows) > row_cap then 'truncated'
      else 'complete'
    end),
    'pendingApprovals', case when public.can_read_admin_workspace() then public.workspace_pending_approvals_v1(null, p_office_view) end
  )
  from collections;
$function$;

revoke all on function public.office_workspace_snapshot_v2(boolean) from public, anon;
grant execute on function public.office_workspace_snapshot_v2(boolean) to authenticated;
notify pgrst, 'reload schema';
