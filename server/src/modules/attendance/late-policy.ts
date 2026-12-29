/**
 * When a first punch counts as late, per group, from .env:
 *
 *   ATTENDANCE_START_TIME=09:30         everyone except Sales
 *   ATTENDANCE_GRACE_MINUTES=5          -> 09:35 is on time, 09:36 is late
 *   ATTENDANCE_SALES_START_TIME=10:00   Sales
 *   ATTENDANCE_SALES_GRACE_MINUTES=0    -> 10:00 is on time, 10:01 is late
 *   ATTENDANCE_SALES_MATCH=sales        comma list; a department or team whose
 *                                       name contains one of these is Sales
 *
 * Sales is matched by department/team (it isn't a role), the same way the
 * latecomer scan already decides Sales' Monday week-off.
 */

export type LateGroup = 'sales' | 'default';

export interface LatePolicy {
  group: LateGroup;
  /** Shift start, minutes after midnight (IST). */
  startMinutes: number;
  graceMinutes: number;
  /** A first punch in a later minute than this is late. */
  cutoffMinutes: number;
  /** "9:30 AM" */
  startLabel: string;
  /** "9:35 AM": last on-time minute. */
  cutoffLabel: string;
}

const parseHHMM = (value: string | undefined, fallback: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec((value ?? '').trim()) ?? /^(\d{1,2}):(\d{2})$/.exec(fallback)!;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return parseHHMM(fallback, fallback);
  return h * 60 + min;
};

const parseGrace = (value: string | undefined, fallback: number): number => {
  const n = Number(value);
  return value !== undefined && value.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 180 ? n : fallback;
};

export const formatMinutes = (total: number): string => {
  const h24 = Math.floor(total / 60) % 24;
  const m = total % 60;
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`;
};

function build(group: LateGroup, start: string | undefined, startFallback: string, grace: string | undefined, graceFallback: number): LatePolicy {
  const startMinutes = parseHHMM(start, startFallback);
  const graceMinutes = parseGrace(grace, graceFallback);
  const cutoffMinutes = startMinutes + graceMinutes;
  return {
    group,
    startMinutes,
    graceMinutes,
    cutoffMinutes,
    startLabel: formatMinutes(startMinutes),
    cutoffLabel: formatMinutes(cutoffMinutes),
  };
}

/** Read on each call so tests (and a restart after editing .env) see current values. */
export function latePolicies(env: NodeJS.ProcessEnv = process.env): Record<LateGroup, LatePolicy> {
  return {
    default: build('default', env.ATTENDANCE_START_TIME, '09:30', env.ATTENDANCE_GRACE_MINUTES, 5),
    sales: build('sales', env.ATTENDANCE_SALES_START_TIME, '10:00', env.ATTENDANCE_SALES_GRACE_MINUTES, 0),
  };
}

export function salesKeywords(env: NodeJS.ProcessEnv = process.env): string[] {
  const list = (env.ATTENDANCE_SALES_MATCH ?? 'sales')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.length ? list : ['sales'];
}

/** True when the department or team name contains a Sales keyword. */
export function isSalesStaff(
  departmentName: string | null | undefined,
  teamName: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const text = `${departmentName ?? ''} ${teamName ?? ''}`.toLowerCase();
  return salesKeywords(env).some((k) => text.includes(k));
}

/** The weekly off as a day of the week (getUTCDay): Monday for Sales, Sunday for everyone else. */
export function weekOffDayFor(
  departmentName: string | null | undefined,
  teamName: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): number {
  return isSalesStaff(departmentName, teamName, env) ? 1 : 0;
}

/**
 * Whether biometric punches on a person's weekly off are ignored (the default).
 * ATTENDANCE_IGNORE_WEEK_OFF_PUNCHES=false counts them again.
 */
export function ignoresWeekOffPunches(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.ATTENDANCE_IGNORE_WEEK_OFF_PUNCHES ?? '').trim().toLowerCase() !== 'false';
}

export function latePolicyFor(
  departmentName: string | null | undefined,
  teamName: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): LatePolicy {
  const policies = latePolicies(env);
  return isSalesStaff(departmentName, teamName, env) ? policies.sales : policies.default;
}
