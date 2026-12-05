import { Injectable, inject } from '@angular/core';
import { RUNTIME_CONFIG } from '../config/runtime-config';
import { injectSupabaseClient } from '../gateways/supabase.client';
import type { UatReceipt, UatReportInput } from './uat-feedback';

const RECEIPT_COLUMNS = 'id, scenario_id, result, submitted_at, build_sha';

@Injectable({ providedIn: 'root' })
export class UatFeedbackService {
  private readonly config = inject(RUNTIME_CONFIG);
  private readonly client = this.config.api.mode === 'supabase' ? injectSupabaseClient() : null;

  async canSubmit(): Promise<boolean> {
    if (!this.client) return false;
    const { data, error } = await this.client.rpc('can_submit_uat_feedback');
    return !error && data === true;
  }

  async recent(): Promise<UatReceipt[]> {
    if (!this.client) throw new Error('UAT feedback requires the live backend.');
    const { data, error } = await this.client.from('uat_feedback_reports')
      .select(RECEIPT_COLUMNS).order('submitted_at', { ascending: false }).limit(20);
    if (error) throw error;
    return data as UatReceipt[];
  }

  async submit(requestId: string, report: UatReportInput): Promise<UatReceipt> {
    if (!this.client) throw new Error('UAT feedback requires the live backend.');
    const { data, error } = await this.client.rpc('submit_uat_feedback', {
      request_id: requestId,
      report_scenario: report.scenario_id,
      report_outcome: report.observed_outcome,
      report_surface: report.surface,
      report_device: report.device,
      report_detail: report.observed_detail,
      report_repeatability: report.repeatability,
      report_evidence: report.evidence_ref,
      report_build: report.build_sha,
    }).single<UatReceipt>();
    if (error) throw error;
    if (!data?.id || !data.submitted_at) throw new Error('No save receipt returned.');
    return data;
  }
}
