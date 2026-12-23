import { AttendanceStatus } from '@prisma/client';
import { APP_TIMEZONE } from '../../../core/config/app.config.js';
import { isSalesStaff } from '../late-policy.js';

// Same thresholds as the rest of HRMS (attendance.service.ts).
export const CRM_FULL_DAY_HOURS = 8.5;
export const CRM_HALF_DAY_HOURS = 4.0;
/** Remark on rows written from the CRM app. Starts with "Synced from", so the overnight job settles them like device rows. */
export const CRM_SYNC_REMARK = 'Synced from CRM app';

export type EffectiveSource = 'CRM' | 'MACHINE';

/**
 * Where a person's attendance comes from.
 *  - HR's choice on the employee (MACHINE / CRM) always wins.
 *  - AUTO: Sales (both offices) and everyone in Pune (no machine there) use the CRM app;
 *    everyone else uses the biometric machine.
 */
export function effectiveSource(p: {
  attendanceSource?: string | null;
  office?: string | null;
  departmentName?: string | null;
  teamName?: string | null;
}): EffectiveSource {
  if (p.attendanceSource === 'CRM') return 'CRM';
  if (p.attendanceSource === 'MACHINE') return 'MACHINE';
  if (p.office === 'PUNE') return 'CRM';
  return isSalesStaff(p.departmentName, p.teamName) ? 'CRM' : 'MACHINE';
}

export interface CrmSessionLike {
  kind: string;
  inAt: Date;
  outAt: Date | null;
  autoClosed: boolean;
}

/**
 * Minutes worked from CRM sessions, the CRM's own rule (services/attendance/rule.js):
 * every properly closed session counts in full (breaks inside it included), plus the
 * travel time from a proper check-out to the next check-in. An auto-closed session
 * (forgot to check out) counts nothing, and neither does the gap after it.
 * With `now`, a session still open counts up to now (live view); without it, not at all.
 */
export function crmWorkedMinutes(sessions: CrmSessionLike[], now?: Date) {
  const sorted = [...sessions].sort((a, b) => a.inAt.getTime() - b.inAt.getTime());
  const mins = (from: Date, to: Date) => Math.max(0, (to.getTime() - from.getTime()) / 60_000);
  let office = 0;
  let site = 0;
  let travel = 0;
  for (let i = 0; i < sorted.length; i++) {
    const s = sorted[i];
    const end = s.autoClosed ? null : (s.outAt ?? (now && now > s.inAt ? now : null));
    if (end) {
      if (s.kind === 'office') office += mins(s.inAt, end);
      else site += mins(s.inAt, end);
    }
    const prev = sorted[i - 1];
    if (prev && prev.outAt && !prev.autoClosed) travel += mins(prev.outAt, s.inAt);
  }
  return { office, site, travel, total: office + site + travel };
}

const round2 = (n: number) => Number(n.toFixed(2));

/** Minutes since midnight of a moment, on the office clock. */
export function minutesOfDayInAppTz(d: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: APP_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}

export interface CrmDayValues {
  firstPunchIn: Date;
  lastPunchOut: Date | null;
  punchInMethod: null;
  punchOutMethod: null;
  officeHours: number;
  siteVisitHours: number;
  totalWorkHours: number;
  status: AttendanceStatus;
  isLate: boolean;
  remarks: string;
  source: 'CRM';
}

/**
 * A day's attendance_master values from its CRM sessions, or null with none.
 * First in: the earliest check-in. Last out: the latest proper check-out (an auto-closed
 * one is not a real out). Office hours are office sessions; site-visit hours are site
 * sessions plus travel. Late: first check-in after the person's cutoff.
 * Status: today stays PRESENT while the day is going (the overnight job settles it);
 * a finished day with no proper check-out is a half day, otherwise it follows the hours.
 */
export function crmDayValues(
  sessions: CrmSessionLike[],
  opts: { cutoffMinutes: number; finished: boolean },
): CrmDayValues | null {
  if (!sessions.length) return null;
  const sorted = [...sessions].sort((a, b) => a.inAt.getTime() - b.inAt.getTime());
  const outs = sorted.filter((s) => s.outAt && !s.autoClosed).map((s) => s.outAt!.getTime());
  const lastPunchOut = outs.length ? new Date(Math.max(...outs)) : null;
  const worked = crmWorkedMinutes(sorted);
  const totalWorkHours = round2(worked.total / 60);
  const status = !opts.finished
    ? AttendanceStatus.PRESENT
    : !lastPunchOut
      ? AttendanceStatus.HALF_DAY
      : totalWorkHours >= CRM_FULL_DAY_HOURS
        ? AttendanceStatus.PRESENT
        : totalWorkHours >= CRM_HALF_DAY_HOURS
          ? AttendanceStatus.HALF_DAY
          : AttendanceStatus.ABSENT;
  return {
    firstPunchIn: sorted[0].inAt,
    lastPunchOut,
    punchInMethod: null,
    punchOutMethod: null,
    officeHours: round2(worked.office / 60),
    siteVisitHours: round2((worked.site + worked.travel) / 60),
    totalWorkHours,
    status,
    isLate: minutesOfDayInAppTz(sorted[0].inAt) > opts.cutoffMinutes,
    remarks: CRM_SYNC_REMARK,
    source: 'CRM',
  };
}

/* ------------------------------- webhook events ------------------------------- */

export interface CrmSessionEvent {
  type: 'session.upsert';
  code: string;
  version: Date;
  session: {
    id: string;
    date: string;
    kind: 'office' | 'site';
    siteName: string | null;
    inAt: Date;
    outAt: Date | null;
    autoClosed: boolean;
    withinFenceIn: boolean | null;
    withinFenceOut: boolean | null;
    flagged: boolean;
  };
}

