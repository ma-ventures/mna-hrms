/**
 * Validation and record building for punches uploaded by the Windows node
 * (`punch-batch` frames on the attendance agent WebSocket).
 *
 * The node is treated as untrusted input even though it holds the agent key:
 * a leaked key must not let anyone write arbitrary attendance. So every field
 * is checked here, sizes are capped, dates must fall inside a recent window,
 * and the server, not the node, turns raw punch times into attendance rows.
 */

/** One employee's punches on one day, exactly as read from the device (IST wall-clock). */
export interface BiometricDay {
  enroll: string;
  date: string; // yyyy-MM-dd
  times: string[]; // HH:mm:ss, sorted
  /** Name stored on the device for this number, when the node could read it. */
  name?: string;
  /** Device verify-mode code for each entry of `times` (same order), when the node sent it. */
  verify?: number[];
}

/** How a punch was verified, as stored in attendance_master.punchInMethod / punchOutMethod. */
export type PunchMethod = 'FACE' | 'FINGERPRINT' | 'PASSWORD' | 'CARD';

/**
 * Device verify-mode codes (FK SDK manual 2.3.7; 20 = face on this CP Plus terminal).
 * Combined modes (fingerprint + password/card) count as fingerprint.
 */
export function punchMethodFromVerify(code: number | undefined): PunchMethod | null {
  switch (code) {
    case 20:
      return 'FACE';
    case 1:
    case 4:
    case 5:
    case 6:
    case 7:
      return 'FINGERPRINT';
    case 2:
      return 'PASSWORD';
    case 3:
      return 'CARD';
    default:
      return null;
  }
}

export interface BiometricDayRecord {
  enroll: string;
  /** UTC midnight of the calendar day, as stored in attendance_master.attendanceDate. */
  attendanceDate: Date;
  firstPunchIn: Date;
  lastPunchOut: Date | null;
  totalWorkHours: number;
  isLate: boolean;
  punchInMethod: PunchMethod | null;
  punchOutMethod: PunchMethod | null;
}

export const INGEST_LIMITS = {
  /** Employee-days per frame; the node chunks to stay under this. */
  maxDaysPerBatch: 500,
  /** Punches per employee per day; a real day has 2-10. */
  maxTimesPerDay: 100,
  /** Device enroll numbers are numeric. */
  enrollPattern: /^\d{1,9}$/,
  /** Device names are short; longer ones are cut. */
  maxNameLength: 60,
} as const;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The device and the office are in IST; punch times carry no offset. */
const IST_OFFSET = '+05:30';

