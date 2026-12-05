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
  steps: readonly string[];
  evidence: string;
  expected: string;
}

export const UAT_SCENARIOS: Record<UatRole, readonly UatScenario[]> = {
  director: [
    {
      id: 'director-summary', type: 'positive', title: 'Check a Director summary',
      steps: ['Open the Director workspace.', 'Open one designated test item from a summary or the decision queue.', 'Compare its status and reference with the summary.'],
      expected: 'The detail opens and its reference and status agree with the summary.',
      evidence: 'Give the test reference and the status shown in both places.',
    },
    {
      id: 'director-office-access', type: 'negative', title: 'Review Office Admin as Executive Director',
      steps: ['Select Review Office Admin from the signed-in menu.', 'Open a site, asset or approval from the review list.', 'Check whether this review screen offers an edit, delete or save action.'],
      expected: 'The review opens without signing you out. The test item is visible and management controls are absent from this review screen.',
      evidence: 'Name the section, the test record or safe reference, and the actions you saw.',
    },
    {
      id: 'director-status', type: 'false_positive', title: 'Check a pending or empty view',
      steps: ['In Director, open a designated pending test item or a view known to contain no matches.', 'Read the status message and compare it with the supplied test state.'],
      expected: 'A pending item stays pending. An empty view explains that there are no results.',
      evidence: 'Record the known test state and the exact non-sensitive wording on screen.',
    },
  ],
  office: [
    {
      id: 'office-test-record', type: 'positive', title: 'Find and open a test record',
      steps: ['Open Office Admin.', 'Use the relevant list to find a designated test record.', 'Open its detail and compare the reference and status with the list.'],
      expected: 'The detail opens and the reference and status agree with the list.',
      evidence: 'Give the screen, test reference and the values you compared.',
    },
    {
      id: 'office-no-match', type: 'negative', title: 'Search for a record that does not exist',
      steps: ['Open a searchable list in Office Admin.', 'Search for a synthetic reference known to be absent.', 'Clear the search and check the list again.'],
      expected: 'The list explains there are no matches and restores the previous results when cleared.',
      evidence: 'Record the test search text, empty-state wording and what returned after clearing.',
    },
    {
      id: 'office-status', type: 'false_positive', title: 'Check an incomplete or restricted test record',
      steps: ['Open a designated incomplete or restricted test record.', 'Read its status and check the actions shown without saving any changes.'],
      expected: 'The screen shows the actual state and offers only the actions available for that record.',
      evidence: 'Give the expected state, visible wording and actions you saw.',
    },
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
  build_sha?: string | null;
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
