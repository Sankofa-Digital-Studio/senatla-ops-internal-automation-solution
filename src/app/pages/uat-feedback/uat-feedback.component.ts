import { DatePipe, JsonPipe } from '@angular/common';
import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { RUNTIME_CONFIG } from '../../core/config/runtime-config';
import { AuthService } from '../../core/services/auth.service';
import {
  UAT_OBSERVATIONS, UAT_REPEATABILITY, UAT_SCENARIOS, UatObservation, UatReceipt, UatReportInput,
  currentUatRole, currentUatSurface, uatResult,
} from '../../core/uat/uat-feedback';
import { UatFeedbackService } from '../../core/uat/uat-feedback.service';

interface BrowserDraft {
  observation: UatObservation | '';
  repeatability: UatReportInput['repeatability'] | '';
  device: string;
  detail: string;
  evidence: string;
  build: string;
  pending?: { id: string; report: UatReportInput };
}

@Component({
  selector: 'app-uat-feedback',
  standalone: true,
  imports: [DatePipe, JsonPipe, FormsModule, RouterLink],
  templateUrl: './uat-feedback.component.html',
  styleUrl: './uat-feedback.component.scss',
})
export class UatFeedbackComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly feedback = inject(UatFeedbackService);
  private readonly build = inject(RUNTIME_CONFIG).build?.commitSha?.trim() ?? '';
  private readonly heading = viewChild<ElementRef<HTMLElement>>('stepHeading');
  private requestId = '';
  private readonly session = this.auth.currentSession();
  private readonly owner = this.session?.userId;
  private readonly draftKey = this.session ? `senatla-uat-browser-v1:${this.session.organizationId}:${this.owner}` : '';
  private caseBuild = this.build;

  readonly role = computed(() => {
    const session = this.auth.currentSession();
    return session?.userId === this.owner ? currentUatRole(session) : null;
  });
  readonly scenarios = computed(() => {
    const role = this.role();
    return role ? UAT_SCENARIOS[role] : [];
  });
  readonly workspace = computed(() => this.role() === 'director' ? '/director' : '/office-admin');
  readonly selectedId = signal('');
  readonly selected = computed(() => this.scenarios().find(({ id }) => id === this.selectedId()));
  readonly observations = Object.entries(UAT_OBSERVATIONS);
  readonly repeats = Object.entries(UAT_REPEATABILITY);
  readonly labels = UAT_OBSERVATIONS;
  readonly resultFor = uatResult;
  readonly surface = currentUatSurface();
  readonly surfaceLabels = { browser: 'Web browser', installed_web_app: 'Installed web app', android_app: 'Android app', ios_app: 'iOS app' };
  readonly resultLabels = { pass: 'Passed', fail: 'Issue found', blocked: 'Could not test' };
  readonly reports = signal<UatReceipt[]>([]);
  readonly loading = signal(true);
  readonly historyError = signal(false);
  readonly draftError = signal(false);
  readonly drafted = signal<ReadonlySet<string>>(new Set());
  readonly saving = signal(false);
  readonly attempted = signal(false);
  readonly error = signal('');
  readonly preview = signal<UatReportInput | null>(null);
  readonly receipt = signal<UatReceipt | null>(null);
  readonly reportMetadata = computed(() => {
    const report = this.preview();
    const scenario = this.selected();
    return report && scenario ? {
      schema_version: 1,
      app_role: this.role(),
      scenario_type: scenario.type,
      result: uatResult(report.observed_outcome),
      ...report,
    } : null;
  });

  observation: UatObservation | '' = '';
  repeatability: UatReportInput['repeatability'] | '' = '';
  device = '';
  detail = '';
  evidence = '';

  ngOnInit() {
    this.drafted.set(new Set(this.scenarios().filter(({ id }) => this.readDraft(id)).map(({ id }) => id)));
    const activeId = this.readStorage(this.draftKey);
    if (activeId && this.scenarios().some(({ id }) => id === activeId)) this.restoreScenario(activeId);
    void this.loadHistory();
  }

  async loadHistory() {
    this.loading.set(true);
    this.historyError.set(false);
    try {
      const recent = await this.feedback.recent();
      this.reports.update(current => {
        const byId = new Map([...recent, ...current].map(item => [item.id, item]));
        return [...byId.values()].sort((a, b) => Date.parse(b.submitted_at) - Date.parse(a.submitted_at)).slice(0, 20);
      });
    } catch {
      this.historyError.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  selectScenario(id: string) {
    if (this.selectedId() === id && !this.receipt()) return;
    this.receipt.set(null);
    this.restoreScenario(id);
    this.writeStorage(this.draftKey, id);
    if (id) this.focusHeading();
  }

  saveDraft() {
    const id = this.selectedId();
    if (!id || !this.role()) return;
    const draft: BrowserDraft = {
      observation: this.observation,
      repeatability: this.repeatability,
      device: this.device,
      detail: this.detail,
      evidence: this.evidence,
      build: this.caseBuild,
    };
    const report = this.preview();
    if (this.attempted() && report) draft.pending = { id: this.requestId, report };
    if (this.writeStorage(this.caseKey(id), JSON.stringify(draft))) this.drafted.update(items => new Set([...items, id]));
  }

  caseStatus(id: string): string {
    if (this.drafted().has(id)) return 'Draft saved';
    const report = this.reports().find(item => item.scenario_id === id && item.build_sha === this.build);
    if (report) return this.resultLabels[report.result];
    return this.loading() || this.historyError() ? 'Result unavailable' : 'Not tested';
  }

  private restoreScenario(id: string) {
    const draft = this.readDraft(id);
    this.selectedId.set(id);
    this.observation = draft?.observation ?? '';
    this.repeatability = draft?.repeatability ?? '';
    this.device = draft?.device ?? this.device;
    this.detail = draft?.detail ?? '';
    this.evidence = draft?.evidence ?? '';
    this.caseBuild = draft?.build ?? this.build;
    this.requestId = draft?.pending?.id ?? '';
    this.preview.set(draft?.pending?.report ?? null);
    this.attempted.set(!!draft?.pending);
    this.error.set('');
  }

  private caseKey(id: string) {
    return id && this.draftKey ? `${this.draftKey}:${id}` : '';
  }

  private readDraft(id: string): BrowserDraft | null {
    const raw = this.readStorage(this.caseKey(id));
    if (!raw) return null;
    try {
      const draft = JSON.parse(raw) as BrowserDraft;
      if (!draft || typeof draft.device !== 'string' || typeof draft.detail !== 'string'
        || typeof draft.evidence !== 'string' || typeof draft.build !== 'string'
        || (draft.observation && !Object.hasOwn(UAT_OBSERVATIONS, draft.observation))
        || (draft.repeatability && !Object.hasOwn(UAT_REPEATABILITY, draft.repeatability))
        || (draft.pending && (typeof draft.pending.id !== 'string' || draft.pending.report?.scenario_id !== id))) return null;
      return draft;
    } catch {
      return null;
    }
  }

  private readStorage(key: string): string | null {
    if (!key) return null;
    try {
      return localStorage.getItem(key);
    } catch {
      this.draftError.set(true);
      return null;
    }
  }

  private writeStorage(key: string, value: string): boolean {
    if (!key) return false;
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      return true;
    } catch {
      this.draftError.set(true);
      return false;
    }
  }

  review() {
    const scenario = this.selected();
    const observed = this.observation;
    const repeatability = this.repeatability;
    const device = this.device.trim();
    const detail = this.detail.trim();
    const evidence = this.evidence.trim();
    if (!scenario || !observed || !repeatability || device.length < 3 || detail.length < 12) {
      this.error.set('Choose what happened and whether it repeated. Include your device and a short description of what you saw.');
      return;
    }
    if (device.length > 80 || detail.length > 500 || (evidence && !/^[a-z0-9][a-z0-9._-]{0,59}$/i.test(evidence))) {
      this.error.set('Use up to 80 characters for your device, 500 for what happened, and a test reference with letters, numbers, dots, dashes or underscores.');
      return;
    }
    this.error.set('');
    this.requestId = crypto.randomUUID();
    this.preview.set({
      scenario_id: scenario.id,
      observed_outcome: observed,
      surface: this.surface,
      device,
      observed_detail: detail,
      repeatability,
      evidence_ref: evidence || null,
      build_sha: /^[0-9a-f]{40}$/.test(this.caseBuild) ? this.caseBuild : null,
    });
    this.saveDraft();
    this.focusHeading();
  }

  edit() {
    if (this.attempted()) return;
    this.preview.set(null);
    this.error.set('');
    this.focusHeading();
  }

  async submit() {
    const report = this.preview();
    if (!report || this.saving() || !this.role()) return;
    this.saving.set(true);
    this.attempted.set(true);
    this.saveDraft();
    this.error.set('');
    try {
      const receipt = await this.feedback.submit(this.requestId, report);
      this.writeStorage(this.caseKey(report.scenario_id), '');
      if (this.readStorage(this.draftKey) === report.scenario_id) this.writeStorage(this.draftKey, '');
      this.drafted.update(items => new Set([...items].filter(id => id !== report.scenario_id)));
      this.receipt.set(receipt);
      this.reports.update((reports) => [{ ...receipt, build_sha: report.build_sha }, ...reports.filter(({ id }) => id !== receipt.id)].slice(0, 20));
      this.preview.set(null);
      this.attempted.set(false);
      this.focusHeading();
    } catch {
      this.error.set('We could not confirm that your report was saved. Retry to check or finish this same submission.');
    } finally {
      this.saving.set(false);
    }
  }

  scenarioTitle(id: string) {
    return this.scenarios().find((scenario) => scenario.id === id)?.title ?? id;
  }

  private focusHeading() {
    requestAnimationFrame(() => this.heading()?.nativeElement.focus());
  }
}
