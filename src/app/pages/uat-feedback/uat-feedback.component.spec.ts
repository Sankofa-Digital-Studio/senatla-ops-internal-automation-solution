import { Capacitor } from '@capacitor/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DEFAULT_RUNTIME_CONFIG, provideRuntimeConfig } from '../../core/config/runtime-config';
import type { AuthSession } from '../../core/models/app.models';
import { AuthService } from '../../core/services/auth.service';
import { uatRoleFor } from '../../core/uat/uat-feedback';
import { UatFeedbackService } from '../../core/uat/uat-feedback.service';
import { UatFeedbackComponent } from './uat-feedback.component';

const tester: AuthSession = {
  userId: 'test-director',
  username: 'tester@senatlatrading.com',
  role: 'director',
  displayName: 'Test Director',
  organizationId: 'test-org',
  permittedSiteIds: [],
  issuedAt: '2026-12-02T10:00:00Z',
  expiresAt: '2026-12-02T18:00:00Z',
};

describe('UAT feedback', () => {
  afterEach(() => {
    const key = 'senatla-uat-browser-v1:test-org:test-director';
    localStorage.removeItem(key);
    localStorage.removeItem(key + ':director-status');
  });
  it('only enables eligible roles on the UAT web origin or native app after password setup', () => {
    const uat = 'https://senatla-ops-uat.vercel.app';
    expect(uatRoleFor(tester, uat, false)).toBe('director');
    expect(uatRoleFor(tester, 'https://senatla-ops.vercel.app', false)).toBeNull();
    expect(uatRoleFor({ ...tester, role: 'office' }, 'capacitor://localhost', true)).toBe('office');
    expect(uatRoleFor({ ...tester, role: 'site' }, uat, false)).toBeNull();
    expect(uatRoleFor({ ...tester, mustChangePassword: true }, uat, false)).toBeNull();
    expect(uatRoleFor(null, uat, false)).toBeNull();
  });

  it('allows corrections before posting and retries the confirmed metadata with the same reference', async () => {
    spyOn(Capacitor, 'isNativePlatform').and.returnValue(true);
    const feedback = jasmine.createSpyObj<UatFeedbackService>('UatFeedbackService', ['recent', 'submit']);
    feedback.recent.and.resolveTo([]);
    feedback.submit.and.rejectWith(new Error('No connection'));
    TestBed.configureTestingModule({
      imports: [UatFeedbackComponent],
      providers: [
        provideRouter([]),
        provideRuntimeConfig({ ...DEFAULT_RUNTIME_CONFIG, build: { commitSha: 'a'.repeat(40) } }),
        { provide: AuthService, useValue: { currentSession: () => tester } },
        { provide: UatFeedbackService, useValue: feedback },
      ],
    });
    const fixture = TestBed.createComponent(UatFeedbackComponent);
    let component = fixture.componentInstance;
    fixture.detectChanges();
    component.selectScenario('director-status');
    component.observation = 'as_expected';
    component.repeatability = 'once';
    component.device = 'Test browser';
    component.detail = 'The item correctly appeared as pending.';
    component.saveDraft();
    fixture.destroy();
    const resumed = TestBed.createComponent(UatFeedbackComponent);
    component = resumed.componentInstance;
    resumed.detectChanges();
    expect(component.selectedId()).toBe('director-status');
    expect(component.detail).toBe('The item correctly appeared as pending.');
    expect(feedback.submit).not.toHaveBeenCalled();
    component.review();
    expect(component.reportMetadata()?.result).toBe('pass');
    expect(feedback.submit).not.toHaveBeenCalled();

    component.edit();
    component.observation = 'misleading_status';
    component.detail = 'The pending item was marked as approved.';
    component.review();
    expect(component.reportMetadata()).toEqual(jasmine.objectContaining({
      app_role: 'director',
      scenario_type: 'false_positive',
      result: 'fail',
      observed_outcome: 'misleading_status',
      observed_detail: 'The pending item was marked as approved.',
      build_sha: 'a'.repeat(40),
    }));
    expect(feedback.submit).not.toHaveBeenCalled();

    await component.submit();
    expect(component.receipt()).toBeNull();
    expect(component.preview()).not.toBeNull();
    const firstAttempt = feedback.submit.calls.mostRecent().args;
    const receipt = { id: firstAttempt[0], scenario_id: 'director-status', result: 'fail' as const, submitted_at: '2026-12-02T12:00:00Z' };
    resumed.destroy();
    const restored = TestBed.createComponent(UatFeedbackComponent);
    component = restored.componentInstance;
    restored.detectChanges();
    expect(component.attempted()).toBeTrue();
    expect(component.preview()?.observed_outcome).toBe('misleading_status');
    feedback.submit.and.resolveTo(receipt);
    await component.submit();
    expect(feedback.submit.calls.mostRecent().args).toEqual(firstAttempt);
    expect(component.receipt()).toEqual(receipt);
    expect(component.reports()).toEqual([{ ...receipt, build_sha: 'a'.repeat(40) }]);
  });
});
