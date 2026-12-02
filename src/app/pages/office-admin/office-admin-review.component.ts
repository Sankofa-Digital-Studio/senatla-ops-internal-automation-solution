import { Component, computed, inject } from '@angular/core';
import { OfficeAdminService } from '../../core/services/office-admin.service';

@Component({
  selector: 'app-office-admin-review',
  standalone: true,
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
    { title: 'Approvals', records: this.office.approvals().map(approval => ({
      id: approval.id, title: approval.requestType.replaceAll('_', ' '), detail: approval.status,
    })) },
  ]);
}
