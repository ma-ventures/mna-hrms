import type { UserRole } from '../../modules/auth';
import { btn, label, nav, panel, parent, row, sel, type TourStep } from './tourFinders';
import { PAGE_STEPS } from './tourPageSteps';

export type { TourStep } from './tourFinders';

// ---------- the tour ----------

export const TOUR_STEPS: TourStep[] = [
  {
    title: 'Welcome to the HRMS portal',
    text: { all: 'Here is a quick look at the main parts of the portal. Later, on any page, click Tour to see what that page is for.' },
    phoneText: 'Here is a quick look at the main parts of the portal. Later, on any page, tap the compass at the top to see what that page is for.',
  },
  {
    find: sel('[data-tour="menu"]'),
    title: 'Your menu',
    text: { all: 'Every page opens from this menu on the left. You see only the pages your role is allowed to use.' },
    phoneText: 'The pages you use most are in this bar. Tap Menu for all of them. You see only the pages your role is allowed to use.',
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
      SUPER_ADMIN: 'This is your home page. It shows the whole company at a glance: people, payroll, attendance and open work.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: parent(btn('Apply Leave', 'Approve Leaves', 'Release Letter', 'Assign Asset', 'Add Employee')),
    title: 'Shortcut buttons',
    text: {
      EMPLOYEE: 'Shortcuts to apply for leave, see your attendance and show your digital ID.',
      TEAM_LEADER: 'Shortcuts to approve team leave, see team attendance and see team assets.',
      HR_ADMIN: 'Shortcuts to release a letter, start the payroll draft and mark a company holiday.',
      HR_COORDINATOR: 'Shortcuts to assign an asset, verify KYE documents and add a walk-in candidate.',
      SUPER_ADMIN: 'Shortcuts to add an employee, open the payroll engine and announce a holiday.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: row(label('Work Schedule', 'Team Strength', 'Pending Leave Approvals', 'New Joiners', 'Active Headcount')),
    title: 'Summary cards',
    text: {
      EMPLOYEE: 'Your work hours, approved leaves, company items given to you and the next holiday. Click a card to open its page.',
      TEAM_LEADER: 'Your team size, who is on leave today, leave requests waiting for you and items with your team. Click a card to open its page.',
      HR_ADMIN: 'Leave approvals waiting for HR, employees whose KYE is not verified, letters issued but not emailed, and active interns. Click a card to open its page.',
      HR_COORDINATOR: 'People who joined in the last 14 days, employees whose KYE is not verified, free assets ready to hand out, and letters waiting to be emailed. Click a card to open its page.',
      SUPER_ADMIN: 'Active headcount, the monthly salary bill, open work (leave, KYE and free assets) and upcoming holidays. Click a card to open its page.',
    },
  },

  {
    path: '/dashboard',
    optional: true,
    find: sel('[data-tour="year-heatmap"]'),
    title: 'Attendance, last 4 months',
    text: {
      EMPLOYEE: 'One small square for each day of the last 4 months, a column per week. The darker the green, the longer you worked that day; red is absent or leave. Rest the mouse on a square to see the day.',
      TEAM_LEADER: 'One small square for each day of the last 4 months, a column per week. The darker the green, the more of your team came in that day. Rest the mouse on a square to see how many were in, late, absent or on leave.',
      HR: 'One small square for each day of the last 4 months, a column per week. The darker the green, the more people came in that day, so pale columns show weak days. Rest the mouse on a square to see how many were in, late, absent or on leave.',
    },
  },

  // Dashboard widgets, in the order they appear for each role (left to right, top row first).
  {
    path: '/dashboard',
    optional: true,
    find: panel('My month'),
    title: 'Your month',
    text: { EMPLOYEE: 'Each day of this month in colour: present, work from home, half day, leave, absent, weekly off or holiday.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('My team, last 7 days'),
    title: 'Your team this week',
    text: { TEAM_LEADER: 'One row per team member and one square per day for the last 7 days, coloured by present, leave or absent.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Attendance trend'),
    title: 'Attendance trend',
    text: {
      HR_ADMIN: 'How many people were present each day over the last 30 days. A dip points to a problem day.',
      SUPER_ADMIN: 'How many people were present each day over the last 30 days. A dip points to a problem day.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Recruitment this month'),
    title: 'Recruitment this month',
    text: { HR_COORDINATOR: "How far this month's walk-in candidates got: walk-ins, reached the HR round, reached the management round, and selected." },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('My team today', "Today's attendance"),
    title: 'Attendance today',
    text: {
      TEAM_LEADER: 'Your team today: on time, work from home, late, on site (out on a visit, from the CRM app), on leave, and not in yet.',
      HR: 'Everyone today: on time, work from home, late, on site (out on a visit, from the CRM app), on leave, and not in yet.',
      SUPER_ADMIN: 'Everyone today: on time, work from home, late, on site (out on a visit, from the CRM app), on leave, and not in yet.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('My hours, last 7 days'),
    title: 'Your hours',
    text: { EMPLOYEE: 'Hours worked on each of the last 7 days, against the target of 9 hours a day.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Leave Taken'),
    title: 'Leave taken',
    text: { EMPLOYEE: 'Leave you took this month, by type. Click Apply to request leave.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Team leave, next 14 days'),
    title: 'Upcoming team leave',
    text: { TEAM_LEADER: 'Who in your team is going on leave in the next 14 days, so you can plan the work.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Recruitment this month'),
    title: 'Recruitment this month',
    text: { HR_ADMIN: "How far this month's walk-in candidates got: walk-ins, reached the HR round, reached the management round, and selected." },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('KYE status'),
    title: 'KYE status',
    text: { HR_COORDINATOR: 'How many employees have verified KYE documents and how many are still waiting for HR to verify them.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Headcount by department'),
    title: 'Headcount by department',
    text: { SUPER_ADMIN: 'Active employees in each department.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Recent Official Letters'),
    title: 'Your letters',
    text: { EMPLOYEE: 'The latest letters HR has issued to you. Click View All to open and download them.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Your to-do'),
    title: 'Your to-do',
    text: { TEAM_LEADER: 'Leave requests and other items waiting for your decision. Each one opens the page where you act on it.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Approval Queue'),
    title: 'Approval queue',
    text: {
      HR: 'Your work queue in tabs: your to-do list, pending leave, interns waiting for a PPO decision, and letters not yet emailed. It opens on the first tab that has something waiting. Each row has a button to act on it.',
      SUPER_ADMIN: 'Open work in tabs: pending leave, interns waiting for a PPO decision, and letters not yet emailed. It opens on the first tab that has something waiting. Each row has a button to act on it.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('My Punches Today', 'Live punches'),
    title: 'Live punches',
    text: {
      EMPLOYEE: 'Your punch-in and punch-out for today, from the biometric device or the CRM app, with a map of where you punched in.',
      TEAM_LEADER: 'Punch-in times of your team members today, from the biometric device and the CRM app. A long list scrolls by itself; rest the mouse on it to stop, or scroll it yourself. The two small buttons switch between the list and a map.',
      HR: 'Everyone who has punched in today, with late marks, and when the biometric device last synced. A long list scrolls by itself; rest the mouse on it to stop, or scroll it yourself. The two small buttons switch between the list and a map.',
      SUPER_ADMIN: 'Everyone who has punched in today, with late marks, and when the biometric device last synced. A long list scrolls by itself; rest the mouse on it to stop, or scroll it yourself. The two small buttons switch between the list and a map.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Company Holidays'),
    title: 'Company holidays',
    text: {
      EMPLOYEE: 'Upcoming company holidays. Click Calendar to see them on the leave calendar.',
      TEAM_LEADER: 'Upcoming company holidays. Click Calendar to see them on the leave calendar.',
    },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Leave this month'),
    title: 'Leave this month',
    text: { HR_ADMIN: 'Approved leave days this month, by leave type.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Assets'),
    title: 'Assets',
    text: { HR_COORDINATOR: 'Company items by status: assigned to employees, available, damaged or lost, and returned.' },
  },
  {
    path: '/dashboard',
    optional: true,
    find: panel('Late arrivals by department'),
    title: 'Late arrivals',
    text: { SUPER_ADMIN: 'Late marks this month in each department.' },
  },

  // ---- every other page ----
  ...PAGE_STEPS,

  // ---- top bar and sign out ----
  {
    find: sel('[data-tour="employee-mode"]'),
    title: 'Your own employee view',
    text: { all: 'Switch here to see your personal attendance, leave and letters as an employee. Switch back the same way.' },
    phoneText: 'Tap Menu, then Employee View near the bottom, to see your personal attendance, leave and letters. Switch back the same way.',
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
    phoneText: 'Stuck on a page? Tap this compass and it explains that page in a few steps.',
  },
  {
    find: sel('[data-tour="logout"]'),
    title: 'Sign out',
    text: { all: 'Click here when you finish. Always sign out on a shared computer.' },
    phoneText: 'To sign out, tap Menu, then Log out at the bottom. Always sign out on a shared phone.',
  },
];

/** Super Admin sees the company-wide pages HR sees, so it falls back to the HR text. */
const HR_ROLES: UserRole[] = ['HR_COORDINATOR', 'HR_ADMIN', 'SUPER_ADMIN'];

/** The step's text for a role ('' when it has none). `phone` gives the wording for touch screens. */
export function tourText(step: TourStep, role: UserRole, phone = false): string {
  const text =
    step.text[role] ??
    (HR_ROLES.includes(role) ? step.text.HR : undefined) ??
    step.text.all ??
    '';
  if (!phone || !text) return text;
  return step.phoneText ?? text.replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap');
}

/** True when the step's page is the one open; `:name` parts match any value (e.g. /employees/:id). */
export function onStepPage(stepPath: string, pathname: string): boolean {
  const want = stepPath.split('/');
  const have = pathname.replace(/\/+$/, '').split('/');
  return want.length === have.length && want.every((part, i) => part.startsWith(':') || part === have[i]);
}

/** Roles that get the automatic first sign-in tour. Super Admin is left out on purpose;
 *  every role, Super Admin included, can still open the page tour with the Tour button. */
export const TOUR_ROLES: UserRole[] = ['EMPLOYEE', 'TEAM_LEADER', 'HR_COORDINATOR', 'HR_ADMIN'];
