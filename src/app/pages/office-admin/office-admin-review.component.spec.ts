import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { OfficeAdminService } from '../../core/services/office-admin.service';
import { OfficeAdminReviewComponent } from './office-admin-review.component';

interface ReviewApproval {
  id: string;
  requestType: string;
  status: string;
}

describe('OfficeAdminReviewComponent', () => {
  let fixture: ComponentFixture<OfficeAdminReviewComponent>;
  const first = { id: 'one', requestType: 'asset_disposal', status: 'pending' };
  const second = { id: 'two', requestType: 'asset_transfer', status: 'pending' };
  const completed = { id: 'three', requestType: 'vendor_invoice_approval', status: 'approved' };
  const pendingApprovals = signal<ReviewApproval[]>([]);
  const pendingApprovalCount = signal<number | null>(0);
  const hasMorePendingApprovals = signal(false);
  const approvalLoading = signal(false);
  const approvalError = signal('');
  const approvalHistory = signal<{ rows: ReviewApproval[]; count: number | null } | null>(null);
  const approvalHistoryLoading = signal(false);
  const approvalHistoryError = signal('');
  const workspaceError = signal('');
  const isHydrated = signal(true);
  const readPendingApprovals = jasmine.createSpy('readPendingApprovals').and.resolveTo();
  const retryPendingApprovals = jasmine.createSpy('retryPendingApprovals').and.resolveTo();
  const readApprovalHistory = jasmine.createSpy('readApprovalHistory').and.resolveTo();

  const list = (heading: string): HTMLElement =>
    fixture.nativeElement.querySelector(`section[aria-labelledby="${heading}"]`);

  beforeEach(() => {
    pendingApprovals.set([]);
    pendingApprovalCount.set(0);
    hasMorePendingApprovals.set(false);
    approvalLoading.set(false);
    approvalError.set('');
    approvalHistory.set(null);
    approvalHistoryLoading.set(false);
    approvalHistoryError.set('');
    workspaceError.set('');
    isHydrated.set(true);
    readPendingApprovals.calls.reset();
    retryPendingApprovals.calls.reset();
    readApprovalHistory.calls.reset();
    TestBed.configureTestingModule({
      imports: [OfficeAdminReviewComponent],
      providers: [{
        provide: OfficeAdminService,
        useValue: {
          sites: signal([]), assets: signal([]), isLoading: signal(false), isHydrated, error: workspaceError,
          pendingApprovals, pendingApprovalCount, hasMorePendingApprovals, approvalLoading, approvalError,
          approvalCountStale: () => !!approvalError(), readPendingApprovals, retryPendingApprovals,
          approvalHistory, approvalHistoryLoading, approvalHistoryError, readApprovalHistory,
        },
      }],
    });
    fixture = TestBed.createComponent(OfficeAdminReviewComponent);
  });

  it('shows snapshot pending rows, appends through the existing cursor control, and stays read-only', () => {
    pendingApprovals.set([first]);
    pendingApprovalCount.set(2);
    hasMorePendingApprovals.set(true);
    approvalHistory.set({ rows: [completed], count: 5 });
    fixture.detectChanges();

    const pending = list('pending-approvals-heading');
    const history = list('approval-history-heading');
    expect(pending.querySelector('summary')?.textContent).toContain('asset disposal');
    expect(pending.textContent).toContain('1 of 2 pending approvals loaded');
    expect(history.textContent).toContain('Showing 1 of 5 completed approvals.');
    expect(history.querySelector('summary')?.textContent).toContain('vendor invoice approval');
    expect(history.querySelectorAll('button').length).toBe(0);
    expect(pending.querySelectorAll('button').length).toBe(1);
    const loadMore = pending.querySelector('button')!;
    expect(loadMore.textContent).toContain('Load older pending approvals');
    approvalLoading.set(true);
    fixture.detectChanges();
    expect(loadMore.disabled).toBeTrue();
    approvalLoading.set(false);
    fixture.detectChanges();
    loadMore.click();
    expect(readPendingApprovals).toHaveBeenCalledOnceWith(true);

    pendingApprovals.set([first, second]);
    hasMorePendingApprovals.set(false);
    fixture.detectChanges();
    expect(pending.querySelectorAll('summary').length).toBe(2);
    expect(pending.textContent).toContain('2 of 2 pending approvals loaded');
    expect(pending.querySelector('button')).toBeNull();
  });

  it('distinguishes loading, failure, and retry from a confirmed empty history', () => {
    isHydrated.set(false);
    fixture.detectChanges();
    expect(readApprovalHistory).not.toHaveBeenCalled();

    isHydrated.set(true);
    approvalHistoryLoading.set(true);
    fixture.detectChanges();
    const history = list('approval-history-heading');
    expect(readApprovalHistory).toHaveBeenCalledTimes(1);
    expect(history.querySelector('[role="status"]')?.textContent).toContain('Loading');
    expect(history.textContent).not.toContain('No completed approvals.');
    expect(list('pending-approvals-heading').textContent).toContain('No pending approvals.');

    approvalHistoryLoading.set(false);
    approvalHistoryError.set('History unavailable.');
    fixture.detectChanges();
    expect(history.querySelector('[role="alert"]')?.textContent).toContain('History unavailable.');
    expect(history.textContent).not.toContain('No completed approvals.');
    history.querySelector('button')!.click();
    expect(readApprovalHistory).toHaveBeenCalledTimes(2);

    approvalHistoryError.set('');
    approvalHistory.set({ rows: [], count: 0 });
    fixture.detectChanges();
    expect(history.textContent).toContain('No completed approvals.');
  });

  it('labels unknown pending totals and legacy previews without claiming they are empty', () => {
    pendingApprovalCount.set(null);
    approvalHistory.set({ rows: [], count: null });
    fixture.detectChanges();
    expect(list('pending-approvals-heading').textContent).toContain('Limited workspace preview.');
    expect(list('approval-history-heading').textContent).toContain('No completed approvals in this workspace preview.');
  });

  it('preserves loaded pending rows during retry and hides approval data on access loss', () => {
    pendingApprovals.set([first]);
    pendingApprovalCount.set(2);
    approvalError.set('Pending approvals could not be refreshed.');
    approvalHistory.set({ rows: [completed], count: 1 });
    fixture.detectChanges();
    const pending = list('pending-approvals-heading');
    expect(pending.querySelector('summary')?.textContent).toContain('asset disposal');
    expect(pending.textContent).toContain('last loaded count');
    pending.querySelector('button')!.click();
    expect(retryPendingApprovals).toHaveBeenCalledTimes(1);

    workspaceError.set('Unable to load office workspace.');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('could not be loaded');
    expect(fixture.nativeElement.querySelector('details')).toBeNull();
  });
});
