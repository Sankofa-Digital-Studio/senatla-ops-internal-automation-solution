import { Router } from '@angular/router';
import {
  APPROVAL_HISTORY_LIMIT, DIRECTOR_SEPARATE_APPROVAL_TYPES, OFFICE_WORKSPACE_QUERIES,
  PendingApprovalPage, WorkspaceCompleteness, loadOfficeWorkspace, loadPendingApprovalPage,
} from '../workspace/office-workspace-loader';
import { evaluateAssetReadiness } from '../readiness/readiness-policy';
import { VendorWorkspace, VendorAccountInput, VendorInvoiceInput, VendorAccountRow, VendorInvoiceRow, mapVendorAccount, mapVendorInvoice, vendorAccountPayload, vendorInvoicePayload } from '../vendors/vendor-workspace';
import { decodeEmployeeRates, encodeEmployeeRates } from '../models/employee-rate-metadata';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { RUNTIME_CONFIG, RuntimeConfig } from '../config/runtime-config';
import {
  AdminActivityEvent,
  AdminAnomaly,
  AssetImportPreview,
  AssetComplianceRecord,
  AssetCustodyEvent,
  AssetMaintenancePlan,
  AssetMeterReading,
  AssetWorkOrder,
  AssetFuelEntry,
  AppRole,
  ApprovalRequest,
  AttendanceQueueSubmission,
  ApprovalRequestType,
  ApprovalStatus,
  Employee,
  EmployeeOnboardingRecord,
  EmploymentStatus,
  FinancialType,
  Group,
  Issue,
  IssueEvent,
  IssueEventType,
  IssueSeverity,
  IntegrationOutboxEvent,
  ManagedUserProfile,
  Organization,
  PayrollExportRecord,
  PayrollPeriod,
  PayrollPeriodStatus,
  PpeIssueRecord,
  SENATLA_TRADING_ORGANIZATION_ID,
  SavedAdminView,
  Site,
  VendorInvoiceRecord,
  VehicleAsset,
  ExecutiveOperationalReport,
  DesignationRateConfig,
} from '../models/app.models';

export const DEFAULT_DESIGNATION_RATES: DesignationRateConfig[] = [
  { role: 'Supervisor', baselineHourlyRate: 350, standardDailyHours: 8, description: 'Direct shift and safety supervision' },
  { role: 'Team Leader', baselineHourlyRate: 280, standardDailyHours: 8, description: 'Frontline crew leadership & task coordination' },
  { role: 'Boilermaker', baselineHourlyRate: 320, standardDailyHours: 8, description: 'Heavy structural fabrication & coded welding' },
  { role: 'General Worker', baselineHourlyRate: 180, standardDailyHours: 8, description: 'Civil support & manual underground tasks' },
  { role: 'Foreman', baselineHourlyRate: 380, standardDailyHours: 8, description: 'Workshop & shaft foreman oversight' },
  { role: 'Operator', baselineHourlyRate: 260, standardDailyHours: 8, description: 'Yellow metal & heavy machinery operation' },
  { role: 'Safety Rep', baselineHourlyRate: 240, standardDailyHours: 8, description: 'SHE inspections & compliance audits' },
  { role: 'Driver', baselineHourlyRate: 200, standardDailyHours: 8, description: 'Fleet haulage & material transport' },
];
import { OfficeAdminWorkspace, UserInviteInput } from '../models/office-admin.models';
import { CLIENT_INITIAL_ASSETS } from '../data/client-initial-assets';
import { AssignmentDecision, AssignmentReview, planAssetSiteTransfer, planEmployeeSiteAssignment } from '../assignment/assignment-planning';
import { AuthService } from './auth.service';
import { injectSupabaseClient } from '../gateways/supabase.client';

type SiteRow = {
  id: string;
  organization_id: string | null;
  name: string;
  location: string;
  manager_profile_id: string | null;
  team_name: string | null;
  job_number: string | null;
  estimated_duration: string | null;
  compliance_checklist: string[] | null;
  is_active: boolean;
};

type GroupRow = {
  id: string;
  name: string;
  is_active: boolean;
};

type EmployeeRow = {
  id: string;
  organization_id: string | null;
  first_name: string;
  surname: string;
  id_number: string | null;
  company_number: string | null;
  role: Employee['role'];
  designation: string | null;
  site_id: string;
  group_id: string | null;
  employment_status: EmploymentStatus;
  start_date: string | null;
  basic_rate: number;
  pay_rate_unit: Employee['payRateUnit'] | null;
  safety_qualifications: string[] | null;
  additional_fields: Record<string, string> | null;
  salary_advances: number;
  financials: Record<string, number>;
  logs: Employee['logs'];
  adjustments: Employee['adjustments'];
  tax_ref_number: string | null;
};

type FinancialTypeRow = {
  id: string;
  name: string;
  category: FinancialType['category'];
  is_active: boolean;
  is_system: boolean;
};

type IssueRow = {
  id: string;
  organization_id: string | null;
  site_id: string | null;
  reported_by: string;
  category: Issue['category'];
  description: string;
  status: Issue['status'];
  severity: IssueSeverity;
  owner_profile_id: string | null;
  due_at: string | null;
  audit_trail: Issue['auditTrail'];
  version: number;
  created_at: string;
};

type IssueEventRow = {
  id: string;
  issue_id: string;
  event_type: IssueEventType;
  from_status: Issue['status'] | null;
  to_status: Issue['status'] | null;
  reason: string | null;
  actor_id: string | null;
  actor_name: string;
  owner_profile_id: string | null;
  due_at: string | null;
  occurred_at: string;
};

type AssetRow = {
  id: string;
  organization_id: string | null;
  registration_number: string | null;
  serial_number: string | null;
  vin: string | null;
  make: string;
  model: string;
  type: VehicleAsset['type'];
  license_expiry: string;
  status: VehicleAsset['status'];
  assigned_site_id: string | null;
  notes: string | null;
  custodian_name: string | null;
  asset_class: string | null;
  lifecycle_state: VehicleAsset['lifecycleState'] | null;
  retired_at: string | null;
};

type ProfileRow = {
  id: string;
  username: string | null;
  display_name: string | null;
  role: AppRole;
  is_active: boolean;
  created_at: string;
};

type ActivityRow = {
  id: string;
  organization_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_id: string;
  actor_name: string;
  details: Record<string, unknown> | null;
  occurred_at: string;
};

type PayrollPeriodRow = {
  id: string;
  organization_id: string | null;
  period_key: string;
  month: number;
  year: number;
  status: PayrollPeriodStatus;
  locked_at: string | null;
  locked_by: string | null;
};

type PayrollExportRow = {
  id: string;
  organization_id: string | null;
  period_key: string;
  include_full_ids: boolean;
  requested_by: string;
  file_name: string;
  created_at: string;
};

type ApprovalRequestRow = {
  id: string;
  organization_id: string | null;
  request_type: ApprovalRequestType;
  status: ApprovalStatus;
  requested_by: string;
  requested_by_name: string;
  reviewed_by: string | null;
  reviewed_by_name: string | null;
  payload: Record<string, unknown>;
  notes: string | null;
  created_at: string;
  reviewed_at: string | null;
};

type SavedViewRow = {
  id: string;
  organization_id: string | null;
  name: string;
  filters: Record<string, unknown>;
  created_by: string;
  created_at: string;
};

type OrganizationRow = {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  created_at: string;
};

type AssetCustodyRow = { id: string; organization_id: string; asset_id: string; from_site_id: string | null; to_site_id: string | null; from_custodian: string | null; to_custodian: string | null; accepted_by: string | null; notes: string | null; occurred_at: string };
type AssetComplianceRow = { id: string; organization_id: string; asset_id: string; compliance_type: AssetComplianceRecord['complianceType']; reference_number: string | null; issued_at: string | null; expires_at: string | null; status: AssetComplianceRecord['status']; document_path: string | null; notes: string | null };
type AssetMeterRow = { id: string; organization_id: string; asset_id: string; meter_type: AssetMeterReading['meterType']; reading: number; recorded_at: string; recorded_by: string; source: AssetMeterReading['source'] };
type AssetWorkOrderRow = { id: string; organization_id: string; asset_id: string; title: string; description: string | null; status: AssetWorkOrder['status']; priority: AssetWorkOrder['priority']; due_at: string | null; completed_at: string | null; cost: number };
type AssetPlanRow = { id: string; organization_id: string; asset_id: string; name: string; interval_days: number | null; interval_meter: number | null; meter_type: AssetMaintenancePlan['meterType']; next_due_at: string | null; next_due_meter: number | null; is_active: boolean };
type EmployeeOnboardingRow = { id: string; organization_id: string; employee_id: string; criminal_check_status: EmployeeOnboardingRecord['criminalCheckStatus']; fingerprint_check_status: EmployeeOnboardingRecord['fingerprintCheckStatus']; medical_status: EmployeeOnboardingRecord['medicalStatus']; red_ticket_number: string | null; red_ticket_issued_at: string | null; red_ticket_expires_at: string | null; notes: string | null; updated_at: string };
type PpeIssueRow = { id: string; organization_id: string; employee_id: string; item_type: PpeIssueRecord['itemType']; brand: string | null; size: string; unit_cost: number; order_date: string | null; collection_date: string | null; status: PpeIssueRecord['status']; requested_at: string; office_confirmed_at: string | null; office_confirmed_by: string | null; employee_confirmed_at: string | null; employee_confirmed_by: string | null };
type AssetFuelRow = { id: string; organization_id: string; asset_id: string; fuel_date: string; litres: number; unit_cost: number; total_cost: number; odometer_km: number | null; engine_hours: number | null; supplier: string | null; reference_number: string | null; recorded_by: string; created_at: string };
type AttendanceQueueRow = { id: string; organization_id: string; submitted_by: string; site_id: string; work_date: string; status: AttendanceQueueSubmission['status']; outcome: AttendanceQueueSubmission['outcome']; attempts: number; idempotency_key: string; last_error: string | null; diagnostic_context: Record<string, unknown> | null; created_at: string; processed_at: string | null };
type OutboxRow = { id: string; organization_id: string; event_type: string; aggregate_type: string; aggregate_id: string; payload: Record<string, unknown>; status: IntegrationOutboxEvent['status']; idempotency_key: string; attempts: number; last_error: string | null; created_at: string; processed_at: string | null };

const APPROVAL_COLUMNS = OFFICE_WORKSPACE_QUERIES.find(({ table }) => table === 'approval_requests')!.columns;

type ApprovalHistory = { rows: ApprovalRequest[]; count: number | null };
type LoadedOfficeWorkspace = OfficeAdminWorkspace & {
  completeness: WorkspaceCompleteness;
  approvalPage: PendingApprovalPage<ApprovalRequest> | null;
};

const LOCAL_STORAGE_KEY = 'senatla_office_workspace_v1';

function encryptSensitiveWorkspaceData(plainText: string): string {
  try {
    const key = 0x5a;
    const utf8Str = encodeURIComponent(plainText);
    let cipher = '';
    for (let i = 0; i < utf8Str.length; i++) {
      cipher += String.fromCharCode(utf8Str.charCodeAt(i) ^ key);
    }
    return btoa(cipher);
  } catch {
    return plainText;
  }
}

function decryptSensitiveWorkspaceData(cipherText: string): string {
  try {
    const key = 0x5a;
    const decoded = atob(cipherText);
    let plain = '';
    for (let i = 0; i < decoded.length; i++) {
      plain += String.fromCharCode(decoded.charCodeAt(i) ^ key);
    }
    return decodeURIComponent(plain);
  } catch {
    return cipherText;
  }
}

const SENATLA_TRADING_ORGANIZATION: Organization = {
  id: SENATLA_TRADING_ORGANIZATION_ID,
  name: 'Senatla Trading',
  slug: 'senatla-trading',
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
};

@Injectable({ providedIn: 'root' })
export class OfficeAdminService {
  private readonly auth = inject(AuthService);
  private readonly config = inject<RuntimeConfig>(RUNTIME_CONFIG);
  private readonly supabase = this.config.api.mode === 'supabase' ? injectSupabaseClient() : null;
  private readonly hydratedState = signal(false);
  private readonly loadingState = signal(false);
  private readonly errorState = signal('');
  private loadSequence = 0;
  private workspaceScope: string | null = null;

  readonly users = signal<ManagedUserProfile[]>([]);
  readonly sites = signal<Site[]>([]);
  readonly groups = signal<Group[]>([]);
  readonly employees = signal<Employee[]>([]);
  readonly employeeOnboarding = signal<EmployeeOnboardingRecord[]>([]);
  readonly ppeIssues = signal<PpeIssueRecord[]>([]);
  readonly financialTypes = signal<FinancialType[]>([]);
  readonly issues = signal<Issue[]>([]);
  readonly assets = signal<VehicleAsset[]>([]);
  readonly assetCustodyEvents = signal<AssetCustodyEvent[]>([]);
  readonly assetComplianceRecords = signal<AssetComplianceRecord[]>([]);
  readonly assetMeterReadings = signal<AssetMeterReading[]>([]);
  readonly assetWorkOrders = signal<AssetWorkOrder[]>([]);
  private readonly readinessRecords = computed(() => {
    const groupByAsset = <T extends { assetId: string }>(records: readonly T[]) => {
      const indexed = new Map<string, T[]>();
      for (const record of records) {
        const group = indexed.get(record.assetId);
        if (group) group.push(record);
        else indexed.set(record.assetId, [record]);
      }
      return indexed;
    };

    return {
      compliance: groupByAsset(this.assetComplianceRecords()),
      workOrders: groupByAsset(this.assetWorkOrders()),
    };
  });

  private readonly readinessDateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Johannesburg' });

  evaluateAssetReadiness(asset: VehicleAsset, asOf = this.readinessDateFormat.format(new Date())) {
    const records = this.readinessRecords();
    return evaluateAssetReadiness({
      asset,
      complianceRecords: records.compliance.get(asset.id),
      workOrders: records.workOrders.get(asset.id),
    }, { asOf });
  }

  assetReadiness(asset: VehicleAsset) {
    const evaluation = this.evaluateAssetReadiness(asset);

    if (evaluation.status === 'ready') return 'ready';
    return evaluation.canProceed ? 'attention' : 'blocked';
  }

  readonly assetMaintenancePlans = signal<AssetMaintenancePlan[]>([]);
  readonly assetFuelEntries = signal<AssetFuelEntry[]>([]);
  private readonly vendorWorkspace = new VendorWorkspace();
  readonly vendorAccounts = this.vendorWorkspace.accounts;
  readonly vendorInvoices = this.vendorWorkspace.invoices;
  readonly integrationOutbox = signal<IntegrationOutboxEvent[]>([]);
  readonly attendanceQueue = signal<AttendanceQueueSubmission[]>([]);
  readonly activity = signal<AdminActivityEvent[]>([]);
  readonly payrollPeriods = signal<PayrollPeriod[]>([]);
  readonly payrollExports = signal<PayrollExportRecord[]>([]);
  readonly approvals = signal<ApprovalRequest[]>([]);
  private readonly collectionCompletenessState = signal<WorkspaceCompleteness>({});
  private readonly approvalPage = signal<PendingApprovalPage<ApprovalRequest> | null>(null);
  private readonly approvalHistoryState = signal<ApprovalHistory | null>(null);
  private approvalReadSequence = 0;
  private approvalRetryAppend = false;
  private historyReadSequence = 0;
  readonly approvalLoading = signal(false);
  readonly approvalError = signal('');
  readonly approvalHistoryLoading = signal(false);
  readonly approvalHistoryError = signal('');
  readonly collectionCompleteness = this.collectionCompletenessState.asReadonly();
  readonly savedViews = signal<SavedAdminView[]>([]);
  readonly organizations = signal<Organization[]>([]);
  readonly directorReports = signal<ExecutiveOperationalReport[]>([]);
  readonly designationRates = signal<DesignationRateConfig[]>(this.loadStoredDesignationRates());