export interface CrmBreakEvent {
  type: 'break.upsert';
  code: string;
  version: Date;
  break: {
    id: string;
    date: string;
    type: string;
    startAt: Date;
    endAt: Date | null;
    capMinutes: number | null;
    overCap: boolean;
    autoClosed: boolean;
  };
}

export interface CrmFlagsEvent {
  type: 'flags.summary';
  code: string;
  version: Date;
  date: string;
  openFlags: number;
  totalFlags: number;
}

export type CrmEvent = CrmSessionEvent | CrmBreakEvent | CrmFlagsEvent;

export type ParsedEvent = { ok: true; event: CrmEvent } | { ok: false; reason: string };

/** The longest batch one webhook call may carry. */
export const CRM_MAX_EVENTS = 200;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const str = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null;
const optStr = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const time = (v: unknown): Date | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const optBool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : v === 1 ? true : v === 0 ? false : null);
const bool = (v: unknown): boolean => optBool(v) ?? false;
const id = (v: unknown): string | null =>
  typeof v === 'number' && Number.isFinite(v) ? String(v) : str(v, 64);
const day = (v: unknown): string | null => (typeof v === 'string' && DATE_RE.test(v) ? v : null);
const count = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < 10_000 ? (v as number) : null);
const obj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Checks one webhook event and turns its strings into dates; says what is wrong otherwise. */
export function parseCrmEvent(raw: unknown): ParsedEvent {
  const e = obj(raw);
  if (!e) return { ok: false, reason: 'Event must be an object' };
  const code = str(e.code, 40);
  if (!code) return { ok: false, reason: 'code (employee code) is required' };
  const version = time(e.version);
  if (!version) return { ok: false, reason: 'version (the CRM updatedAt) is required' };

  if (e.type === 'session.upsert') {
    const s = obj(e.session);
    if (!s) return { ok: false, reason: 'session is required' };
    const sid = id(s.id);
    const date = day(s.date);
    const inAt = time(s.inAt);
    const outAt = s.outAt === null || s.outAt === undefined ? null : time(s.outAt);
    if (!sid) return { ok: false, reason: 'session.id is required' };
    if (!date) return { ok: false, reason: 'session.date must be yyyy-MM-dd' };
    if (!inAt) return { ok: false, reason: 'session.inAt is required' };
    if (s.outAt !== null && s.outAt !== undefined && !outAt) return { ok: false, reason: 'session.outAt is not a valid time' };
    if (outAt && outAt < inAt) return { ok: false, reason: 'session.outAt is before inAt' };
    const kind = s.kind === 'office' ? 'office' : s.kind === 'site' ? 'site' : null;
    if (!kind) return { ok: false, reason: "session.kind must be 'office' or 'site'" };
    return {
      ok: true,
      event: {
        type: 'session.upsert',
        code,
        version,
        session: {
          id: sid,
          date,
          kind,
          siteName: optStr(s.siteName, 255),
          inAt,
          outAt,
          autoClosed: bool(s.autoClosed),
          withinFenceIn: optBool(s.withinFenceIn),
          withinFenceOut: optBool(s.withinFenceOut),
          flagged: bool(s.flagged),
        },
      },
    };
  }

  if (e.type === 'break.upsert') {
    const b = obj(e.break);
    if (!b) return { ok: false, reason: 'break is required' };
    const bid = id(b.id);
    const date = day(b.date);
    const startAt = time(b.startAt);
    const endAt = b.endAt === null || b.endAt === undefined ? null : time(b.endAt);
    if (!bid) return { ok: false, reason: 'break.id is required' };
    if (!date) return { ok: false, reason: 'break.date must be yyyy-MM-dd' };
    if (!startAt) return { ok: false, reason: 'break.startAt is required' };
    if (b.endAt !== null && b.endAt !== undefined && !endAt) return { ok: false, reason: 'break.endAt is not a valid time' };
    return {
      ok: true,
      event: {
        type: 'break.upsert',
        code,
        version,
        break: {
          id: bid,
          date,
          type: optStr(b.type, 30) ?? 'break',
          startAt,
          endAt,
          capMinutes: count(b.capMinutes),
          overCap: bool(b.overCap),
          autoClosed: bool(b.autoClosed),
        },
      },
    };
  }

  if (e.type === 'flags.summary') {
    const date = day(e.date);
    const open = count(e.openFlags);
    const total = count(e.totalFlags);
    if (!date) return { ok: false, reason: 'date must be yyyy-MM-dd' };
    if (open === null || total === null) return { ok: false, reason: 'openFlags and totalFlags must be whole numbers' };
    return { ok: true, event: { type: 'flags.summary', code, version, date, openFlags: open, totalFlags: Math.max(open, total) } };
  }

  return { ok: false, reason: "type must be 'session.upsert', 'break.upsert' or 'flags.summary'" };
}

/** The key an event is held under while its code matches nobody in HRMS. */
export function unmappedKey(e: CrmEvent): string {
  if (e.type === 'session.upsert') return `session:${e.session.id}`;
  if (e.type === 'break.upsert') return `break:${e.break.id}`;
  return `flags:${e.code.toLowerCase()}:${e.date}`;
}

/** The event's day as stored in attendance tables (midnight UTC of the office date). */
export function eventDay(e: CrmEvent): Date {
  const ymd = e.type === 'session.upsert' ? e.session.date : e.type === 'break.upsert' ? e.break.date : e.date;
  return new Date(`${ymd}T00:00:00Z`);
}
