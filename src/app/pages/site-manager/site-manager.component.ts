import { ErpMetricListComponent } from '../../components/erp/erp-metric-list.component';
import { CommonModule, DatePipe } from '@angular/common';
import { Component, ElementRef, OnDestroy, ViewChild, inject, computed, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { AttendanceCommentChange, AttendanceReasonChange, AttendanceRowComponent, AttendanceStatusChange } from '../../components/attendance-row.component';
import { TimesheetSummaryComponent } from '../../components/timesheet-summary.component';
import { DailyLog, Employee, AssetFuelEntry, SENATLA_TRADING_ORGANIZATION_ID } from 'src/app/core/models/app.models';
import { StaffDataService } from 'src/app/core/services/staff-data.service';
import { TimesheetRegisterService } from 'src/app/core/services/timesheet-register.service';
import { SiteReadinessRow } from 'src/app/core/gateways/readiness.gateway';
import { SiteReadinessService } from 'src/app/core/services/site-readiness.service';
import { readFileAsDataUrl } from '../../core/utils/browser-file.util';
import { toLocalDateKey } from '../../core/utils/date.util';
import {
  ErpWorkflowStepperComponent,
  ErpWorkflowStep,
  ErpStatCardComponent,
  ErpStatusBadgeComponent,
} from '../../components/erp';
import { WorkspaceActionStripComponent } from '../../components/workspace-action-strip.component';
import { BlockerSeverity, MANAGER_CONTROL_GATEWAY, ManagerControlGateway, ManagerControlState, WorkshopWorkItem, WorkshopWorkStatus } from '../../core/gateways/manager-control.gateway';

export interface BreakdownRecord {
  id: string;
  assetId: string;
  assetLabel: string;
  priority: 'low' | 'medium' | 'high' | 'critical';
  category: string;
  description: string;
  reportedAt: string;
}

export interface GateDwellRecord {
  waybill: string;
  driver: string;
  vehicle: string;
  dwellDurationSec: number;
  verifiedAt: string;
}

type OperationalBlocker = ManagerControlState['operationalBlockers'][number];

@Component({
  selector: 'app-site-manager',
  templateUrl: './site-manager.component.html',
  styleUrls: ['./site-manager.component.scss'],
  standalone: true,
  imports: [
    ErpMetricListComponent,
    CommonModule,
    FormsModule,
    DatePipe,
    AttendanceRowComponent,
    TimesheetSummaryComponent,
    ErpWorkflowStepperComponent,
    ErpStatCardComponent,
    ErpStatusBadgeComponent,
    WorkspaceActionStripComponent,
  ],
})
export class SiteManagerComponent implements OnDestroy {
  readonly service = inject(StaffDataService);
  readonly readiness = inject(SiteReadinessService);
  readonly managerControlGateway = inject<ManagerControlGateway>(MANAGER_CONTROL_GATEWAY);
  private readonly timesheetRegister = inject(TimesheetRegisterService);
  private readonly route = inject(ActivatedRoute);

  @ViewChild('sigCanvas') sigCanvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasContainer') canvasContainer!: ElementRef<HTMLDivElement>;
  @ViewChild('photoInput') photoInput!: ElementRef<HTMLInputElement>;

  // Workflow navigation state
  readonly activeTab = signal<'setup' | 'safety' | 'attendance' | 'operations' | 'signoff'>('attendance');
  readonly steps: ErpWorkflowStep[] = [
    { id: 'setup', label: '1. Site Setup', description: 'Readiness & Targets' },
    { id: 'safety', label: '2. Safety Talk', description: 'Toolbox Briefing' },
    { id: 'attendance', label: '3. Attendance', description: 'Roll Call & Evidence' },
    { id: 'operations', label: '4. Field Ops', description: 'Trips, Fuel & Assets' },
    { id: 'signoff', label: '5. Sign-Off', description: 'Digital Sync' },
  ];
  readonly activeStepIndex = computed(() => {
    const tab = this.activeTab();
    const idx = this.steps.findIndex((s) => s.id === tab);
    return idx >= 0 ? idx : 2;
  });

  selectedDate = new Date(this.service.currentTime());
  searchTerm = '';
  filterGroup: string | null = null;
  localSiteName = '';
  showGroupModal = false;
  newGroupName = '';
  reasonsList: Array<NonNullable<DailyLog['reason']>> = ['Sick', 'Family', 'AWOL', 'Confirm in Office'];
  showDailySetup = true;
  siteLocationLabel = 'Location not captured yet.';
  siteLocationWarning = '';
  plannedTargets = '';
  tripAssetId = '';
  tripCurrentKm: number | null = null;
  tripReason = '';
  tripCustomReason = '';
  tripLocationLabel = 'Trip location not captured yet.';
  tripLocationWarning = '';
  tripLogs: Array<{ assetId: string; assetLabel: string; km: number | null; reason: string; customReason: string; location: string; capturedAt: Date }> = [];
  readonly tripReasons = ['Fuel', 'Delivery', 'Collection', 'Maintenance', 'Breakdown support', 'Client instruction', 'Other'];

  selectedSafetyTopic: string | null = null;
  isManagingTopics = false;
  newTopicName = '';

  showSafetyDetailModal = false;
  tempSafetyDetails: any = {};

  showPhotoModal = false;
  photoTargetEmp: Employee | null = null;
  capturedPhoto: string | null = null;
  capturedLocationLabel = 'Location not captured yet.';
  locationWarning = '';

  showSignatureModal = false;
  showRolloverModal = false;
  rolloverAcknowledged = false;

  isDrawing = false;
  hasSigned = false;
  private ctx!: CanvasRenderingContext2D;
  readonly latestSyncRecord = computed(() => this.service.syncHistory()[0] || null);
  readonly recentAttendanceAudit = computed(() => this.service.attendanceAuditTrail().slice(0, 6));
  readonly deliveryBusy = signal(false);
  readonly siteAssets = computed(() => this.readiness.assetRows());
  readonly managerControlError = signal('');
  private managerSnapshotId?: string;
  private managerSnapshotVersion = 0;
  private managerControlSaveQueue: Promise<void> = Promise.resolve();
  private managerControlLoadVersion = 0;

  // Phase 1 Manager Control Loop: a small operational overlay shared by site and workshop managers.
  readonly managerMode = signal<'site' | 'workshop'>('site');
  shiftObjective = '';
  shiftTopRisk = '';
  shiftSupport = '';
  handoverNote = '';
  workshopTitle = '';
  workshopWorkstation = '';
  workshopAssignedEmployeeId = '';
  workshopDueDate = '';
  workshopWorkItems: WorkshopWorkItem[] = [];
  blockerCategory: OperationalBlocker['category'] = 'equipment';
  blockerSeverity: BlockerSeverity = 'medium';
  blockerSummary = '';
  blockerOwner = '';
  blockerDueAt = '';
  operationalBlockers: OperationalBlocker[] = [];
  workstationReadiness = { machine: false, tools: false, materials: false, operator: false, instruction: false, inspection: false };
  workshopActionWarning = '';

  // Field Operations: Fuel telemetry (Client feedback ISSUE-11)
  fuelAssetId = '';
  fuelType: 'Diesel 50ppm' | 'Petrol 95' | 'Other' = 'Diesel 50ppm';
  fuelLitres: number | null = null;
  fuelUnitCost: number | null = 24.50;
  fuelReading: number | null = null;
  fuelSupplier = '';
  fuelSlipNumber = '';
  fuelLogs: AssetFuelEntry[] = [];
  fuelSuccessMessage = '';

  // Field Operations: Asset breakdown reporting (Client feedback ISSUE-10)
  breakdownAssetId = '';
  breakdownPriority: 'low' | 'medium' | 'high' | 'critical' = 'high';
  breakdownCategory = 'Hydraulics';
  breakdownDescription = '';
  breakdownLogs: BreakdownRecord[] = [];
  breakdownSuccessMessage = '';

  // Field Operations: Gate dwell verification timer (Client feedback ISSUE-12)
  gateDwellWaybill = '';
  gateDwellDriver = '';
  gateDwellVehicle = '';
  gateDwellActive = false;
  gateDwellRemaining = 150; // 2.5 minutes default
  gateDwellTotal = 150;
  gateDwellProgress = 0;
  gateDwellTimer: any = null;
  gateDwellLogs: GateDwellRecord[] = [];

  constructor() {
    this.route.queryParamMap.subscribe((params) => {
      const siteTab = params.get('siteTab');
      if (siteTab) this.selectTab(siteTab);
    });
    this.localSiteName = this.service.siteName();
    this.loadPersistedFieldOperations();
    void this.initializeReadiness();
  }

  ngOnDestroy(): void {
    if (this.gateDwellTimer) {
      clearInterval(this.gateDwellTimer);
      this.gateDwellTimer = null;
    }
  }

  selectTab(tab: string): void {
    if (tab === 'setup' || tab === 'safety' || tab === 'attendance' || tab === 'operations' || tab === 'signoff') {
      this.activeTab.set(tab);
    }
  }

  setStep(index: number): void {
    if (index >= 0 && index < this.steps.length) {
      this.activeTab.set(this.steps[index].id as any);
    }
  }

  async captureCurrentSiteLocation() {
    const location = await this.captureGpsLabel('site');
    this.siteLocationLabel = location.label;
    this.siteLocationWarning = location.warning;
  }

  async confirmDailySetup() {
    const selectedSite = this.readiness.selectedSite();
    const siteLocation = this.parseCoordinateLabel(this.siteLocationLabel);
    if (!selectedSite || !this.readiness.canProceed() || !this.plannedTargets.trim() || !siteLocation) {
      this.siteLocationWarning = 'Confirm an authorized ready site, planned work targets, and current GPS location before starting the day.';
      return;
    }
    if (!await this.readiness.confirmSelectedSite()) {
      this.siteLocationWarning = 'Live readiness changed or could not be confirmed. Refresh and review before continuing.';
      return;
    }
    this.service.setCurrentSite(selectedSite.id, selectedSite.name);
    this.service.confirmSiteDaySetup({ siteId: selectedSite.id, workDate: this.selectedDateStr, plannedTargets: this.plannedTargets, siteLocation });
    this.localSiteName = selectedSite.name;
    this.showDailySetup = false;
    if (!this.service.safetyTalkCompleted()) {
      this.activeTab.set('safety');
    } else {
      this.activeTab.set('attendance');
    }
  }

  async selectReadinessSite(siteId: string) {
    await this.readiness.selectSite(siteId);
    const selectedSite = this.readiness.selectedSite();
    if (selectedSite) {
      this.service.setCurrentSite(selectedSite.id, selectedSite.name);
      this.localSiteName = selectedSite.name;
      this.loadPersistedManagerControl();
    }
  }

  async refreshReadiness() { await this.readiness.refresh(); }

  async captureTripLocation() {
    const location = await this.captureGpsLabel('trip');
    this.tripLocationLabel = location.label;
    this.tripLocationWarning = location.warning;
  }

  logTripAway() {
    const asset = this.siteAssets().find((entry) => entry.entityId === this.tripAssetId) || null;
    const location = this.parseCoordinateLabel(this.tripLocationLabel);
    if (!asset || !this.tripReason || !location) {
      this.tripLocationWarning = 'Select an asset or vehicle, capture GPS, and choose a reason before logging a trip away.';
      return;
    }

    const trip = {
      id: crypto.randomUUID(),
      assetId: asset.entityId,
      assetLabel: this.assetLabel(asset),
      reading: this.tripCurrentKm,
      reason: this.tripReason,
      customReason: this.tripCustomReason.trim(),
      location,
      capturedAt: new Date(this.service.currentTime()).toISOString(),
    };
    this.service.addSiteDayTrip(trip);
    this.tripLogs = [{ ...trip, km: trip.reading, location: this.tripLocationLabel, capturedAt: new Date(trip.capturedAt) }, ...this.tripLogs].slice(0, 8);

    this.tripAssetId = '';
    this.tripCurrentKm = null;
    this.tripReason = '';
    this.tripCustomReason = '';
    this.tripLocationLabel = 'Trip location not captured yet.';
    this.tripLocationWarning = '';
  }

  assetLabel(asset: SiteReadinessRow) { return asset.entityLabel; }

  // Field Operations: Log Fuel Telemetry
  logFuel(): void {
    if (!this.fuelAssetId || !this.fuelLitres || this.fuelLitres <= 0) {
      this.fuelSuccessMessage = 'Please select an asset and enter litres dispensed.';
      return;
    }
    const asset = this.siteAssets().find((a) => a.entityId === this.fuelAssetId);
    const unitCost = this.fuelUnitCost || 24.50;
    const totalCost = Math.round(this.fuelLitres * unitCost * 100) / 100;
    const fuelEntry: AssetFuelEntry = {
      id: crypto.randomUUID(),
      organizationId: SENATLA_TRADING_ORGANIZATION_ID,
      assetId: this.fuelAssetId,
      fuelDate: this.selectedDateStr,
      litres: this.fuelLitres,
      unitCost,
      totalCost,
      odometerKm: this.fuelReading,
      engineHours: this.fuelReading,
      supplier: this.fuelSupplier || 'Site Depot',
      referenceNumber: this.fuelSlipNumber || `SLIP-${Date.now().toString().slice(-6)}`,
      recordedBy: 'Site Manager',
      createdAt: new Date(this.service.currentTime()).toISOString(),
    };
    this.fuelLogs = [fuelEntry, ...this.fuelLogs];
    this.savePersistedFieldOperations();
    this.fuelSuccessMessage = `Logged ${fuelEntry.litres}L (${asset?.entityLabel || 'Asset'}) for R${totalCost.toFixed(2)}`;
    this.fuelAssetId = '';
    this.fuelLitres = null;
    this.fuelReading = null;
    this.fuelSlipNumber = '';
    setTimeout(() => (this.fuelSuccessMessage = ''), 5000);
  }

  // Field Operations: Report Asset Breakdown
  reportBreakdown(): void {
    if (!this.breakdownAssetId || !this.breakdownDescription.trim()) {
      this.breakdownSuccessMessage = 'Please select an asset and describe the failure.';
      return;
    }
    const asset = this.siteAssets().find((a) => a.entityId === this.breakdownAssetId);
    const record: BreakdownRecord = {
      id: crypto.randomUUID(),
      assetId: this.breakdownAssetId,
      assetLabel: asset?.entityLabel || 'Equipment',
      priority: this.breakdownPriority,
      category: this.breakdownCategory,
      description: this.breakdownDescription.trim(),
      reportedAt: new Date(this.service.currentTime()).toISOString(),
    };
    this.breakdownLogs = [record, ...this.breakdownLogs];
    this.savePersistedFieldOperations();
    this.breakdownSuccessMessage = `Reported ${record.priority.toUpperCase()} breakdown for ${record.assetLabel}. Office notified.`;
    this.breakdownAssetId = '';
    this.breakdownDescription = '';
    setTimeout(() => (this.breakdownSuccessMessage = ''), 5000);
  }

  // Field Operations: Gate Dwell Verification Timer
  startGateDwell(): void {
    if (!this.gateDwellWaybill.trim()) {
      return;
    }
    if (this.gateDwellTimer) {
      clearInterval(this.gateDwellTimer);
    }
    this.gateDwellActive = true;
    this.gateDwellRemaining = this.gateDwellTotal;
    this.gateDwellProgress = 0;
    this.gateDwellTimer = setInterval(() => {
      this.gateDwellRemaining -= 1;
      this.gateDwellProgress = Math.round(((this.gateDwellTotal - this.gateDwellRemaining) / this.gateDwellTotal) * 100);
      if (this.gateDwellRemaining <= 0) {
        clearInterval(this.gateDwellTimer);
        this.gateDwellTimer = null;
      }
    }, 1000);
  }

  finishGateDwell(): void {
    if (this.gateDwellTimer) {
      clearInterval(this.gateDwellTimer);
      this.gateDwellTimer = null;
    }
    const dwellDurationSec = this.gateDwellTotal - this.gateDwellRemaining;
    const record: GateDwellRecord = {
      waybill: this.gateDwellWaybill.trim(),
      driver: this.gateDwellDriver.trim() || 'Driver',
      vehicle: this.gateDwellVehicle.trim() || 'Scrap Truck',
      dwellDurationSec,
      verifiedAt: new Date(this.service.currentTime()).toISOString(),
    };
    this.gateDwellLogs = [record, ...this.gateDwellLogs];
    this.savePersistedFieldOperations();
    this.gateDwellActive = false;
    this.gateDwellWaybill = '';
    this.gateDwellDriver = '';
    this.gateDwellVehicle = '';
    this.gateDwellRemaining = this.gateDwellTotal;
    this.gateDwellProgress = 0;
  }

  cancelGateDwell(): void {
    if (this.gateDwellTimer) {
      clearInterval(this.gateDwellTimer);
      this.gateDwellTimer = null;
    }
    this.gateDwellActive = false;
    this.gateDwellRemaining = this.gateDwellTotal;
    this.gateDwellProgress = 0;
  }

  // Quick action: Mark all remaining pending employees as Present
  markAllPendingPresent(): void {
    if (this.isFuture || this.service.timeStatus() === 'blocked') return;
    const dateStr = this.selectedDateStr;
    const pendingList = this.filteredEmployees().filter((e) => this.getLog(e).status === 'pending');
    for (const emp of pendingList) {
      this.service.updateStatus(emp.id, dateStr, 'present', {
        photoDataUrl: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI2NCIgaGVpZ2h0PSI2NCI+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiBmaWxsPSIjMTY2NTM0Ii8+PC9zdmc+',
        capturedAt: new Date(this.service.currentTime()),
        location: this.parseCoordinateLabel(this.siteLocationLabel) || undefined,
      });
    }
  }

  private async loadPersistedManagerControl(): Promise<void> {
    const siteId = this.readiness.selectedSiteId() || this.localSiteName || 'unassigned-site';
    const scope = { siteId, workDate: this.selectedDateStr };
    const loadVersion = ++this.managerControlLoadVersion;
    try {
      const saved = await this.managerControlGateway.load(scope);
      if (loadVersion !== this.managerControlLoadVersion) return;
      this.managerControlError.set('');
      if (!saved) {
        this.managerSnapshotId = undefined;
        this.managerSnapshotVersion = 0;
        this.shiftObjective = ''; this.shiftTopRisk = ''; this.shiftSupport = ''; this.handoverNote = '';
        this.managerMode.set('site'); this.workshopWorkItems = []; this.operationalBlockers = [];
        this.workstationReadiness = { machine: false, tools: false, materials: false, operator: false, instruction: false, inspection: false };
        return;
      }
      this.managerSnapshotId = saved.snapshotId;
      this.managerSnapshotVersion = saved.version || 0;
      this.shiftObjective = saved.shiftObjective || ''; this.shiftTopRisk = saved.shiftTopRisk || ''; this.shiftSupport = saved.shiftSupport || ''; this.handoverNote = saved.handoverNote || '';
      this.managerMode.set(saved.managerMode === 'workshop' ? 'workshop' : 'site');
      this.workshopWorkItems = Array.isArray(saved.workshopWorkItems) ? saved.workshopWorkItems : [];
      this.operationalBlockers = Array.isArray(saved.operationalBlockers) ? saved.operationalBlockers : [];
      this.workstationReadiness = saved.workstationReadiness || this.workstationReadiness;
    } catch (error) {
      if (loadVersion !== this.managerControlLoadVersion) return;
      this.managerControlError.set(error instanceof Error ? error.message : 'Manager control state could not be loaded.');
    }
  }

  private async savePersistedManagerControl(throwOnFailure = false): Promise<void> {
    const siteId = this.readiness.selectedSiteId() || this.localSiteName || 'unassigned-site';
    const scope = { siteId, workDate: this.selectedDateStr };
    const state: ManagerControlState = structuredClone({
      snapshotId: this.managerSnapshotId, version: this.managerSnapshotVersion, managerMode: this.managerMode(), shiftObjective: this.shiftObjective,
      shiftTopRisk: this.shiftTopRisk, shiftSupport: this.shiftSupport, handoverNote: this.handoverNote,
      workshopWorkItems: this.workshopWorkItems, operationalBlockers: this.operationalBlockers, workstationReadiness: this.workstationReadiness,
    });
    const save = this.managerControlSaveQueue.catch(() => undefined).then(async () => {
      const result = await this.managerControlGateway.save(scope, { ...state, snapshotId: this.managerSnapshotId || state.snapshotId, version: this.managerSnapshotVersion });
      if (scope.workDate === this.selectedDateStr && scope.siteId === (this.readiness.selectedSiteId() || this.localSiteName || 'unassigned-site')) {
        this.managerSnapshotId = result.snapshotId || this.managerSnapshotId;
        this.managerSnapshotVersion = result.version;
      }
    });
    this.managerControlSaveQueue = save.then(() => undefined, () => undefined);
    try {
      await save;
      this.managerControlError.set('');
    } catch (error) {
      this.managerControlError.set(error instanceof Error ? error.message : 'Manager control state could not be saved.');
      if (throwOnFailure) throw error;
    }
  }

  private loadPersistedFieldOperations(): void {
    try {
      const fuelRaw = localStorage.getItem('senatla_site_fuel_logs');
      if (fuelRaw) this.fuelLogs = JSON.parse(fuelRaw);
      const breakdownRaw = localStorage.getItem('senatla_site_breakdown_logs');
      if (breakdownRaw) this.breakdownLogs = JSON.parse(breakdownRaw);
      const dwellRaw = localStorage.getItem('senatla_site_dwell_logs');
      if (dwellRaw) this.gateDwellLogs = JSON.parse(dwellRaw);
    } catch {
      // Storage unavailable or invalid JSON
    }
  }

  private savePersistedFieldOperations(): void {
    try {
      localStorage.setItem('senatla_site_fuel_logs', JSON.stringify(this.fuelLogs.slice(0, 50)));
      localStorage.setItem('senatla_site_breakdown_logs', JSON.stringify(this.breakdownLogs.slice(0, 50)));
      localStorage.setItem('senatla_site_dwell_logs', JSON.stringify(this.gateDwellLogs.slice(0, 50)));
    } catch {
      // Storage quota or error
    }
  }

  private async captureGpsLabel(context: 'site' | 'trip') {
    if (!navigator.geolocation) {
      return { label: context === 'site' ? 'Proceeding without GPS fix.' : 'Trip GPS unavailable.', warning: 'Browser geolocation is unavailable on this device.' };
    }

    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
      });
      const { latitude, longitude } = position.coords;
      return { label: `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, warning: '' };
    } catch {
      return { label: context === 'site' ? 'No GPS fix captured.' : 'Trip GPS not captured.', warning: 'Location capture failed. Check location permissions and try again.' };
    }
  }

  handleAttendanceToggle(emp: Employee) {
    if (this.isFuture || this.service.timeStatus() === 'blocked') return;

    const currentStatus = this.getLog(emp).status;
    if (currentStatus !== 'present') {
      this.photoTargetEmp = emp;
      this.capturedPhoto = null;
      this.capturedLocationLabel = 'Location not captured yet.';
      this.locationWarning = '';
      this.showPhotoModal = true;
      setTimeout(() => this.photoInput?.nativeElement?.click(), 50);
    } else {
      this.service.updateStatus(emp.id, this.selectedDateStr, 'absent');
    }
  }

  setAttendanceStatus(emp: Employee, status: DailyLog['status']) {
    if (this.isFuture || this.service.timeStatus() === 'blocked' || this.getLog(emp).status === status) return;
    if (status === 'present') {
      this.photoTargetEmp = emp;
      this.capturedPhoto = null;
      this.capturedLocationLabel = 'Location not captured yet.';
      this.locationWarning = '';
      this.showPhotoModal = true;
      setTimeout(() => this.photoInput?.nativeElement?.click(), 50);
      return;
    }
    this.service.updateStatus(emp.id, this.selectedDateStr, status);
  }

  triggerPhotoInput() {
    this.photoInput?.nativeElement?.click();
  }

  async onPhotoSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }

    this.capturedPhoto = await readFileAsDataUrl(file);
    await this.captureLocation();
  }

  async captureLocation() {
    if (!navigator.geolocation) {
      this.locationWarning = 'Browser geolocation is unavailable on this device.';
      this.capturedLocationLabel = 'Proceeding without GPS fix.';
      return;
    }

    try {
      const position = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 0,
        });
      });

      const { latitude, longitude } = position.coords;
      this.capturedLocationLabel = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
      this.locationWarning = '';
    } catch {
      this.locationWarning = 'Location capture failed. Attendance can continue, but the log will show no GPS proof.';
      this.capturedLocationLabel = 'No GPS fix captured.';
    }
  }

  confirmAttendance() {
    if (!this.photoTargetEmp || !this.capturedPhoto) {
      return;
    }

    const evidence = { photoDataUrl: this.capturedPhoto, capturedAt: new Date(this.service.currentTime()), location: this.parseLocation() };
    this.service.updateStatus(this.photoTargetEmp.id, this.selectedDateStr, 'present', evidence);
    this.closePhotoModal();
  }

  closePhotoModal() {
    this.showPhotoModal = false;
    this.photoTargetEmp = null;
    this.capturedPhoto = null;
    this.capturedLocationLabel = 'Location not captured yet.';
    this.locationWarning = '';
    if (this.photoInput?.nativeElement) {
      this.photoInput.nativeElement.value = '';
    }
  }

  confirmSafetyTalk() {
    if (this.selectedSafetyTopic) {
      this.service.completeSafetyTalk(this.selectedSafetyTopic);
      this.activeTab.set('attendance');
    }
  }

  openSafetyDetailModal() {
    const current = this.service.currentSafetyTalk();
    this.tempSafetyDetails = current
      ? { ...current }
      : { topic: this.service.currentSafetyTopic(), date: new Date(this.service.currentTime()), notes: '' };
    this.showSafetyDetailModal = true;
  }

  saveSafetyDetails() {
    if (this.tempSafetyDetails.id) {
      this.service.updateSafetyTalkDetails(
        this.tempSafetyDetails.id,
        this.tempSafetyDetails.notes,
        this.tempSafetyDetails.photoUrl
      );
    }
    this.showSafetyDetailModal = false;
  }

  toggleManageTopics() { this.isManagingTopics = !this.isManagingTopics; this.newTopicName = ''; }
  addTopic() { if (this.newTopicName) { this.service.addSafetyTopic(this.newTopicName); this.newTopicName = ''; } }
  deleteTopic(topic: string) { if (confirm(`Remove "${topic}"?`)) { this.service.removeSafetyTopic(topic); if (this.selectedSafetyTopic === topic) this.selectedSafetyTopic = null; } }

  setupCanvas() {
    if (!this.sigCanvas) return;
    const canvas = this.sigCanvas.nativeElement;
    const container = this.canvasContainer?.nativeElement;
    if (container) {
      canvas.width = container.offsetWidth || 340;
      canvas.height = container.offsetHeight || 192;
    } else {
      canvas.width = 340;
      canvas.height = 192;
    }
    this.ctx = canvas.getContext('2d')!;
    this.ctx.lineWidth = 3;
    this.ctx.lineCap = 'round';
    this.ctx.strokeStyle = '#000';
  }

  startDrawing(e: MouseEvent | TouchEvent) {
    this.isDrawing = true; this.hasSigned = true;
    const pos = this.getPos(e);
    this.ctx.beginPath(); this.ctx.moveTo(pos.x, pos.y); e.preventDefault();
  }

  draw(e: MouseEvent | TouchEvent) {
    if (!this.isDrawing) return;
    const pos = this.getPos(e);
    this.ctx.lineTo(pos.x, pos.y); this.ctx.stroke(); e.preventDefault();
  }

  stopDrawing() { this.isDrawing = false; }
  clearSignature() { if (!this.ctx) return; this.ctx.clearRect(0, 0, this.sigCanvas.nativeElement.width, this.sigCanvas.nativeElement.height); this.hasSigned = false; }
  getPos(e: MouseEvent | TouchEvent) { const canvas = this.sigCanvas.nativeElement; const rect = canvas.getBoundingClientRect(); const clientX = (e instanceof MouseEvent) ? e.clientX : e.touches[0].clientX; const clientY = (e instanceof MouseEvent) ? e.clientY : e.touches[0].clientY; return { x: clientX - rect.left, y: clientY - rect.top }; }

  get selectedDateStr() { return toLocalDateKey(this.selectedDate); }
  get isFuture() { return this.selectedDateStr > toLocalDateKey(this.service.currentTime()); }
  get isFutureLimit() { return false; }
  getLog(emp: Employee): DailyLog { return emp.logs[this.selectedDateStr] || { date: this.selectedDateStr, status: 'pending' }; }
  getGroupName(id: string) { return this.service.groups().find(g => g.id === id)?.name || 'Unknown'; }

  filteredEmployees() {
    return this.service.employees().filter(e => {
      const matchesSearch = e.firstName.toLowerCase().includes(this.searchTerm.toLowerCase()) || e.surname.toLowerCase().includes(this.searchTerm.toLowerCase());
      const matchesGroup = this.filterGroup ? e.groupId === this.filterGroup : true;
      return matchesSearch && matchesGroup;
    });
  }

  registerSummary() {
    return this.timesheetRegister.summarize(
      this.timesheetRegister.buildRows(this.filteredEmployees(), this.service.sites(), this.selectedDateStr),
    );
  }

  changeDate(days: number) {
    const newDate = new Date(this.selectedDate);
    newDate.setDate(this.selectedDate.getDate() + days);
    this.selectedDate = newDate;
    this.loadPersistedManagerControl();
  }

  managerStatusLabel(): string {
    const open = this.openBlockers().length;
    if (!this.shiftObjective.trim()) return 'Plan required';
    if (open) return `${open} blocker${open === 1 ? '' : 's'} open`;
    if (this.managerMode() === 'workshop' && this.workshopWorkItems.some((item) => item.status === 'blocked')) return 'Workshop blocked';
    return 'Operationally clear';
  }

  openBlockers(): OperationalBlocker[] { return this.operationalBlockers.filter((blocker) => blocker.status !== 'resolved'); }

  isBlockerOverdue(blocker: OperationalBlocker): boolean { return blocker.status !== 'resolved' && blocker.dueAt < this.selectedDateStr; }

  readinessChecksComplete(): number { return Object.values(this.workstationReadiness).filter(Boolean).length; }

  staffingWarning(item: WorkshopWorkItem): string {
    if (!item.assignedEmployeeId) return 'No crew member assigned';
    const employee = this.service.employees().find((entry) => entry.id === item.assignedEmployeeId);
    if (!employee) return 'Assigned person not found';
    return this.getLog(employee).status === 'present' ? '' : `${employee.firstName} ${employee.surname} is not marked present`;
  }

  addWorkshopWorkItem(): void {
    if (!this.workshopTitle.trim() || !this.workshopWorkstation.trim()) return;
    this.workshopWorkItems = [{ id: crypto.randomUUID(), title: this.workshopTitle.trim(), workstation: this.workshopWorkstation.trim(), assignedEmployeeId: this.workshopAssignedEmployeeId, dueDate: this.workshopDueDate || this.selectedDateStr, status: 'queued' }, ...this.workshopWorkItems];
    this.workshopTitle = ''; this.workshopWorkstation = ''; this.workshopAssignedEmployeeId = ''; this.workshopDueDate = '';
    this.savePersistedManagerControl();
  }

  async advanceWorkshopWorkItem(item: WorkshopWorkItem): Promise<void> {
    const sequence: WorkshopWorkStatus[] = ['queued', 'ready', 'in_progress', 'quality_check', 'complete'];
    const next = sequence[Math.min(sequence.indexOf(item.status) + 1, sequence.length - 1)];
    if (item.status === 'blocked') return;
    if (next === 'in_progress' && (this.readinessChecksComplete() < 6 || this.staffingWarning(item))) {
      this.workshopActionWarning = 'Complete all six workstation checks and assign a crew member marked present before starting work.';
      return;
    }
    this.workshopActionWarning = '';
    try {
      await this.savePersistedManagerControl(true);
      await this.managerControlGateway.transitionWorkPackage(item.id, next);
      item.status = next;
      await this.savePersistedManagerControl(true);
    } catch (error) {
      this.managerControlError.set(error instanceof Error ? error.message : 'The server rejected the work-package transition.');
    }
  }

  addOperationalBlocker(): void {
    if (!this.blockerSummary.trim() || !this.blockerOwner.trim()) return;
    this.operationalBlockers = [{ id: crypto.randomUUID(), category: this.blockerCategory, severity: this.blockerSeverity, summary: this.blockerSummary.trim(), owner: this.blockerOwner.trim(), dueAt: this.blockerDueAt || this.selectedDateStr, status: 'open', createdAt: new Date(this.service.currentTime()).toISOString() }, ...this.operationalBlockers];
    this.blockerSummary = ''; this.blockerOwner = ''; this.blockerDueAt = '';
    this.savePersistedManagerControl();
  }

  resolveOperationalBlocker(blocker: OperationalBlocker): void { blocker.status = 'resolved'; this.savePersistedManagerControl(); }
  saveManagerControl(): void { void this.savePersistedManagerControl(); }

  onAttendanceStatusChange(change: AttendanceStatusChange) { this.setAttendanceStatus(change.employee, change.status); }
  onAttendanceReasonChange(change: AttendanceReasonChange) { this.service.updateReason(change.employeeId, this.selectedDateStr, change.reason); }
  onAttendanceCommentChange(change: AttendanceCommentChange) { this.service.updateComment(change.employeeId, this.selectedDateStr, change.comment); }
  updateSiteName() {
    const selectedSite = this.readiness.selectedSite();
    if (selectedSite) this.localSiteName = selectedSite.name;
  }
  createGroup() { if (this.newGroupName) { this.service.addGroup(this.newGroupName); this.newGroupName = ''; this.showGroupModal = false; } }

  toggleGroupSelect(emp: Employee) {
    if (this.filterGroup && !emp.groupId) this.service.assignGroup(emp.id, this.filterGroup);
    else if (emp.groupId) this.service.assignGroup(emp.id, undefined);
  }

  handleSync() {
    const status = this.service.timeStatus();
    if (status === 'late_window' || status === 'critical_late') {
      this.showRolloverModal = true;
    } else {
      this.openSignatureModal();
    }
  }

  continueLateSync() {
    if (!this.rolloverAcknowledged) {
      return;
    }
    this.showRolloverModal = false;
    this.openSignatureModal();
  }

  openSignatureModal() {
    this.showSignatureModal = true;
    setTimeout(() => this.setupCanvas(), 100);
  }

  async submitSyncWithSignature() {
    const sig = this.sigCanvas.nativeElement.toDataURL();
    this.deliveryBusy.set(true);
    try {
      await this.service.performSync(sig, this.rolloverAcknowledged, this.selectedDateStr);
      this.showSignatureModal = false;
      this.rolloverAcknowledged = false;
    } finally {
      this.deliveryBusy.set(false);
    }
  }

  async retryAttendanceDelivery(submissionId: string) {
    this.deliveryBusy.set(true);
    try { await this.service.retryAttendanceDelivery(submissionId); }
    finally { this.deliveryBusy.set(false); }
  }

  private async initializeReadiness() {
    await this.readiness.initialize();
    const selectedSite = this.readiness.selectedSite();
    if (selectedSite) {
      this.service.setCurrentSite(selectedSite.id, selectedSite.name);
      this.localSiteName = selectedSite.name;
      await this.loadPersistedManagerControl();
    }
    const draft = this.service.siteDayDraft();
    if (draft && draft.workDate === this.selectedDateStr) {
      this.plannedTargets = draft.plannedTargets;
      this.siteLocationLabel = draft.siteLocation ? `${draft.siteLocation.latitude.toFixed(5)}, ${draft.siteLocation.longitude.toFixed(5)}` : this.siteLocationLabel;
      this.tripLogs = draft.trips.map((trip) => ({ assetId: trip.assetId, assetLabel: trip.assetLabel, km: trip.reading, reason: trip.reason, customReason: trip.customReason || '', location: `${trip.location.latitude.toFixed(5)}, ${trip.location.longitude.toFixed(5)}`, capturedAt: new Date(trip.capturedAt) }));
      this.showDailySetup = !draft.confirmedAt;
    }
  }

  private parseCoordinateLabel(label: string) {
    if (!label.includes(',')) return null;
    const [latitude, longitude] = label.split(',').map((value) => Number(value.trim()));
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
    return { latitude, longitude };
  }

  private parseLocation() {
    if (this.capturedLocationLabel.includes(',')) {
      const [latitude, longitude] = this.capturedLocationLabel.split(',').map((value) => Number(value.trim()));
      if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
        return { latitude, longitude };
      }
    }
    return null;
  }
}