  readonly isHydrated = this.hydratedState.asReadonly();
  readonly isLoading = this.loadingState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly isOfficeAdmin = computed(() => this.auth.role() === 'office' || this.auth.isDeveloperDirector());
  readonly activeSites = computed(() => this.sites().filter((site) => site.isActive));
  readonly activeEmployees = computed(() =>
    this.employees().filter((employee) => (employee as Employee & { employmentStatus?: EmploymentStatus }).employmentStatus !== 'inactive'),
  );
  readonly attentionItems = computed(() => {
    const expiredAssets = this.assets().filter((asset) => this.isExpired(asset.licenseExpiry)).length;
    const openCriticalIssues = this.issues().filter((issue: Issue & { severity?: IssueSeverity }) => issue.status === 'Open' && issue.severity === 'critical').length;
    const inactiveUsers = this.users().filter((user) => !user.isActive).length;
    const duplicateIds = this.findDuplicateIds().length;
    return [
      { label: 'Expired assets', value: expiredAssets },
      { label: 'Critical issues', value: openCriticalIssues },
      { label: 'Inactive users', value: inactiveUsers },
      { label: 'Duplicate IDs', value: duplicateIds },
    ];
  });
  private readonly router = inject(Router);
  private readonly developerOfficeApprovalView = computed(() => {
    if (this.auth.role() !== 'director' || !this.auth.isDeveloperDirector()) return false;
    const navigation = this.router.currentNavigation() ?? this.router.lastSuccessfulNavigation();
    return navigation?.finalUrl?.root.children['primary']?.segments[0]?.path === 'office-admin';
  });
  readonly pendingApprovals = computed(() => this.approvalPage()?.rows ?? this.approvals().filter((approval) =>
    approval.status === 'pending'
    && (this.auth.role() !== 'director' || this.developerOfficeApprovalView() || !DIRECTOR_SEPARATE_APPROVAL_TYPES.includes(approval.requestType)),
  ));
  readonly pendingApprovalCount = computed(() => this.approvalPage()?.count ?? (
    this.isHydrated() && !this.supabase ? this.pendingApprovals().length : null
  ));
  readonly hasMorePendingApprovals = computed(() => !!this.approvalPage()?.nextCursor);
  readonly approvalCountStale = computed(() => !!(this.approvalError() || this.error()));
  readonly approvalHistory = computed(() => this.approvalHistoryState() ?? (
    this.collectionCompleteness()['approval_requests'] === 'on-demand' ? null : {
      rows: this.approvals().filter((request) => request.status !== 'pending'),
      count: this.supabase ? null : this.approvals().filter((request) => request.status !== 'pending').length,
    }
  ));
  readonly pendingVendorInvoices = this.vendorWorkspace.pendingInvoices;
  readonly totalVendorOwing = this.vendorWorkspace.totalOwing;
  readonly anomalies = computed<AdminAnomaly[]>(() => {
    const anomalies: AdminAnomaly[] = [];

    const duplicateIds = this.findDuplicateIds();
    for (const idNumber of duplicateIds) {
      anomalies.push({
        id: `dup-${idNumber}`,
        type: 'duplicate_id',
        severity: 'critical',
        title: 'Duplicate employee ID',
        detail: `More than one employee uses ID ${this.maskIdNumber(idNumber)}.`,
        entityId: idNumber,
      });
    }

    for (const asset of this.assets()) {
      if (!this.isExpired(asset.licenseExpiry)) continue;
      anomalies.push({
        id: `asset-${asset.id}`,
        type: 'expired_asset',
        severity: 'high',
        title: 'Expired asset licence',
        detail: `${asset.registrationNumber || asset.vin || asset.serialNumber || 'Unidentified asset'} has an expired licence.`,
        entityId: asset.id,
      });
    }

    for (const issue of this.issues()) {
      if (issue.status !== 'Open' || issue.severity !== 'critical') continue;
      anomalies.push({
        id: `issue-${issue.id}`,
        type: 'critical_issue',
        severity: 'critical',
        title: 'Critical issue still open',
        detail: issue.description,
        entityId: issue.id,
      });
    }

    for (const user of this.users()) {
      if (user.isActive) continue;
      anomalies.push({
        id: `user-${user.id}`,
        type: 'inactive_user',
        severity: 'medium',
        title: 'Inactive admin account',
        detail: `${user.displayName} is inactive.`,
        entityId: user.id,
      });
    }

    for (const employee of this.employees()) {
      if (employee.siteId) continue;
      anomalies.push({
        id: `emp-${employee.id}`,
        type: 'unassigned_employee',
        severity: 'high',
        title: 'Employee missing site assignment',
        detail: `${employee.firstName} ${employee.surname} is not assigned to a site.`,
        entityId: employee.id,
      });
    }

    return anomalies.slice(0, 25);
  });

  constructor() {
    effect(() => {
      const scope = this.currentWorkspaceScope();
      untracked(() => {
        if (scope !== this.workspaceScope) void this.loadWorkspace(scope);
      });
    });
  }

  async issueRecoveryCode(userId: string): Promise<string> {
    if (!this.supabase) throw new Error('Recovery code issuance requires a connected Senatla workspace.');
    const result = await this.callAdminUserApi('PATCH', { action: 'issue_recovery_code', userId });
    const code = result['recoveryCode'];
    if (typeof code !== 'string' || !/^[a-f0-9]{56}$/i.test(code)) {
      throw new Error('The authentication service did not return a valid recovery code.');
    }
    return code;
  }

  async requestPasswordReset(userId: string) {
    const user = this.users().find((entry) => entry.id === userId);
    if (!user) throw new Error('User not found.');

    if (!this.supabase) {
      const mockLink = `${location.origin}/login/recovery?mock_user=${encodeURIComponent(user.username)}`;
      await this.logActivity('password_reset_requested', 'profile', user.id, { username: user.username });
      return { message: `Mock reset link generated for ${user.username}.`, resetLink: mockLink };
    }

    const payload = await this.callAdminUserApi('PATCH', {
      action: 'send_reset',
      userId,
      redirectTo: `${location.origin}/login/recovery`,
    });

    await this.logActivity('password_reset_requested', 'profile', user.id, { username: user.username });
    return {
      message: (payload['message'] as string | undefined) || `Password reset prepared for ${user.username}.`,
      resetLink: typeof payload['resetLink'] === 'string' ? (payload['resetLink'] as string) : null,
    };
  }

  async setUserAccessState(userId: string, active: boolean) {
    const user = this.users().find((entry) => entry.id === userId);
    if (!user) throw new Error('User not found.');

    if (!this.supabase) {
      const nextUser = { ...user, isActive: active };
      this.users.update((users) => [nextUser, ...users.filter((entry) => entry.id !== userId)]);
      await this.persistLocalWorkspace();
      await this.logActivity(active ? 'user_reactivated' : 'user_suspended', 'profile', userId, { username: user.username });
      return nextUser;
    }

    const payload = await this.callAdminUserApi('PATCH', {
      action: active ? 'activate' : 'suspend',
      userId,
    });

    const updatedUser: ManagedUserProfile = {
      ...user,
      isActive: active,
      username: (payload['user'] as { username?: string } | undefined)?.username || user.username,
      displayName: (payload['user'] as { displayName?: string } | undefined)?.displayName || user.displayName,
      role: (payload['user'] as { role?: AppRole } | undefined)?.role || user.role,
    };

    this.users.update((users) => [updatedUser, ...users.filter((entry) => entry.id !== userId)]);
    await this.logActivity(active ? 'user_reactivated' : 'user_suspended', 'profile', userId, { username: user.username });
    return updatedUser;
  }

  async submitApprovalRequest(requestType: ApprovalRequestType, payload: Record<string, unknown>, notes?: string) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');

    const scope = this.currentWorkspaceScope();
    const request: ApprovalRequest = {
      id: this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      requestType,
      status: 'pending',
      requestedBy: session.userId,
      requestedByName: session.displayName,
      reviewedBy: null,
      reviewedByName: null,
      payload,
      createdAt: new Date().toISOString(),
      reviewedAt: null,
      notes: notes?.trim() || null,
    };

    if (this.supabase) {
      const { error } = await this.supabase.from('approval_requests').insert({
        id: request.id,
        organization_id: SENATLA_TRADING_ORGANIZATION_ID,
        request_type: request.requestType,
        status: request.status,
        requested_by: request.requestedBy,
        requested_by_name: request.requestedByName,
        payload: request.payload,
        notes: request.notes,
      });
      if (error) throw error;
    }

