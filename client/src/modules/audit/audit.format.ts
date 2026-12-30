import { ROLES } from '../auth';
import type { AuditLogItem, AuditModule } from './types';

export const MODULE_LABELS: Record<AuditModule, string> = {
  AUTH: 'Sign-in & Passwords',
  ACCESS: 'Roles & Access',
  EMPLOYEES: 'Employees',
  PUNCHES: 'Punches',
  ATTENDANCE: 'Attendance',
  LEAVE: 'Leave',
  PAYROLL: 'Payroll',
  RECRUITMENT: 'Recruitment',
  LETTERS: 'Letters',
  OFFBOARDING: 'Offboarding',
  ASSETS: 'Assets',
  SETTINGS: 'Settings',
  SYSTEM: 'System',
  OTHER: 'Other',
};

export const MODULE_BADGE_CLASSES: Record<AuditModule, string> = {
  AUTH: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900',
  ACCESS: 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900',
  EMPLOYEES: 'bg-indigo-50 text-indigo-800 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900',
  PUNCHES: 'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
  ATTENDANCE: 'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-900',
  LEAVE: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  PAYROLL: 'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  RECRUITMENT: 'bg-violet-50 text-violet-800 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900',
  LETTERS: 'bg-cyan-50 text-cyan-800 border-cyan-200 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-900',
  OFFBOARDING: 'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-900',
  ASSETS: 'bg-lime-50 text-lime-800 border-lime-200 dark:bg-lime-950/40 dark:text-lime-300 dark:border-lime-900',
  SETTINGS: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  SYSTEM: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  OTHER: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
};

/** Wording for actions whose stored name does not read well on its own. */
const ACTION_LABELS: Record<string, string> = {
  PUNCH_IN: 'Punched in',
  PUNCH_OUT: 'Punched out',
  SITE_PUNCH_IN: 'Site check-in',
  SITE_PUNCH_OUT: 'Site check-out',
  LOGIN: 'Signed in',
  LOGOUT: 'Signed out',
  LOGIN_FAILED: 'Failed sign-in',
  LOGIN_IN_USE_ELSEWHERE: 'Sign-in paused: account in use on another device',
  PASSWORD_CHANGE: 'Password changed',
  PASSWORD_RESET_OTP_VERIFIED: 'Password reset code verified',
  PASSWORD_RESET_OTP_INVALID: 'Wrong password reset code entered',
  PASSWORD_RESET_OTP_EXPIRED: 'Expired password reset code entered',
  USER_PROVISIONED: 'User account created',
  EMPLOYEE_KYC_VERIFIED: 'Employee KYE verified',
  EMPLOYEES_BULK_IMPORTED: 'Employees imported in bulk',
  INTERN_PPO_REJECTED: 'Intern full-time offer rejected',
  OFFBOARDING_NOC_UPDATED: 'Offboarding clearance updated',
  OFFBOARDING_LWD_UPDATED: 'Last working day changed',
  ID_CARD_QR_SCAN: 'ID card QR scanned',
  ATTENDANCE_RECONCILE_TRIGGERED: 'Attendance reconciliation run by hand',
  ATTENDANCE_LATECOMER_SCAN_TRIGGERED: 'Latecomer scan run by hand',
};

const ACRONYMS = new Set(['HR', 'ID', 'QR', 'NOC', 'KYC', 'OTP', 'MR', 'PPO']);

/** `ROLE_PERMISSIONS_UPDATED` -> `Role permissions updated`. */
export function humanize(text: string): string {
  const words = text
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => (ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase() : word.toLowerCase()));
  if (words.length === 0) return text;
  const [first, ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(' ');
}

export function actionLabel(actionType: string): string {
  return ACTION_LABELS[actionType] ?? humanize(actionType);
}

export function actorLabel(log: Pick<AuditLogItem, 'actorKind' | 'actor'>): {
  name: string;
  detail: string;
} {
  if (log.actorKind === 'SYSTEM') return { name: 'System', detail: 'Automatic job' };
  if (log.actorKind === 'PUBLIC') return { name: 'Not signed in', detail: 'Public page' };
  if (!log.actor) return { name: 'Unknown', detail: '' };
  return { name: log.actor.name, detail: ROLES[log.actor.role]?.title ?? humanize(log.actor.role) };
}

const DATE_TIME = new Intl.DateTimeFormat('en-IN', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATE_TIME.format(date);
}

/** Turns a `YYYY-MM-DD` date input into the start or end of that day in the viewer's timezone. */
export function dayBoundaryIso(day: string, boundary: 'start' | 'end'): string | undefined {
  if (!day) return undefined;
  const date = new Date(`${day}T${boundary === 'start' ? '00:00:00.000' : '23:59:59.999'}`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export interface ValueRow {
  label: string;
  value: string;
  multiline: boolean;
}

/** Flattens a stored before/after payload into label/value rows for display. */
export function toValueRows(payload: unknown): ValueRow[] {
  if (payload === null || payload === undefined) return [];
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return [{ label: 'Value', ...formatValue(payload) }];
  }
  return Object.entries(payload as Record<string, unknown>).map(([key, value]) => ({
    label: humanize(key),
    ...formatValue(value),
  }));
}

function formatValue(value: unknown): { value: string; multiline: boolean } {
  if (value === null || value === undefined || value === '') return { value: '—', multiline: false };
  if (typeof value === 'boolean') return { value: value ? 'Yes' : 'No', multiline: false };
  if (typeof value === 'object') return { value: JSON.stringify(value, null, 2), multiline: true };
  return { value: String(value), multiline: false };
}
