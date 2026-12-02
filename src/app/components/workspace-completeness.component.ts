import { Component, computed, input } from '@angular/core';
import type { WorkspaceCompleteness } from '../core/workspace/office-workspace-loader';

@Component({
  selector: 'app-workspace-completeness',
  standalone: true,
  template: `
    @if (truncated().length || unknown().length) {
      <aside class="border-y border-amber-800 bg-amber-950 px-4 py-3 text-sm text-amber-100">
        <p>Some workspace searches and totals may omit records.</p>
        @if (truncated().length) { <p>Partial collections: {{ truncated().join(', ') }}.</p> }
        @if (unknown().length) { <p>Completeness unverified at the row limit: {{ unknown().join(', ') }}.</p> }
      </aside>
    }
  `,
})
export class WorkspaceCompletenessComponent {
  readonly collections = input.required<WorkspaceCompleteness>();
  readonly truncated = computed(() => this.labels('truncated'));
  readonly unknown = computed(() => this.labels('unknown'));

  private labels(status: 'truncated' | 'unknown') {
    return Object.entries(this.collections()).filter(([, value]) => value === status)
      .map(([collection]) => collection.replaceAll('_', ' '));
  }
}
