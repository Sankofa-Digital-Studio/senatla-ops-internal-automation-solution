# Workspace snapshot row limits

Issue [#162](https://github.com/Sankofa-Digital-Studio/senatla-ops-internal-automation-solution/issues/162) reviews the workspace loader as of commit `7284426`. The same limits apply to the legacy reads and to `office_workspace_snapshot_v1`. The snapshot response gives the caller no indication that a collection was truncated. Returning the maximum row count is ambiguous because the exact number of visible rows could equal the cap.

## Collections and completeness requirements

| Collection | Current limit | Consumer and required contract |
|---|---:|---|
| `profiles` | 1,000 | Office users and assignment selectors need server-side search and lookup by identity. |
| `sites`, `organizations` | 1,000 each | Site and organization filters need scoped options and lookup by ID. Counts and reports need aggregates across the selected scope. |
| `employee_groups`, `financial_types` | 1,000 each | Workforce and payroll require scoped reference values with lookup for previously selected records. |
| `employees` | 1,000 | Workforce search and export need the full filtered scope. The screen can page rows and fetch totals separately. |
| `employee_onboarding_records`, `ppe_issue_records` | 1,000 each | Per-employee lookup or paged history. Readiness and outstanding PPE indicators need complete matching results. |
| `issues` | 1,000 | Office and Director risk registers need scoped search and complete status/SLA counts. |
| `issue_events` | 1,000 | Issue detail requires the complete per-issue history, paged in chronological order. The current global ascending sort can hide recent events. |
| `assets` | 1,000 | Asset search and counts must cover the full permitted scope. Card pagination currently slices the already limited client collection. |
| `asset_custody_events`, `asset_meter_readings` | 1,000 each | Per-asset history needs pages. Latest custody and current meter values need authoritative per-asset lookups. |
| `asset_compliance_records`, `asset_work_orders`, `asset_maintenance_plans` | 1,000 each | Readiness and workshop decisions need all applicable blockers and due records. Per-asset history can page results. |
| `asset_fuel_entries` | 1,000 | Per-asset entry history can page. Director period totals need server-side aggregation over the date window. |
| `admin_activity_log` | 50 | Recent activity is allowed a bounded preview. Audit investigation needs a separate paginated query. |
| `payroll_periods` | 1,000 | Period picker can page recent periods and fetch a selected period by key. |
| `payroll_exports`, `saved_admin_views` | 25 each | Recent-export history can page. Saved views need scoped listing and lookup so older saved filters remain selectable. |
| `approval_requests` | 50 | Office governance and Director decision queues need status-scoped pages and complete actionable totals. Recent completed requests currently take places from pending requests. |
| `vendor_accounts`, `vendor_invoice_records` | 1,000 each | Vendor and invoice screens need scoped search, paged history and complete open invoice counts and balances. |
| `integration_outbox`, `queued_sync_submissions` | 100 each | Recent delivery activity can page. Retry and monitoring require actionable rows and status aggregates across the whole queue. |

## Evidence and consequences

The snapshot contract now includes boundary fixtures with 1,001 visible assets and one pending approval followed by 50 completed approvals. It checks the production SQL function on a disposable CI database. The direct queries see the older approval and all 1,001 assets. The capped response omits the older approval and the final asset, which downstream client filtering cannot recover. The fixture models search, totals and action availability. It does not establish that a current hosted user has crossed either limit.

The existing [snapshot benchmark](workspace-snapshot-loading.md) measures 26 versus one request on small fixtures. The issue #161 baseline reports body bytes rising from 4,634 to 5,432 for Office/Director and from 3,347 to 4,083 for Site. Hosted timing and feature parity remain gated by #160 and #161. There is no measured basis yet for a hosted timing threshold or a claim that query work declined.

`OfficeAdminService` remains the largest shared coordination point at 2,727 lines. It owns workspace hydration, local recovery, Office approvals, asset/workshop records and several write paths. The Director decision queue consumes that service's approvals signal and filters the already-capped list. The Office Admin page uses the same snapshot through smaller feature components. An approval-specific query addresses the coupling that loses actionable records while retaining the snapshot and its current recovery semantics.

## Implementation order

| Rank | Slice | Value, effort, regression risk |
|---|---|---|
| 1 | Actionable approvals page and authoritative count | High decision impact, medium effort. Keep mutation endpoints and role rules. |
| 2 | Asset search plus authoritative per-asset safety blockers | High operational impact, higher effort. Verify site isolation and workshop/dispatch transitions before moving controls. |
| 3 | Issue and vendor history by entity, then status and financial aggregates | High reporting impact, medium to high effort. Preserve historical records and export semantics. |
| 4 | Remaining scoped reference lists, history and diagnostics | Lower initial impact. Choose query ordering and indexes using measured access patterns. |

### First implementation slice

Add an authenticated, invoker-rights query returning pending approvals, a full count using the same filters, and an opaque next cursor. Apply the existing role, organization and Director request-type predicates before counting or paging. Order by `created_at DESC, id DESC` and use the same columns for the cursor. Recent completed history remains separate. Keep the existing action handlers and atomically refresh the page and count on successful decisions. Keep data scoped through existing RLS.

Expose loading, failed/stale, empty and partial-page states. A partial page may display the authoritative count. A stale page must preserve the visible rows and allow a retry, with the count explicitly labelled as stale. Clear incompatible cached results on an access-scope change.

Acceptance includes the older-pending fixture, matching Office and Director action rules, identical-timestamp pagination without duplication, cross-organization isolation, exact count agreement, empty state, retry with prior data retained, and refresh after a successful decision. Compare end-to-end action readiness time, request count and bytes across repeated alternating runs during #161. Preserve the known snapshot as a compatibility path for older environments, with an explicit warning that its count is limited. A frontend rollback restores the old behavior and the add-only read endpoint can remain deployed.

Raising global caps delays the error while increasing data transfer. Loading all rows in client-side pages delays initial hydration and gives no consistent cross-table view. Splitting the main service by size leaves the data loss unchanged. The first slice addresses a proven failure with one scoped read contract.
