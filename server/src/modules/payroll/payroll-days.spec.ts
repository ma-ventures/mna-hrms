import { AttendanceStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  countAttendanceDays,
  daysAway,
  lastPaidDayOf,
  payableDaysInMonth,
  rowsFromJoining,
  withoutDaysAway,
} from './payroll.service.js';

const day = (date: string, status: AttendanceStatus) => ({ attendanceDate: new Date(`${date}T00:00:00Z`), status });

describe('countAttendanceDays', () => {
  it('counts a half day as 0.5 present + 0.5 LOP, absent and LOP leave as 1 LOP', () => {
    const rows = [
      day('2026-12-01', AttendanceStatus.HALF_DAY), // Tue
      day('2026-12-02', AttendanceStatus.PRESENT),
      day('2026-12-03', AttendanceStatus.ABSENT),
      day('2026-12-04', AttendanceStatus.LOP),
      day('2026-12-05', AttendanceStatus.WFH),
    ];
    expect(countAttendanceDays(rows, 0, new Set())).toEqual({ presentDays: 2.5, halfDays: 1, lopDays: 2.5 });
  });

  it('skips the weekly off and company holidays', () => {
    const rows = [
      day('2026-12-06', AttendanceStatus.ABSENT), // Sunday: week off for non-Sales
      day('2026-12-07', AttendanceStatus.ABSENT), // Monday: holiday below
    ];
    expect(countAttendanceDays(rows, 0, new Set(['2026-12-07']))).toEqual({ presentDays: 0, halfDays: 0, lopDays: 0 });
    // For Sales (Monday off) the Sunday absence counts.
    expect(countAttendanceDays(rows, 1, new Set()).lopDays).toBe(1);
  });
});

describe('rowsFromJoining', () => {
  it('drops attendance before the joining day, so it is never counted as LOP', () => {
    const rows = [
      day('2026-12-08', AttendanceStatus.ABSENT), // before joining
      day('2026-12-09', AttendanceStatus.ABSENT), // before joining
      day('2026-12-10', AttendanceStatus.PRESENT), // joining day
      day('2026-12-11', AttendanceStatus.ABSENT),
    ];
    const kept = rowsFromJoining(rows, new Date('2026-12-10T00:00:00Z'));
    expect(kept.map((r) => r.attendanceDate.toISOString().slice(0, 10))).toEqual(['2026-12-10', '2026-12-11']);
    expect(countAttendanceDays(kept, 0, new Set()).lopDays).toBe(1);
  });

  it('keeps every row when there is no hire date', () => {
    const rows = [day('2026-12-08', AttendanceStatus.ABSENT)];
    expect(rowsFromJoining(rows, null)).toEqual(rows);
  });
});

const d = (date: string) => new Date(`${date}T00:00:00Z`);
const DEC_START = d('2026-12-01');
const DEC_END = d('2026-12-31');

describe('lastPaidDayOf', () => {
  it('is the last working day, or the day HR completed it when that came first', () => {
    expect(lastPaidDayOf([{ lastWorkingDay: d('2026-12-22'), completedAt: new Date('2026-12-28T10:00:00Z') }], null)).toEqual(d('2026-12-22'));
    expect(lastPaidDayOf([{ lastWorkingDay: d('2027-01-04'), completedAt: new Date('2026-12-21T10:00:00Z') }], null)).toEqual(d('2026-12-21'));
  });

  it('is null for someone who has not left, and ignores an offboarding from before a rehire', () => {
    expect(lastPaidDayOf([], d('2025-01-01'))).toBeNull();
    expect(lastPaidDayOf([{ lastWorkingDay: d('2025-06-30'), completedAt: null }], d('2026-01-05'))).toBeNull();
  });
});

describe('someone who left and came back', () => {
  const exit = { lastWorkingDay: d('2026-12-07'), completedAt: new Date('2026-12-07T10:00:00Z'), withdrawnAt: d('2026-12-28') };

  it('is not a leaver any more, and was away from the day after leaving to the day before returning', () => {
    expect(lastPaidDayOf([exit], null)).toBeNull();
    const away = [...daysAway([exit], DEC_START, DEC_END)];
    expect([away[0], away.at(-1), away.length]).toEqual(['2026-12-08', '2026-12-27', 20]);
    expect(daysAway([{ ...exit, withdrawnAt: null }], DEC_START, DEC_END).size).toBe(0);
    // Same day back: never away.
    expect(daysAway([{ ...exit, withdrawnAt: d('2026-12-07') }], DEC_START, DEC_END).size).toBe(0);
    // The exit was in an earlier month.
    expect(daysAway([exit], d('2027-01-01'), d('2027-01-31')).size).toBe(0);
  });

  it('is paid for the days away only when they worked them', () => {
    const away = daysAway([exit], DEC_START, DEC_END);
    const { rows, unpaid } = withoutDaysAway(
      [
        day('2026-12-15', AttendanceStatus.PRESENT), // away, but punched
        day('2026-12-16', AttendanceStatus.ABSENT), // away
        day('2026-12-29', AttendanceStatus.ABSENT), // back: a normal absence
      ],
      away,
    );
    expect(rows.map((r) => r.attendanceDate.getUTCDate())).toEqual([15, 29]);
    expect(payableDaysInMonth(DEC_START, DEC_END, null, null, unpaid)).toBe(12); // 1-7, 15, 28-31
  });
});

describe('payableDaysInMonth', () => {
  it('is the whole month for someone employed all month', () => {
    expect(payableDaysInMonth(DEC_START, DEC_END, d('2025-01-01'), null)).toBe(31);
    expect(payableDaysInMonth(DEC_START, DEC_END, null, null)).toBe(31);
  });

  it('counts calendar days (week offs included) from joining, to leaving, or both', () => {
    expect(payableDaysInMonth(DEC_START, DEC_END, d('2026-12-02'), null)).toBe(30); // joined the 2nd
    expect(payableDaysInMonth(DEC_START, DEC_END, null, d('2026-12-22'))).toBe(22); // left the 22nd
    expect(payableDaysInMonth(DEC_START, DEC_END, d('2026-12-10'), d('2026-12-19'))).toBe(10);
  });

  it('is 0 for someone who left before the month or joins after it', () => {
    expect(payableDaysInMonth(DEC_START, DEC_END, null, d('2026-11-30'))).toBe(0);
    expect(payableDaysInMonth(DEC_START, DEC_END, d('2027-01-02'), null)).toBe(0);
  });
});
