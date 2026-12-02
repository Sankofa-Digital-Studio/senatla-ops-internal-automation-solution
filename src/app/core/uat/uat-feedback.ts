import { Capacitor } from '@capacitor/core';
import { isApprovedUatOrigin, isCorporateAccessEmail } from '../auth/access-email-policy';
import type { AuthSession } from '../models/app.models';

type UatRole = 'director' | 'office';
type ScenarioType = 'positive' | 'negative' | 'false_positive';
export type UatSurface = 'browser' | 'installed_web_app' | 'android_app' | 'ios_app';

interface UatScenario {
  id: string;
  type: ScenarioType;
  title: string;
  action: string;
  expected: string;
}

export const UAT_SCENARIOS: Record<UatRole, readonly UatScenario[]> = {
  director: [
    { id: 'director-summary', type: 'positive', title: 'Open a summary and its detail', action: 'In Director, open a summary or decision queue. Pick one test item and open its detail.', expected: 'The detail opens and agrees with the summary.' },
    { id: 'director-office-access', type: 'negative', title: 'Check an office-only screen', action: 'After testing Director, open Office Admin from the link below. This check may sign you out. Sign back in to record the result.', expected: 'The office workspace and its records stay hidden from your Director account.' },
    { id: 'director-status', type: 'false_positive', title: 'Check for a misleading status', action: 'In Director, find a designated test item known to be pending, or a view with no results. Compare what you see with the known state.', expected: 'The interface shows the pending or empty state clearly.' },
  ],
  office: [
    { id: 'office-test-record', type: 'positive', title: 'Find and open a test record', action: 'In Office Admin, find a designated test record. Open it and compare it with the list.', expected: 'The detail opens and agrees with the list.' },
    { id: 'office-no-match', type: 'negative', title: 'Search for a record that does not exist', action: 'In a searchable Office Admin list, look for a test reference you know is absent. Then clear the search.', expected: 'The list shows that there are no matches and restores results when cleared.' },
    { id: 'office-status', type: 'false_positive', title: 'Check for a misleading success state', action: 'Open a designated incomplete or read-only test record. Check its status and available actions without saving any changes.', expected: 'The screen clearly shows the actual state and which actions are available.' },
  ],
};

export const UAT_OBSERVATIONS = {
  as_expected: 'It matched what I expected',
  unexpected_block: 'Something that should work was blocked',
  unexpected_allow: 'Something restricted was allowed',
  misleading_status: 'The app showed the wrong status or said something succeeded',
  other_difference: 'Something else happened',
  unable_to_test: 'I could not complete the check',
} as const;

export const UAT_REPEATABILITY = {
  once: 'I only tried it once',
  repeated: 'It happened again',
  intermittent: 'It happened sometimes',
  not_attempted: 'I could not try it again',
} as const;

export type UatObservation = keyof typeof UAT_OBSERVATIONS;
type UatRepeatability = keyof typeof UAT_REPEATABILITY;
export type UatResult = 'pass' | 'fail' | 'blocked';

export interface UatReportInput {
  scenario_id: string;
  observed_outcome: UatObservation;
  surface: UatSurface;
  device: string;
  observed_detail: string;
  repeatability: UatRepeatability;
  evidence_ref: string | null;
  build_sha: string | null;
}

export interface UatReceipt {
  id: string;
  scenario_id: string;
  result: UatResult;
  submitted_at: string;
}

export function uatRoleFor(session: AuthSession | null, origin: string, native: boolean): UatRole | null {
  if (!session || session.mustChangePassword || !isCorporateAccessEmail(session.username)) return null;
  if (!native && !isApprovedUatOrigin(origin)) return null;
  return session.role === 'director' || session.role === 'office' ? session.role : null;
}

export function currentUatRole(session: AuthSession | null): UatRole | null {
  return uatRoleFor(session, globalThis.location?.origin ?? '', Capacitor.isNativePlatform());
}

export function currentUatSurface(): UatSurface {
  const platform = Capacitor.getPlatform();
  if (platform === 'android') return 'android_app';
  if (platform === 'ios') return 'ios_app';
  const standalone = globalThis.matchMedia?.('(display-mode: standalone)').matches
    || (globalThis.navigator as (Navigator & { standalone?: boolean }) | undefined)?.standalone;
  return standalone ? 'installed_web_app' : 'browser';
}

export function uatResult(outcome: UatObservation): UatResult {
  if (outcome === 'as_expected') return 'pass';
  return outcome === 'unable_to_test' ? 'blocked' : 'fail';
}
