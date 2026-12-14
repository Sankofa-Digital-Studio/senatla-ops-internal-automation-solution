import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { Workbook } from 'exceljs';
import { previewEmployeeWorkbooks, readEmployeeWorkbook } from '../../../../core/import/employee-workbooks';
import { OfficeAdminService } from '../../../../core/services/office-admin.service';

@Component({
  selector: 'app-workforce-import',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './workforce-import.component.html',
})
export class WorkforceImportComponent {
  private readonly service = inject(OfficeAdminService);
  private readonly books = signal<{ roster: Workbook; links?: Workbook } | null>(null);
  readonly busy = signal(false);
  readonly loading = signal(false);
  readonly message = signal('');
  readonly preview = computed(() => {
    const books = this.books();
    if (!books) return null;
    return previewEmployeeWorkbooks(books.roster, books.links, this.service.activeSites(), this.service.employees());
  });
  readonly readyRows = computed(() => this.preview()?.rows.filter((row) => row.status !== 'error') ?? []);

  clearPreview(): void {
    this.books.set(null);
    this.message.set('');
  }

  async review(roster: File | undefined, links: File | undefined): Promise<void> {
    if (!roster || this.loading() || this.busy()) return;
    this.clearPreview();
    this.loading.set(true);
    try {
      const [rosterBook, linksBook] = await Promise.all([
        readEmployeeWorkbook(roster),
        links ? readEmployeeWorkbook(links) : undefined,
      ]);
      this.books.set({ roster: rosterBook, links: linksBook });
      // Evaluate inside the try block so a bad sheet layout becomes a user-facing error.
      this.preview();
    } catch (error) {
      this.books.set(null);
      this.message.set(error instanceof Error ? error.message : 'The workbooks could not be reviewed.');
    } finally {
      this.loading.set(false);
    }
  }

  async save(): Promise<void> {
    if (this.busy() || this.loading()) return;
    const employees = this.readyRows().map((row) => row.employee);
    if (!employees.length) return;
    this.busy.set(true);
    this.message.set('');
    try {
      await this.service.saveEmployees(employees);
      this.message.set(`${employees.length} inactive employee profiles saved. Any blocked rows still need review.`);
    } catch {
      this.message.set('The save could not be confirmed. Check the directory before retrying.');
    } finally {
      this.busy.set(false);
    }
  }
}
