import { ChangeDetectionStrategy, Component, ViewEncapsulation } from '@angular/core';

@Component({
  selector: 'app-erp-metric-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  host: { class: 'grid' },
  template: '<ng-content></ng-content>',
  styles: `
    @media (max-width: 639px) {
      app-erp-metric-list {
        grid-template-columns: minmax(0, 1fr);
        gap: .25rem;
      }

      app-erp-metric-list > :is(article, button, div) {
        min-width: 0;
        min-height: 2.75rem;
        padding: .5rem .75rem;
        overflow-wrap: anywhere;
      }

      app-erp-metric-list.metric-list--simple > :is(article, button, div) {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .125rem .75rem;
      }

      app-erp-metric-list.metric-list--simple > :is(article, button, div) > :last-child {
        margin-top: 0;
        margin-left: auto;
        text-align: right;
      }
    }
  `,
})
export class ErpMetricListComponent {}