export function isBatchId(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

/** Today's date in IST as yyyy-MM-dd. */
export function istToday(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * Oldest day the node may write: the 1st of the previous month (IST), which
 * is what a Full resync sends (e.g. on 7 Dec: 1 Nov .. 7 Dec). Regular syncs
 * only send yesterday and today.
 */
export function oldestAcceptedDate(todayYmd: string): string {
  const [y, m] = todayYmd.split('-').map(Number) as [number, number];
  const prev = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
  return `${prev.y}-${String(prev.m).padStart(2, '0')}-01`;
}

function isRealDate(ymd: string): boolean {
  const m = DATE_RE.exec(ymd);
  if (!m) return false;
  const d = new Date(`${ymd}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

export interface ParsedBatch {
  days: BiometricDay[];
  /** Human-readable reasons for entries that were dropped. */
  rejected: string[];
}

/**
 * Validates the `days` array of a punch-batch. Throws if the frame as a whole
 * is unusable; drops (and reports) individual bad entries otherwise.
 */
export function parseBatchDays(raw: unknown, now = new Date()): ParsedBatch {
  if (!Array.isArray(raw)) throw new Error('days must be an array');
  if (raw.length === 0) throw new Error('days is empty');
  if (raw.length > INGEST_LIMITS.maxDaysPerBatch) {
    throw new Error(`too many days in one batch (${raw.length} > ${INGEST_LIMITS.maxDaysPerBatch})`);
  }

  const today = istToday(now);
  const oldest = oldestAcceptedDate(today);
  const days: BiometricDay[] = [];
  const rejected: string[] = [];
  const seen = new Set<string>();

  for (const item of raw as unknown[]) {
    if (rejected.length > 50) break; // a frame this broken is not worth reading further
    if (!item || typeof item !== 'object') {
      rejected.push('entry is not an object');
      continue;
    }
    const { enroll, date, times, name, verify } = item as Record<string, unknown>;
    const enrollStr = typeof enroll === 'string' ? enroll.trim() : '';
    if (!INGEST_LIMITS.enrollPattern.test(enrollStr)) {
      rejected.push(`bad enroll number "${String(enroll).slice(0, 20)}"`);
      continue;
    }
    if (typeof date !== 'string' || !isRealDate(date)) {
      rejected.push(`${enrollStr}: bad date "${String(date).slice(0, 20)}"`);
      continue;
    }
    if (date > today || date < oldest) {
      rejected.push(`${enrollStr} ${date}: outside the accepted window (${oldest} .. ${today})`);
      continue;
    }
    const key = `${enrollStr}|${date}`;
    if (seen.has(key)) {
      rejected.push(`${key}: duplicated in batch`);
      continue;
    }
    if (!Array.isArray(times) || times.length === 0 || times.length > INGEST_LIMITS.maxTimesPerDay) {
      rejected.push(`${key}: times must be 1..${INGEST_LIMITS.maxTimesPerDay} entries`);
      continue;
    }
    // Verify codes are optional and only labels: a missing or malformed list is dropped, never rejected.
    const verifyList =
      Array.isArray(verify) &&
      verify.length === times.length &&
      verify.every((v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 255)
        ? (verify as number[])
        : null;
    const pairs: { t: string; v?: number }[] = [];
    let bad = false;
    for (const [i, t] of (times as unknown[]).entries()) {
      const m = typeof t === 'string' ? TIME_RE.exec(t) : null;
      if (!m) {
        bad = true;
        break;
      }
      pairs.push({ t: `${m[1]}:${m[2]}:${m[3] ?? '00'}`, ...(verifyList ? { v: verifyList[i] } : {}) });
    }
    if (bad) {
      rejected.push(`${key}: bad punch time`);
      continue;
    }
    pairs.sort((a, b) => a.t.localeCompare(b.t));
    const normalized = pairs.map((p) => p.t);
    seen.add(key);
    // Optional and only a label: control characters removed, length capped, bad values ignored.
    const cleanName =
      typeof name === 'string'
        ? name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, INGEST_LIMITS.maxNameLength)
        : '';
    days.push({
      enroll: enrollStr,
      date,
      times: normalized,
      ...(cleanName ? { name: cleanName } : {}),
      ...(verifyList ? { verify: pairs.map((p) => p.v!) } : {}),
    });
  }
  return { days, rejected };
}

/**
 * Same rules the node used before: first punch = in, last punch = out (only
 * with 2+ punches), hours = span between them, late after `lateAfterMinutes`.
 */
export function buildDayRecord(day: BiometricDay, lateAfterMinutes: number): BiometricDayRecord {
  const first = day.times[0]!;
  const last = day.times[day.times.length - 1]!;
  const firstPunchIn = new Date(`${day.date}T${first}${IST_OFFSET}`);
  const lastPunchOut = day.times.length > 1 ? new Date(`${day.date}T${last}${IST_OFFSET}`) : null;
  const spanMinutes = lastPunchOut ? Math.round((lastPunchOut.getTime() - firstPunchIn.getTime()) / 60_000) : 0;
  const firstMinutes = Number(first.slice(0, 2)) * 60 + Number(first.slice(3, 5));
  return {
    enroll: day.enroll,
    attendanceDate: new Date(`${day.date}T00:00:00Z`),
    firstPunchIn,
    lastPunchOut,
    totalWorkHours: Math.round((spanMinutes / 60) * 100) / 100,
    isLate: firstMinutes > lateAfterMinutes,
    punchInMethod: punchMethodFromVerify(day.verify?.[0]),
    punchOutMethod: lastPunchOut ? punchMethodFromVerify(day.verify?.[day.times.length - 1]) : null,
  };
}

/** Audit actions for punches (module "Punches" on the audit screen; see audit-catalog.ts). */
export const PUNCH_IN_ACTION = 'PUNCH_IN';
export const PUNCH_OUT_ACTION = 'PUNCH_OUT';
/** `source` of a biometric machine punch in the audit log; the live pop-ups look for it. */
export const DEVICE_PUNCH_SOURCE = 'Biometric device';

export interface DevicePunchAudit {
  userId: string;
  actionType: typeof PUNCH_IN_ACTION | typeof PUNCH_OUT_ACTION;
  at: Date;
  details: { date: string; time: string; source: string; method: PunchMethod | null; scanOfTheDay: number };
}

/** Key that identifies one punch in the audit log: person + exact time. */
export function punchAuditKey(userId: string, at: Date): string {
  return `${userId}|${at.getTime()}`;
}

/**
 * One audit entry per device punch not logged yet. The node re-sends a whole day
 * whenever it changes, so punches already in `alreadyLogged` are skipped. Only days
 * from `sinceYmd` on are logged, so the first sync doesn't replay weeks of history.
 * The device doesn't say in or out: the day's first scan is the punch in, every later
 * scan a punch out (the last one is the day's final punch out).
 */
export function devicePunchAudits(
  days: { userId: string; day: BiometricDay }[],
  alreadyLogged: Set<string>,
  sinceYmd: string,
): DevicePunchAudit[] {
  const out: DevicePunchAudit[] = [];
  for (const { userId, day } of days) {
    if (day.date < sinceYmd) continue;
    day.times.forEach((time, i) => {
      const at = new Date(`${day.date}T${time}${IST_OFFSET}`);
      if (Number.isNaN(at.getTime()) || alreadyLogged.has(punchAuditKey(userId, at))) return;
      out.push({
        userId,
        actionType: i === 0 ? PUNCH_IN_ACTION : PUNCH_OUT_ACTION,
        at,
        details: {
          date: day.date,
          time,
          source: DEVICE_PUNCH_SOURCE,
          method: punchMethodFromVerify(day.verify?.[i]),
          scanOfTheDay: i + 1,
        },
      });
    });
  }
  return out;
}
