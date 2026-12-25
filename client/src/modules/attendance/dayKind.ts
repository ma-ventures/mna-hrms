/**
 * How one person's day is shown on the dashboard's "My month" calendar, and
 * the matching colours for the "Leave taken" card. The colours follow the
 * attendance page's "Attendance Overview": green present, sky week off /
 * holiday, amber late / half day, rose absent / leave.
 */
import type { AttendanceMasterRecord } from './types';
import type { LeaveRequest } from '../leave/types';

export const DAY_KIND = {
  FULL: { label: 'Full day', color: '#10b981', darkText: false }, // emerald-500
  WFH: { label: 'WFH', color: '#0d9488', darkText: false }, // teal-600
  LATE: { label: 'Late', color: '#f59e0b', darkText: true }, // amber-500
  HALF: { label: 'Half day', color: '#fcd34d', darkText: true }, // amber-300
  LEAVE: { label: 'On leave', color: '#fb7185', darkText: false }, // rose-400
  ABSENT: { label: 'Absent', color: '#e11d48', darkText: false }, // rose-600
  HOLIDAY: { label: 'Holiday', color: '#0ea5e9', darkText: false }, // sky-500
  WEEKOFF: { label: 'Week off', color: '#bae6fd', darkText: true }, // sky-200
} as const;
export type DayKind = keyof typeof DAY_KIND;
export const DAY_KIND_ORDER = Object.keys(DAY_KIND) as DayKind[];

/** Colour of each leave type, matching the calendar day it produces. */
export const LEAVE_TYPE_COLOR: Record<string, string> = {
  WFH: DAY_KIND.WFH.color,
  HALF_DAY: DAY_KIND.HALF.color,
  LOP: DAY_KIND.LEAVE.color,
};

// Same thresholds as the server: 9 h policy with 30 min grace, 4 h for a half day.
const FULL_DAY_HOURS = 8.5;
const HALF_DAY_HOURS = 4;

export function hoursOf(r: AttendanceMasterRecord): number {
  if (r.totalWorkHours > 0) return r.totalWorkHours;
  if (r.firstPunchIn && r.lastPunchOut) {
    return Math.max(0, (new Date(r.lastPunchOut).getTime() - new Date(r.firstPunchIn).getTime()) / 3_600_000);
  }
  return 0;
}

/** The weekly off: Monday for Sales, Sunday for everyone else (as on the server). */
export function weekOffDayFor(...names: Array<string | null | undefined>): number {
  return names.join(' ').toLowerCase().includes('sales') ? 1 : 0;
}

/**
 * A worked day: half day beats late, late beats full day. The server's
 * status wins (it includes HR regularization); hours decide when it hasn't
 * settled. Today without a punch-out is still in progress (null).
 */
function workedKind(rec: AttendanceMasterRecord, isToday: boolean): DayKind | null {
  const hrs = hoursOf(rec);
  if (isToday && !rec.lastPunchOut) return rec.isLate ? 'LATE' : null;
  const half =
    rec.status === 'HALF_DAY' || (rec.status !== 'PRESENT' && hrs >= HALF_DAY_HOURS && hrs < FULL_DAY_HOURS);
  const full = rec.status === 'PRESENT' || hrs >= FULL_DAY_HOURS;
  if (half) return 'HALF';
  if (rec.isLate) return 'LATE';
  if (full) return 'FULL';
  return 'ABSENT';
}

/**
 * yyyy-MM-dd of someone's joining date on the office (IST) calendar, from the
 * employee's hire date or the account's date of joining; null when neither is set.
 * Matches the server, which also stops marking anyone absent before this day.
 */
export function joiningDayOf(...dates: Array<string | null | undefined>): string | null {
  const value = dates.find(Boolean);
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(parsed);
}

export interface DayInfo {
  /** null: nothing to count yet (an upcoming day, or today still open). */
  kind: DayKind | null;
  /** What the day was, for a tooltip. */
  label: string;
  /** Small corner mark: H holiday, W week off, ½ half-day leave. */
  marker?: string;
  /** An upcoming day. */
  upcoming?: boolean;
  /** A day before the person joined: not counted, shown faded. */
  beforeJoining?: boolean;
}

export function classifyMonthDay({
  date,
  today,
  rec,
  leave,
  holiday,
  weekOffDay,
  joiningDate,
}: {
  date: string;
  today: string;
  /** yyyy-MM-dd the person joined: attendance only counts from this day. */
  joiningDate?: string | null;
  rec?: AttendanceMasterRecord;
  /** The person's approved leave covering this date, if any. */
  leave?: LeaveRequest;
  holiday?: string;
  weekOffDay: number;
}): DayInfo {
  const isWeekOff = new Date(`${date}T00:00:00Z`).getUTCDay() === weekOffDay;
  const weekOffName = weekOffDay === 1 ? 'Monday' : 'Sunday';

  // Before the joining date nothing counts: no absent (red) day for a new joiner.
  if (joiningDate && date < joiningDate) return { kind: null, label: 'Before joining date', beforeJoining: true };

  // Holidays and week offs are known in advance, so they show for the whole month.
  if (date > today) {
    if (holiday) return { kind: 'HOLIDAY', label: `Holiday: ${holiday}`, marker: 'H', upcoming: true };
    if (isWeekOff) return { kind: 'WEEKOFF', label: `Week off (${weekOffName})`, marker: 'W', upcoming: true };
    return { kind: null, label: 'Upcoming', upcoming: true };
  }

  if (rec?.status === 'WFH' || leave?.leaveType === 'WFH') return { kind: 'WFH', label: 'Work from home' };

  if (rec?.firstPunchIn) {
    const kind = workedKind(rec, date === today);
    if (!kind) return { kind: null, label: 'In progress' };
    const extra = holiday ? ` (worked on holiday: ${holiday})` : isWeekOff ? ' (worked on week off)' : '';
    return { kind, label: `${DAY_KIND[kind].label}${extra}`, marker: leave?.leaveType === 'HALF_DAY' ? '½' : undefined };
  }

  if (holiday) return { kind: 'HOLIDAY', label: `Holiday: ${holiday}`, marker: 'H' };
  if (isWeekOff) return { kind: 'WEEKOFF', label: `Week off (${weekOffName})`, marker: 'W' };

  // Marked as a full day by HR with no punches at all.
  if (rec?.status === 'PRESENT') return { kind: 'FULL', label: DAY_KIND.FULL.label };

  if (leave?.leaveType === 'HALF_DAY') return { kind: 'HALF', label: 'Half day leave', marker: '½' };
  if (leave || rec?.status === 'ON_LEAVE') return { kind: 'LEAVE', label: 'On leave (full day)' };

  // Today stays open until the day is over; earlier working days with no punch are absent.
  if (date === today) return { kind: null, label: 'No punch yet' };
  return { kind: 'ABSENT', label: rec ? 'Absent' : 'Absent (no punch recorded)' };
}
