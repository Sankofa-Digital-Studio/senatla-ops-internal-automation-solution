import type { CellValue, Row, Workbook, Worksheet } from 'exceljs';
import type { Employee, Site } from '../models/app.models';
import { normalizeCompanyNumber, stageEmployeeRows } from './employee-import';

export const employeeWorkbookMaxBytes = 5 * 1024 * 1024;
const maxRows = 10_000;

export async function readEmployeeWorkbook(file: File): Promise<Workbook> {
  if (!/\.xlsx$/i.test(file.name) || file.size > employeeWorkbookMaxBytes) {
    throw new Error('Choose an .xlsx workbook smaller than 5 MB.');
  }
  const excel = await import('exceljs');
  const { Workbook } = excel.default ?? excel;
  const workbook = new Workbook();
  try {
    await workbook.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new Error('This workbook could not be opened. Check that it is a valid .xlsx file.');
  }
  return workbook;
}

interface WorkbookTable {
  rows: Row[];
  value: (row: Row, name: string) => string;
}

function cellText(value: CellValue): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (value && typeof value === 'object') {
    if ('result' in value) return cellText(value.result);
    if ('richText' in value) return value.richText.map((part) => part.text).join('').trim();
  }
  return '';
}

function canonical(text: string) {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

function workbookTable(sheet: Worksheet, headers: string[]): WorkbookTable {
  if (sheet.rowCount > maxRows) throw new Error(`${sheet.name} exceeds the ${maxRows.toLocaleString()} row limit.`);
  const columns = new Map<string, number>();
  let headerRow = 0;
  for (let index = 1; index <= Math.min(10, sheet.rowCount); index++) {
    columns.clear();
    sheet.getRow(index).eachCell((cell, column) => columns.set(canonical(cellText(cell.value)), column));
    if (headers.every((header) => columns.has(header))) {
      headerRow = index;
      break;
    }
  }
  if (!headerRow) throw new Error(`${sheet.name} is missing the expected headers (${headers.join(', ')}).`);
  return {
    rows: sheet.getRows(headerRow + 1, sheet.rowCount - headerRow) ?? [],
    value: (row, name) => {
      const column = columns.get(name);
      if (!column) return '';
      const cell = row.getCell(column);
      return cell.master.address === cell.address ? cellText(cell.value) : '';
    },
  };
}

export function previewEmployeeWorkbooks(rosterBook: Workbook, linksBook: Workbook | undefined, sites: Site[], existing: Employee[]) {
  const sheet = rosterBook.getWorksheet('Sheet1');
  if (!sheet) throw new Error('The employee workbook must contain Sheet1.');
  const roster = workbookTable(sheet, ['employee no', 'forenames', 'surname', 'job title desc', 'site']);
  const employeeKeys = new Map<string, { surname: string; count: number }>();
  const siteIds = new Map<string, string[]>();
  for (const site of sites) {
    if (!site.isActive) continue;
    const key = canonical(site.name);
    siteIds.set(key, [...(siteIds.get(key) ?? []), site.id]);
  }

  const sourceRows = roster.rows.flatMap((row) => {
    const companyNumber = roster.value(row, 'employee no');
    const firstName = roster.value(row, 'forenames');
    const surname = roster.value(row, 'surname');
    if (![companyNumber, firstName, surname].some(Boolean) || canonical(companyNumber) === 'employee no') return [];
    const siteName = roster.value(row, 'site');
    const key = normalizeCompanyNumber(companyNumber);
    if (key) employeeKeys.set(key, {
      surname,
      count: (employeeKeys.get(key)?.count ?? 0) + 1,
    });

    return [{
      sourceRow: row.number,
      raw: {
        company_no: companyNumber,
        designation: roster.value(row, 'job title desc'),
        emp_start_date: roster.value(row, 'employment start date') || roster.value(row, 'emp start date'),
      },
      workbook: { firstName, surname, siteName, matchSiteIds: siteIds.get(canonical(siteName)) ?? [] },
    }];
  });
  if (!sourceRows.length) throw new Error('Sheet1 contains no employee rows.');

  const links = new Map<string, { medical: number; training: number }>();
  const reports = linksBook ? (['Medical', 'Extreme Training'] as const).map((name) => {
    const source = linksBook.getWorksheet(name);
    if (!source) throw new Error(`The Medical and Training workbook is missing ${name}.`);
    const medical = name === 'Medical';
    const expiryHeader = medical ? 'expiry date' : 'exp date';
    const table = workbookTable(source, ['names', 'coy number', expiryHeader, ...(medical ? ['induction exp date'] : ['course'])]);
    const issues: { row: number; message: string }[] = [];
    const medicalDates = new Map<string, { row: number; expiry: string; induction: string }>();
    let matched = 0;
    let unmatched = 0;
    let nameOnly = 0;
    for (const row of table.rows) {
      const companyNumber = normalizeCompanyNumber(table.value(row, 'coy number'));
      const nameText = table.value(row, 'names');
      const expiry = table.value(row, expiryHeader);
      const induction = table.value(row, 'induction exp date');
      if (companyNumber === 'coy number') continue;
      if (!companyNumber) {
        if (nameText && !expiry && !induction && !table.value(row, 'course') && !table.value(row, 'learn des')) nameOnly++;
        else if (nameText || expiry || induction || table.value(row, 'course') || table.value(row, 'learn des')) {
          issues.push({ row: row.number, message: 'Company number is missing.' });
        }
        continue;
      }
      const employee = employeeKeys.get(companyNumber);
      if (employee?.count === 1) {
        matched++;
        const counts = links.get(companyNumber) ?? { medical: 0, training: 0 };
        if (medical) counts.medical++;
        else counts.training++;
        links.set(companyNumber, counts);
        if (nameText && employee.surname && !containsSurname(nameText, employee.surname)) {
          issues.push({ row: row.number, message: 'Surname differs from the employee roster. Verify the match.' });
        }
      } else {
        unmatched++;
        issues.push({ row: row.number, message: employee ? 'Company number appears more than once in the roster.' : 'Company number is missing from the employee roster.' });
      }
      if (!expiry) issues.push({ row: row.number, message: 'Expiry date is missing.' });
      if (medical) {
        const previous = medicalDates.get(companyNumber);
        if (previous && (previous.expiry !== expiry || previous.induction !== induction)) {
          issues.push({ row: row.number, message: `Expiry dates differ from row ${previous.row} for the same company number.` });
        }
        if (!previous) medicalDates.set(companyNumber, { row: row.number, expiry, induction });
      }
    }
    return { name, matched, unmatched, nameOnly, issues };
  }) : [];

  const staged = stageEmployeeRows(sourceRows.map((source) => ({
    ...source,
    workbook: {
      ...source.workbook,
      duplicateCompanyNumber: (employeeKeys.get(normalizeCompanyNumber(source.raw.company_no))?.count ?? 0) > 1,
    },
  })), '', existing);
  const rows = staged.map((row, index) => {
    const counts = links.get(normalizeCompanyNumber(row.employee.companyNumber));
    return {
      ...row,
      siteName: sourceRows[index].workbook.siteName,
      medical: counts?.medical ?? 0,
      training: counts?.training ?? 0,
    };
  });
  return { rows, reports };
}

function containsSurname(name: string, surname: string) {
  const normalize = (value: string) => canonical(value.replace(/[^\p{L}\p{N}]+/gu, ' '));
  return ` ${normalize(name)} `.includes(` ${normalize(surname)} `);
}
