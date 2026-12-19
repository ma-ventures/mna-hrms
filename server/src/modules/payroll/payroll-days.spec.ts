import { AttendanceStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { countAttendanceDays, rowsFromJoining } from './payroll.service.js';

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
