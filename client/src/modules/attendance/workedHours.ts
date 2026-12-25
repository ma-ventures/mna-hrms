import { useEffect, useState } from 'react';

const istDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);

/** "9h 19m", "45m", "8h". */
export function hoursMinutesLabel(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * A day's hours. Someone who punched in today and hasn't punched out yet is still at work,
 * so their hours count up from the first punch ("5h 40m so far") instead of showing 0.
 */
export function workedHours(
  record: { attendanceDate: string; firstPunchIn?: string | null; lastPunchOut?: string | null; totalWorkHours?: number | null } | undefined,
  now: Date,
): { text: string; running: boolean } {
  if (!record) return { text: '—', running: false };
  const first = record.firstPunchIn ? new Date(record.firstPunchIn) : null;
  const today = record.attendanceDate.slice(0, 10) === istDay(now);
  if (first && !record.lastPunchOut && today && now > first) {
    return { text: `${hoursMinutesLabel((now.getTime() - first.getTime()) / 60_000)} so far`, running: true };
  }
  const hours = record.totalWorkHours ?? 0;
  return { text: hours ? hoursMinutesLabel(hours * 60) : '—', running: false };
}

/** The current time, refreshed every minute, so running hours keep counting. */
export function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

/**
 * Today's records are provisional: the overnight job (12:05 am) settles each day's status and
 * hours for the day before. HR's Recalculate can settle it sooner, but the record doesn't say so.
 */
export function isUnreconciled(record: { attendanceDate: string } | undefined, now: Date): boolean {
  return !!record && record.attendanceDate.slice(0, 10) === istDay(now);
}
