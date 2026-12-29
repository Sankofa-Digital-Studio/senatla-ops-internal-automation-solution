import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, untracked } from '@angular/core';
import { PendingApprovalControlsComponent } from '../../components/pending-approval-controls.component';
import { OfficeAdminService } from '../../core/services/office-admin.service';

@Component({
  selector: 'app-office-admin-review',
  standalone: true,
  imports: [NgTemplateOutlet, PendingApprovalControlsComponent],
  template: `
    <div class="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <header>
        <h1 class="text-2xl font-black">Office Admin review</h1>
        <p class="mt-2 text-sm text-slate-700">Review the sites, assets and approval records available to your account.</p>
      </header>
      @if (office.isLoading()) {
        <p role="status">Loading Office Admin records…</p>
      } @else if (office.error()) {
        <p role="alert">Office Admin records could not be loaded.</p>
        <button type="button" class="min-h-11 rounded border border-slate-400 px-4" (click)="office.retryWorkspaceLoad()">Try again</button>
      } @else if (office.isHydrated()) {
        @for (section of sections(); track section.title) {
          <section class="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
            <h2 class="text-lg font-bold">{{ section.title }}</h2>
            @for (record of section.records; track record.id) {
              <details class="rounded-lg border border-slate-200 px-3">
                <summary class="min-h-11 cursor-pointer py-3 font-semibold">{{ record.title }}</summary>
                <p class="pb-3 text-sm text-slate-700">{{ record.detail }}</p>
              </details>
            } @empty {
              <p class="text-sm text-slate-700">No records available in this section.</p>
            }
          </section>
        }
        <section class="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
          <h2 class="text-lg font-bold">Approvals</h2>
          <ng-template #approvalDetails let-approval>
            <details class="rounded-lg border border-slate-200 px-3">
              <summary class="min-h-11 cursor-pointer py-3 font-semibold">{{ approval.requestType.replaceAll('_', ' ') }}</summary>
              <p class="pb-3 text-sm text-slate-700">{{ approval.status }}</p>
            </details>
          </ng-template>

          <section aria-labelledby="pending-approvals-heading" class="space-y-2">
            <h3 id="pending-approvals-heading" class="font-semibold">Pending approvals</h3>
            @for (approval of office.pendingApprovals(); track approval.id) {
              <ng-container [ngTemplateOutlet]="approvalDetails" [ngTemplateOutletContext]="{ $implicit: approval }" />
            }
            <div class="rounded-lg bg-slate-900 p-3">
              <app-pending-approval-controls />
            </div>
          </section>

          <section aria-labelledby="approval-history-heading" class="space-y-2">
            <h3 id="approval-history-heading" class="font-semibold">Recent completed approvals</h3>
            @if (office.approvalHistoryLoading()) {
              <p role="status">Loading recent completed approvals…</p>
            }
            @if (office.approvalHistoryError()) {
              <p role="alert">{{ office.approvalHistoryError() }}</p>
              <button type="button" class="min-h-11 rounded border border-slate-400 px-4"
                [disabled]="office.approvalHistoryLoading()" (click)="office.readApprovalHistory()">Retry approval history</button>
            }
            @if (office.approvalHistory(); as history) {
              @if (history.count !== null && history.rows.length < history.count) {
                <p class="text-sm text-slate-700">Showing {{ history.rows.length }} of {{ history.count }} completed approvals.</p>
              }
              @for (approval of history.rows; track approval.id) {
                <ng-container [ngTemplateOutlet]="approvalDetails" [ngTemplateOutletContext]="{ $implicit: approval }" />
              } @empty {
                @if (!office.approvalHistoryLoading() && !office.approvalHistoryError()) {
                  @if (history.count === 0) {
                    <p class="text-sm text-slate-700">No completed approvals.</p>
                  } @else if (history.count === null) {
                    <p class="text-sm text-slate-700">No completed approvals in this workspace preview.</p>
                  }
                }
              }
            }
          </section>
        </section>
      }
    </div>
  `,
})
export class OfficeAdminReviewComponent {
  readonly office = inject(OfficeAdminService);
  readonly sections = computed(() => [
    { title: 'Sites', records: this.office.sites().map(site => ({
      id: site.id, title: site.name, detail: [site.location, site.isActive ? 'Active' : 'Inactive', site.jobNumber].filter(Boolean).join(' · '),
    })) },
    { title: 'Assets', records: this.office.assets().map(asset => ({
      id: asset.id, title: [asset.make, asset.model].filter(Boolean).join(' ') || asset.type,
      detail: [asset.registrationNumber || asset.serialNumber, asset.type, asset.status].filter(Boolean).join(' · '),
    })) },
  ]);

  constructor() {
    effect(() => {
      if (this.office.isHydrated() && !this.office.isLoading() && !this.office.error() && this.office.approvalHistory() === null) {
        untracked(() => void this.office.readApprovalHistory());
      }
    });
  }
}
