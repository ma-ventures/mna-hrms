import { isPhone10, toPhone10 } from '../../utils/phone';

/** One employee as sent to the server's bulk import. */
export interface ImportRow {
  employeeId?: string;
  fullName: string;
  /** Without one, the server gives the account a stand-in address until HR adds the real one. */
  email?: string;
  phone?: string;
  role?: string;
  department?: string;
  team?: string;
  jobTitle?: string;
  employmentType?: string;
  salary?: number;
  hireDate?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
}

/** Something to know before importing, with the sheet rows it is about. */
export interface ImportNote {
  text: string;
  lines: number[];
  /** Cannot be corrected in the app afterwards, or the person is not imported. */
  serious: boolean;
}

export interface ImportPreview {
  rows: ImportRow[];
  notes: ImportNote[];
  /** Headings in the sheet that match no HRMS field: their columns are not imported. */
  unknownHeadings: string[];
}

/** Headings, compared without case, spaces or symbols: HR's own sheet and the downloaded template. */
const HEADINGS: Record<string, keyof ImportRow> = {
  employeeid: 'employeeId',
  fullname: 'fullName',
  name: 'fullName',
  email: 'email',
  phone: 'phone',
  role: 'role',
  department: 'department',
  team: 'team',
  designation: 'jobTitle',
  jobtitle: 'jobTitle',
  employmenttype: 'employmentType',
  salary: 'salary',
  dateofjoining: 'hireDate',
  hiredate: 'hireDate',
  bankname: 'bankName',
  bankaccountnumber: 'bankAccountNumber',
  ifsccode: 'bankIfsc',
  bankifsc: 'bankIfsc',
};
const HEADER_SEARCH_ROWS = 15; // a title may stand above the headings

const ROLES = ['SUPER_ADMIN', 'HR_ADMIN', 'HR_COORDINATOR', 'TEAM_LEADER', 'EMPLOYEE'];
const ROLE_NAMES: Record<string, string> = { TEAM_LEAD: 'TEAM_LEADER', TL: 'TEAM_LEADER' };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const headingOf = (cell: unknown) => HEADINGS[String(cell ?? '').toLowerCase().replace(/[^a-z]/g, '')];

/** The cell's text; '' for the ways people write "nothing here". */
function textOf(cell: unknown): string {
  const text = String(cell ?? '').replace(/\s+/g, ' ').trim();
  return /^(-+|n\/?a|nil|none|null|tbd)$/i.test(text) ? '' : text;
}

/**
 * A joining date as YYYY-MM-DD, or '' when it is not a real date. Excel stores dates as a
 * day count since 1900; dates typed as text are read the Indian way, day/month/year.
 */
function isoDate(cell: unknown): string {
  let y: number;
  let m: number;
  let d: number;
  if (typeof cell === 'number') {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(cell) * 86_400_000);
    [y, m, d] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  } else {
    const text = textOf(cell);
    const ymd = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text);
    const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(text);
    const named = /^(\d{1,2})(?:st|nd|rd|th)?[-/ .]([a-z]{3})[a-z]*[-/ ,.]+(\d{4}|\d{2})$/i.exec(text);
    if (ymd) [y, m, d] = [Number(ymd[1]), Number(ymd[2]), Number(ymd[3])];
    else if (dmy) [y, m, d] = [Number(dmy[3]), Number(dmy[2]), Number(dmy[1])];
    else if (named) [y, m, d] = [Number(named[3]), MONTHS.indexOf(named[2].toLowerCase()) + 1, Number(named[1])];
    else return '';
    if (y < 100) y += 2000;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  const real = date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  return real && y >= 1980 && y <= new Date().getFullYear() + 1 ? date.toISOString().slice(0, 10) : '';
}

/**
 * Reads an Excel or CSV file of employees. Empty or unreadable details are left out, to be
 * filled in on the profile later, and listed in the notes. A row needs a name, and an employee ID or email.
 */
