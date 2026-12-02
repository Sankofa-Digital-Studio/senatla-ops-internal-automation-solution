import { Component, inject } from '@angular/core';
import { OfficeAdminService } from '../core/services/office-admin.service';

@Component({
  selector: 'app-pending-approval-controls',
  standalone: true,
  template: `
    <div class="space-y-2 text-sm text-gray-300" aria-live="polite">
      @if (office.pendingApprovalCount(); as count) {
        <p>{{ office.pendingApprovals().length }} of {{ count }} pending approvals loaded{{ office.approvalCountStale() ? ' (last loaded count)' : '' }}.</p>
      } @else if (office.pendingApprovalCount() === 0) {
        <p>{{ office.approvalCountStale() ? 'Last loaded pending count: 0.' : 'No pending approvals.' }}</p>
      } @else if (office.isHydrated() && office.pendingApprovalCount() === null) {
        <p>Limited workspace preview. Some pending approvals may be missing and the total is unavailable.</p>
      }
      @if (office.approvalError()) {
        <p class="text-amber-200">{{ office.approvalError() }}</p>
      }
      @if (office.approvalLoading()) { <p>Loading pending approvals…</p> }
    </div>
    @if (office.approvalError() || office.hasMorePendingApprovals()) {
      <button type="button" class="mt-2 min-h-11 w-full rounded-lg border border-cyan-700 px-4 text-sm font-bold text-cyan-200 disabled:opacity-50 sm:w-auto"
        [disabled]="office.approvalLoading() || office.isLoading() || !!office.error()"
        (click)="office.approvalError() ? office.retryPendingApprovals() : office.readPendingApprovals(true)">
        {{ office.approvalError() ? 'Retry pending approvals' : 'Load older pending approvals' }}
      </button>
    }
  `,
})
export class PendingApprovalControlsComponent {
  readonly office = inject(OfficeAdminService);
}
