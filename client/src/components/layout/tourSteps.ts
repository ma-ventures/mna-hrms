import type { UserRole } from '../../modules/auth';

/**
 * Text for one step. `all` is the fallback; `HR` covers HR Coordinator and HR Admin
 * unless one of them has its own entry. A step with no text for a role is not shown to it.
 */
export type StepText = Partial<Record<UserRole | 'HR' | 'all', string>>;

export interface TourStep {
  /** Page the tour opens before showing this step. */
  path?: string;
  /** Finds the element to point at; none means a card in the centre. */
  find?: () => Element | null;
  /** In-page steps are skipped quietly when their element is not on the page. */
  optional?: boolean;
  title: string;
  text: StepText;
}

// ---------- element finders ----------

const visible = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
const starts = (el: Element, labels: string[]) => {
  // Compared without case: some headings are upper-cased by styling only.
  const t = (el.textContent ?? '').trim().toLowerCase();
  return labels.some((l) => t.startsWith(l.toLowerCase()));
};

const sel = (selector: string) => () => document.querySelector(selector);
const nav = (path: string) => sel(`nav [data-tour="${path}"]`);

/** First button in the page whose label starts with one of the given texts. */
const btn = (...labels: string[]) => () =>
  [...document.querySelectorAll('main button')].find((b) => visible(b) && starts(b, labels)) ?? null;

/** First small piece of text in the page that starts with one of the given texts. */
const label = (...labels: string[]) => () =>
  [...document.querySelectorAll('main *')].find(
    (el) =>
      el.children.length <= 1 &&
      visible(el) &&
      starts(el, labels) &&
      (el.textContent ?? '').trim().length < Math.max(...labels.map((l) => l.length)) + 14,
  ) ?? null;

const parent = (find: () => Element | null) => () => find()?.parentElement ?? null;

/** Climbs from the found element to the first surrounding box of at least this size. */
const grow = (find: () => Element | null, minWidth: number, minHeight: number) => () => {
  let el = find();
  const main = document.querySelector('main');
  while (el && el !== main) {
    const r = el.getBoundingClientRect();
    if (r.width >= minWidth && r.height >= minHeight) return el;
    el = el.parentElement;
  }
  return null;
};

const row = (find: () => Element | null) => grow(find, 640, 60); // a full-width row of cards
const card = (find: () => Element | null) => grow(find, 240, 110); // one panel
const table = (find: () => Element | null) => () => find()?.closest('table') ?? null;

