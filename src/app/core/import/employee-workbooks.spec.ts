import { Workbook } from 'exceljs';
import type { Site } from '../models/app.models';
import { previewEmployeeWorkbooks } from './employee-workbooks';

function sourceBooks() {
  const roster = new Workbook();
  const employees = roster.addWorksheet('Sheet1');
  employees.addRow(['Employee No', 'Known As', 'Forenames', 'Surname', 'Job Title Desc', 'Site', 'Employment Start Date']);
  employees.addRow(['00A42', 'Amara', 'Amara Rose', 'Van Dyk', 'Site Manager', ' Mine A ', new Date('2026-01-15')]);
  employees.addRow(['B43', '', 'Sipho', 'Ndlovu', 'Driver', 'Mine B']);
  const links = new Workbook();
  const medical = links.addWorksheet('Medical');
  medical.addRow(['Medical Register']);
  medical.addRow([]);
  medical.addRow(['Names', 'ID Number', 'Coy Number', 'Expiry Date', 'Induction Exp  Date', 'Learn Des']);
  medical.addRow(['Amara Van Dyk', '9999999999999', ' 00a42 ', '2027-01-15', '2027-03-15']);
  medical.addRow(['Van Dyke Amara', '', '00A42', '2027-04-15', '2027-03-15']);
  medical.addRow(['Unmatched Name', '', '404', '2027-01-15']);
  medical.addRow(['Display label']);
  medical.mergeCells('A7:F7');
  const training = links.addWorksheet('Extreme Training');
  training.addRow(['Training Register']);
  training.addRow(['Names', 'Coy Number', 'Course', 'Exp Date']);
  training.addRow(['Van Dyk Amara', '00a42', 'Safety']);
  return { roster, links, employees };
}

const site: Site = { id: 'site-1', name: 'Mine A', location: '', isActive: true };

describe('Maggie workforce workbooks', () => {
  it('maps the original headers and joins by company number without leaking private register values', () => {
    const { roster, links } = sourceBooks();
    const result = previewEmployeeWorkbooks(roster, links, [site], []);

    expect(result.rows[0]).toEqual(jasmine.objectContaining({ sourceRow: 2, status: 'ready', medical: 2, training: 1 }));
    expect(result.rows[0].employee).toEqual(jasmine.objectContaining({
      firstName: 'Amara Rose', surname: 'Van Dyk', companyNumber: '00A42', designation: 'Site Manager',
      siteId: 'site-1', startDate: '2026-01-15', employmentStatus: 'inactive', idNumber: 'UAT-EMP-0001',
    }));
    expect(result.rows[1].errors).toEqual(['Employee start date is invalid or missing.', 'Site name has no matching active site.']);
    expect(result.reports[0]).toEqual(jasmine.objectContaining({ matched: 2, unmatched: 1, nameOnly: 1 }));
    expect(result.reports[0].issues.map((item) => item.row)).toEqual([5, 5, 6]);
    expect(result.reports[1].issues).toEqual([{ row: 3, message: 'Expiry date is missing.' }]);
    expect(JSON.stringify(result)).not.toContain('9999999999999');
    expect(JSON.stringify(result)).not.toContain('2027-04-15');
  });

  it('blocks duplicate roster keys, ambiguous sites, and impossible dates', () => {
    const { roster, links, employees } = sourceBooks();
    employees.addRow(['00a42', '', 'Amara', 'Van Dyk', 'Site Manager', 'Mine A', '31/02/2026']);
    const result = previewEmployeeWorkbooks(roster, links, [site, { ...site, id: 'site-2' }], []);

    expect(result.rows.every((row) => row.status === 'error')).toBeTrue();
    expect(result.rows[0].errors).toContain('Company number appears more than once in the roster.');
    expect(result.rows[0].errors).toContain('Site name matches multiple active sites.');
    expect(result.rows[2].errors).toContain('Employee start date is invalid or missing.');
    expect(result.reports[0].matched).toBe(0);
  });
});