    if (scope !== this.currentWorkspaceScope()) return request;
    this.approvals.update((approvals) => [request, ...approvals]);
    try {
      await this.persistLocalWorkspace();
      await this.logActivity('approval_requested', 'approval_request', request.id, { requestType, payload });
    } finally {
      await this.refreshApprovalReads(scope);
    }
    return request;
  }

  async approveRequest(requestId: string) {
    const session = this.auth.currentSession();
    const scope = this.currentWorkspaceScope();
    const request = this.pendingApprovals().find((entry) => entry.id === requestId)
      ?? this.approvals().find((entry) => entry.id === requestId);
    if (!session || !request) throw new Error('Approval request not found.');
    if (request.requestedBy === session.userId) {
      throw new Error('Maker-checker enforced: you cannot approve your own request.');
    }
    if (request.status !== 'pending') {
      throw new Error('Only pending requests can be approved.');
    }

    if (request.requestType === 'asset_return_to_service') {
      if (this.supabase && !this.auth.isDeveloperDirector()) {
        throw new Error('Return to service requires a Director with asset-write access.');
      }
      this.approvalReturnToServiceAsset(request);
    }

    const approved: ApprovalRequest = {
      ...request,
      status: 'approved',
      reviewedBy: session.userId,
      reviewedByName: session.displayName,
      reviewedAt: new Date().toISOString(),
    };

    if (this.supabase) {
      const { data, error } = await this.supabase.from('approval_requests').update({
        status: approved.status,
        reviewed_by: approved.reviewedBy,
        reviewed_by_name: approved.reviewedByName,
        reviewed_at: approved.reviewedAt,
      }).eq('id', requestId).eq('status', 'pending').select('id').maybeSingle();
      if (error) throw error;
      if (!data) {
        await this.refreshApprovalReads(scope);
        throw new Error('This approval is no longer available to review.');
      }
      if (scope !== this.currentWorkspaceScope()) return;
    }

    this.approvals.update((approvals) => [approved, ...approvals.filter((entry) => entry.id !== requestId)]);
    try {
      await this.persistLocalWorkspace();
      await this.logActivity('approval_approved', 'approval_request', requestId, { requestType: request.requestType });
      await this.executeApproval(approved);
    } finally {
      await this.refreshApprovalReads(scope);
    }
  }

  async rejectRequest(requestId: string, notes?: string) {
    const session = this.auth.currentSession();
    const scope = this.currentWorkspaceScope();
    const request = this.pendingApprovals().find((entry) => entry.id === requestId)
      ?? this.approvals().find((entry) => entry.id === requestId);
    if (!session || !request) throw new Error('Approval request not found.');
    if (request.requestedBy === session.userId) {
      throw new Error('Maker-checker enforced: you cannot reject your own request.');
    }
    if (request.status !== 'pending') {
      throw new Error('Only pending requests can be rejected.');
    }

    const rejected: ApprovalRequest = {
      ...request,
      status: 'rejected',
      reviewedBy: session.userId,
      reviewedByName: session.displayName,
      reviewedAt: new Date().toISOString(),
      notes: notes?.trim() || request.notes || null,
    };

    if (this.supabase) {
      const { data, error } = await this.supabase.from('approval_requests').update({
        status: rejected.status,
        reviewed_by: rejected.reviewedBy,
        reviewed_by_name: rejected.reviewedByName,
        reviewed_at: rejected.reviewedAt,
        notes: rejected.notes,
      }).eq('id', requestId).eq('status', 'pending').select('id').maybeSingle();
      if (error) throw error;
      if (!data) {
        await this.refreshApprovalReads(scope);
        throw new Error('This approval is no longer available to review.');
      }
      if (scope !== this.currentWorkspaceScope()) return;
    }

    this.approvals.update((approvals) => [rejected, ...approvals.filter((entry) => entry.id !== requestId)]);
    try {
      await this.persistLocalWorkspace();
      await this.logActivity('approval_rejected', 'approval_request', requestId, { requestType: request.requestType });
    } finally {
      await this.refreshApprovalReads(scope);
    }
  }

  async saveCurrentView(name: string, filters: SavedAdminView['filters']) {
    const session = this.auth.currentSession();
    const normalizedName = name.trim();
    if (!session || !normalizedName) throw new Error('View name is required.');

    const view: SavedAdminView = {
      id: this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      name: normalizedName,
      filters,
      createdBy: session.userId,
      createdAt: new Date().toISOString(),
    };

    if (this.supabase) {
      const { error } = await this.supabase.from('saved_admin_views').insert({
        id: view.id,
        organization_id: SENATLA_TRADING_ORGANIZATION_ID,
        created_by: view.createdBy,
        name: view.name,
        filters: view.filters,
      });
      if (error) throw error;
    }

    this.savedViews.update((views) => [view, ...views]);
    await this.persistLocalWorkspace();
    await this.logActivity('saved_view_created', 'saved_view', view.id, { name: view.name });
    return view;
  }

  async inviteUser(input: UserInviteInput) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');

    if (!this.supabase) {
      const localUser: ManagedUserProfile = {
        id: this.createId(),
        username: input.email.toLowerCase(),
        displayName: input.displayName,
        role: 'site',
        isActive: true,
        createdAt: new Date().toISOString(),
      };
      this.users.update((users) => [localUser, ...users]);
      await this.persistLocalWorkspace();
      return localUser;
    }

    const { data } = await this.supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) throw new Error('Missing access token.');

    const response = await fetch(`${this.getBaseUrl()}/api/admin/users`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(input),
    });

    const payload = (await response.json()) as { user?: ManagedUserProfile; error?: string };
    if (!response.ok || !payload.user) {
      throw new Error(payload.error || 'Unable to create user.');
    }

    this.users.update((users) => [payload.user!, ...users.filter((user) => user.id !== payload.user!.id)]);
    await this.logActivity('user_invited', 'profile', payload.user.id, {
      username: payload.user.username,
      role: payload.user.role,
    });
    return payload.user;
  }

  async saveUser(user: ManagedUserProfile) {
    const normalized: ManagedUserProfile = {
      ...user,
      username: user.username.trim().toLowerCase(),
      displayName: user.displayName.trim(),
    };

    if (!normalized.username || !normalized.displayName) {
      throw new Error('Display name and username are required.');
    }

    if (this.supabase) {
      await this.callAdminUserApi('PATCH', {
        action: 'update_profile',
        userId: normalized.id,
        email: normalized.username,
        displayName: normalized.displayName,
        role: normalized.role,
      });
    }

    this.users.update((users) => [normalized, ...users.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity('user_updated', 'profile', normalized.id, {
      role: normalized.role,
      isActive: normalized.isActive,
    });
  }

  async saveSite(site: Site) {
    const normalized = {
      id: site.id || this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      name: site.name.trim(),
      location: site.location.trim(),
      managerId: site.managerId?.trim() || undefined,
      teamName: site.teamName?.trim() || undefined,
      jobNumber: site.jobNumber?.trim() || undefined,
      estimatedDuration: site.estimatedDuration?.trim() || undefined,
      complianceChecklist: (site.complianceChecklist || []).map((item) => item.trim()).filter(Boolean),
      isActive: site.isActive ?? true,
    };

    if (!normalized.name || !normalized.location) {
      throw new Error('Site name and location are required.');
    }

    if (this.supabase) {
      const { error } = await this.supabase.from('sites').upsert({
        id: normalized.id,
        organization_id: normalized.organizationId,
        name: normalized.name,
        location: normalized.location,
        manager_profile_id: normalized.managerId ?? null,
        team_name: normalized.teamName ?? null,
        job_number: normalized.jobNumber ?? null,
        estimated_duration: normalized.estimatedDuration ?? null,
        compliance_checklist: normalized.complianceChecklist ?? [],
        is_active: normalized.isActive,
      });
      if (error) throw error;
    }

    this.sites.update((sites) => [
      { ...normalized },
      ...sites.filter((entry) => entry.id !== normalized.id),
    ]);
    await this.persistLocalWorkspace();
    await this.logActivity('site_saved', 'site', normalized.id, normalized);
    return normalized;
  }

  async deleteSite(siteId: string) {
    const site = this.sites().find((s) => s.id === siteId);
    if (!site) throw new Error('Site not found.');

    if (this.supabase) {
      const { error } = await this.supabase.from('sites').update({ is_active: false }).eq('id', siteId);
      if (error) throw error;
    }

    this.sites.update((sites) => sites.filter((entry) => entry.id !== siteId));
    await this.persistLocalWorkspace();
    await this.logActivity('site_deleted', 'site', siteId, {
      httpMethod: 'DELETE',
      friendlyAction: 'Site deleted',
      name: site.name,
    });
  }

  async saveEmployee(employee: Employee & { employmentStatus?: EmploymentStatus }) {
    const operation = employee.id ? 'employee_updated' : 'employee_created';
    const normalized = this.normalizeEmployee(employee);
    const importedWithoutId = !!employee.id && !!normalized.companyNumber && !normalized.idNumber
      && this.employees().some((existing) => existing.id === employee.id && !existing.idNumber);
    if (!normalized.firstName || !normalized.surname || (!importedWithoutId && !/^(?:\d{13}|UAT-EMP-\d{4,})$/i.test(normalized.idNumber))) {
      throw new Error('Employee details are incomplete.');
    }

    if (this.supabase) {
      const { error } = await this.supabase.from('employees').upsert({
        id: normalized.id,
        organization_id: normalized.organizationId,
        first_name: normalized.firstName,
        surname: normalized.surname,
        id_number: normalized.idNumber || null,
        company_number: normalized.companyNumber ?? null,
        role: normalized.role,
        designation: normalized.designation ?? null,
        site_id: normalized.siteId,
        group_id: normalized.groupId ?? null,
        employment_status: normalized.employmentStatus ?? 'active',
        start_date: normalized.startDate || null,
        basic_rate: normalized.basicRate,
        pay_rate_unit: normalized.payRateUnit ?? 'daily',
        safety_qualifications: normalized.safetyQualifications ?? [],
        additional_fields: encodeEmployeeRates(normalized),
        salary_advances: normalized.salaryAdvances,
        financials: normalized.financials,
        logs: normalized.logs,
        adjustments: normalized.adjustments,
        tax_ref_number: normalized.taxRefNumber ?? null,
      });
      if (error) throw error;
    }

    this.employees.update((employees) => [normalized, ...employees.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity(operation, 'employee', normalized.id, {
      httpMethod: employee.id ? 'PUT' : 'POST',
      friendlyAction: employee.id ? 'Employee profile updated' : 'Employee profile created',
      siteId: normalized.siteId,
      role: normalized.role,
      employmentStatus: normalized.employmentStatus ?? 'active',
    });
  }

  async saveEmployees(employees: Employee[]) {
    const normalized = employees.map((employee) => this.normalizeEmployee(employee));
    if (normalized.some((employee) => !employee.firstName || !employee.surname || !/^(?:\d{13}|UAT-EMP-\d{4,})$/i.test(employee.idNumber))) throw new Error('Employee import contains invalid rows.');
    if (this.supabase) {
      const { error } = await this.supabase.from('employees').upsert(normalized.map((employee) => ({
        id: employee.id, organization_id: employee.organizationId, first_name: employee.firstName, surname: employee.surname,
        id_number: employee.idNumber, company_number: employee.companyNumber ?? null, role: employee.role, designation: employee.designation ?? null,
        site_id: employee.siteId, group_id: employee.groupId ?? null, employment_status: employee.employmentStatus ?? 'active',
        start_date: employee.startDate || null, basic_rate: employee.basicRate, pay_rate_unit: employee.payRateUnit ?? 'daily',
        safety_qualifications: employee.safetyQualifications ?? [], additional_fields: encodeEmployeeRates(employee),
        salary_advances: employee.salaryAdvances, financials: employee.financials, logs: employee.logs,
        adjustments: employee.adjustments, tax_ref_number: employee.taxRefNumber ?? null,
      })));
      if (error) throw error;
    }
    const importedIds = new Set(normalized.map((employee) => employee.id));
    this.employees.update((current) => [...normalized, ...current.filter((employee) => !importedIds.has(employee.id))]);
    await this.persistLocalWorkspace();
    await this.logActivity('employee_bulk_created', 'employee_import', this.createId(), {
      httpMethod: 'POST', friendlyAction: 'Employee bulk import approved', importedCount: normalized.length,
    });
  }

  async deleteEmployee(employeeId: string) {
    const employee = this.employees().find((entry) => entry.id === employeeId);
    if (!employee) throw new Error('Employee record was not found.');
    if (this.supabase) {
      const { error } = await this.supabase.from('employees').update({ employment_status: 'inactive' }).eq('id', employeeId);
      if (error) throw error;
    }
    this.employees.update((employees) => employees.map((entry) => entry.id === employeeId ? { ...entry, employmentStatus: 'inactive' } : entry));
    await this.persistLocalWorkspace();
    await this.logActivity('employee_archived', 'employee', employeeId, {
      httpMethod: 'DELETE', friendlyAction: 'Employee profile archived', companyNumber: employee.companyNumber ?? null,
    });
  }

  async completeEmployeeStartDate(employeeId: string, startDate: string) {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? new Date(startDate) : null;
    if (!parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== startDate) {
      throw new Error('Enter a valid employment start date.');
    }
    const employee = this.employees().find((entry) => entry.id === employeeId);
    if (!employee || employee.startDate) throw new Error('This task has already been resolved.');

    if (this.supabase) {
      const { data, error } = await this.supabase.from('employees')
        .update({ start_date: startDate })
        .eq('id', employeeId)
        .eq('organization_id', employee.organizationId || SENATLA_TRADING_ORGANIZATION_ID)
        .is('start_date', null)
        .select('id')
        .maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('This task has already been resolved. Refresh the workforce list.');
    }

    this.employees.update((employees) => employees.map((entry) => entry.id === employeeId ? { ...entry, startDate } : entry));
    await this.persistLocalWorkspace();
    await this.logActivity('employee_updated', 'employee', employeeId, { friendlyAction: 'Employment start date recorded' });
  }

  async updateEmployeeStatus(employeeId: string, employmentStatus: EmploymentStatus) {
    const current = this.employees().find((employee) => employee.id === employeeId);
    if (!current) return;
    await this.saveEmployee({ ...current, employmentStatus });
  }

  async bulkAssignSite(employeeIds: string[], siteId: string) {
    await this.decideEmployeeSiteAssignment(employeeIds, siteId, 'accept', '');
  }

  reviewEmployeeSiteAssignment(employeeIds: string[], siteId: string) {
    return planEmployeeSiteAssignment({
      employeeIds,
      targetSiteId: siteId,
      employees: this.employees(),
      onboarding: this.employeeOnboarding(),
      sites: this.sites(),
    });
  }

  async decideEmployeeSiteAssignment(employeeIds: string[], siteId: string, decision: AssignmentDecision, reasonCode: string) {
    const review = this.reviewEmployeeSiteAssignment(employeeIds, siteId);
    this.assertAssignmentDecision(review, decision, reasonCode);
    if (!this.supabase) throw new Error('Controlled assignment requires the real Supabase runtime.');

    const rpcName = this.auth.role() === 'director' ? 'apply_employee_site_assignment_director' : 'apply_employee_site_assignment';
    const { error } = await this.supabase.rpc(rpcName, {
      p_employee_ids: employeeIds,
      p_target_site_id: siteId,
      p_decision: decision,
      p_reason_code: reasonCode || null,
    });
    if (error) throw error;
    if (decision !== 'reject') this.employees.update((employees) => employees.map((employee) => employeeIds.includes(employee.id) ? { ...employee, siteId } : employee));
    return review;
  }

  async saveEmployeeOnboarding(record: Omit<EmployeeOnboardingRecord, 'id' | 'organizationId' | 'updatedAt'> & { id?: string }) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');
    const normalized: EmployeeOnboardingRecord = { ...record, id: record.id || this.createId(), organizationId: SENATLA_TRADING_ORGANIZATION_ID, notes: record.notes?.trim() || '', updatedAt: new Date().toISOString() };
    if (this.supabase) {
      const { error } = await this.supabase.from('employee_onboarding_records').upsert({ id: normalized.id, organization_id: normalized.organizationId, employee_id: normalized.employeeId, criminal_check_status: normalized.criminalCheckStatus, fingerprint_check_status: normalized.fingerprintCheckStatus, medical_status: normalized.medicalStatus, red_ticket_number: normalized.redTicketNumber || null, red_ticket_issued_at: normalized.redTicketIssuedAt || null, red_ticket_expires_at: normalized.redTicketExpiresAt || null, notes: normalized.notes, updated_by: session.userId });
      if (error) throw error;
    }
    this.employeeOnboarding.update((records) => [normalized, ...records.filter((entry) => entry.id !== normalized.id && entry.employeeId !== normalized.employeeId)]);
    await this.persistLocalWorkspace();
    await this.logActivity('employee_onboarding_updated', 'employee', normalized.employeeId, { criminalCheckStatus: normalized.criminalCheckStatus, fingerprintCheckStatus: normalized.fingerprintCheckStatus, medicalStatus: normalized.medicalStatus });
    return normalized;
  }

  async savePpeIssue(record: Omit<PpeIssueRecord, 'id' | 'organizationId' | 'requestedAt'> & { id?: string; requestedAt?: string }) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');
    const normalized: PpeIssueRecord = { ...record, id: record.id || this.createId(), organizationId: SENATLA_TRADING_ORGANIZATION_ID, brand: record.brand?.trim() || '', size: record.size.trim(), unitCost: Math.max(0, Number(record.unitCost) || 0), requestedAt: record.requestedAt || new Date().toISOString() };
    if (!normalized.employeeId || !normalized.size) throw new Error('Employee and PPE size are required.');
    if (this.supabase) {
      const { error } = await this.supabase.from('ppe_issue_records').upsert({ id: normalized.id, organization_id: normalized.organizationId, employee_id: normalized.employeeId, item_type: normalized.itemType, brand: normalized.brand || null, size: normalized.size, unit_cost: normalized.unitCost, order_date: normalized.orderDate || null, collection_date: normalized.collectionDate || null, status: normalized.status, requested_at: normalized.requestedAt, office_confirmed_at: normalized.officeConfirmedAt || null, office_confirmed_by: normalized.officeConfirmedBy || null, employee_confirmed_at: normalized.employeeConfirmedAt || null, employee_confirmed_by: normalized.employeeConfirmedBy || null });
      if (error) throw error;
    }
    this.ppeIssues.update((records) => [normalized, ...records.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity('ppe_issue_updated', 'employee', normalized.employeeId, { itemType: normalized.itemType, status: normalized.status, unitCost: normalized.unitCost });
    return normalized;
  }

  async confirmPpeIssue(issueId: string, party: 'office' | 'employee') {
    const session = this.auth.currentSession();
    const current = this.ppeIssues().find((entry) => entry.id === issueId);
    if (!session || !current) throw new Error('PPE record not found.');
    const now = new Date().toISOString();
    return this.savePpeIssue({ ...current, ...(party === 'office' ? { officeConfirmedAt: now, officeConfirmedBy: session.userId } : { employeeConfirmedAt: now, employeeConfirmedBy: session.userId }) });
  }

  async saveFuelEntry(record: Omit<AssetFuelEntry, 'id' | 'organizationId' | 'totalCost' | 'recordedBy' | 'createdAt'> & { id?: string }) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');
    const litres = Math.max(0, Number(record.litres) || 0); const unitCost = Math.max(0, Number(record.unitCost) || 0);
    if (!record.assetId || !record.fuelDate || litres <= 0) throw new Error('Asset, fuel date, and litres are required.');
    const normalized: AssetFuelEntry = { ...record, id: record.id || this.createId(), organizationId: SENATLA_TRADING_ORGANIZATION_ID, litres, unitCost, totalCost: Number((litres * unitCost).toFixed(2)), recordedBy: session.userId, createdAt: new Date().toISOString() };
    if (this.supabase) {
      const { error } = await this.supabase.from('asset_fuel_entries').insert({ id: normalized.id, organization_id: normalized.organizationId, asset_id: normalized.assetId, fuel_date: normalized.fuelDate, litres: normalized.litres, unit_cost: normalized.unitCost, odometer_km: normalized.odometerKm || null, engine_hours: normalized.engineHours || null, supplier: normalized.supplier || null, reference_number: normalized.referenceNumber || null, recorded_by: normalized.recordedBy });
      if (error) throw error;
    }
    this.assetFuelEntries.update((records) => [normalized, ...records]);
    await this.persistLocalWorkspace();
    await this.logActivity('asset_fuel_recorded', 'asset', normalized.assetId, { litres, totalCost: normalized.totalCost });
    return normalized;
  }
  async saveVendorAccount(record: VendorAccountInput) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');
    const now = new Date().toISOString();
    const normalized = this.vendorWorkspace.prepareAccount(record, { now, createId: () => this.createId() });

    if (this.supabase) {
      const { error } = await this.supabase.from('vendor_accounts').upsert(vendorAccountPayload(normalized));
      if (error) throw error;
    }

    this.vendorWorkspace.recordAccount(normalized);
    await this.persistLocalWorkspace();
    await this.logActivity('vendor_saved', 'vendor_account', normalized.id, { name: normalized.name, totalOwingAmount: normalized.totalOwingAmount });
    return normalized;
  }

  async submitVendorInvoice(record: VendorInvoiceInput) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');
    const vendor = this.vendorAccounts().find((entry) => entry.id === record.vendorId);
    if (!vendor) throw new Error('Vendor is required before invoice submission.');
    const normalized = this.vendorWorkspace.prepareInvoice(record, { now: new Date().toISOString(), createId: () => this.createId(), userId: session.userId, displayName: session.displayName });

    if (this.supabase) {
      const { error } = await this.supabase.from('vendor_invoice_records').insert(vendorInvoicePayload(normalized));
      if (error) throw error;
    }

    this.vendorWorkspace.recordInvoice(normalized);
    await this.persistLocalWorkspace();
    await this.submitApprovalRequest('vendor_invoice_approval', { invoiceId: normalized.id, vendorId: normalized.vendorId, total: normalized.total, orderNumber: normalized.orderNumber, vendorName: vendor.name });
    await this.logActivity('vendor_invoice_submitted', 'vendor_invoice', normalized.id, { vendorId: normalized.vendorId, total: normalized.total, orderNumber: normalized.orderNumber });
    return normalized;
  }
  async saveFinancialType(financialType: FinancialType) {
    const normalized: FinancialType = {
      ...financialType,
      id: financialType.id.trim(),
      name: financialType.name.trim(),
    };
    if (!normalized.id || !normalized.name) throw new Error('Financial type is incomplete.');

    if (this.supabase) {
      const { error } = await this.supabase.from('financial_types').upsert({
        id: normalized.id,
        name: normalized.name,
        category: normalized.category,
        is_active: normalized.isActive,
        is_system: !!normalized.isSystem,
      });
      if (error) throw error;
    }

    this.financialTypes.update((types) => [normalized, ...types.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity('financial_type_saved', 'financial_type', normalized.id, {
      category: normalized.category,
      isActive: normalized.isActive,
    });
  }

  async saveIssue(issue: Issue & { severity?: IssueSeverity; ownerProfileId?: string | null; dueAt?: string | null }) {
    const normalized = this.normalizeIssue(issue);
    if (!normalized.description) throw new Error('Issue description is required.');
    if ((normalized.severity === 'high' || normalized.severity === 'critical') && (!normalized.ownerProfileId || !normalized.dueAt)) {
      throw new Error('High and critical issues require an owner and due date.');
    }

    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('save_operational_issue', {
        p_issue_id: issue.id || null,
        p_site_id: normalized.siteId || null,
        p_reported_by: normalized.reportedBy,
        p_category: normalized.category,
        p_description: normalized.description,
        p_severity: normalized.severity ?? 'medium',
        p_owner_profile_id: normalized.ownerProfileId ?? null,
        p_due_at: normalized.dueAt ?? null,
      });
      if (error) throw error;
      const savedRow = (Array.isArray(data) ? data[0] : data) as IssueRow | null;
      if (savedRow) {
        const saved = this.mapIssue(savedRow, normalized.events || []);
        this.issues.update((issues) => [saved, ...issues.filter((entry) => entry.id !== saved.id)]);
        return saved;
      }
    }

    const session = this.auth.currentSession();
    const event: IssueEvent = {
      id: this.createId(),
      issueId: normalized.id,
      eventType: issue.id ? 'details_updated' : 'created',
      fromStatus: issue.status,
      toStatus: normalized.status,
      reason: null,
      actorId: session?.userId ?? null,
      actorName: session?.displayName || 'Local operator',
      ownerProfileId: normalized.ownerProfileId,
      dueAt: normalized.dueAt,
      occurredAt: new Date().toISOString(),
    };
    const localIssue = { ...normalized, version: (issue.version || 0) + 1, events: [...(issue.events || []), event] };
    this.issues.update((issues) => [localIssue, ...issues.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity('issue_saved', 'issue', normalized.id, {
      status: normalized.status,
      severity: normalized.severity ?? 'medium',
    });
    return localIssue;
  }

  async transitionIssue(issueId: string, toStatus: 'Escalated' | 'Resolved', reason: string) {
    const normalizedReason = reason.trim();
    if (!normalizedReason) throw new Error('A transition reason is required.');
    const current = this.issues().find((issue) => issue.id === issueId);
    if (!current) throw new Error('Issue not found.');

    if (this.supabase) {
      const { data, error } = await this.supabase.rpc('transition_operational_issue', {
        p_issue_id: issueId,
        p_to_status: toStatus,
        p_reason: normalizedReason,
      });
      if (error) throw error;
      const row = (Array.isArray(data) ? data[0] : data) as IssueRow | null;
      const updated = row ? this.mapIssue(row, current.events || []) : { ...current, status: toStatus };
      this.issues.update((issues) => [updated, ...issues.filter((issue) => issue.id !== issueId)]);
      return updated;
    }

    if (current.status === 'Resolved' || (current.status === 'Escalated' && toStatus === 'Escalated')) {
      throw new Error('That issue transition is not allowed.');
    }
    if (toStatus === 'Escalated' && (!current.ownerProfileId || !current.dueAt)) {
      throw new Error('Escalation requires an owner and due date.');
    }
    const session = this.auth.currentSession();
    const event: IssueEvent = {
      id: this.createId(), issueId, eventType: toStatus === 'Escalated' ? 'escalated' : 'resolved',
      fromStatus: current.status, toStatus, reason: normalizedReason,
      actorId: session?.userId ?? null, actorName: session?.displayName || 'Local operator',
      ownerProfileId: current.ownerProfileId, dueAt: current.dueAt, occurredAt: new Date().toISOString(),
    };
    const updated: Issue = { ...current, status: toStatus, version: (current.version || 0) + 1, events: [...(current.events || []), event] };
    this.issues.update((issues) => [updated, ...issues.filter((issue) => issue.id !== issueId)]);
    await this.persistLocalWorkspace();
    return updated;
  }

  async saveAsset(asset: VehicleAsset) {
    const normalized = this.normalizeAsset(asset);
    if (!normalized.registrationNumber && !normalized.serialNumber && !normalized.vin) {
      throw new Error('Add at least one unique identifier: serial number, VIN, or number plate.');
    }
    if (!normalized.make || !normalized.model || !normalized.licenseExpiry) {
      throw new Error('Make, model, and compliance date are required.');
    }

    const duplicate = this.assets().find((entry) => {
      if (entry.id === normalized.id) return false;
      const current = this.normalizeAsset(entry);
      return Boolean(
        (normalized.registrationNumber && current.registrationNumber === normalized.registrationNumber)
        || (normalized.serialNumber && current.serialNumber === normalized.serialNumber)
        || (normalized.vin && current.vin === normalized.vin),
      );
    });
    if (duplicate) {
      throw new Error('That serial number, VIN, or number plate is already assigned to another asset.');
    }

    if (this.supabase) {
      const { error } = await this.supabase.from('assets').upsert({
        id: normalized.id,
        organization_id: normalized.organizationId,
        registration_number: normalized.registrationNumber ?? null,
        serial_number: normalized.serialNumber ?? null,
        vin: normalized.vin ?? null,
        make: normalized.make,
        model: normalized.model,
        type: normalized.type,
        license_expiry: normalized.licenseExpiry,
        status: normalized.status,
        assigned_site_id: normalized.assignedSiteId ?? null,
        notes: normalized.notes ?? null,
        custodian_name: normalized.custodianName ?? null,
        asset_class: normalized.assetClass ?? null,
        lifecycle_state: normalized.lifecycleState ?? 'active',
        retired_at: normalized.retiredAt ?? null,
      });
      if (error) throw error;
    }

    this.assets.update((assets) => [normalized, ...assets.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity('asset_saved', 'asset', normalized.id, {
      status: normalized.status,
      assignedSiteId: normalized.assignedSiteId ?? null,
    });
    return normalized;
  }

  async deleteAsset(assetId: string) {
    const asset = this.assets().find((entry) => entry.id === assetId);
    if (!asset) throw new Error('Asset not found.');

    if (this.supabase) {
      const { error } = await this.supabase.from('assets').update({ lifecycle_state: 'disposed', status: 'Expired' }).eq('id', assetId);
      if (error) throw error;
    }

    this.assets.update((assets) => assets.filter((entry) => entry.id !== assetId));
    await this.persistLocalWorkspace();
    await this.logActivity('asset_deleted', 'asset', assetId, {
      httpMethod: 'DELETE',
      friendlyAction: 'Asset record deleted',
      registrationNumber: asset.registrationNumber ?? null,
    });
  }

  previewAssetCsv(csv: string): AssetImportPreview {
    const lines = csv.split(/\r?\n/).filter((line) => line.trim());
    if (lines.length < 2) {
      return { validAssets: [], conflicts: [{ rowNumber: 1, identifier: '', reason: 'CSV requires a header and at least one data row.' }], totalRows: 0 };
    }

    const headers = this.parseCsvLine(lines[0]).map((header) => header.trim().toLowerCase());
    const valueFor = (values: string[], aliases: string[]) => {
      const index = aliases.map((alias) => headers.indexOf(alias)).find((candidate) => candidate >= 0) ?? -1;
      return index >= 0 ? values[index]?.trim() || '' : '';
    };
    const validAssets: VehicleAsset[] = [];
    const conflicts: AssetImportPreview['conflicts'] = [];
    const identifiers = new Set<string>();
    for (const asset of this.assets()) {
      [asset.registrationNumber, asset.serialNumber, asset.vin].filter(Boolean).forEach((value) => identifiers.add(value!.trim().toUpperCase()));
    }

    lines.slice(1).forEach((line, index) => {
      const rowNumber = index + 2;
      const values = this.parseCsvLine(line);
      const registrationNumber = valueFor(values, ['registrationnumber', 'numberplate', 'registration', 'plate']).toUpperCase();
      const serialNumber = valueFor(values, ['serialnumber', 'serial']).toUpperCase();
      const vin = valueFor(values, ['vin', 'chassisnumber', 'chassis']).toUpperCase();
      const make = valueFor(values, ['make']);
      const model = valueFor(values, ['model']);
      const licenseExpiry = valueFor(values, ['licenseexpiry', 'compliancedate', 'expiry']);
      const suppliedIdentifiers = [registrationNumber, serialNumber, vin].filter(Boolean);
      const identifier = suppliedIdentifiers.join(' / ');

      if (!suppliedIdentifiers.length || !make || !model || !/^\d{4}-\d{2}-\d{2}$/.test(licenseExpiry)) {
        conflicts.push({ rowNumber, identifier, reason: 'At least one identifier, make, model, and a YYYY-MM-DD compliance date are required.' });
        return;
      }
      const duplicate = suppliedIdentifiers.find((value) => identifiers.has(value));
      if (duplicate) {
        conflicts.push({ rowNumber, identifier: duplicate, reason: 'Identifier already exists in the register or import file.' });
        return;
      }

      suppliedIdentifiers.forEach((value) => identifiers.add(value));
      const typeValue = valueFor(values, ['type', 'assetclass']).toLowerCase();
      const type: VehicleAsset['type'] = typeValue.includes('yellow') ? 'Yellow Metal' : typeValue.includes('light') ? 'Light Vehicle' : 'Heavy Duty';
      validAssets.push({
        id: '', organizationId: SENATLA_TRADING_ORGANIZATION_ID,
        registrationNumber: registrationNumber || undefined, serialNumber: serialNumber || undefined, vin: vin || undefined,
        make, model, type, assetClass: valueFor(values, ['assetclass']) || type, licenseExpiry,
        status: 'Active', lifecycleState: 'active',
        assignedSiteId: valueFor(values, ['assignedsiteid', 'siteid']) || undefined,
        custodianName: valueFor(values, ['custodianname', 'custodian']) || undefined,
        notes: valueFor(values, ['notes']) || undefined,
      });
    });

    return { validAssets, conflicts, totalRows: lines.length - 1 };
  }

  async commitAssetImport(preview: AssetImportPreview) {
    if (preview.conflicts.length) throw new Error('Resolve all import conflicts before committing assets.');
    for (const asset of preview.validAssets) await this.saveAsset(asset);
    await this.logActivity('asset_import_committed', 'asset_import', this.createId(), { count: preview.validAssets.length });
  }

  reviewAssetSiteTransfer(assetId: string, siteId: string) {
    return planAssetSiteTransfer({
      assetId,
      targetSiteId: siteId,
      assets: this.assets(),
      sites: this.sites(),
      compliance: this.assetComplianceRecords(),
      workOrders: this.assetWorkOrders(),
    });
  }

  async transferAsset(
    assetId: string,
    toSiteId?: string,
    toCustodian?: string,
    notes?: string,
    decision: AssignmentDecision = 'accept',
    reasonCode = '',
  ) {
    if (!toSiteId) throw new Error('Select an active target site.');
    const review = this.reviewAssetSiteTransfer(assetId, toSiteId);
    this.assertAssignmentDecision(review, decision, reasonCode);
    if (!this.supabase) throw new Error('Controlled assignment requires the real Supabase runtime.');

    const { error } = await this.supabase.rpc('apply_asset_site_transfer', {
      p_asset_id: assetId,
      p_target_site_id: toSiteId,
      p_to_custodian: toCustodian?.trim() || null,
      p_handover_notes: notes?.trim() || null,
      p_decision: decision,
      p_reason_code: reasonCode || null,
    });
    if (error) throw error;
    if (decision !== 'reject') this.assets.update((assets) => assets.map((asset) => asset.id === assetId ? { ...asset, assignedSiteId: toSiteId, custodianName: toCustodian?.trim() || undefined } : asset));
    return review;
  }
  async saveComplianceRecord(record: AssetComplianceRecord) {
    const normalized: AssetComplianceRecord = {
      ...record, id: record.id || this.createId(), organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      referenceNumber: record.referenceNumber?.trim() || undefined, documentPath: record.documentPath?.trim() || undefined,
      notes: record.notes?.trim() || undefined, status: this.complianceStatus(record.expiresAt, record.status),
    };
    if (!this.assets().some((asset) => asset.id === normalized.assetId)) throw new Error('Select a valid asset.');
    if (this.supabase) {
      const { error } = await this.supabase.from('asset_compliance_records').upsert({
        id: normalized.id, organization_id: normalized.organizationId, asset_id: normalized.assetId,
        compliance_type: normalized.complianceType, reference_number: normalized.referenceNumber ?? null,
        issued_at: normalized.issuedAt ?? null, expires_at: normalized.expiresAt ?? null, status: normalized.status,
        document_path: normalized.documentPath ?? null, notes: normalized.notes ?? null,
      });
      if (error) throw error;
    }
    this.assetComplianceRecords.update((records) => [normalized, ...records.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity('asset_compliance_saved', 'asset_compliance', normalized.id, { assetId: normalized.assetId, status: normalized.status });
  }

  async recordMeterReading(reading: AssetMeterReading) {
    const normalized = { ...reading, id: reading.id || this.createId(), organizationId: SENATLA_TRADING_ORGANIZATION_ID, reading: Number(reading.reading), recordedBy: reading.recordedBy || this.auth.displayName(), recordedAt: reading.recordedAt || new Date().toISOString() };
    if (!Number.isFinite(normalized.reading) || normalized.reading < 0) throw new Error('Meter reading must be zero or greater.');
    const latest = this.assetMeterReadings().filter((entry) => entry.assetId === normalized.assetId && entry.meterType === normalized.meterType).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt))[0];
    if (latest && normalized.reading < latest.reading) throw new Error('Meter readings cannot decrease.');
    if (this.supabase) {
      const { error } = await this.supabase.from('asset_meter_readings').insert({ id: normalized.id, organization_id: normalized.organizationId, asset_id: normalized.assetId, meter_type: normalized.meterType, reading: normalized.reading, recorded_at: normalized.recordedAt, recorded_by: normalized.recordedBy, source: normalized.source });
      if (error) throw error;
    }
    this.assetMeterReadings.update((readings) => [normalized, ...readings]);
    await this.persistLocalWorkspace();
    await this.logActivity('asset_meter_recorded', 'asset_meter', normalized.id, { assetId: normalized.assetId, reading: normalized.reading });
  }

  async saveWorkOrder(workOrder: AssetWorkOrder) {
    const normalized: AssetWorkOrder = { ...workOrder, id: workOrder.id || this.createId(), organizationId: SENATLA_TRADING_ORGANIZATION_ID, title: workOrder.title.trim(), description: workOrder.description?.trim() || undefined, cost: Number(workOrder.cost || 0), completedAt: workOrder.status === 'completed' ? workOrder.completedAt || new Date().toISOString() : null };
    if (!normalized.title || normalized.cost < 0) throw new Error('Work-order title and a non-negative cost are required.');
    if (this.supabase) {
      const { error } = await this.supabase.from('asset_work_orders').upsert({ id: normalized.id, organization_id: normalized.organizationId, asset_id: normalized.assetId, title: normalized.title, description: normalized.description ?? null, status: normalized.status, priority: normalized.priority, due_at: normalized.dueAt ?? null, completed_at: normalized.completedAt ?? null, cost: normalized.cost });
      if (error) throw error;
    }
    this.assetWorkOrders.update((orders) => [normalized, ...orders.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity('asset_work_order_saved', 'asset_work_order', normalized.id, { assetId: normalized.assetId, status: normalized.status });
  }

  async saveMaintenancePlan(plan: AssetMaintenancePlan) {
    const normalized: AssetMaintenancePlan = { ...plan, id: plan.id || this.createId(), organizationId: SENATLA_TRADING_ORGANIZATION_ID, name: plan.name.trim(), intervalDays: plan.intervalDays ? Number(plan.intervalDays) : null, intervalMeter: plan.intervalMeter ? Number(plan.intervalMeter) : null };
    if (!normalized.name || (!normalized.intervalDays && !normalized.intervalMeter)) throw new Error('Maintenance plans require a name and a date or meter interval.');
    if (this.supabase) {
      const { error } = await this.supabase.from('asset_maintenance_plans').upsert({ id: normalized.id, organization_id: normalized.organizationId, asset_id: normalized.assetId, name: normalized.name, interval_days: normalized.intervalDays, interval_meter: normalized.intervalMeter, meter_type: normalized.meterType ?? null, next_due_at: normalized.nextDueAt ?? null, next_due_meter: normalized.nextDueMeter ?? null, is_active: normalized.isActive });
      if (error) throw error;
    }
    this.assetMaintenancePlans.update((plans) => [normalized, ...plans.filter((entry) => entry.id !== normalized.id)]);
    await this.persistLocalWorkspace();
    await this.logActivity('asset_maintenance_plan_saved', 'asset_maintenance_plan', normalized.id, { assetId: normalized.assetId });
  }

  async enqueueOutbox(eventType: string, aggregateType: string, aggregateId: string, payload: Record<string, unknown>, idempotencyKey: string) {
    if (this.integrationOutbox().some((event) => event.idempotencyKey === idempotencyKey)) return;
    const event: IntegrationOutboxEvent = { id: this.createId(), organizationId: SENATLA_TRADING_ORGANIZATION_ID, eventType, aggregateType, aggregateId, payload, status: 'pending', idempotencyKey, attempts: 0, createdAt: new Date().toISOString(), processedAt: null };
    if (this.supabase) {
      const { error } = await this.supabase.from('integration_outbox').insert({ id: event.id, organization_id: event.organizationId, event_type: event.eventType, aggregate_type: event.aggregateType, aggregate_id: event.aggregateId, payload: event.payload, status: event.status, idempotency_key: event.idempotencyKey, attempts: event.attempts });
      if (error && error.code !== '23505') throw error;
    }
    this.integrationOutbox.update((events) => [event, ...events]);
    await this.persistLocalWorkspace();
  }

  async retryOutboxEvent(eventId: string) {
    const event = this.integrationOutbox().find((entry) => entry.id === eventId);
    if (!event) throw new Error('Outbox event not found.');
    if (event.status !== 'failed') throw new Error('Only failed outbox events can be retried.');
    if (event.attempts >= 2) throw new Error('Repeated failure requires escalation with the original audit reference.');
    if (this.supabase) {
      const { error } = await this.supabase.from('integration_outbox').update({ status: 'pending', processed_at: null }).eq('id', event.id).eq('status', 'failed').select('id').single();
      if (error) throw error;
    }
    const retried: IntegrationOutboxEvent = { ...event, status: 'pending', processedAt: null };
    this.integrationOutbox.update((events) => events.map((entry) => entry.id === event.id ? retried : entry));
    await this.persistLocalWorkspace();
    await this.logActivity('integration_outbox_retry_requested', 'integration_outbox', event.id, { idempotencyKey: event.idempotencyKey, attempts: event.attempts, lastError: event.lastError || null });
  }

  async retryAttendanceSubmission(submissionId: string) {
    const submission = this.attendanceQueue().find((entry) => entry.id === submissionId);
    if (!submission) throw new Error('Attendance submission not found.');
    if (submission.outcome !== 'retryable') throw new Error('Only retryable attendance submissions can be retried.');
    if (this.supabase) {
      const { data, error } = await this.supabase.from('queued_sync_submissions').update({ status: 'processing' }).eq('id', submissionId).select('id, organization_id, submitted_by, site_id, work_date, status, outcome, attempts, idempotency_key, last_error, diagnostic_context, created_at, processed_at').single();
      if (error || !data) throw error || new Error('Attendance retry returned no result.');
      const updated = this.mapAttendanceQueue(data as AttendanceQueueRow);
      this.attendanceQueue.update((entries) => entries.map((entry) => entry.id === updated.id ? updated : entry));
      return updated;
    }
    const updated: AttendanceQueueSubmission = { ...submission, status: 'completed', outcome: 'accepted', attempts: submission.attempts + 1, lastError: null, processedAt: new Date().toISOString() };
    this.attendanceQueue.update((entries) => entries.map((entry) => entry.id === updated.id ? updated : entry));
    await this.persistLocalWorkspace();
    return updated;
  }
  async ensurePayrollPeriod(month: number, year: number) {
    const periodKey = `${year}-${`${month + 1}`.padStart(2, '0')}`;
    let period = this.payrollPeriods().find((entry) => entry.periodKey === periodKey);
    if (period) return period;

    period = {
      id: this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      periodKey,
      month,
      year,
      status: 'open',
      lockedAt: null,
      lockedBy: null,
    };

    if (this.supabase) {
      const { error } = await this.supabase.from('payroll_periods').upsert({
        id: period.id,
        organization_id: SENATLA_TRADING_ORGANIZATION_ID,
        period_key: period.periodKey,
        month: period.month,
        year: period.year,
        status: period.status,
        locked_at: period.lockedAt,
        locked_by: period.lockedBy,
      });
      if (error) throw error;
    }

    this.payrollPeriods.update((periods) => [period!, ...periods.filter((entry) => entry.periodKey !== periodKey)]);
    await this.persistLocalWorkspace();
    return period;
  }

  async setPayrollPeriodStatus(month: number, year: number, status: PayrollPeriodStatus) {
    const current = await this.ensurePayrollPeriod(month, year);
    if (current.status === 'exported' && status !== 'exported') {
      throw new Error('Exported payroll periods are immutable.');
    }
    if (current.status === 'locked' && status === 'open') {
      throw new Error('Locked payroll periods cannot be reopened.');
    }
    const next: PayrollPeriod = {
      ...current,
      status,
      lockedAt: status === 'locked' || status === 'exported' ? new Date().toISOString() : null,
      lockedBy: status === 'locked' || status === 'exported' ? this.auth.displayName() : null,
    };

    if (this.supabase) {
      const { error } = await this.supabase.from('payroll_periods').upsert({
        id: next.id,
        organization_id: SENATLA_TRADING_ORGANIZATION_ID,
        period_key: next.periodKey,
        month: next.month,
        year: next.year,
        status: next.status,
        locked_at: next.lockedAt,
        locked_by: next.lockedBy,
      });
      if (error) throw error;
    }

    this.payrollPeriods.update((periods) => [next, ...periods.filter((entry) => entry.periodKey !== next.periodKey)]);
    await this.persistLocalWorkspace();
    await this.logActivity('payroll_period_updated', 'payroll_period', next.periodKey, { status });
  }

  async recordPayrollExport(periodKey: string, includeFullIds: boolean, fileName: string) {
    const period = this.payrollPeriods().find((entry) => entry.periodKey === periodKey);
    if (!period || period.status === 'open') {
      throw new Error('Lock the payroll period before exporting it.');
    }
    const record: PayrollExportRecord = {
      id: this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      periodKey,
      includeFullIds,
      requestedBy: this.auth.displayName(),
      fileName,
      createdAt: new Date().toISOString(),
    };

    if (this.supabase) {
      const { error } = await this.supabase.from('payroll_exports').insert({
        id: record.id,
        organization_id: SENATLA_TRADING_ORGANIZATION_ID,
        period_key: record.periodKey,
        include_full_ids: record.includeFullIds,
        requested_by: record.requestedBy,
        file_name: record.fileName,
      });
      if (error) throw error;
    }

    this.payrollExports.update((exports) => [record, ...exports]);
    await this.persistLocalWorkspace();
    await this.logActivity('payroll_export_created', 'payroll_export', record.id, {
      periodKey,
      includeFullIds,
      fileName,
    });
  }

  calculateMonthlyPayroll(empId: string, month: number, year: number) {
    const employee = this.employees().find((entry) => entry.id === empId);
    if (!employee) return null;

    let automatedDays = 0;
    Object.values(employee.logs).forEach((log) => {
      const date = new Date(log.date);
      if (date.getMonth() === month && date.getFullYear() === year && log.status === 'present') {
        automatedDays += 1;
      }
    });

    let adjustmentDays = 0;
    for (let week = 1; week <= 5; week += 1) {
      adjustmentDays += employee.adjustments[`${year}-${month}-${week}`] || 0;
    }

    const totalDays = Math.max(0, automatedDays + adjustmentDays);
    const effectiveHourlyRate = this.getEffectiveEmployeeHourlyRate(employee);
    const effectiveDailyWage = employee.basicRate > 0 ? employee.basicRate : effectiveHourlyRate * 8;
    const grossWages = totalDays * effectiveDailyWage;
    let totalAllowances = 0;
    let totalDeductions = 0;

    this.financialTypes().forEach((type) => {
      if (!type.isActive) return;
      const amount = employee.financials[type.id] || 0;
      if (type.category === 'Allowance') totalAllowances += amount;
      if (type.category === 'Deduction') totalDeductions += amount;
    });

    const uifDeduction = (grossWages + totalAllowances) * 0.01;
    const totalEarnings = grossWages + totalAllowances;
    const netPay = totalEarnings - uifDeduction - totalDeductions - (employee.salaryAdvances || 0);

    return {
      daysWorked: totalDays,
      automatedDays,
      adjustmentDays,
      grossWages,
      allowances: totalAllowances,
      deductions: totalDeductions,
      salaryAdvances: employee.salaryAdvances || 0,
      uifDeduction,
      totalEarnings,
      netPay,
    };
  }

  generatePayrollCsv(month: number, year: number, includeFullIds: boolean) {
    const header = 'ID Number,Surname,First Name,Site,Days Worked,Manual Adj,Basic Rate,Gross Wage,Allowances,Deductions,Advances,UIF Deduction,Net Pay\n';
    const rows = this.activeEmployees().map((employee) => {
      const payroll = this.calculateMonthlyPayroll(employee.id, month, year);
      if (!payroll) return '';
      const idNumber = includeFullIds ? employee.idNumber : this.maskIdNumber(employee.idNumber);
      const siteName = this.sites().find((site) => site.id === employee.siteId)?.name || 'Unknown';
      return `${idNumber},${employee.surname},${employee.firstName},${siteName},${payroll.daysWorked},${payroll.adjustmentDays},${employee.basicRate},${payroll.grossWages},${payroll.allowances},${payroll.deductions},${payroll.salaryAdvances},${payroll.uifDeduction.toFixed(2)},${payroll.netPay.toFixed(2)}`;
    }).join('\n');
    return header + rows;
  }

  maskIdNumber(idNumber: unknown): string {
    if (typeof idNumber === 'number' && Number.isSafeInteger(idNumber)) {
      return this.maskIdNumber(String(idNumber));
    }
    if (typeof idNumber !== 'string' || !idNumber.trim()) return 'Unavailable';
    const trimmed = idNumber.trim();
    if (/^UAT-EMP-\d{4,}$/i.test(trimmed)) return trimmed;
    if (trimmed.length <= 4) return trimmed;
    return `${trimmed.slice(0, 2)}${'*'.repeat(Math.max(trimmed.length - 4, 0))}${trimmed.slice(-2)}`;
  }

  getSiteName(id: string) {
    return this.sites().find((site) => site.id === id)?.name || 'Unassigned';
  }

  isExpired(dateStr: string) {
    return new Date(`${dateStr}T00:00:00`).getTime() < new Date().getTime();
  }

  getBaselineRate(role: string): number {
    const config = this.designationRates().find(
      (r) => r.role.toLowerCase() === role.toLowerCase()
    );
    return config ? config.baselineHourlyRate : 180;
  }

  getEffectiveEmployeeHourlyRate(employee: Employee): number {
    if (employee.hasRateOverride && typeof employee.rateOverride === 'number' && employee.rateOverride > 0) {
      return employee.rateOverride;
    }
    if (typeof employee.hourlyRate === 'number' && employee.hourlyRate > 0) {
      return employee.hourlyRate;
    }
    if (employee.basicRate > 0) {
      return Math.round(employee.basicRate / 8);
    }
    return this.getBaselineRate(employee.role || employee.designation || 'General Worker');
  }

  updateDesignationBaselineRate(role: string, hourlyRate: number): void {
    const rate = Number(hourlyRate);
    if (!Number.isFinite(rate) || rate < 0) return;
    this.designationRates.update((list) =>
      list.map((item) =>
        item.role.toLowerCase() === role.toLowerCase()
          ? { ...item, baselineHourlyRate: rate }
          : item
      )
    );
    this.saveDesignationRates();
    void this.persistLocalWorkspace();
  }

  private loadStoredDesignationRates(): DesignationRateConfig[] {
    try {
      const raw = sessionStorage.getItem('senatla_designation_rates_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return DEFAULT_DESIGNATION_RATES;
  }

  private saveDesignationRates(): void {
    try {
      sessionStorage.setItem('senatla_designation_rates_v1', JSON.stringify(this.designationRates()));
    } catch {}
  }

  canReviewApproval(request: ApprovalRequest): boolean {
    const session = this.auth.currentSession();
    return !!session && session.userId !== request.requestedBy && request.status === 'pending'
      && (this.supabase ? this.auth.role() === 'director' : this.isOfficeAdmin() || this.auth.role() === 'director');
  }

  canApproveApproval(request: ApprovalRequest): boolean {
    return this.canReviewApproval(request) && (
      request.requestType !== 'asset_return_to_service' || !this.supabase || this.auth.isDeveloperDirector()
    );
  }

  retryPendingApprovals() {
    return this.readPendingApprovals(this.approvalRetryAppend);
  }

  async readPendingApprovals(append = false): Promise<void> {
    const client = this.supabase;
    const scope = this.workspaceScope;
    const current = this.approvalPage();
    if (!client || !scope || !current || (append && (!current.nextCursor || this.approvalLoading() || this.isLoading()))) return;

    const id = ++this.approvalReadSequence;
    this.approvalLoading.set(true);
    try {
      const page = await loadPendingApprovalPage(client, append ? current.nextCursor : null, this.developerOfficeApprovalView());
      if (id !== this.approvalReadSequence || scope !== this.currentWorkspaceScope()) return;
      const mapped = (page.rows as ApprovalRequestRow[]).map((row) => this.mapApproval(row));
      if (append && page.count !== current.count) {
        await this.readPendingApprovals();
        return;
      }
      const rows = append ? [...new Map([...current.rows, ...mapped].map((row) => [row.id, row])).values()] : mapped;
      this.approvalPage.set({ ...page, rows });
      this.approvalError.set('');
    } catch (error) {
      if (id !== this.approvalReadSequence || scope !== this.currentWorkspaceScope()) return;
      if (this.isWorkspaceAccessError(error)) this.invalidateWorkspaceAccess();
      else {
        this.approvalRetryAppend = append;
        this.approvalError.set('Pending approvals could not be refreshed. Showing the last loaded count and rows.');
      }
    } finally {
      if (id === this.approvalReadSequence) this.approvalLoading.set(false);
    }
  }

  async readApprovalHistory(): Promise<void> {
    const client = this.supabase;
    const scope = this.workspaceScope;
    if (!client || !scope || this.approvalHistoryLoading()
      || this.collectionCompleteness()['approval_requests'] !== 'on-demand') return;

    const id = ++this.historyReadSequence;
    this.approvalHistoryLoading.set(true);
    this.approvalHistoryError.set('');
    try {
      const { data, count, error } = await client.from('approval_requests')
        .select(APPROVAL_COLUMNS, { count: 'exact' })
        .neq('status', 'pending')
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .limit(APPROVAL_HISTORY_LIMIT);
      if (error) throw error;
      if (id !== this.historyReadSequence || scope !== this.currentWorkspaceScope()) return;
      this.approvalHistoryState.set({ rows: (data as unknown as ApprovalRequestRow[]).map((row) => this.mapApproval(row)), count });
    } catch (error) {
      if (id !== this.historyReadSequence || scope !== this.currentWorkspaceScope()) return;
      if (this.isWorkspaceAccessError(error)) this.invalidateWorkspaceAccess();
      else this.approvalHistoryError.set('Recent approval history could not be refreshed.');
    } finally {
      if (id === this.historyReadSequence) this.approvalHistoryLoading.set(false);
    }
  }

  private invalidateWorkspaceAccess() {
    ++this.loadSequence;
    this.clearLoadedWorkspace();
    this.loadingState.set(false);
    this.errorState.set('Unable to load office workspace. Please retry.');
  }

  private isWorkspaceAccessError(error: unknown): boolean {
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '';
    return ['42501', 'PGRST301', 'PGRST302'].includes(code);
  }

  private refreshApprovalReads(scope: string | null) {
    if (!scope || scope !== this.currentWorkspaceScope()) return Promise.resolve();
    if (this.approvalHistoryState() || this.approvalHistoryLoading()) {
      ++this.historyReadSequence;
      this.approvalHistoryLoading.set(false);
      void this.readApprovalHistory();
    }
    return this.readPendingApprovals();
  }

  private currentWorkspaceScope(): string | null {
    const session = this.auth.session();
    const role = this.auth.role();
    if (!this.auth.isReady() || !session || !role || !['site', 'office', 'director'].includes(role)) return null;
    return JSON.stringify([session.userId, session.organizationId, role, [...(session.permittedSiteIds || [])].sort(), session.mustChangePassword === true, this.developerOfficeApprovalView()]);
  }

  async retryWorkspaceLoad(): Promise<void> {
    if (this.loadingState()) return;
    await this.loadWorkspace(this.currentWorkspaceScope());
  }

  private clearLoadedWorkspace(): void {
    ++this.approvalReadSequence;
    ++this.historyReadSequence;
    this.approvalPage.set(null);
    this.approvalHistoryState.set(null);
    this.collectionCompletenessState.set({});
    this.approvalLoading.set(false);
    this.approvalError.set('');
    this.approvalHistoryLoading.set(false);
    this.approvalHistoryError.set('');
    const empty: OfficeAdminWorkspace = {
      users: [], sites: [], groups: [], employees: [], employeeOnboarding: [], ppeIssues: [],
      financialTypes: [], issues: [], assets: [], assetCustodyEvents: [], assetComplianceRecords: [],
      assetMeterReadings: [], assetWorkOrders: [], assetMaintenancePlans: [], assetFuelEntries: [],
      vendorAccounts: [], vendorInvoices: [], integrationOutbox: [], attendanceQueue: [], activity: [],
      payrollPeriods: [], payrollExports: [], approvals: [], savedViews: [], organizations: [], anomalies: [],
      directorReports: [],
    };
    this.applyWorkspace(empty);
    this.organizations.set([]);
    this.hydratedState.set(false);
  }

  private async loadWorkspace(scope: string | null) {
    const loadId = ++this.loadSequence;
    if (scope !== this.workspaceScope) this.clearLoadedWorkspace();
    this.workspaceScope = scope;
    const approvalReadId = ++this.approvalReadSequence;
    this.approvalLoading.set(false);
    this.errorState.set('');
    this.loadingState.set(!!scope);
    if (!scope) return;

    try {
      const remote = this.supabase ? await this.loadFromSupabase() : null;
      if (loadId !== this.loadSequence || scope !== this.currentWorkspaceScope()) return;
      this.applyWorkspace(remote ?? this.loadFromLocal());
      this.collectionCompletenessState.set(remote?.completeness ?? {});
      if (approvalReadId === this.approvalReadSequence) {
        this.approvalPage.set(remote?.approvalPage ?? null);
        this.approvalError.set('');
      }
      this.hydratedState.set(true);
    } catch (error) {
      if (loadId !== this.loadSequence || scope !== this.currentWorkspaceScope()) return;
      // A rejected refresh must never replace operational records with demo defaults.
      // Authorization failures also invalidate the previous snapshot.
      if (this.isWorkspaceAccessError(error)) this.clearLoadedWorkspace();
      this.errorState.set('Unable to load office workspace. Please retry.');
    } finally {
      if (loadId === this.loadSequence) this.loadingState.set(false);
    }
  }

  private async loadFromSupabase(): Promise<LoadedOfficeWorkspace> {
    const role = this.auth.role();
    const { rows, completeness, pendingApprovals } = await loadOfficeWorkspace(this.supabase!, role === 'office' || role === 'director', this.developerOfficeApprovalView());
    const profileResult = { data: rows['profiles'] };
    const siteResult = { data: rows['sites'] };
    const groupResult = { data: rows['employee_groups'] };
    const employeeResult = { data: rows['employees'] };
    const onboardingResult = { data: rows['employee_onboarding_records'] };
    const ppeResult = { data: rows['ppe_issue_records'] };
    const financialTypeResult = { data: rows['financial_types'] };
    const issueResult = { data: rows['issues'] };
    const assetResult = { data: rows['assets'] };
    const activityResult = { data: rows['admin_activity_log'] };
    const payrollPeriodResult = { data: rows['payroll_periods'] };
    const payrollExportResult = { data: rows['payroll_exports'] };
    const approvalResult = { data: rows['approval_requests'] };
    const savedViewResult = { data: rows['saved_admin_views'] };
    const organizationResult = { data: rows['organizations'] };
    const custodyResult = { data: rows['asset_custody_events'] };
    const complianceResult = { data: rows['asset_compliance_records'] };
    const meterResult = { data: rows['asset_meter_readings'] };
    const workOrderResult = { data: rows['asset_work_orders'] };
    const maintenancePlanResult = { data: rows['asset_maintenance_plans'] };
    const fuelResult = { data: rows['asset_fuel_entries'] };
    const vendorResult = { data: rows['vendor_accounts'] };
    const vendorInvoiceResult = { data: rows['vendor_invoice_records'] };
    const outboxResult = { data: rows['integration_outbox'] };
    const attendanceQueueResult = { data: rows['queued_sync_submissions'] };
    const issueEventResult = { data: rows['issue_events'] };

    return {
      completeness,
      approvalPage: pendingApprovals && {
        ...pendingApprovals,
        rows: (pendingApprovals.rows as ApprovalRequestRow[]).map((row) => this.mapApproval(row)),
      },
      users: (profileResult.data as ProfileRow[]).map((row) => this.mapProfile(row)),
      sites: (siteResult.data as SiteRow[]).map((row) => this.mapSite(row)),
      groups: (groupResult.data as GroupRow[]).filter((row) => row.is_active).map((row) => ({ id: row.id, name: row.name })),
      employees: (employeeResult.data as EmployeeRow[]).map((row) => this.mapEmployee(row)),
      employeeOnboarding: (onboardingResult.data as EmployeeOnboardingRow[]).map((row) => ({ id: row.id, organizationId: row.organization_id, employeeId: row.employee_id, criminalCheckStatus: row.criminal_check_status, fingerprintCheckStatus: row.fingerprint_check_status, medicalStatus: row.medical_status, redTicketNumber: row.red_ticket_number, redTicketIssuedAt: row.red_ticket_issued_at, redTicketExpiresAt: row.red_ticket_expires_at, notes: row.notes || '', updatedAt: row.updated_at })),
      ppeIssues: (ppeResult.data as PpeIssueRow[]).map((row) => ({ id: row.id, organizationId: row.organization_id, employeeId: row.employee_id, itemType: row.item_type, brand: row.brand || '', size: row.size, unitCost: row.unit_cost, orderDate: row.order_date, collectionDate: row.collection_date, status: row.status, requestedAt: row.requested_at, officeConfirmedAt: row.office_confirmed_at, officeConfirmedBy: row.office_confirmed_by, employeeConfirmedAt: row.employee_confirmed_at, employeeConfirmedBy: row.employee_confirmed_by })),
      financialTypes: (financialTypeResult.data as FinancialTypeRow[]).map((row) => this.mapFinancialType(row)),
      issues: (issueResult.data as IssueRow[]).map((row) => this.mapIssue(
        row,
        (issueEventResult.data as IssueEventRow[]).filter((event) => event.issue_id === row.id).map((event) => this.mapIssueEvent(event)),
      )),
      assets: (assetResult.data as AssetRow[]).map((row) => this.mapAsset(row)),
      assetCustodyEvents: (custodyResult.data as AssetCustodyRow[]).map((row) => this.mapCustody(row)),
      assetComplianceRecords: (complianceResult.data as AssetComplianceRow[]).map((row) => this.mapCompliance(row)),
      assetMeterReadings: (meterResult.data as AssetMeterRow[]).map((row) => this.mapMeter(row)),
      assetWorkOrders: (workOrderResult.data as AssetWorkOrderRow[]).map((row) => this.mapWorkOrder(row)),
      assetMaintenancePlans: (maintenancePlanResult.data as AssetPlanRow[]).map((row) => this.mapMaintenancePlan(row)),
      assetFuelEntries: (fuelResult.data as AssetFuelRow[]).map((row) => ({ id: row.id, organizationId: row.organization_id, assetId: row.asset_id, fuelDate: row.fuel_date, litres: row.litres, unitCost: row.unit_cost, totalCost: row.total_cost, odometerKm: row.odometer_km, engineHours: row.engine_hours, supplier: row.supplier || '', referenceNumber: row.reference_number || '', recordedBy: row.recorded_by, createdAt: row.created_at })),
      vendorAccounts: (vendorResult.data as VendorAccountRow[]).map((row) => mapVendorAccount(row)),
      vendorInvoices: (vendorInvoiceResult.data as VendorInvoiceRow[]).map((row) => mapVendorInvoice(row)),
      integrationOutbox: (outboxResult.data as OutboxRow[]).map((row) => this.mapOutbox(row)),
      attendanceQueue: (attendanceQueueResult.data as AttendanceQueueRow[]).map((row) => this.mapAttendanceQueue(row)),
      activity: (activityResult.data as ActivityRow[]).map((row) => this.mapActivity(row)),
      payrollPeriods: (payrollPeriodResult.data as PayrollPeriodRow[]).map((row) => this.mapPayrollPeriod(row)),
      payrollExports: (payrollExportResult.data as PayrollExportRow[]).map((row) => this.mapPayrollExport(row)),
      approvals: (approvalResult.data as ApprovalRequestRow[]).map((row) => this.mapApproval(row)),
      savedViews: (savedViewResult.data as SavedViewRow[]).map((row) => this.mapSavedView(row)),
      organizations: (organizationResult.data as OrganizationRow[]).map((row) => this.mapOrganization(row)),
      anomalies: [],
    };
  }

  private loadFromLocal(): OfficeAdminWorkspace {
    try {
      const raw = sessionStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return this.createDefaultWorkspace();
      const jsonStr = raw.startsWith('{') ? raw : decryptSensitiveWorkspaceData(raw);
      const parsed = JSON.parse(jsonStr) as OfficeAdminWorkspace;
      if (parsed && Array.isArray(parsed.assets)) {
        const existingIds = new Set(parsed.assets.map((a) => a.id));
        const missingClientAssets = CLIENT_INITIAL_ASSETS.filter((a) => !existingIds.has(a.id));
        if (missingClientAssets.length > 0) {
          parsed.assets = [...parsed.assets, ...missingClientAssets];
        }
      }
      return parsed;
    } catch {
      return this.createDefaultWorkspace();
    }
  }

  private applyWorkspace(workspace: OfficeAdminWorkspace) {
    const requiredLists: (keyof OfficeAdminWorkspace)[] = ['users', 'sites', 'groups', 'employees', 'financialTypes', 'issues', 'assets', 'activity', 'payrollPeriods', 'payrollExports', 'approvals', 'savedViews'];
    if (!workspace || requiredLists.some((key) => !Array.isArray(workspace[key]))) {
      throw new Error('Workspace response is incomplete.');
    }
    // Prepare every transformation before publishing any of the new snapshot.
    const sites = workspace.sites.map((site) => ({ ...site, organizationId: SENATLA_TRADING_ORGANIZATION_ID }));
    const employees = workspace.employees.map((employee) => ({ ...employee, organizationId: SENATLA_TRADING_ORGANIZATION_ID }));
    const issues = workspace.issues.map((issue) => ({ ...issue, organizationId: SENATLA_TRADING_ORGANIZATION_ID }));
    const assets = workspace.assets.map((asset) => this.normalizeAsset(asset));
    this.users.set(workspace.users);
    this.sites.set(sites);
    this.groups.set(workspace.groups);
    this.employees.set(employees);
    this.employeeOnboarding.set(workspace.employeeOnboarding || []);
    this.ppeIssues.set(workspace.ppeIssues || []);
    this.financialTypes.set(workspace.financialTypes);
    this.issues.set(issues);
    this.assets.set(assets);
    this.assetCustodyEvents.set(workspace.assetCustodyEvents || []);
    this.assetComplianceRecords.set(workspace.assetComplianceRecords || []);
    this.assetMeterReadings.set(workspace.assetMeterReadings || []);
    this.assetWorkOrders.set(workspace.assetWorkOrders || []);
    this.assetMaintenancePlans.set(workspace.assetMaintenancePlans || []);
    this.assetFuelEntries.set(workspace.assetFuelEntries || []);
    this.vendorAccounts.set(workspace.vendorAccounts || []);
    this.vendorInvoices.set(workspace.vendorInvoices || []);
    this.integrationOutbox.set(workspace.integrationOutbox || []);
    this.attendanceQueue.set(workspace.attendanceQueue || []);
    this.activity.set(workspace.activity);
    this.payrollPeriods.set(workspace.payrollPeriods);
    this.payrollExports.set(workspace.payrollExports);
    this.approvals.set(workspace.approvals);
    this.savedViews.set(workspace.savedViews);
    this.organizations.set([SENATLA_TRADING_ORGANIZATION]);
    this.directorReports.set(workspace.directorReports || []);
    if (workspace.designationRates?.length) this.designationRates.set(workspace.designationRates);
  }

  private createDefaultWorkspace(): OfficeAdminWorkspace {
    return {
      users: [],
      sites: [
        { id: 'demo-workshop', organizationId: SENATLA_TRADING_ORGANIZATION_ID, name: 'Engineering Workshop', location: 'Main Operations Yard', isActive: true },
        { id: 'demo-head-office', organizationId: SENATLA_TRADING_ORGANIZATION_ID, name: 'Head Office', location: 'Corporate Campus', isActive: true },
      ],
      groups: [],
      employees: [],
      employeeOnboarding: [],
      ppeIssues: [],
      financialTypes: [
        { id: 'travel', name: 'Travel Allowance', category: 'Allowance', isActive: true, isSystem: true },
        { id: 'housing', name: 'Housing Allowance', category: 'Allowance', isActive: true, isSystem: true },
        { id: 'advance', name: 'Salary Advance', category: 'Deduction', isActive: true, isSystem: true },
      ],
      issues: [],
      assets: [
        {
          id: 'demo-excavator',
          organizationId: SENATLA_TRADING_ORGANIZATION_ID,
          serialNumber: 'CAT-320-EX-0042',
          make: 'Caterpillar',
          model: '320 Excavator',
          type: 'Yellow Metal',
          licenseExpiry: '2027-03-31',
          status: 'Active',
          lifecycleState: 'active',
          assignedSiteId: 'demo-workshop',
          custodianName: 'Engineering Team A',
          assetClass: 'Excavator',
          notes: 'Engineering heavy machinery demo record.',
        },
        {
          id: 'demo-truck',
          organizationId: SENATLA_TRADING_ORGANIZATION_ID,
          registrationNumber: 'SN 24 TR GP',
          vin: 'WDB9630201L123456',
          make: 'Mercedes-Benz',
          model: 'Actros 2645',
          type: 'Heavy Duty',
          licenseExpiry: '2026-11-30',
          status: 'Active',
          lifecycleState: 'active',
          assignedSiteId: 'demo-workshop',
          custodianName: 'Transport Team',
          assetClass: 'Prime mover',
          notes: 'Engineering transport fleet demo record.',
        },
        {
          id: 'demo-bakkie',
          organizationId: SENATLA_TRADING_ORGANIZATION_ID,
          registrationNumber: 'SN 18 LD GP',
          vin: 'AHTBA3CD606123456',
          make: 'Toyota',
          model: 'Hilux 2.4 GD-6',
          type: 'Light Vehicle',
          licenseExpiry: '2025-12-15',
          status: 'Expired',
          lifecycleState: 'maintenance',
          assignedSiteId: 'demo-head-office',
          custodianName: 'Office Operations',
          assetClass: 'Light vehicle',
          notes: 'Parent company light vehicle demo record.',
        },
        {
          id: 'demo-loader',
          organizationId: SENATLA_TRADING_ORGANIZATION_ID,
          serialNumber: 'VOL-L120H-0198',
          make: 'Volvo',
          model: 'L120H Loader',
          type: 'Yellow Metal',
          assetClass: 'Wheel loader',
          licenseExpiry: '2027-08-31',
          status: 'Active',
          lifecycleState: 'active',
          assignedSiteId: 'demo-workshop',
          custodianName: 'Plant Operations',
          notes: 'Engineering loader pilot asset.',
        },
        {
          id: 'demo-generator',
          organizationId: SENATLA_TRADING_ORGANIZATION_ID,
          serialNumber: 'GX690-0143',
          make: 'Honda',
          model: 'GX690 Generator',
          type: 'Heavy Duty',
          assetClass: 'Generator',
          licenseExpiry: '2027-01-31',
          status: 'Active',
          lifecycleState: 'active',
          assignedSiteId: 'demo-workshop',
          custodianName: 'Workshop Stores',
          notes: 'Portable general equipment pilot asset.',
        },
        {
          id: 'demo-compressor',
          organizationId: SENATLA_TRADING_ORGANIZATION_ID,
          serialNumber: 'AC-XAS185-2210',
          make: 'Atlas Copco',
          model: 'XAS 185 Compressor',
          type: 'Heavy Duty',
          assetClass: 'Compressor',
          licenseExpiry: '2026-07-15',
          status: 'Maintenance',
          lifecycleState: 'maintenance',
          assignedSiteId: 'demo-workshop',
          custodianName: 'Workshop Stores',
          notes: 'Portable compressor awaiting repair.',
        },
        ...CLIENT_INITIAL_ASSETS,
      ],
      assetCustodyEvents: [],
      assetComplianceRecords: [
        { id: 'demo-compliance-excavator', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-excavator', complianceType: 'inspection', referenceNumber: 'INSP-320-26', issuedAt: '2026-06-01', expiresAt: '2026-07-01', status: 'due' },
        { id: 'demo-compliance-loader', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-loader', complianceType: 'certification', referenceNumber: 'CERT-L120-26', issuedAt: '2026-04-10', expiresAt: '2027-04-10', status: 'valid' },
        { id: 'demo-roadworthy-bakkie', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-bakkie', complianceType: 'roadworthy', referenceNumber: 'RW-HILUX-25', issuedAt: '2025-01-12', expiresAt: '2025-12-15', status: 'expired' },
      ],
      assetMeterReadings: [
        { id: 'demo-meter-excavator', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-excavator', meterType: 'engine_hours', reading: 4820, recordedAt: '2026-06-26T06:30:00.000Z', recordedBy: 'Engineering Team A', source: 'manual' },
        { id: 'demo-meter-loader', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-loader', meterType: 'engine_hours', reading: 3165, recordedAt: '2026-06-25T15:10:00.000Z', recordedBy: 'Plant Operations', source: 'manual' },
        { id: 'demo-meter-truck', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-truck', meterType: 'odometer_km', reading: 184220, recordedAt: '2026-06-24T08:00:00.000Z', recordedBy: 'Transport Team', source: 'manual' },
      ],
      assetWorkOrders: [
        { id: 'demo-wo-excavator', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-excavator', title: 'Inspect hydraulic centre joint', description: 'Trace seepage found during pre-start inspection.', status: 'in_progress', priority: 'high', dueAt: '2026-06-29', completedAt: null, cost: 0 },
        { id: 'demo-wo-compressor', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-compressor', title: 'Repair compressor pressure fault', status: 'blocked', priority: 'critical', dueAt: '2026-06-28', completedAt: null, cost: 0 },
      ],
      assetMaintenancePlans: [
        { id: 'demo-plan-excavator', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-excavator', name: '500-hour service', intervalDays: null, intervalMeter: 500, meterType: 'engine_hours', nextDueAt: null, nextDueMeter: 5000, isActive: true },
        { id: 'demo-plan-loader', organizationId: SENATLA_TRADING_ORGANIZATION_ID, assetId: 'demo-loader', name: 'Monthly plant inspection', intervalDays: 30, intervalMeter: null, meterType: null, nextDueAt: '2026-07-10', nextDueMeter: null, isActive: true },
      ],
      assetFuelEntries: [],
      vendorAccounts: [],
      vendorInvoices: [],
      integrationOutbox: [],
      attendanceQueue: [],
      activity: [],
      payrollPeriods: [],
      payrollExports: [],
      approvals: [],
      savedViews: [],
      organizations: [SENATLA_TRADING_ORGANIZATION],
      anomalies: [],
      designationRates: this.loadStoredDesignationRates(),
    };
  }

  private async persistLocalWorkspace() {
    if (this.supabase) return;
    const serialized = JSON.stringify({
      users: this.users(),
      sites: this.sites(),
      groups: this.groups(),
      employees: this.employees(),
      employeeOnboarding: this.employeeOnboarding(),
      ppeIssues: this.ppeIssues(),
      financialTypes: this.financialTypes(),
      issues: this.issues(),
      assets: this.assets(),
      assetCustodyEvents: this.assetCustodyEvents(),
      assetComplianceRecords: this.assetComplianceRecords(),
      assetMeterReadings: this.assetMeterReadings(),
      assetWorkOrders: this.assetWorkOrders(),
      assetMaintenancePlans: this.assetMaintenancePlans(),
      assetFuelEntries: this.assetFuelEntries(),
      vendorAccounts: this.vendorAccounts(),
      vendorInvoices: this.vendorInvoices(),
      integrationOutbox: this.integrationOutbox(),
      attendanceQueue: this.attendanceQueue(),
      activity: this.activity(),
      payrollPeriods: this.payrollPeriods(),
      payrollExports: this.payrollExports(),
      approvals: this.approvals(),
      savedViews: this.savedViews(),
      organizations: this.organizations(),
      anomalies: this.anomalies(),
      directorReports: this.directorReports(),
      designationRates: this.designationRates(),
    } satisfies OfficeAdminWorkspace);
    sessionStorage.setItem(LOCAL_STORAGE_KEY, encryptSensitiveWorkspaceData(serialized));
  }

  private async logActivity(action: string, entityType: string, entityId: string, details?: Record<string, unknown>) {
    const session = this.auth.currentSession();
    if (!session) return;

    const event: AdminActivityEvent = {
      id: this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      action,
      entityType,
      entityId,
      actorId: session.userId,
      actorName: session.displayName,
      details: details ?? null,
      occurredAt: new Date().toISOString(),
    };

    if (this.supabase) {
      const { error } = await this.supabase.from('admin_activity_log').insert({
        id: event.id,
        organization_id: SENATLA_TRADING_ORGANIZATION_ID,
        actor_id: event.actorId,
        actor_name: event.actorName,
        action: event.action,
        entity_type: event.entityType,
        entity_id: event.entityId,
        details: event.details,
        occurred_at: event.occurredAt,
      });
      if (error) throw error;
    }

    this.activity.update((events) => [event, ...events].slice(0, 50));
    await this.persistLocalWorkspace();
  }

  private findDuplicateIds() {
    const counts = new Map<string, number>();
    for (const employee of this.employees()) {
      const id = String(employee.idNumber ?? '').trim();
      if (id) counts.set(id, (counts.get(id) || 0) + 1);
    }
    return [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id);
  }

  private normalizeEmployee(employee: Employee & { employmentStatus?: EmploymentStatus }) {
    return {
      ...employee,
      id: employee.id || this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      firstName: employee.firstName.trim(),
      surname: employee.surname.trim(),
      idNumber: employee.idNumber.trim(),
      companyNumber: employee.companyNumber?.trim() || undefined,
      designation: employee.designation?.trim() || undefined,
      siteId: employee.siteId.trim(),
      groupId: employee.groupId?.trim() || undefined,
      startDate: employee.startDate,
      basicRate: Number(employee.basicRate),
      payRateUnit: employee.payRateUnit ?? 'daily',
      safetyQualifications: [...(employee.safetyQualifications || [])],
      additionalFields: { ...(employee.additionalFields || {}) },
      salaryAdvances: Number(employee.salaryAdvances || 0),
      financials: { ...(employee.financials || {}) },
      logs: { ...(employee.logs || {}) },
      adjustments: { ...(employee.adjustments || {}) },
      taxRefNumber: employee.taxRefNumber?.trim() || undefined,
      employmentStatus: employee.employmentStatus ?? 'active',
    };
  }

  private normalizeIssue(issue: Issue & { severity?: IssueSeverity; ownerProfileId?: string | null; dueAt?: string | null }) {
    return {
      ...issue,
      id: issue.id || this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      siteId: issue.siteId,
      reportedBy: issue.reportedBy.trim(),
      description: issue.description.trim(),
      auditTrail: [...(issue.auditTrail || [])],
      severity: issue.severity ?? 'medium',
      ownerProfileId: issue.ownerProfileId ?? null,
      dueAt: issue.dueAt ?? null,
    };
  }

  private normalizeAsset(asset: VehicleAsset) {
    return {
      ...asset,
      id: asset.id || this.createId(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      registrationNumber: asset.registrationNumber?.trim().toUpperCase() || undefined,
      serialNumber: asset.serialNumber?.trim().toUpperCase() || undefined,
      vin: asset.vin?.trim().toUpperCase() || undefined,
      make: asset.make.trim(),
      model: asset.model.trim(),
      assignedSiteId: asset.assignedSiteId?.trim() || undefined,
      notes: asset.notes?.trim() || undefined,
      custodianName: asset.custodianName?.trim() || undefined,
      assetClass: asset.assetClass?.trim() || asset.type,
      lifecycleState: asset.lifecycleState ?? (asset.status === 'Maintenance' ? 'maintenance' : 'active'),
      retiredAt: asset.retiredAt ?? null,
      yearModel: asset.yearModel ?? undefined,
      dateAcquired: asset.dateAcquired ?? undefined,
      verificationStatus: asset.verificationStatus ?? (asset.verifiedAt ? 'verified' : 'unverified'),
      verifiedAt: asset.verifiedAt ?? null,
      verifiedBy: asset.verifiedBy ?? null,
      verificationMode: asset.verificationMode ?? undefined,
    };
  }

  private mapProfile(row: ProfileRow): ManagedUserProfile {
    return {
      id: row.id,
      username: row.username || '',
      displayName: row.display_name || '',
      role: row.role,
      isActive: row.is_active,
      createdAt: row.created_at,
    };
  }

  private mapSite(row: SiteRow): Site {
    return {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      name: row.name,
      location: row.location,
      managerId: row.manager_profile_id || undefined,
      teamName: row.team_name || undefined,
      jobNumber: row.job_number || undefined,
      estimatedDuration: row.estimated_duration || undefined,
      complianceChecklist: row.compliance_checklist || [],
      isActive: row.is_active,
    };
  }

  private mapEmployee(row: EmployeeRow): Employee {
    return {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      firstName: row.first_name,
      surname: row.surname,
      idNumber: row.id_number ?? '',
      companyNumber: row.company_number || undefined,
      role: row.role,
      designation: row.designation || row.role,
      siteId: row.site_id,
      groupId: row.group_id || undefined,
      startDate: row.start_date ?? '',
      basicRate: Number(row.basic_rate || 0),
      payRateUnit: row.pay_rate_unit || 'daily',
      safetyQualifications: row.safety_qualifications || [],
      additionalFields: row.additional_fields || {},
      ...decodeEmployeeRates(row.additional_fields),
      salaryAdvances: Number(row.salary_advances || 0),
      financials: row.financials || {},
      logs: row.logs || {},
      adjustments: row.adjustments || {},
      travelAllowance: Number(row.financials?.['travel'] || 0),
      housingAllowance: Number(row.financials?.['housing'] || 0),
      taxRefNumber: row.tax_ref_number || undefined,
    } as Employee;
  }

  private mapFinancialType(row: FinancialTypeRow): FinancialType {
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      isActive: row.is_active,
      isSystem: row.is_system,
    };
  }

  private mapIssue(row: IssueRow, events: IssueEvent[] = []): Issue {
    const issue = {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      siteId: row.site_id || '',
      reportedBy: row.reported_by,
      dateReported: new Date(row.created_at),
      category: row.category,
      description: row.description,
      status: row.status,
      auditTrail: Array.isArray(row.audit_trail)
        ? row.audit_trail.map((entry) => ({
            date: new Date(entry.date),
            action: entry.action,
            user: entry.user,
          }))
        : [],
      severity: row.severity,
      ownerProfileId: row.owner_profile_id,
      dueAt: row.due_at,
      version: Number(row.version || 1),
      events,
    };
    return issue as Issue;
  }

  private mapIssueEvent(row: IssueEventRow): IssueEvent {
    return {
      id: row.id,
      issueId: row.issue_id,
      eventType: row.event_type,
      fromStatus: row.from_status,
      toStatus: row.to_status,
      reason: row.reason,
      actorId: row.actor_id,
      actorName: row.actor_name,
      ownerProfileId: row.owner_profile_id,
      dueAt: row.due_at,
      occurredAt: row.occurred_at,
    };
  }

  private mapAsset(row: AssetRow): VehicleAsset {
    return {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      registrationNumber: row.registration_number || undefined,
      serialNumber: row.serial_number || undefined,
      vin: row.vin || undefined,
      make: row.make,
      model: row.model,
      type: row.type,
      licenseExpiry: row.license_expiry,
      status: row.status,
      assignedSiteId: row.assigned_site_id || undefined,
      notes: row.notes || undefined,
      custodianName: row.custodian_name || undefined,
      assetClass: row.asset_class || row.type,
      lifecycleState: row.lifecycle_state || 'active',
      retiredAt: row.retired_at,
      yearModel: (row as any).year_model ?? undefined,
      dateAcquired: (row as any).date_acquired ?? undefined,
      verificationStatus: (row as any).verification_status || ((row as any).verified_at ? 'verified' : 'unverified'),
      verifiedAt: (row as any).verified_at ?? null,
      verifiedBy: (row as any).verified_by ?? null,
      verificationMode: (row as any).verification_mode ?? undefined,
    };
  }

  private mapCustody(row: AssetCustodyRow): AssetCustodyEvent {
    return { id: row.id, organizationId: row.organization_id, assetId: row.asset_id, fromSiteId: row.from_site_id, toSiteId: row.to_site_id, fromCustodian: row.from_custodian, toCustodian: row.to_custodian, acceptedBy: row.accepted_by, occurredAt: row.occurred_at, notes: row.notes || undefined };
  }

  private mapCompliance(row: AssetComplianceRow): AssetComplianceRecord {
    return { id: row.id, organizationId: row.organization_id, assetId: row.asset_id, complianceType: row.compliance_type, referenceNumber: row.reference_number || undefined, issuedAt: row.issued_at, expiresAt: row.expires_at, status: this.complianceStatus(row.expires_at, row.status), documentPath: row.document_path || undefined, notes: row.notes || undefined };
  }

  private mapMeter(row: AssetMeterRow): AssetMeterReading {
    return { id: row.id, organizationId: row.organization_id, assetId: row.asset_id, meterType: row.meter_type, reading: Number(row.reading), recordedAt: row.recorded_at, recordedBy: row.recorded_by, source: row.source };
  }

  private mapWorkOrder(row: AssetWorkOrderRow): AssetWorkOrder {
    return { id: row.id, organizationId: row.organization_id, assetId: row.asset_id, title: row.title, description: row.description || undefined, status: row.status, priority: row.priority, dueAt: row.due_at, completedAt: row.completed_at, cost: Number(row.cost || 0) };
  }

  private mapMaintenancePlan(row: AssetPlanRow): AssetMaintenancePlan {
    return { id: row.id, organizationId: row.organization_id, assetId: row.asset_id, name: row.name, intervalDays: row.interval_days, intervalMeter: row.interval_meter, meterType: row.meter_type, nextDueAt: row.next_due_at, nextDueMeter: row.next_due_meter, isActive: row.is_active };
  }

  private mapAttendanceQueue(row: AttendanceQueueRow): AttendanceQueueSubmission {
    return { id: row.id, organizationId: row.organization_id, submittedBy: row.submitted_by, siteId: row.site_id, workDate: row.work_date, status: row.status, outcome: row.outcome, attempts: row.attempts, idempotencyKey: row.idempotency_key, lastError: row.last_error, diagnosticContext: row.diagnostic_context, createdAt: row.created_at, processedAt: row.processed_at };
   }
  private mapOutbox(row: OutboxRow): IntegrationOutboxEvent {
    return { id: row.id, organizationId: row.organization_id, eventType: row.event_type, aggregateType: row.aggregate_type, aggregateId: row.aggregate_id, payload: row.payload || {}, status: row.status, idempotencyKey: row.idempotency_key, attempts: row.attempts, lastError: row.last_error, createdAt: row.created_at, processedAt: row.processed_at };
  }

  private mapActivity(row: ActivityRow): AdminActivityEvent {
    return {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      action: row.action,
      entityType: row.entity_type,
      entityId: row.entity_id || undefined,
      actorId: row.actor_id,
      actorName: row.actor_name,
      details: row.details,
      occurredAt: row.occurred_at,
    };
  }

  private mapPayrollPeriod(row: PayrollPeriodRow): PayrollPeriod {
    return {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      periodKey: row.period_key,
      month: row.month,
      year: row.year,
      status: row.status,
      lockedAt: row.locked_at,
      lockedBy: row.locked_by,
    };
  }

  private mapPayrollExport(row: PayrollExportRow): PayrollExportRecord {
    return {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      periodKey: row.period_key,
      includeFullIds: row.include_full_ids,
      requestedBy: row.requested_by,
      fileName: row.file_name,
      createdAt: row.created_at,
    };
  }

  private mapApproval(row: ApprovalRequestRow): ApprovalRequest {
    return {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      requestType: row.request_type,
      status: row.status,
      requestedBy: row.requested_by,
      requestedByName: row.requested_by_name,
      reviewedBy: row.reviewed_by,
      reviewedByName: row.reviewed_by_name,
      payload: row.payload || {},
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
      notes: row.notes,
    };
  }

  private mapSavedView(row: SavedViewRow): SavedAdminView {
    return {
      id: row.id,
      organizationId: row.organization_id || SENATLA_TRADING_ORGANIZATION_ID,
      name: row.name,
      filters: {
        tab: typeof row.filters?.['tab'] === 'string' ? (row.filters['tab'] as string) : 'overview',
        searchTerm: typeof row.filters?.['searchTerm'] === 'string' ? (row.filters['searchTerm'] as string) : undefined,
        siteId: typeof row.filters?.['siteId'] === 'string' ? (row.filters['siteId'] as string) : undefined,
      },
      createdBy: row.created_by,
      createdAt: row.created_at,
    };
  }

  private mapOrganization(row: OrganizationRow): Organization {
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      isActive: row.is_active,
      createdAt: row.created_at,
    };
  }

  private getBaseUrl() {
    return this.config.api.baseUrl?.trim() || '';
  }

  private async callAdminUserApi(method: 'POST' | 'PATCH', body: Record<string, unknown>) {
    const { data } = await this.supabase!.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) throw new Error('Missing access token.');

    const response = await fetch(`${this.getBaseUrl()}/api/admin/users`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
    });

    const payload = (await response.json()) as Record<string, any>;
    if (!response.ok) {
      throw new Error(typeof payload['error'] === 'string' ? (payload['error'] as string) : 'Admin action failed.');
    }
    return payload;
  }

  private assertAssignmentDecision(review: AssignmentReview, decision: AssignmentDecision, reasonCode: string) {
    const rejectReasons = new Set(['assignment_deferred', 'alternative_not_suitable', 'additional_evidence_required']);
    const overrideReasons = new Set(['restricted_duties_confirmed', 'maintenance_plan_confirmed', 'operational_continuity', 'manager_authorized']);
    if (decision === 'reject') {
      if (!rejectReasons.has(reasonCode)) throw new Error('Select a controlled rejection reason.');
      return;
    }
    if (review.outcome === 'blocked') throw new Error('Hard blockers must be resolved before assignment.');
    if (review.outcome === 'unknown') throw new Error('Missing readiness evidence must be completed before assignment.');
    if (review.outcome === 'warning') {
      if (decision !== 'override' || !overrideReasons.has(reasonCode)) throw new Error('Warnings require an explicit controlled override reason.');
      return;
    }
    if (decision !== 'accept') throw new Error('Ready assignments must be explicitly accepted.');
  }
  private complianceStatus(expiresAt: string | null | undefined, fallback: AssetComplianceRecord['status']): AssetComplianceRecord['status'] {
    if (fallback === 'waived' || !expiresAt) return fallback;
    const expiry = new Date(`${expiresAt}T00:00:00`).getTime();
    if (!Number.isFinite(expiry)) return fallback;
    const days = Math.ceil((expiry - Date.now()) / 86_400_000);
    if (days < 0) return 'expired';
    if (days <= 30) return 'due';
    return 'valid';
  }

  private parseCsvLine(line: string): string[] {
    const values: string[] = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (character === '"' && line[index + 1] === '"' && quoted) {
        current += '"';
        index += 1;
      } else if (character === '"') {
        quoted = !quoted;
      } else if (character === ',' && !quoted) {
        values.push(current);
        current = '';
      } else {
        current += character;
      }
    }
    values.push(current);
    return values;
  }

  private createId() {
    return globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2, 11);
  }

  private approvalReturnToServiceAsset(request: ApprovalRequest) {
    const completeness = this.collectionCompleteness();
    if (this.supabase && (completeness['assets'] !== 'complete' || completeness['asset_work_orders'] !== 'complete')) {
      throw new Error('Asset or work order records are incomplete. Return to service cannot be verified.');
    }
    const asset = this.assets().find((entry) => entry.id === request.payload['assetId']);
    if (!asset) throw new Error('Return-to-service request asset is invalid.');
    const blockers = this.assetWorkOrders().some((order) => order.assetId === asset.id
      && !['completed', 'cancelled'].includes(order.status) && ['high', 'critical'].includes(order.priority));
    if (blockers) throw new Error('High or critical work orders must be completed before return to service.');
    return asset;
  }

  private async executeApproval(request: ApprovalRequest) {
    if (request.requestType === 'user_suspension') {
      const userId = typeof request.payload['userId'] === 'string' ? request.payload['userId'] : '';
      if (!userId) throw new Error('Suspension request payload is invalid.');
      await this.setUserAccessState(userId, false);
      await this.markApprovalExecuted(request.id);
      return;
    }

    if (request.requestType === 'full_id_payroll_export') {
      const month = Number(request.payload['month']);
      const year = Number(request.payload['year']);
      if (!Number.isFinite(month) || !Number.isFinite(year)) {
        throw new Error('Payroll export request payload is invalid.');
      }
      const csv = this.generatePayrollCsv(month, year, true);
      const periodKey = `${year}-${`${month + 1}`.padStart(2, '0')}`;
      const fileName = `senatla-payroll-${periodKey}-full-approved.csv`;
      const blob = new Blob([csv], { type: 'text/csv' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
      await this.recordPayrollExport(periodKey, true, fileName);
      await this.setPayrollPeriodStatus(month, year, 'exported');
      await this.markApprovalExecuted(request.id);
      return;
    }

    if (request.requestType === 'vendor_invoice_approval') {
      const invoiceId = typeof request.payload['invoiceId'] === 'string' ? request.payload['invoiceId'] : '';
      const invoice = this.vendorInvoices().find((entry) => entry.id === invoiceId);
      if (!invoice) throw new Error('Vendor invoice request payload is invalid.');
      const session = this.auth.currentSession();
      const now = new Date().toISOString();
      const approved: VendorInvoiceRecord = { ...invoice, status: 'approved', directorReviewedBy: session?.userId || request.reviewedBy || null, directorReviewedAt: now, updatedAt: now };
      if (this.supabase) {
        const { error } = await this.supabase.from('vendor_invoice_records').update({ status: approved.status, director_reviewed_by: approved.directorReviewedBy, director_reviewed_at: approved.directorReviewedAt }).eq('id', invoiceId);
        if (error) throw error;
      }
      this.vendorWorkspace.replaceInvoice(approved);
      await this.persistLocalWorkspace();
      await this.markApprovalExecuted(request.id);
      return;
    }
    if (request.requestType === 'asset_return_to_service') {
      const asset = this.approvalReturnToServiceAsset(request);
      await this.saveAsset({ ...asset, status: 'Active', lifecycleState: 'active', retiredAt: null });
      await this.markApprovalExecuted(request.id);
      return;
    }

    if (request.requestType === 'director_executive_report') {
      const reportId = typeof request.payload['reportId'] === 'string' ? request.payload['reportId'] : '';
      const report = this.directorReports().find((entry) => entry.id === reportId);
      if (report) {
        const approvedReport: ExecutiveOperationalReport = {
          ...report,
          status: 'approved',
          directorReviewedAt: new Date().toISOString(),
          directorReviewedBy: request.reviewedByName || 'Director',
          directorNotes: request.notes || 'Director review completed against the stored operational records.',
        };
        this.directorReports.update((reports) => reports.map((r) => r.id === reportId ? approvedReport : r));
      }
      await this.persistLocalWorkspace();
      await this.markApprovalExecuted(request.id);
      return;
    }
  }

  async generateDirectorReport(customRecords?: Partial<ExecutiveOperationalReport['records']>): Promise<ExecutiveOperationalReport> {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');

    // 1. Site Record (complete fields)
    let site = customRecords?.site || this.activeSites()[0];
    if (!site) {
      site = await this.saveSite({
        id: this.createId(),
        organizationId: SENATLA_TRADING_ORGANIZATION_ID,
        name: 'Kopanang Gold Plant #4',
        location: 'Orkney, North West',
        jobNumber: 'JOB-KP-2026-08',
        teamName: 'Extraction Operations Unit',
        estimatedDuration: '12 months',
        complianceChecklist: ['COIDA Certified', 'MHSA Section 54 Compliant', 'Induction Validated', 'SHE File Approved'],
        isActive: true,
      });
    }

    // 2. Employee Record (complete fields)
    let employee = customRecords?.employee || this.activeEmployees().find((e) => e.siteId === site.id);
    if (!employee) {
      employee = {
        id: this.createId(),
        organizationId: SENATLA_TRADING_ORGANIZATION_ID,
        firstName: 'Kagiso',
        surname: 'Dlamini',
        idNumber: '9203155099088',
        companyNumber: 'SEN-EMP-501',
        role: 'Operator',
        designation: 'Heavy Excavator Specialist',
        siteId: site.id,
        startDate: '2026-01-15',
        basicRate: 650,
        payRateUnit: 'daily',
        safetyQualifications: ['HIRA', 'Working at Heights', 'First Aid Level 2', 'Medical Fit (Red Ticket)'],
        employmentStatus: 'active',
        salaryAdvances: 0,
        financials: {},
        logs: {},
        adjustments: {},
      };
      await this.saveEmployee(employee);
    }

    // 3. Asset Record (complete fields)
    let asset = customRecords?.asset || this.assets().find((a) => a.assignedSiteId === site.id);
    if (!asset) {
      asset = {
        id: this.createId(),
        organizationId: SENATLA_TRADING_ORGANIZATION_ID,
        registrationNumber: 'NW 88 KL GP',
        serialNumber: 'SN-CAT-8890',
        vin: 'CAT0336DEXC99120',
        make: 'Caterpillar',
        model: '336D Hydraulic Excavator',
        type: 'Heavy Duty',
        assetClass: 'Hydraulic Excavator',
        licenseExpiry: '2027-04-30',
        status: 'Active',
        lifecycleState: 'active',
        assignedSiteId: site.id,
        custodianName: `${employee.firstName} ${employee.surname}`,
        notes: 'Pre-shift inspection cleared. Hydraulics certified.',
      };
      await this.saveAsset(asset);
    }

    // 4. Timesheet Record (complete fields)
    const todayKey = new Date().toISOString().slice(0, 10);
    const timesheetRecord = customRecords?.timesheet || {
      date: todayKey,
      employeeId: employee.id,
      employeeName: `${employee.surname}, ${employee.firstName}`,
      siteId: site.id,
      siteName: site.name,
      status: 'present' as const,
      hoursWorked: 9.5,
      overtimeHours: 1.5,
      supervisorSigned: true,
    };
    await this.saveEmployee({
      ...employee,
      logs: {
        ...employee.logs,
        [todayKey]: {
          date: todayKey,
          status: 'present',
          comment: 'Shift complete - 9.5 hrs (1.5 hrs overtime allocated)',
        },
      },
    });

    // 5. Vendor Invoice Record (complete fields)
    let invoice = customRecords?.invoice;
    if (!invoice) {
      let vendor = this.vendorAccounts().find((v) => v.name.includes('Fuel') || v.name.includes('Diesel'));
      if (!vendor) {
        vendor = await this.saveVendorAccount({
          name: 'Total Mining Fuels & Lubricants',
          description: 'Primary high-grade bulk diesel and hydraulic fluid supplier',
          taxNumber: 'VAT-4790112345',
          totalOwingAmount: 0,
          isActive: true,
        });
      }
      invoice = await this.submitVendorInvoice({
        vendorId: vendor.id,
        invoiceDate: todayKey,
        orderNumber: 'SUP-8890',
        supplierOrderNumber: 'SUP-8890',
        internalOrderNumber: 'INT-8890',
        invoiceNumber: 'INV-8890',
        itemsPurchased: 'Bulk Low-Sulphur Diesel 5,000L & ISO 46 Hydraulic Oil',
        total: 94500,
        responsiblePerson: session.displayName || 'Office Admin',
      });
    }

    const reportNumber = `OP-PACK-${new Date().getFullYear()}-${`${this.directorReports().length + 1}`.padStart(3, '0')}`;
    const report: ExecutiveOperationalReport = {
      id: this.createId(),
      reportNumber,
      generatedAt: new Date().toISOString(),
      generatedBy: session.userId,
      generatedByName: session.displayName || 'Office Administrator',
      status: 'pending_director',
      recordsCount: 5,
      records: {
        site,
        employee,
        asset,
        timesheet: timesheetRecord,
        invoice,
      },
      directorReviewedAt: null,
      directorReviewedBy: null,
      directorNotes: null,
    };

    this.directorReports.update((reports) => [report, ...reports]);
    await this.persistLocalWorkspace();

    // Dispatch to Director's Approvals Queue
    await this.submitApprovalRequest('director_executive_report', {
      reportId: report.id,
      reportNumber: report.reportNumber,
      siteName: site.name,
      jobNumber: site.jobNumber,
      employeeName: `${employee.surname}, ${employee.firstName}`,
      assetName: `${asset.make} ${asset.model}`,
      invoiceNumber: invoice.invoiceNumber || invoice.orderNumber,
      invoiceTotal: invoice.total,
    }, 'Executive operational report pack awaiting Director review and sign-off');

    await this.logActivity('director_report_dispatched', 'executive_report', report.id, {
      httpMethod: 'POST',
      friendlyAction: `Report pack ${report.reportNumber} dispatched to Director`,
      recordsCount: 5,
      reportNumber: report.reportNumber,
    });

    return report;
  }

  async approveDirectorReport(reportId: string, notes?: string) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');
    const report = this.directorReports().find((r) => r.id === reportId);
    if (!report) throw new Error('Report not found.');

    const approvedReport: ExecutiveOperationalReport = {
      ...report,
      status: 'approved',
      directorReviewedAt: new Date().toISOString(),
      directorReviewedBy: session.displayName || 'Director',
      directorNotes: notes?.trim() || 'Executive operational pack verified & approved. Margins and safety confirmed.',
    };

    this.directorReports.update((reports) => reports.map((r) => r.id === reportId ? approvedReport : r));

    // Also update any corresponding approval request
    const approvalReq = this.approvals().find((a) => a.requestType === 'director_executive_report' && a.payload['reportId'] === reportId && a.status === 'pending');
    if (approvalReq) {
      const updatedReq: ApprovalRequest = {
        ...approvalReq,
        status: 'approved',
        reviewedBy: session.userId,
        reviewedByName: session.displayName,
        reviewedAt: new Date().toISOString(),
        notes: notes || 'Executive review passed.',
      };
      this.approvals.update((list) => list.map((a) => a.id === approvalReq.id ? updatedReq : a));
    }

    await this.persistLocalWorkspace();
    await this.logActivity('director_report_approved', 'executive_report', reportId, {
      reportNumber: report.reportNumber,
      directorNotes: approvedReport.directorNotes,
      status: 'approved',
    });
  }

  async rejectDirectorReport(reportId: string, notes?: string) {
    const session = this.auth.currentSession();
    if (!session) throw new Error('You must be signed in.');
    const report = this.directorReports().find((r) => r.id === reportId);
    if (!report) throw new Error('Report not found.');

    const rejectedReport: ExecutiveOperationalReport = {
      ...report,
      status: 'rejected',
      directorReviewedAt: new Date().toISOString(),
      directorReviewedBy: session.displayName || 'Director',
      directorNotes: notes?.trim() || 'Report returned for operational clarifications.',
    };

    this.directorReports.update((reports) => reports.map((r) => r.id === reportId ? rejectedReport : r));

    const approvalReq = this.approvals().find((a) => a.requestType === 'director_executive_report' && a.payload['reportId'] === reportId && a.status === 'pending');
    if (approvalReq) {
      const updatedReq: ApprovalRequest = {
        ...approvalReq,
        status: 'rejected',
        reviewedBy: session.userId,
        reviewedByName: session.displayName,
        reviewedAt: new Date().toISOString(),
        notes: notes || 'Returned for revisions.',
      };
      this.approvals.update((list) => list.map((a) => a.id === approvalReq.id ? updatedReq : a));
    }

    await this.persistLocalWorkspace();
    await this.logActivity('director_report_rejected', 'executive_report', reportId, {
      reportNumber: report.reportNumber,
      directorNotes: rejectedReport.directorNotes,
      status: 'rejected',
    });
  }

  private async markApprovalExecuted(requestId: string) {
    const request = this.approvals().find((entry) => entry.id === requestId);
    if (!request) return;
    const executed = { ...request, status: 'executed' as ApprovalStatus };

    if (this.supabase) {
      const { error } = await this.supabase.from('approval_requests').update({
        status: 'executed',
      }).eq('id', requestId);
      if (error) throw error;
    }

    this.approvals.update((approvals) => [executed, ...approvals.filter((entry) => entry.id !== requestId)]);
    await this.persistLocalWorkspace();
  }
}