// ---------- the tour ----------

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to the HRMS portal',
    text: { all: 'Here is a quick look at the main parts of the portal. Later, on any page, click Tour to see what that page is for.' },
  },
  {
    find: sel('[data-tour="menu"]'),
    title: 'Your menu',
    text: { all: 'Every page opens from this menu on the left. You see only the pages your role is allowed to use.' },
  },

  // ---- Dashboard ----
  {
    path: '/dashboard',
    find: nav('/dashboard'),
    title: 'Dashboard',
    text: {
      EMPLOYEE: 'This is your home page. It gives a quick summary of your work month.',
      TEAM_LEADER: 'This is your home page. It gives a quick summary of your team.',
      HR: 'This is your home page. It shows the HR work waiting for you today.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: parent(btn('Apply Leave', 'Approve Leaves', 'Release Letter')),
    title: 'Shortcut buttons',
    text: {
      EMPLOYEE: 'Shortcuts to apply for leave, see your attendance and show your digital ID.',
      TEAM_LEADER: 'Shortcuts to approve team leave, see team attendance and see team assets.',
      HR: 'Shortcuts to release a letter, start the payroll draft and mark a company holiday.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: row(label('Work Schedule', 'Team Strength', 'Pending Leave Approvals')),
    title: 'Summary cards',
    text: {
      EMPLOYEE: 'Your work hours, approved leaves, company items given to you and the next holiday.',
      TEAM_LEADER: 'Your team size, who is on leave today, leave requests waiting for you and team assets.',
      HR: 'Leave approvals waiting for HR, pending KYC documents, letters not yet sent and active interns.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: card(label('My Punches Today', 'Team Roster', 'Operations & Approval Queue')),
    title: 'Today at a glance',
    text: {
      EMPLOYEE: 'Your punch-in and punch-out for today, taken from the biometric device every 15 minutes.',
      TEAM_LEADER: 'Your team members and whether each one is present today.',
      HR: 'Your work queue: leave requests, interns and letters that need an HR decision.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: card(label('Monthly Attendance', "Who's Out Today", "Today's Punches")),
    title: 'Attendance summary',
    text: {
      EMPLOYEE: 'Your month so far: days present, work from home, half days, leave and absent.',
      TEAM_LEADER: 'Team members who are away today.',
      HR: 'Everyone who has punched in today, with late marks.',
    },
  },

  // ---- Employees ----
  {
    path: '/employees',
    find: nav('/employees'),
    title: 'Employees',
    text: { all: 'The list of all employees and their profiles.' },
  },
  {
    path: '/employees',
    optional: true,
    find: parent(btn('Add Employee')),
    title: 'Add or import employees',
    text: { all: 'Add one employee, or import many from an Excel or CSV file. Each new employee gets a welcome email with login details.' },
  },
  {
    path: '/employees',
    optional: true,
    find: grow(sel('main input[placeholder^="Search"]'), 600, 90),
    title: 'Search and filters',
    text: { all: 'Search by name, ID or email, and narrow the list by department, team and status.' },
  },
  {
    path: '/employees',
    optional: true,
    find: table(btn('Assign Assets', 'Verify KYC')),
    title: 'Employee list',
    text: { all: 'Click a name to open the full profile and edit it. From each row you can also assign assets and verify KYC documents.' },
  },

  // ---- Attendance ----
  {
    path: '/attendance',
    find: nav('/attendance'),
    title: 'Attendance',
    text: {
      EMPLOYEE: 'Your daily attendance. It comes from the office biometric device; you do not mark it here.',
      TEAM_LEADER: 'Daily attendance of your team, from the office biometric device.',
      HR: 'Daily attendance of all employees, from the office biometric device.',
    },
  },
  {
    path: '/attendance',
    optional: true,
    find: row(label('Present Days')),
    title: 'Quick counts',
    text: { all: 'Present days, late marks, site visits and correction requests still pending. A first punch after your start time (plus grace) is a late mark.' },
  },
  {
    path: '/attendance',
    optional: true,
    find: parent(btn('Sync from Biometric')),
    title: 'Biometric sync',
    text: { HR: 'Pull the latest punches from the biometric device, or reconcile today\'s records.' },
  },
  {
    path: '/attendance',
    optional: true,
    find: card(label('Attendance Overview')),
    title: 'Monthly calendar',
    text: {
      EMPLOYEE: 'Each day in colour: green is present, blue is weekly off or holiday, orange is late or half day, red is absent or leave.',
      TEAM_LEADER: 'A month view for one person. Choose the team member, month and year. Green is present, red is absent or leave.',
      HR: 'A month view for one person. Choose the employee, month and year.',
    },
  },
  {
    path: '/attendance',
    optional: true,
    find: parent(btn('Daily Master')),
    title: 'Daily records',
    text: {
      EMPLOYEE: 'Punch-in, punch-out, hours and status for each day. The Regularizations tab shows your correction requests.',
      TEAM_LEADER: 'Day-by-day records for your team. Open the Regularizations tab to approve or reject correction requests.',
      HR: 'Day-by-day records, raw punches and site visits. Open the Regularizations tab to approve or reject correction requests.',
    },
  },
  {
    path: '/attendance',
    optional: true,
    find: btn('Request Regularization'),
    title: 'Missing punch',
    text: {
      EMPLOYEE: 'If you were at work but a punch is missing, click here, choose the date and write the reason. HR reviews it.',
    },
  },

  // ---- Leave ----
  {
    path: '/leave',
    find: nav('/leave'),
    title: 'Leave Management',
    text: {
      EMPLOYEE: 'Apply for leave here and follow your requests.',
      TEAM_LEADER: 'Leave requests from your team come here for your approval.',
      HR: 'All leave requests come here for the final HR approval.',
    },
  },
  {
    path: '/leave',
    optional: true,
    find: row(label('PENDING REQUESTS')),
    title: 'Leave counts',
    text: {
      EMPLOYEE: 'Your approved loss-of-pay days this year, and how many of your requests are pending or approved.',
      all: 'How many requests are still pending and how many are approved.',
    },
  },
  {
    path: '/leave',
    optional: true,
    find: card(label('Leave & Salary Policy')),
    title: 'Leave and salary',
    text: { all: 'All leave is unpaid. A full day cuts one day of salary, a half day cuts half a day, and work from home has no cut.' },
  },
  {
    path: '/leave',
    optional: true,
    find: btn('Apply Leave'),
    title: 'Apply for leave',
    text: { EMPLOYEE: 'Click here, choose Half Day, Leave or Work From Home, pick the date, write the reason and submit. Past dates, weekly offs and holidays cannot be chosen.' },
  },
  {
    path: '/leave',
    optional: true,
    find: card(btn('Leave Requests')),
    title: 'Requests and calendar',
    text: {
      EMPLOYEE: 'Your requests and their status. It goes to your Team Lead first, then HR. Use Cancel on a pending request or on an approved leave that has not started.',
      TEAM_LEADER: 'Requests from your team. Under PENDING, approve or reject each one; approved ones go to HR. Leave Calendar shows who is away.',
      HR: 'All requests. Under PENDING, give the final approval or reject. Leave Calendar shows who is away and the company holidays.',
    },
  },

  // ---- Offboarding ----
  {
    path: '/offboarding',
    find: nav('/offboarding'),
    title: 'Offboarding & NOC',
    text: {
      EMPLOYEE: 'This page is used only if you decide to resign.',
      TEAM_LEADER: 'Resignations from your team members.',
      HR: 'Resignations, terminations and exit clearance.',
    },
  },
  {
    path: '/offboarding',
    optional: true,
    find: row(label('PENDING HR APPROVAL')),
    title: 'Exit counts',
    text: { all: 'Resignations waiting for HR approval, people in their 30-day notice period, and completed exits.' },
  },
  {
    path: '/offboarding',
    optional: true,
    find: btn('Submit Resignation', 'Terminate Employee'),
    title: 'Start an exit',
    text: {
      EMPLOYEE: 'Click here only if you decide to resign. Your last working day is set 30 days after the resignation date.',
      HR: 'End an employee\'s service straight away, without a notice period.',
    },
  },
  {
    path: '/offboarding',
    optional: true,
    find: parent(btn('All Requests')),
    title: 'Requests by stage',
    text: {
      EMPLOYEE: 'After you submit, follow your request here: approval, notice period and clearance.',
      TEAM_LEADER: 'Filter your team\'s resignations by stage.',
      HR: 'Filter by stage. Open a request to approve it and to record asset and NOC clearance.',
    },
  },

  // ---- Assets ----
  {
    path: '/assets',
    find: nav('/assets'),
    title: 'Assets Management',
    text: {
      EMPLOYEE: 'Company items given to you, such as a laptop, phone or SIM card. If something is wrong, tell HR.',
      TEAM_LEADER: 'Company items given to your team members.',
      HR: 'All company assets and who has them.',
    },
  },
  {
    path: '/assets',
    optional: true,
    find: btn('Add Asset to Inventory'),
    title: 'Add an asset',
    text: { HR: 'Add a new laptop, phone or SIM card to the inventory.' },
  },
  {
    path: '/assets',
    optional: true,
    find: row(label('Total Inventory')),
    title: 'Inventory counts',
    text: { HR: 'Total items, how many are free, how many are with employees, and how many are returned, damaged or lost.' },
  },
  {
    path: '/assets',
    optional: true,
    find: parent(btn('UNASSIGNED')),
    title: 'Filter by status',
    text: { HR: 'Filter the list by status. From an item\'s row you assign it to an employee or mark it returned.' },
  },

  // ---- My ID Card ----
  {
    path: '/my-id-card',
    find: nav('/my-id-card'),
    title: 'My ID Card',
    text: { all: 'Your employee ID card, in two forms.' },
  },
  {
    path: '/my-id-card',
    optional: true,
    find: parent(btn('Live Digital ID Card')),
    title: 'Digital and physical card',
    text: { all: 'The digital card has a QR code that proves you are an active employee. The physical card is the one you print.' },
  },
  {
    path: '/my-id-card',
    optional: true,
    find: btn('Print'),
    title: 'Print or save',
    text: { all: 'Click here to print the card or save it as a PDF. Wrong details? Ask HR to update your profile.' },
  },

  // ---- Payroll ----
  {
    path: '/payroll',
    find: nav('/payroll'),
    title: 'Payroll Engine',
    text: { all: 'Monthly salary calculation and salary slips.' },
  },
  {
    path: '/payroll',
    optional: true,
    find: parent(btn('Recalculate Draft')),
    title: 'Month and draft',
    text: { all: 'Choose the month and year. Recalculate Draft works out every salary again from attendance and leave.' },
  },
  {
    path: '/payroll',
    optional: true,
    find: row(label('Total Net Payable')),
    title: 'Monthly totals',
    text: { all: 'Number of employees, total gross salary, total deductions and the net amount to pay.' },
  },
  {
    path: '/payroll',
    optional: true,
    find: table(btn('Payslip')),
    title: 'Salary of each employee',
    text: { all: 'Gross salary, loss-of-pay days, deductions and net pay for each person. Click Payslip to view or download the slip.' },
  },

  // ---- Official Letters (own) ----
  {
    path: '/official-letters',
    find: nav('/official-letters'),
    title: 'Official Letters',
    text: { all: 'Documents HR has issued to you.' },
  },
  {
    path: '/official-letters',
    optional: true,
    find: parent(btn('All Documents')),
    title: 'Salary slips and letters',
    text: { all: 'Switch between salary slips and HR letters. Open a document to view and download it. A salary slip appears after HR releases it.' },
  },

  // ---- Recruitment ----
  {
    path: '/recruitment',
    find: nav('/recruitment'),
    title: 'Recruitment',
    text: {
      TEAM_LEADER: 'Walk-in candidates assigned to you for interview.',
      all: 'Walk-in candidates, from their first visit to selection.',
    },
  },
  {
    path: '/recruitment',
    optional: true,
    find: parent(btn('Walk-In QR Code')),
    title: 'Register a walk-in',
    text: { HR: 'Show the QR code so a candidate fills the form on their own phone, or register the walk-in yourself.' },
  },
  {
    path: '/recruitment',
    optional: true,
    find: row(label('IN HR ROUND')),
    title: 'Candidates by stage',
    text: { all: 'How many candidates came in, how many are in the HR round and the management round, and how many are selected or rejected.' },
  },
  {
    path: '/recruitment',
    optional: true,
    find: parent(btn('Kanban')),
    title: 'Board or list',
    text: {
      TEAM_LEADER: 'See candidates as a board or a list. Open a candidate assigned to you to see the details and record the result.',
      all: 'See candidates as a board or a list. Open a candidate to move them to the next round or assign them to a Team Lead.',
    },
  },

  // ---- Letters releasing ----
  {
    path: '/letters',
    find: nav('/letters'),
    title: 'Official Letters Releasing',
    text: { all: 'Offer letters and experience letters issued by HR.' },
  },
  {
    path: '/letters',
    optional: true,
    find: btn('Issue Official Letter'),
    title: 'Issue a letter',
    text: { all: 'Click here, choose the person and the letter type, fill in the details, check the preview and release it.' },
  },
  {
    path: '/letters',
    optional: true,
    find: table(btn('View & Download')),
    title: 'Letters already issued',
    text: { all: 'Every letter with its reference number and status. View & Download opens it as a PDF.' },
  },

  // ---- top bar and sign out ----
  {
    find: sel('[data-tour="employee-mode"]'),
    title: 'Your own employee view',
    text: { all: 'Switch here to see your personal attendance, leave and letters as an employee. Switch back the same way.' },
  },
  {
    find: sel('[data-tour="bell"]'),
    title: 'Notifications',
    text: { all: 'A red number shows here when something is new, such as a leave request or an approval.' },
  },
  {
    find: sel('[data-tour="tour-button"]'),
    title: 'Help on any page',
    text: { all: 'Stuck on a page? Click Tour and it explains that page in a few steps.' },
  },
  {
    find: sel('[data-tour="logout"]'),
    title: 'Sign out',
    text: { all: 'Click here when you finish. Always sign out on a shared computer.' },
  },
];

const HR_ROLES: UserRole[] = ['HR_COORDINATOR', 'HR_ADMIN'];

export function tourText(step: TourStep, role: UserRole): string {
  return (
    step.text[role] ??
    (HR_ROLES.includes(role) ? step.text.HR : undefined) ??
    step.text.all ??
    ''
  );
}

/** Roles that get the tour. Super Admin is left out on purpose. */
export const TOUR_ROLES: UserRole[] = ['EMPLOYEE', 'TEAM_LEADER', 'HR_COORDINATOR', 'HR_ADMIN'];
