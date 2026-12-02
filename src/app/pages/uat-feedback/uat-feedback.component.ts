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
  private readonly owner = this.auth.currentSession()?.userId;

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
    void this.loadHistory();
  }

  async loadHistory() {
    this.loading.set(true);
    this.historyError.set(false);
    try {
      this.reports.set(await this.feedback.recent());
    } catch {
      this.historyError.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  selectScenario(id: string) {
    if (this.selectedId() === id && !this.receipt()) return;
    this.selectedId.set(id);
    this.observation = '';
    this.repeatability = '';
    this.detail = '';
    this.evidence = '';
    this.error.set('');
    this.receipt.set(null);
    if (id) this.focusHeading();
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
      build_sha: /^[0-9a-f]{40}$/.test(this.build) ? this.build : null,
    });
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
    this.error.set('');
    try {
      const receipt = await this.feedback.submit(this.requestId, report);
      this.receipt.set(receipt);
      this.reports.update((reports) => [receipt, ...reports.filter(({ id }) => id !== receipt.id)].slice(0, 20));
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