export async function readEmployeeSheet(
  file: File,
  known: { departments: string[]; teams: string[] },
): Promise<ImportPreview> {
  const buf = await file.arrayBuffer();
  // The Excel library is large (~420 KB), so it's downloaded only when importing.
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buf, { type: 'array', raw: true });

  let cells: unknown[][] = [];
  let header = -1;
  for (const name of wb.SheetNames) {
    cells = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: '', blankrows: true });
    header = cells.slice(0, HEADER_SEARCH_ROWS).findIndex((r) => {
      const found = r.map(headingOf);
      return found.includes('fullName') && (found.includes('employeeId') || found.includes('email'));
    });
    if (header >= 0) break;
  }
  if (header < 0) throw new Error('No "Full Name" and "Employee ID" headings were found in this file.');
  const columns = cells[header].map(headingOf);

  const notes = new Map<string, ImportNote>();
  const note = (line: number, text: string, serious = false) => {
    const entry = notes.get(text) ?? { text, lines: [], serious };
    entry.lines.push(line);
    notes.set(text, entry);
  };
  const names = {
    department: new Set(known.departments.map((n) => n.toLowerCase())),
    team: new Set(known.teams.map((n) => n.toLowerCase())),
  };
  const usedIds = new Set<string>();
  const usedEmails = new Set<string>();
  const rows: ImportRow[] = [];

  cells.slice(header + 1).forEach((r, i) => {
    if (!r.some((c) => textOf(c))) return;
    const line = header + 2 + i; // as numbered in Excel
    const raw: Partial<Record<keyof ImportRow, unknown>> = {};
    columns.forEach((key, c) => {
      if (key && raw[key] === undefined) raw[key] = r[c];
    });

    const fullName = textOf(raw.fullName);
    const typedEmail = textOf(raw.email).toLowerCase();
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(typedEmail) ? typedEmail : '';
    const employeeId = textOf(raw.employeeId).replace(/\s/g, '');
    if (!fullName) {
      note(line, 'Not imported: name is missing', true);
      return;
    }
    if (!employeeId && !email) {
      note(line, 'Not imported: needs an employee ID or an email', true);
      return;
    }
    if ((email && usedEmails.has(email)) || (employeeId && usedIds.has(employeeId.toLowerCase()))) {
      note(line, 'Not imported: same email or employee ID as a row above', true);
      return;
    }
    if (email) usedEmails.add(email);
    else note(line, `${typedEmail ? 'Email is not valid' : 'No email'}: they can't sign in until it is added on their profile`);
    if (employeeId) usedIds.add(employeeId.toLowerCase());
    else note(line, "No employee ID: a new one is made, which won't match the CRM or biometric machine", true);
    if (employeeId && !/^MNA/i.test(employeeId)) {
      note(line, "Employee ID doesn't start with MNA: the live site won't list this person", true);
    }

    const hireDate = isoDate(raw.hireDate);
    if (!hireDate) note(line, "Joining date is missing or not valid: today's date is used", true);

    const typedPhone = textOf(raw.phone);
    const phone = toPhone10(typedPhone);
    // toPhone10 cuts at 10 digits, so a number that is too long is caught here.
    const phoneOk = isPhone10(phone) && /^\D*(91|0)?\d{10}$/.test(typedPhone.replace(/\D/g, ''));
    if (!phoneOk) note(line, typedPhone ? 'Phone is not 10 digits: left blank' : 'No phone');

    const typedSalary = textOf(raw.salary);
    const salary = Number(typedSalary.replace(/₹|rs\.?|inr|,|\s|\/-/gi, ''));
    const salaryOk = typedSalary !== '' && salary > 0;
    if (!salaryOk) note(line, typedSalary ? 'Salary is not a number: left blank' : 'No salary');

    const typedRole = textOf(raw.role).toUpperCase().replace(/[\s-]+/g, '_');
    const role = ROLE_NAMES[typedRole] ?? typedRole;
    const roleOk = ROLES.includes(role);
    if (role && !roleOk) note(line, 'Role is not one used in HRMS: set to Employee');

    for (const key of ['department', 'team'] as const) {
      const value = textOf(raw[key]);
      if (!value) note(line, `No ${key}`);
      else if (!names[key].has(value.toLowerCase())) note(line, `The ${key} "${value}" is not in Settings: left blank`);
    }
    const jobTitle = textOf(raw.jobTitle);
    if (!jobTitle) note(line, 'No designation');

    // Excel keeps only 15 digits of a number: a longer account number is right only when typed as text.
    const cutAccount = typeof raw.bankAccountNumber === 'number' && raw.bankAccountNumber >= 1e15;
    const bankAccountNumber = cutAccount ? '' : textOf(raw.bankAccountNumber).replace(/\s/g, '');
    if (cutAccount) note(line, 'Bank account number was shortened by Excel: left blank');
    else if (!bankAccountNumber) note(line, 'No bank account number');

    rows.push({
      employeeId: employeeId || undefined,
      fullName,
      email: email || undefined,
      phone: phoneOk ? phone : undefined,
      role: roleOk ? role : undefined,
      department: textOf(raw.department) || undefined,
      team: textOf(raw.team) || undefined,
      jobTitle: jobTitle || undefined,
      employmentType: textOf(raw.employmentType) || undefined,
      salary: salaryOk ? salary : undefined,
      hireDate: hireDate || undefined,
      bankName: textOf(raw.bankName) || undefined,
      bankAccountNumber: bankAccountNumber || undefined,
      bankIfsc: textOf(raw.bankIfsc).replace(/\s/g, '').toUpperCase() || undefined,
    });
  });

  return {
    rows,
    notes: [...notes.values()].sort((a, b) => Number(b.serious) - Number(a.serious)),
    unknownHeadings: cells[header].map(textOf).filter((text, c) => text && !columns[c]),
  };
}
