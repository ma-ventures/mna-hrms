import { BadRequestException, ConflictException } from '@nestjs/common';
import { AttendanceStatus, PunchDirection, PunchSource } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import {
  attendanceStaffWhere,
  AUTO_ABSENT_REMARK,
  AttendanceService,
  biometricBatchTimeoutMs,
} from './attendance.service.js';

describe('AttendanceService', () => {
  let service: AttendanceService;
  let prisma: {
    user: {
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    unmappedBiometricDay: {
      findMany: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
      deleteMany: ReturnType<typeof vi.fn>;
    };
    biometricDeviceUser: { findMany: ReturnType<typeof vi.fn>; upsert: ReturnType<typeof vi.fn> };
    leaveRequest: { findMany: ReturnType<typeof vi.fn> };
    assetAssignment: { updateMany: ReturnType<typeof vi.fn> };
    officialLetter: { updateMany: ReturnType<typeof vi.fn> };
    attendanceRawLog: {
      create: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    attendanceMaster: {
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    siteVisit: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    attendanceRegularization: { findMany: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let auditService: { log: ReturnType<typeof vi.fn> };
  let notifications: { notifyUser: ReturnType<typeof vi.fn>; notifyRoles: ReturnType<typeof vi.fn> };

  const salesRep: AuthenticatedUser = {
    id: 'emp-5',
    email: 'priya.sales@markanthony.in',
    employeeId: 'EMP-005',
    name: 'Priya Menon',
    role: AppRole.EMPLOYEE,
    permissions: [],
  };

  beforeEach(() => {
    prisma = {
      user: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn((args) => args) },
      unmappedBiometricDay: {
        findMany: vi.fn().mockResolvedValue([]),
        upsert: vi.fn((args) => args),
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      biometricDeviceUser: { findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn((args) => args) },
      leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
      assetAssignment: { updateMany: vi.fn((args) => args) },
      officialLetter: { updateMany: vi.fn((args) => args) },
      attendanceRawLog: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
      attendanceMaster: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn(), update: vi.fn() },
      siteVisit: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
      attendanceRegularization: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn() },
      $transaction: vi.fn(async (cb) => cb(prisma)),
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };

    notifications = {
      notifyUser: vi.fn().mockResolvedValue(undefined),
      notifyRoles: vi.fn().mockResolvedValue([]),
    };
    service = new AttendanceService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
      notifications as unknown as NotificationsService,
    );
  });

  it('should reject GPS site-visit punch outside 300m geofence', async () => {
    await expect(
      service.recordSiteVisitPunch(salesRep, {
        projectId: 'PROJ-1',
        projectName: 'Sobha Neopolis',
        direction: PunchDirection.IN,
        latitude: 12.9352,
        longitude: 77.6245,
        projectLat: 12.95, // > 1.5 km away
        projectLng: 77.64,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should accept GPS site-visit punch within 300m geofence', async () => {
    prisma.attendanceRawLog.create.mockResolvedValue({ id: 'raw-1' });
    prisma.siteVisit.create.mockResolvedValue({ id: 'sv-1', status: 'VALIDATED' });
    prisma.attendanceMaster.findUnique.mockResolvedValue(null);
    prisma.attendanceRawLog.findMany.mockResolvedValue([
      { source: PunchSource.SITE_VISIT_GPS, rawTimestamp: new Date() },
    ]);
    prisma.siteVisit.findMany.mockResolvedValue([]);
    prisma.attendanceMaster.upsert.mockResolvedValue({});

    const res = await service.recordSiteVisitPunch(salesRep, {
      projectId: 'PROJ-1',
      projectName: 'Sobha Neopolis',
      direction: PunchDirection.IN,
      latitude: 12.9352,
      longitude: 77.6245,
      projectLat: 12.9354,
      projectLng: 77.6246,
    });

    expect(res.siteVisit.status).toBe('VALIDATED');
    expect(prisma.attendanceRawLog.create).toHaveBeenCalledTimes(1);
  });

  it('should preserve ON_LEAVE records synced from LeaveModule during reconciliation', async () => {
    const leaveMaster = {
      id: 'att-1',
      status: AttendanceStatus.ON_LEAVE,
    };
    prisma.attendanceMaster.findUnique.mockResolvedValue(leaveMaster);

    const result = await service.reconcileUserDay('emp-5', new Date('2026-11-25T00:00:00Z'));

    expect(result).toEqual(leaveMaster);
    expect(prisma.attendanceMaster.upsert).not.toHaveBeenCalled();
  });

  it('should reject facial hardware punch with confidence below 85%', async () => {
    await expect(
      service.recordHardwarePunch(
        {
          employeeId: 'EMP-005',
          direction: PunchDirection.IN,
          faceConfidence: 72,
        },
        {},
      ),
    ).rejects.toThrow(BadRequestException);
  });

  describe('getMissingForDay (live absent list)', () => {
    const hr: AuthenticatedUser = { ...salesRep, id: 'hr-1', role: AppRole.HR_ADMIN };
    const person = (id: string, dept: string, extra: Record<string, unknown> = {}) => ({
      id,
      employeeId: id.toUpperCase(),
      name: id,
      email: `${id}@x.in`,
      role: AppRole.EMPLOYEE,
      teamId: null,
      team: null,
      dateOfJoining: null,
      employee: { hireDate: null, department: { id: dept, name: dept } },
      ...extra,
    });
    // Tuesday 22 Dec 2026, 10:00 IST (04:30 UTC): default cutoff 09:35 has passed, Sales 10:00 has not.
    const now = new Date('2026-12-22T04:30:00Z');

    beforeEach(() => {
      (prisma as unknown as { companyHoliday: { findUnique: ReturnType<typeof vi.fn> } }).companyHoliday = {
        findUnique: vi.fn().mockResolvedValue(null),
      };
      prisma.user.findMany.mockResolvedValue([
        person('present', 'Digital'),
        person('late', 'Digital'),
        person('sales', 'Sales'),
        person('leave', 'Digital'),
        person('wfh', 'Digital'),
        person('newjoiner', 'Digital', { dateOfJoining: new Date('2027-01-05T00:00:00Z') }),
      ]);
      prisma.attendanceMaster.findMany.mockResolvedValue([{ userId: 'present' }]);
      prisma.leaveRequest.findMany.mockResolvedValue([
        { userId: 'leave', leaveType: 'CASUAL' },
        { userId: 'wfh', leaveType: 'WFH' },
      ]);
    });

    it('marks each person without a record by leave, cutoff and joining date', async () => {
      const res = await service.getMissingForDay(hr, { startDate: '2026-12-22' }, now);
      const states = Object.fromEntries(res.people.map((p) => [p.user.id, p.state]));
      expect(states).toEqual({ late: 'ABSENT', sales: 'NOT_IN_YET', leave: 'ON_LEAVE', wfh: 'WFH' });
      expect(res.rules).toEqual({ fullDayHours: 8.5, halfDayHours: 4 });
    });

    it('counts everyone without a record as absent on an earlier day, except week off', async () => {
      // Monday 21 Dec: week off for Sales.
      const res = await service.getMissingForDay(hr, { startDate: '2026-12-21' }, now);
      const states = Object.fromEntries(res.people.map((p) => [p.user.id, p.state]));
      expect(states.late).toBe('ABSENT');
      expect(states.sales).toBe('WEEK_OFF');
    });

    it('lists nobody on a company holiday or a future day', async () => {
      (prisma as unknown as { companyHoliday: { findUnique: ReturnType<typeof vi.fn> } }).companyHoliday.findUnique
        .mockResolvedValue({ title: 'Christmas' });
      const holiday = await service.getMissingForDay(hr, { startDate: '2026-12-22' }, now);
      expect(holiday).toMatchObject({ holiday: 'Christmas', people: [] });
      const future = await service.getMissingForDay(hr, { startDate: '2026-12-30' }, now);
      expect(future.people).toEqual([]);
    });
  });

  describe('getDailySummary', () => {
    const hrAdmin: AuthenticatedUser = { ...salesRep, id: 'hr-1', role: AppRole.HR_ADMIN };

    it('counts each day once: in (with late and hours), absent, and on leave', async () => {
      prisma.attendanceMaster.findMany.mockResolvedValue([
        { attendanceDate: new Date('2026-12-24T00:00:00Z'), status: 'PRESENT', isLate: false, totalWorkHours: 9 },
        { attendanceDate: new Date('2026-12-24T00:00:00Z'), status: 'HALF_DAY', isLate: true, totalWorkHours: 4.25 },
        { attendanceDate: new Date('2026-12-24T00:00:00Z'), status: 'ABSENT', isLate: false, totalWorkHours: 0 },
        { attendanceDate: new Date('2026-12-23T00:00:00Z'), status: 'ON_LEAVE', isLate: false, totalWorkHours: 0 },
        { attendanceDate: new Date('2026-12-23T00:00:00Z'), status: 'LOP', isLate: false, totalWorkHours: 0 },
      ]);
      const out = await service.getDailySummary(hrAdmin, { startDate: '2026-12-01', endDate: '2026-12-31' });
      expect(out).toEqual([
        { date: '2026-12-23', present: 0, late: 0, absent: 1, onLeave: 1, hours: 0 },
        { date: '2026-12-24', present: 2, late: 1, absent: 1, onLeave: 0, hours: 13.3 },
      ]);
    });

    it('keeps the role scope and only narrows (mine, employee ID prefix)', async () => {
      prisma.attendanceMaster.findMany.mockResolvedValue([]);
      await service.getDailySummary(salesRep, { startDate: '2026-12-01', endDate: '2026-12-31', employeeIdPrefix: 'MNA' });
      const where = prisma.attendanceMaster.findMany.mock.calls[0][0].where;
      expect(where.userId).toBe(salesRep.id);
      expect(where.AND).toEqual([{ user: { employeeId: { startsWith: 'MNA' } } }]);
      prisma.attendanceMaster.findMany.mockClear();
      await service.getDailySummary(hrAdmin, { mine: true });
      expect(prisma.attendanceMaster.findMany.mock.calls[0][0].where.userId).toBe('hr-1');
    });
  });

  describe('getMasterRecords', () => {
    const hrAdmin: AuthenticatedUser = { ...salesRep, id: 'hr-1', role: AppRole.HR_ADMIN };

    it('lets HR see everyone by default', async () => {
      prisma.attendanceMaster.findMany.mockResolvedValue([]);
      await service.getMasterRecords(hrAdmin, { startDate: '2026-12-01', endDate: '2026-12-31' });
      expect(prisma.attendanceMaster.findMany.mock.calls[0][0].where.userId).toBeUndefined();
    });

    it('narrows to the caller with mine=true, even for HR', async () => {
      prisma.attendanceMaster.findMany.mockResolvedValue([]);
      await service.getMasterRecords(hrAdmin, { startDate: '2026-12-01', endDate: '2026-12-31', mine: true });
      expect(prisma.attendanceMaster.findMany.mock.calls[0][0].where.userId).toBe('hr-1');
    });

    it('leaves out the caller with team=true, keeping the role scope', async () => {
      prisma.attendanceMaster.findMany.mockResolvedValue([]);
      await service.getMasterRecords(salesRep, { startDate: '2026-12-01', endDate: '2026-12-31', team: true });
      const where = prisma.attendanceMaster.findMany.mock.calls[0][0].where;
      expect(where.AND).toEqual([{ userId: { not: salesRep.id } }]);
      expect(where.userId).toBe(salesRep.id);
    });

    it('picks one person with userId without widening the role scope', async () => {
      prisma.attendanceMaster.findMany.mockResolvedValue([]);
      // An employee asking for someone else still only gets their own rows.
      await service.getMasterRecords(salesRep, { userId: 'someone-else' });
      const where = prisma.attendanceMaster.findMany.mock.calls[0][0].where;
      expect(where.userId).toBe(salesRep.id);
      expect(where.AND).toEqual([{ userId: 'someone-else' }]);
    });

    it('returns the whole requested range instead of capping at 200 rows', async () => {
      prisma.attendanceMaster.findMany.mockResolvedValue([]);
      await service.getMasterRecords(hrAdmin, { startDate: '2026-12-01', endDate: '2026-12-31' });
      expect(prisma.attendanceMaster.findMany.mock.calls[0][0].take).toBeGreaterThan(1500);
      await service.getMasterRecords(hrAdmin, {});
      expect(prisma.attendanceMaster.findMany.mock.calls[1][0].take).toBe(200);
    });
  });

  describe('device-synced day status', () => {
    const PAST = new Date('2026-12-01T00:00:00Z');

    it('finalizes a past day from hours: 4.25 h is a half day, 9 h stays present, 2 h is absent, one punch is a half day', async () => {
      prisma.attendanceMaster.findMany.mockResolvedValue([
        { id: 'half', totalWorkHours: 4.25, lastPunchOut: new Date() },
        { id: 'full', totalWorkHours: 9.05, lastPunchOut: new Date() },
        { id: 'short', totalWorkHours: 2, lastPunchOut: new Date() },
        { id: 'single', totalWorkHours: 0, lastPunchOut: null },
      ]);
      const updateMany = vi.fn(async ({ where }) => ({ count: where.id.in.length }));
      (prisma.attendanceMaster as any).updateMany = updateMany;
      const changed = await service.finalizeDeviceSyncedDay(PAST);
      // One update per new status, each only over rows still PRESENT.
      const updates = Object.fromEntries(
        updateMany.mock.calls.map(([a]) => [a.data.status, a.where.id.in]),
      );
      expect(updates).toEqual({
        [AttendanceStatus.HALF_DAY]: ['half', 'single'],
        [AttendanceStatus.ABSENT]: ['short'],
      });
      expect(updateMany.mock.calls.every(([a]) => a.where.status === AttendanceStatus.PRESENT)).toBe(true);
      expect(changed).toBe(3);
      const where = prisma.attendanceMaster.findMany.mock.calls[0][0].where;
      expect(where.status).toBe(AttendanceStatus.PRESENT);
      expect(where.OR).toEqual([{ remarks: { startsWith: 'Synced from' } }, { remarks: { startsWith: 'Regularized:' } }]);
    });

    it('never finalizes today, which is still in progress', async () => {
      const changed = await service.finalizeDeviceSyncedDay(new Date(Date.now() + 86_400_000));
      expect(changed).toBe(0);
      expect(prisma.attendanceMaster.findMany).not.toHaveBeenCalled();
    });

    it('biometric upload sets status from hours for past days, PRESENT for today', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0388' }]);
      prisma.attendanceMaster.upsert.mockImplementation((args) => args);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      await service.ingestBiometricDays([
        { enroll: '388', date: '2026-12-01', times: ['09:17:22', '13:32:10'] },
        { enroll: '388', date: today, times: ['00:01:00', '00:02:00'] },
      ]);
      const [past, current] = prisma.attendanceMaster.upsert.mock.calls.map(([a]) => a.update.status);
      expect(past).toBe(AttendanceStatus.HALF_DAY);
      expect(current).toBe(AttendanceStatus.PRESENT);
    });

    it('settles finished days once a day, and again only when punches for a past day arrive', async () => {
      prisma.user.findMany.mockResolvedValue([]);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      const settle = vi.spyOn(service, 'finalizeDeviceSyncedDay').mockResolvedValue(0);
      const absent = vi.spyOn(service, 'markAbsentees').mockRejectedValueOnce(new Error('db down')).mockResolvedValue(0);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
      const runs = async (date: string) => {
        settle.mockClear();
        await service.ingestBiometricDays([{ enroll: '9999', date, times: ['09:00:00'] }]);
        return settle.mock.calls.length > 0;
      };
      expect(await runs(today)).toBe(true); // fails half way
      expect(await runs(today)).toBe(true); // so it is tried again
      expect(await runs(today)).toBe(false); // settled: finished days are left alone
      expect(await runs(yesterday)).toBe(true); // the node caught up
      expect(await runs(today)).toBe(false);
      expect(absent).toHaveBeenCalledTimes(3);
    });

    it('the first biometric upload settles the last 7 finished days (no waiting for the midnight job)', async () => {
      prisma.user.findMany.mockResolvedValue([]);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      const settle = vi.spyOn(service, 'finalizeDeviceSyncedDay').mockResolvedValue(0);
      await service.ingestBiometricDays([]);
      const days = settle.mock.calls.map(([d]) => d.toISOString().slice(0, 10));
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      expect(days).toHaveLength(7);
      expect(days.every((d) => d < today)).toBe(true);
    });

    it('marks late against each person\'s own start time: Sales 10:00, others 9:30 + 5 min', async () => {
      prisma.user.findMany.mockResolvedValue([
        { id: 'u-dig', employeeId: 'MNA0001', employee: { department: { name: 'Digital' } }, team: null },
        { id: 'u-sal', employeeId: 'MNA0002', employee: { department: { name: 'Sales' } }, team: null },
      ]);
      prisma.attendanceMaster.upsert.mockImplementation((args) => args);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      const day = (enroll: string, time: string) => ({ enroll, date: '2026-12-01', times: [time, '18:30:00'] });
      const lateFor = async (enroll: string, time: string) => {
        prisma.attendanceMaster.upsert.mockClear();
        await service.ingestBiometricDays([day(enroll, time)]);
        return prisma.attendanceMaster.upsert.mock.calls[0][0].update.isLate;
      };
      expect(await lateFor('1', '09:35:59')).toBe(false); // within grace
      expect(await lateFor('1', '09:36:00')).toBe(true);
      expect(await lateFor('2', '09:50:00')).toBe(false); // Sales: fine until 10:00
      expect(await lateFor('2', '10:00:59')).toBe(false);
      expect(await lateFor('2', '10:01:00')).toBe(true);
    });

    it('clears today\'s late flags on punches at or before the cutoff, keeps real ones', async () => {
      prisma.user.findMany.mockResolvedValue([
        { id: 'u-dig', employeeId: 'MNA0001', employee: { department: { name: 'Digital' } }, team: null },
        { id: 'u-sal', employeeId: 'MNA0002', employee: { department: { name: 'Sales' } }, team: null },
        { id: 'u-late', employeeId: 'MNA0003', employee: { department: { name: 'Digital' } }, team: null },
      ]);
      prisma.attendanceMaster.findMany.mockResolvedValue([
        { id: 'm-dig', userId: 'u-dig', firstPunchIn: new Date('2026-12-09T07:56:00+05:30'), remarks: 'Latecomer Alert (No punch by 09:45 AM)' },
        { id: 'm-sal', userId: 'u-sal', firstPunchIn: new Date('2026-12-09T09:58:00+05:30'), remarks: 'Synced from biometric device' },
        { id: 'm-late', userId: 'u-late', firstPunchIn: new Date('2026-12-09T09:50:00+05:30'), remarks: 'Synced from biometric device' },
      ]);
      prisma.attendanceMaster.update.mockImplementation((args) => args);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      vi.spyOn(service, 'finalizeDeviceSyncedDay').mockResolvedValue(0); // covered by its own tests
      await service.ingestBiometricDays([]);
      const where = prisma.attendanceMaster.findMany.mock.calls[0][0].where;
      expect(where.isLate).toBe(true);
      expect(prisma.attendanceMaster.update.mock.calls.map(([a]) => [a.where.id, a.data])).toEqual([
        ['m-dig', { isLate: false, remarks: 'Synced from biometric device' }],
        ['m-sal', { isLate: false }],
      ]);
    });

    it('names today\'s punchers for the node console, not past days', async () => {
      prisma.user.findMany.mockResolvedValue([
        { id: 'u-1', employeeId: 'MNA0335', name: 'Asha Rao', employee: { department: { name: 'Sales' } }, team: null },
      ]);
      prisma.attendanceMaster.upsert.mockImplementation((args) => args);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      const res = await service.ingestBiometricDays([
        { enroll: '335', date: '2026-12-01', times: ['09:10:00'] },
        { enroll: '335', date: today, times: ['10:05:00'] },
        { enroll: '999', date: today, times: ['09:00:00'] },
      ]);
      expect(res.people).toEqual([
        { enroll: '335', employeeId: 'MNA0335', name: 'Asha Rao', department: 'Sales', late: true },
      ]);
      expect(res.unmatchedEnrollNos).toEqual(['999']);
    });

    describe('latecomer scan', () => {
      const users = [
        { id: 'u-dig', employeeId: 'MNA0001', employee: { department: { name: 'Digital' } }, team: null },
        { id: 'u-sal', employeeId: 'MNA0002', employee: { department: { name: 'Sales' } }, team: null },
      ];
      const runAt = async (istTime: string) => {
        // 2026-12-02 is a Wednesday: a working day for both groups.
        vi.setSystemTime(new Date(`2026-12-02T${istTime}:00+05:30`));
        prisma.user.findMany.mockResolvedValue(users);
        prisma.attendanceRawLog.count.mockResolvedValue(0);
        prisma.attendanceMaster.findUnique.mockResolvedValue(null);
        prisma.attendanceMaster.upsert.mockClear();
        await service.runLatecomerScan();
        return prisma.attendanceMaster.upsert.mock.calls.map(([a]) => [a.where.userId_attendanceDate.userId, a.update.remarks]);
      };

      it('flags others after 9:35 but leaves Sales until after 10:00', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          (prisma as any).companyHoliday = { findUnique: vi.fn().mockResolvedValue(null) };
          expect(await runAt('09:35')).toEqual([]);
          expect(await runAt('09:40')).toEqual([['u-dig', 'Latecomer Alert (No punch by 9:35 AM)']]);
          expect(await runAt('10:05')).toEqual([
            ['u-dig', 'Latecomer Alert (No punch by 9:35 AM)'],
            ['u-sal', 'Latecomer Alert (No punch by 10:00 AM)'],
          ]);
        } finally {
          vi.useRealTimers();
        }
      });

      it('does not mark anyone absent before their joining date', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          (prisma as any).companyHoliday = { findUnique: vi.fn().mockResolvedValue(null) };
          vi.setSystemTime(new Date('2026-12-02T10:30:00+05:30'));
          prisma.user.findMany.mockResolvedValue([
            // Joins tomorrow (hire date stored as IST midnight).
            { ...users[0], employee: { ...users[0].employee, hireDate: new Date('2026-12-02T18:30:00Z') } },
            // Joins tomorrow (only the account's date of joining set).
            { ...users[1], dateOfJoining: new Date('2026-12-03T00:00:00Z'), employee: { department: { name: 'Sales' } } },
            // Joined today: counted from today.
            { id: 'u-new', employeeId: 'MNA0003', team: null, employee: { hireDate: new Date('2026-12-02T00:00:00Z'), department: { name: 'Digital' } } },
          ]);
          prisma.attendanceRawLog.count.mockResolvedValue(0);
          prisma.attendanceMaster.findUnique.mockResolvedValue(null);
          prisma.attendanceMaster.upsert.mockClear();
          await service.runLatecomerScan();
          expect(prisma.attendanceMaster.upsert.mock.calls.map(([a]) => a.where.userId_attendanceDate.userId)).toEqual([
            'u-new',
          ]);
        } finally {
          vi.useRealTimers();
        }
      });

      it('does not re-flag someone an earlier run already flagged', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
          (prisma as any).companyHoliday = { findUnique: vi.fn().mockResolvedValue(null) };
          vi.setSystemTime(new Date('2026-12-02T10:30:00+05:30'));
          prisma.user.findMany.mockResolvedValue(users);
          prisma.attendanceRawLog.count.mockResolvedValue(0);
          prisma.attendanceMaster.findUnique.mockResolvedValue({ isLate: true, status: 'ABSENT', firstPunchIn: null });
          prisma.attendanceMaster.upsert.mockClear();
          const res = await service.runLatecomerScan();
          expect(res.flaggedCount).toBe(0);
          expect(prisma.attendanceMaster.upsert).not.toHaveBeenCalled();
        } finally {
          vi.useRealTimers();
        }
      });
    });
  });


  describe('HR corrections (regularization)', () => {
    const hrAdmin: AuthenticatedUser = {
      id: 'hr-1',
      email: 'hr@markanthony.in',
      employeeId: 'MNA0001',
      name: 'HR Admin',
      role: AppRole.HR_ADMIN,
      permissions: [],
    };
    const ist = (date: string, hm: string) => new Date(`${date}T${hm}:00+05:30`);

    it('the biometric sync keeps HR\'s in time and takes the later punch as the out', async () => {
      prisma.user.findMany.mockResolvedValue([
        { id: 'u-1', employeeId: 'MNA0388', name: 'Asha', employee: { department: { name: 'Digital' } }, team: null },
      ]);
      prisma.attendanceRegularization.findMany.mockResolvedValue([
        { userId: 'u-1', attendanceDate: new Date('2026-12-01T00:00:00Z'), requestedIn: ist('2026-12-01', '09:30'), requestedOut: null, reason: 'Forgot to punch' },
      ]);
      prisma.attendanceMaster.upsert.mockImplementation((args) => args);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      await service.ingestBiometricDays([{ enroll: '388', date: '2026-12-01', times: ['10:20:00', '18:30:00'] }]);
      const update = prisma.attendanceMaster.upsert.mock.calls[0][0].update;
      expect(update.firstPunchIn).toEqual(ist('2026-12-01', '09:30'));
      expect(update.lastPunchOut).toEqual(ist('2026-12-01', '18:30'));
      expect(update.totalWorkHours).toBe(9);
      expect(update.isLate).toBe(false);
      expect(update.status).toBe(AttendanceStatus.PRESENT);
      expect(update.remarks).toBe('Regularized: Forgot to punch');
    });

    it('the biometric sync writes device times as before when nobody corrected the day', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0388' }]);
      prisma.attendanceMaster.upsert.mockImplementation((args) => args);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      await service.ingestBiometricDays([{ enroll: '388', date: '2026-12-01', times: ['10:20:00', '18:30:00'] }]);
      const update = prisma.attendanceMaster.upsert.mock.calls[0][0].update;
      expect(update.firstPunchIn).toEqual(ist('2026-12-01', '10:20'));
      expect(update.isLate).toBe(true);
      expect(update.remarks).toBe('Synced from biometric device');
      expect(update.source).toBe('MACHINE');
    });

    describe('punches on the weekly off', () => {
      // 2026-12-27 is a Sunday, 2026-12-28 a Monday.
      const upload = async () => {
        prisma.user.findMany.mockResolvedValue([
          { id: 'u-sales', employeeId: 'MNA0474', employee: { department: { name: 'Sales' } }, team: null },
          { id: 'u-digital', employeeId: 'MNA0388', employee: { department: { name: 'Digital' } }, team: null },
        ]);
        prisma.attendanceMaster.upsert.mockImplementation((args) => args);
        prisma.$transaction.mockImplementation(async (ops) => ops);
        await service.ingestBiometricDays(
          ['474', '388'].flatMap((enroll) =>
            ['2026-12-27', '2026-12-28'].map((date) => ({ enroll, date, times: ['10:00:00', '19:00:00'] })),
          ),
        );
        return prisma.attendanceMaster.upsert.mock.calls.map(([a]) => {
          const k = a.where.userId_attendanceDate;
          return `${k.userId} ${k.attendanceDate.toISOString().slice(0, 10)}`;
        });
      };

      it('ignores Monday for Sales and Sunday for everyone else', async () => {
        expect(await upload()).toEqual(['u-sales 2026-12-27', 'u-digital 2026-12-28']);
      });

      it('counts a weekly off that HR corrected', async () => {
        prisma.attendanceRegularization.findMany.mockResolvedValue([
          { userId: 'u-sales', attendanceDate: new Date('2026-12-28T00:00:00Z'), requestedIn: ist('2026-12-28', '10:00'), requestedOut: null, reason: 'Worked on week off' },
        ]);
        expect(await upload()).toEqual(['u-sales 2026-12-27', 'u-sales 2026-12-28', 'u-digital 2026-12-28']);
      });
    });

    it('leaves a CRM-app person\'s day alone once the CRM wrote it, and falls back to the machine otherwise', async () => {
      prisma.user.findMany.mockResolvedValue([
        { id: 'u-s', employeeId: 'MNA0388', name: 'Ravi', employee: { department: { name: 'Sales' } }, team: null },
      ]);
      // The CRM already wrote 1 Dec; 2 Dec has no CRM punch.
      prisma.attendanceMaster.findMany.mockResolvedValueOnce([
        { userId: 'u-s', attendanceDate: new Date('2026-12-01T00:00:00Z') },
      ]);
      prisma.attendanceMaster.upsert.mockImplementation((args) => args);
      prisma.$transaction.mockImplementation(async (ops) => ops);
      await service.ingestBiometricDays([
        { enroll: '388', date: '2026-12-01', times: ['10:20:00', '18:30:00'] },
        { enroll: '388', date: '2026-12-02', times: ['10:00:00', '19:00:00'] },
      ]);
      const crmQuery = prisma.attendanceMaster.findMany.mock.calls[0][0].where;
      expect(crmQuery).toMatchObject({ userId: { in: ['u-s'] }, source: 'CRM' });
      const written = prisma.attendanceMaster.upsert.mock.calls.map(([a]) => a.where.userId_attendanceDate.attendanceDate);
      expect(written).toEqual([new Date('2026-12-02T00:00:00Z')]);
    });

    it('approving an in-time-only request uses the recorded out time, not 8.5 h', async () => {
      prisma.attendanceRegularization = {
        ...prisma.attendanceRegularization,
        findUnique: vi.fn().mockResolvedValue({
          id: 'reg-1', userId: 'u-1', status: 'PENDING', attendanceDate: new Date('2026-12-01T00:00:00Z'),
          requestedIn: ist('2026-12-01', '09:30'), requestedOut: null, reason: 'Device was down', user: { id: 'u-1', teamId: null },
        }),
        update: vi.fn().mockResolvedValue({ id: 'reg-1' }),
      } as never;
      prisma.attendanceMaster.findUnique.mockResolvedValue({
        firstPunchIn: ist('2026-12-01', '11:00'), lastPunchOut: ist('2026-12-01', '14:30'), isLate: true,
      });
      await service.decideRegularization('reg-1', hrAdmin, { decision: 'APPROVED' }, {} as never);
      const update = prisma.attendanceMaster.upsert.mock.calls[0][0].update;
      expect(update.firstPunchIn).toEqual(ist('2026-12-01', '09:30'));
      expect(update.lastPunchOut).toEqual(ist('2026-12-01', '14:30'));
      expect(update.totalWorkHours).toBe(5);
      expect(update.status).toBe(AttendanceStatus.HALF_DAY);
      expect(update.isLate).toBe(false);
    });

    it('a request is sent to HR only, not to the Team Lead', async () => {
      prisma.attendanceRegularization.create.mockResolvedValue({ id: 'reg-2', user: { name: 'Asha', employeeId: 'MNA0388' } });
      await service.requestRegularization(salesRep, { attendanceDate: '2026-12-01', reason: 'Forgot' }, {} as never);
      expect(notifications.notifyRoles).toHaveBeenCalledTimes(1);
      expect(notifications.notifyRoles.mock.calls[0][0]).toEqual(['HR_ADMIN', 'HR_COORDINATOR']);
      expect(notifications.notifyUser).not.toHaveBeenCalled();
    });

    it('Employee View asks for own rows only, whatever the role', async () => {
      prisma.attendanceRawLog.findMany.mockResolvedValue([]);
      prisma.siteVisit.findMany.mockResolvedValue([]);
      await service.getRegularizations(hrAdmin, true);
      await service.getRawLogs(hrAdmin, { mine: true });
      await service.getSiteVisits(hrAdmin, { mine: true });
      for (const model of [prisma.attendanceRegularization, prisma.attendanceRawLog, prisma.siteVisit]) {
        expect(model.findMany.mock.calls[0][0].where).toEqual({ userId: 'hr-1' });
      }
      await service.getRegularizations(hrAdmin);
      expect(prisma.attendanceRegularization.findMany.mock.calls[1][0].where).toEqual({});
    });

    it('a Team Lead cannot approve or reject a request', async () => {
      const teamLead: AuthenticatedUser = { ...hrAdmin, id: 'tl-1', role: AppRole.TEAM_LEADER };
      for (const decision of ['APPROVED', 'REJECTED'] as const) {
        await expect(service.decideRegularization('reg-1', teamLead, { decision }, {} as never)).rejects.toThrow('Only HR');
      }
      expect(prisma.attendanceMaster.upsert).not.toHaveBeenCalled();
    });

    it('HR edit records an approved regularization and corrects the day', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u-1', name: 'Asha', isArchived: false });
      prisma.attendanceRegularization.create.mockResolvedValue({ id: 'reg-9' });
      prisma.attendanceMaster.findUnique.mockResolvedValue(null);
      await service.hrEditAttendance(
        hrAdmin,
        { userId: 'u-1', attendanceDate: '2026-12-01', inTime: ist('2026-12-01', '09:15').toISOString(), outTime: ist('2026-12-01', '18:00').toISOString(), reason: 'Card reader fault' },
        {} as never,
      );
      const reg = prisma.attendanceRegularization.create.mock.calls[0][0].data;
      expect(reg.status).toBe('APPROVED');
      expect(reg.reviewedById).toBe('hr-1');
      const create = prisma.attendanceMaster.upsert.mock.calls[0][0].create;
      expect(create.totalWorkHours).toBe(8.75);
      expect(create.status).toBe(AttendanceStatus.PRESENT);
      expect(create.remarks).toBe('Regularized: Card reader fault');
      expect(auditService.log.mock.calls[0][0].actionType).toBe('ATTENDANCE_EDITED_BY_HR');
    });

    it('HR can count a short day as a full day, keeping the punches', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u-1', name: 'Asha', isArchived: false });
      prisma.attendanceRegularization.create.mockResolvedValue({ id: 'reg-10' });
      const firstPunchIn = ist('2026-12-01', '09:11');
      const lastPunchOut = ist('2026-12-01', '16:24');
      prisma.attendanceMaster.findUnique.mockResolvedValue({
        firstPunchIn, lastPunchOut, totalWorkHours: 7.22, status: AttendanceStatus.HALF_DAY, isLate: false, remarks: null, punchInMethod: 'FACE', punchOutMethod: 'FACE',
      });
      const edit = (over: Record<string, unknown>) =>
        service.hrEditAttendance(hrAdmin, { userId: 'u-1', attendanceDate: '2026-12-01', fullDay: true, reason: 'Office closed early', ...over } as never, {} as never);
      await expect(edit({ outTime: lastPunchOut.toISOString() })).rejects.toThrow('not both');
      await edit({});
      expect(prisma.attendanceRegularization.create.mock.calls[0][0].data).toMatchObject({ requestedIn: null, requestedOut: null, reason: 'Office closed early', status: 'APPROVED' });
      expect(prisma.attendanceMaster.upsert.mock.calls[0][0].update).toMatchObject({
        status: AttendanceStatus.PRESENT, totalWorkHours: 8.5, firstPunchIn, lastPunchOut, punchInMethod: 'FACE', punchOutMethod: 'FACE', remarks: 'Regularized: Office closed early',
      });
      expect(notifications.notifyUser.mock.calls.at(-1)?.[1].message).toContain('marked as a full day. Reason: Office closed early');
    });

    describe('full day for everyone', () => {
      const row = (userId: string, over = {}) => ({
        userId, firstPunchIn: ist('2026-12-01', '09:11'), lastPunchOut: ist('2026-12-01', '16:24'), totalWorkHours: 7.22,
        status: 'HALF_DAY', isLate: false, remarks: null, user: { id: userId, employeeId: userId, name: userId }, ...over,
      });
      const createMany = vi.fn();
      const updateMany = vi.fn();
      const logMany = vi.fn();
      const notifyUsers = vi.fn();
      const payrollRun = { findUnique: vi.fn() };
      const mark = (userIds: string[], over = {}, who = hrAdmin) =>
        service.hrMarkFullDay(who, { attendanceDate: '2026-12-01', userIds, reason: ' Office closed early ', ...over }, {} as never);

      beforeEach(() => {
        for (const f of [createMany, updateMany, logMany, notifyUsers]) f.mockReset();
        payrollRun.findUnique.mockReset().mockResolvedValue(null);
        Object.assign(prisma, { payrollRun });
        Object.assign(prisma.attendanceRegularization, { createMany });
        Object.assign(prisma.attendanceMaster, { updateMany });
        Object.assign(auditService, { logMany });
        Object.assign(notifications, { notifyUsers });
        prisma.$transaction.mockImplementation(async (ops) => ops);
        prisma.attendanceMaster.findMany.mockResolvedValue([row('a'), row('b'), row('halfleave')]);
        prisma.leaveRequest.findMany.mockResolvedValue([{ userId: 'halfleave' }]);
      });

      it('lists people who came in short of a full day, without the caller or anyone on leave', async () => {
        const list = await service.getShortDays(hrAdmin, '2026-12-01');
        expect(list.map((r) => r.userId)).toEqual(['a', 'b']);
        expect(prisma.attendanceMaster.findMany.mock.calls[0][0].where).toMatchObject({
          userId: { not: 'hr-1' }, firstPunchIn: { not: null }, status: { in: ['HALF_DAY', 'ABSENT'] },
        });
      });

      it('marks only the picked people who are still short, and tells them', async () => {
        await expect(mark(['b', 'halfleave', 'someone-else'])).resolves.toEqual({ marked: 1 });
        expect(createMany.mock.calls[0]![0].data).toEqual([
          expect.objectContaining({ userId: 'b', reason: 'Office closed early', status: 'APPROVED', reviewedById: 'hr-1' }),
        ]);
        expect(createMany.mock.calls[0]![0].data[0]).not.toHaveProperty('requestedOut');
        const update = updateMany.mock.calls[0]![0];
        expect(update.where).toEqual({ attendanceDate: new Date('2026-12-01T00:00:00Z'), userId: { in: ['b'] } });
        expect(update.data).toMatchObject({ status: 'PRESENT', totalWorkHours: 8.5, remarks: 'Regularized: Office closed early' });
        expect(update.data).not.toHaveProperty('lastPunchOut');
        expect(logMany.mock.calls[0]![0]).toHaveLength(1);
        expect(notifyUsers.mock.calls[0]![0]).toEqual(['b']);
      });

      it('refuses other roles, future dates, a locked payroll month and an empty result', async () => {
        await expect(mark(['a'], {}, { ...hrAdmin, role: AppRole.HR_COORDINATOR })).rejects.toThrow('Only HR Admin');
        await expect(mark(['a'], { attendanceDate: '2099-01-01' })).rejects.toThrow('future');
        await expect(mark(['a'], { reason: '   ' })).rejects.toThrow('reason');
        await expect(mark(['halfleave'])).rejects.toThrow('Nobody to mark');
        payrollRun.findUnique.mockResolvedValue({ status: 'LOCKED' });
        await expect(mark(['a'])).rejects.toThrow('already locked');
        expect(updateMany).not.toHaveBeenCalled();
      });
    });

    it('HR edit refuses own attendance, future dates, times on another day, and out before in', async () => {
      prisma.user.findUnique.mockResolvedValue({ id: 'u-1', name: 'Asha', isArchived: false });
      const edit = (over: Record<string, unknown>, who = hrAdmin) =>
        service.hrEditAttendance(who, { userId: 'u-1', attendanceDate: '2026-12-01', inTime: ist('2026-12-01', '09:15').toISOString(), reason: 'Fix', ...over } as never, {} as never);
      await expect(edit({ userId: 'hr-1' })).rejects.toThrow('own attendance');
      await expect(edit({ attendanceDate: '2099-01-01', inTime: ist('2099-01-01', '09:00').toISOString() })).rejects.toThrow('future');
      await expect(edit({ inTime: ist('2026-12-02', '09:15').toISOString() })).rejects.toThrow('fall on the date');
      await expect(edit({ outTime: ist('2026-12-01', '09:00').toISOString() })).rejects.toThrow('after the in time');
      await expect(edit({ inTime: undefined })).rejects.toThrow('in time, an out time');
      await expect(edit({}, { ...hrAdmin, id: 'tl-1', role: AppRole.TEAM_LEADER })).rejects.toThrow('Only HR Admin');
    });
  });

  describe('biometric numbers not in HRMS', () => {
    const hr: AuthenticatedUser = { ...salesRep, id: 'hr-1', role: AppRole.HR_ADMIN };

    beforeEach(() => {
      // Dates below are December 2026; pin "today" so the 30-day stale rule stays put.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-18T12:00:00+05:30'));
      prisma.attendanceMaster.upsert.mockImplementation((args) => args);
      prisma.$transaction.mockImplementation(async (ops) => ops);
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('gives big biometric batches more time, within the node\'s 60 s wait', () => {
      expect(biometricBatchTimeoutMs(1)).toBe(20_000);
      expect(biometricBatchTimeoutMs(50)).toBe(40_000);
      expect(biometricBatchTimeoutMs(500)).toBe(50_000);
    });

    it('does not hold or announce a number whose latest punch is over 30 days old', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0469' }]);
      const res = await service.ingestBiometricDays([
        { enroll: '434', date: '2026-11-05', times: ['09:20:00', '18:35:00'] },
        { enroll: '434', date: '2026-10-01', times: ['09:10:00'] },
      ]);
      expect(res.unmatchedEnrollNos).toEqual(['434']);
      expect(prisma.unmappedBiometricDay.upsert).not.toHaveBeenCalled();
      expect(notifications.notifyRoles).not.toHaveBeenCalled();
    });

    it('still holds a number that punched within 30 days, old days included', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0469' }]);
      await service.ingestBiometricDays([
        { enroll: '475', date: '2026-10-01', times: ['09:10:00'] },
        { enroll: '475', date: '2026-11-20', times: ['09:20:00'] },
      ]);
      expect(prisma.unmappedBiometricDay.upsert).toHaveBeenCalledTimes(2);
    });

    it('drops held numbers with no punch in 30 days, keeps recent ones', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0469' }]);
      prisma.unmappedBiometricDay.findMany.mockResolvedValueOnce([
        { id: 'h-1', enroll: '390', date: '2026-11-05', times: ['09:00:00'] },
        { id: 'h-2', enroll: '415', date: '2026-11-05', times: ['09:00:00'] },
        { id: 'h-3', enroll: '475', date: '2026-12-10', times: ['09:00:00'] },
      ]);
      const res = await service.applyHeldBiometricDays();
      expect(res.purgedEnrolls).toEqual(['390', '415']);
      expect(prisma.unmappedBiometricDay.deleteMany).toHaveBeenCalledWith({ where: { enroll: { in: ['390', '415'] } } });
    });

    it('keeps a stale number when the HRMS user with that ID has WFH', async () => {
      // MNA0390 is archived (so the number shows as unknown) but has recent approved WFH.
      prisma.user.findMany.mockImplementation(async (args?: { where?: unknown }) =>
        args?.where ? [{ id: 'u-1', employeeId: 'MNA0469' }] : [{ id: 'u-1', employeeId: 'MNA0469' }, { id: 'u-9', employeeId: 'MNA0390' }],
      );
      prisma.leaveRequest.findMany.mockResolvedValueOnce([{ userId: 'u-9' }]);
      prisma.unmappedBiometricDay.findMany.mockResolvedValueOnce([
        { id: 'h-1', enroll: '390', date: '2026-11-05', times: ['09:00:00'] },
        { id: 'h-2', enroll: '415', date: '2026-11-05', times: ['09:00:00'] },
      ]);
      const res = await service.applyHeldBiometricDays();
      expect(res.purgedEnrolls).toEqual(['415']);
      expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ userId: { in: ['u-9'] }, leaveType: 'WFH' }) }),
      );
    });

    it('holds the punches of an unknown number and tells HR once', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0469' }]);
      const res = await service.ingestBiometricDays([
        { enroll: '475', date: '2026-12-15', times: ['09:20:00', '18:40:00'] },
      ]);

      expect(res.unmatchedEnrollNos).toEqual(['475']);
      expect(prisma.attendanceMaster.upsert).not.toHaveBeenCalled();
      expect(prisma.unmappedBiometricDay.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ create: { enroll: '475', date: '2026-12-15', times: ['09:20:00', '18:40:00'] } }),
      );
      expect(notifications.notifyRoles).toHaveBeenCalledTimes(1);
      expect(notifications.notifyRoles.mock.calls[0][1].title).toContain('475');

      // Already known number: punches still held, no second notification.
      notifications.notifyRoles.mockClear();
      prisma.unmappedBiometricDay.findMany.mockResolvedValueOnce([{ enroll: '475' }]);
      await service.ingestBiometricDays([{ enroll: '475', date: '2026-12-16', times: ['09:10:00'] }]);
      expect(notifications.notifyRoles).not.toHaveBeenCalled();
    });

    it('mapping moves the employee to the device number and writes the held days', async () => {
      prisma.user.findUnique
        .mockResolvedValueOnce({ id: 'u-1', employeeId: 'MNA0469', name: 'Ravi', role: 'EMPLOYEE', isArchived: false })
        .mockResolvedValueOnce(null); // MNA0475 is free
      prisma.user.findMany
        .mockResolvedValueOnce([{ id: 'u-1', employeeId: 'MNA0469', name: 'Ravi' }]) // who holds 475: nobody
        .mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0475' }]); // after the rename
      prisma.unmappedBiometricDay.findMany.mockResolvedValue([
        { id: 'h-1', enroll: '475', date: '2026-12-15', times: ['09:20:00', '18:40:00'] },
      ]);

      const res = await service.mapBiometricToEmployee('475', 'u-1', hr, {});

      expect(res).toMatchObject({ oldEmployeeId: 'MNA0469', employeeId: 'MNA0475', appliedDays: 1 });
      expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u-1' }, data: { employeeId: 'MNA0475' } });
      expect(prisma.assetAssignment.updateMany).toHaveBeenCalledWith({
        where: { employeeCode: 'MNA0469' },
        data: { employeeCode: 'MNA0475' },
      });
      expect(prisma.attendanceMaster.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.unmappedBiometricDay.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['h-1'] } } });
    });

    it('keeps the device name and shows it in the alert and the list', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0469' }]);
      prisma.biometricDeviceUser.findMany
        .mockResolvedValueOnce([]) // nothing stored yet
        .mockResolvedValue([{ enroll: '475', name: 'adarash' }]);

      await service.ingestBiometricDays([
        { enroll: '475', date: '2026-12-15', times: ['09:35:00'], name: 'adarash' },
      ]);

      expect(prisma.biometricDeviceUser.upsert).toHaveBeenCalledWith({
        where: { enroll: '475' },
        update: { name: 'adarash' },
        create: { enroll: '475', name: 'adarash' },
      });
      expect(notifications.notifyRoles.mock.calls[0][1].title).toBe('Employee no. MNA0475 (adarash) is not in HRMS');

      prisma.unmappedBiometricDay.findMany
        .mockResolvedValueOnce([]) // nothing to apply
        .mockResolvedValueOnce([{ enroll: '475', date: '2026-12-15', times: ['09:35:00'], createdAt: new Date() }]);
      const list = await service.listUnmappedBiometric();
      expect(list[0]).toMatchObject({ enroll: '475', suggestedEmployeeId: 'MNA0475', deviceName: 'adarash' });
    });

    it('does not rewrite a device name that has not changed', async () => {
      prisma.user.findMany.mockResolvedValue([{ id: 'u-1', employeeId: 'MNA0469' }]);
      prisma.biometricDeviceUser.findMany.mockResolvedValue([{ enroll: '469', name: 'mark' }]);
      await service.ingestBiometricDays([{ enroll: '469', date: '2026-12-15', times: ['09:36:00'], name: 'mark' }]);
      expect(prisma.biometricDeviceUser.upsert).not.toHaveBeenCalled();
    });

    it('refuses a number that already belongs to someone else', async () => {
      prisma.user.findUnique.mockResolvedValueOnce({
        id: 'u-1', employeeId: 'MNA0469', name: 'Ravi', role: 'EMPLOYEE', isArchived: false,
      });
      prisma.user.findMany.mockResolvedValue([
        { id: 'u-1', employeeId: 'MNA0469', name: 'Ravi' },
        { id: 'u-2', employeeId: 'MNA0475', name: 'Asha' },
      ]);

      await expect(service.mapBiometricToEmployee('475', 'u-1', hr, {})).rejects.toThrow(ConflictException);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('markAbsentees', () => {
    const person = (
      id: string,
      dept: string,
      joined = '2025-01-01',
      offboardingRequests: Array<{ lastWorkingDay: Date; completedAt: Date | null; withdrawnAt?: Date | null }> = [],
    ) => ({
      id,
      dateOfJoining: null,
      offboardingRequests,
      team: null,
      employee: { hireDate: new Date(`${joined}T00:00:00Z`), department: { name: dept } },
    });
    const day = (d: string) => new Date(`${d}T00:00:00Z`);
    let createMany: ReturnType<typeof vi.fn>;
    let holidays: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-23T12:00:00+05:30')); // Wednesday
      createMany = vi.fn(async ({ data }) => ({ count: data.length }));
      holidays = vi.fn().mockResolvedValue([]);
      (prisma.attendanceMaster as any).createMany = createMany;
      (prisma as any).companyHoliday = { findMany: holidays };
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('writes ABSENT only for finished working days with no row, leave or week off', async () => {
      prisma.user.findMany.mockResolvedValue([
        person('u-a', 'Operations'),
        person('u-s', 'Sales'), // week off Monday
        person('u-l', 'Operations'),
        person('u-new', 'Operations', '2026-12-22'),
      ]);
      prisma.attendanceMaster.findMany.mockResolvedValue([{ userId: 'u-a', attendanceDate: day('2026-12-21') }]);
      prisma.leaveRequest.findMany.mockResolvedValue([
        { userId: 'u-l', startDate: day('2026-12-22'), endDate: day('2026-12-22') },
      ]);

      // Sunday 20th to today (23rd): today is never marked.
      const count = await service.markAbsentees(day('2026-12-20'), day('2026-12-23'));

      const marked = createMany.mock.calls[0][0].data.map(
        (r: { userId: string; attendanceDate: Date }) => `${r.userId} ${r.attendanceDate.toISOString().slice(0, 10)}`,
      );
      expect(marked).toEqual([
        'u-s 2026-12-20', // Sunday is a working day for Sales
        'u-l 2026-12-21', // Monday: Sales is off, u-a has a row
        'u-a 2026-12-22',
        'u-s 2026-12-22',
        'u-new 2026-12-22', // joined that day; u-l is on leave
      ]);
      expect(count).toBe(5);
      expect(createMany.mock.calls[0][0].skipDuplicates).toBe(true);
      expect(createMany.mock.calls[0][0].data[0]).toMatchObject({
        status: AttendanceStatus.ABSENT,
        remarks: AUTO_ABSENT_REMARK,
      });
    });

    it('covers people on notice, and stops at the day someone left', async () => {
      prisma.user.findMany.mockResolvedValue([
        // Last working day the 21st: absent up to then, never after.
        person('u-left', 'Operations', '2025-01-01', [{ lastWorkingDay: day('2026-12-21'), completedAt: null }]),
        // Completed early (on the 21st, before a later last working day): gone from the 22nd.
        person('u-early', 'Operations', '2025-01-01', [
          { lastWorkingDay: day('2027-01-04'), completedAt: new Date('2026-12-21T06:00:00Z') },
        ]),
      ]);

      await service.markAbsentees(day('2026-12-21'), day('2026-12-22'));

      const marked = createMany.mock.calls[0][0].data.map(
        (r: { userId: string; attendanceDate: Date }) => `${r.userId} ${r.attendanceDate.toISOString().slice(0, 10)}`,
      );
      expect(marked).toEqual(['u-left 2026-12-21', 'u-early 2026-12-21']);
      expect(prisma.user.findMany.mock.calls[0][0].where).toEqual(
        attendanceStaffWhere(day('2026-12-21'), day('2026-12-22')),
      );
    });

    it('counts a returned employee from the day they came back, not the days they were away', async () => {
      prisma.user.findMany.mockResolvedValue([
        // Left on the 7th, made active again on the 21st.
        person('u-back', 'Operations', '2025-01-01', [
          { lastWorkingDay: day('2026-12-07'), completedAt: new Date('2026-12-07T10:00:00Z'), withdrawnAt: day('2026-12-21') },
        ]),
      ]);

      await service.markAbsentees(day('2026-12-16'), day('2026-12-22'));

      const marked = createMany.mock.calls[0][0].data.map((r: { attendanceDate: Date }) =>
        r.attendanceDate.toISOString().slice(0, 10),
      );
      expect(marked).toEqual(['2026-12-21', '2026-12-22']);
      // Away when the range starts but back before it ends: still looked up.
      const { AND } = prisma.user.findMany.mock.calls[0][0].where.offboardingRequests.none;
      expect(AND[1]).toEqual({ OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: day('2026-12-22') } }] });
    });

    it('attendance covers active and on-notice staff, not Super Admin or people who left', () => {
      const where = attendanceStaffWhere(day('2026-12-22'));
      expect(where.employmentStatus).toEqual({ in: ['ACTIVE', 'ON_NOTICE'] });
      expect(where.role).toEqual({ not: 'SUPER_ADMIN' });
      expect(where.offboardingRequests).toEqual({
        none: {
          status: 'COMPLETED',
          AND: [
            { OR: [{ lastWorkingDay: { lt: day('2026-12-22') } }, { completedAt: { lt: day('2026-12-22') } }] },
            // Unless they were made active again by that day.
            { OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: day('2026-12-22') } }] },
          ],
        },
      });
    });

    it('marks nobody on a company holiday or today', async () => {
      prisma.user.findMany.mockResolvedValue([person('u-a', 'Operations')]);
      holidays.mockResolvedValue([{ date: day('2026-12-22') }]);

      await expect(service.markAbsentees(day('2026-12-22'), day('2026-12-22'))).resolves.toBe(0);
      await expect(service.markAbsentees(day('2026-12-23'), day('2026-12-23'))).resolves.toBe(0);
      expect(createMany).not.toHaveBeenCalled();
    });

    it('marks the reconciled day absent for people with no punch', async () => {
      prisma.user.findMany.mockResolvedValue([person('u-a', 'Operations')]);
      prisma.attendanceRawLog.findMany.mockResolvedValue([]);
      prisma.siteVisit.findMany.mockResolvedValue([]);

      const res = await service.reconcileAllForDate('2026-12-22');

      expect(res).toMatchObject({ date: '2026-12-22', absentCount: 1 });
      expect(createMany.mock.calls[0][0].data).toEqual([
        { userId: 'u-a', attendanceDate: day('2026-12-22'), status: AttendanceStatus.ABSENT, remarks: AUTO_ABSENT_REMARK },
      ]);
    });

    it('reconciles the whole day in one pass and writes only rows that change', async () => {
      const at = (t: string) => new Date(`2026-12-22T${t}:00Z`);
      const punch = (userId: string, t: string) => ({ userId, rawTimestamp: at(t), source: PunchSource.WEB });
      prisma.user.findMany.mockResolvedValue(['u-new', 'u-same', 'u-leave', 'u-hr', 'u-none'].map((id) => person(id, 'Operations')));
      prisma.attendanceMaster.findMany.mockImplementation(async ({ where }) =>
        where.status // finalize: no device-synced rows here
          ? []
          : where.userId // the reconcile read; markAbsentees reads by date, after u-new was written
          ? [
              { userId: 'u-same', status: AttendanceStatus.PRESENT, remarks: null, firstPunchIn: at('04:00'), lastPunchOut: at('13:00'), punchInMethod: null, punchOutMethod: null, officeHours: 9, siteVisitHours: 0, totalWorkHours: 9 },
              { userId: 'u-leave', status: AttendanceStatus.ON_LEAVE, remarks: null },
              { userId: 'u-hr', status: AttendanceStatus.PRESENT, remarks: 'Regularized: HR edit' },
            ]
          : ['u-new', 'u-same', 'u-leave', 'u-hr'].map((userId) => ({ userId, attendanceDate: day('2026-12-22') })),
      );
      prisma.attendanceRawLog.findMany.mockResolvedValue([
        punch('u-new', '04:00'), punch('u-new', '09:00'),
        punch('u-same', '04:00'), punch('u-same', '13:00'),
        punch('u-leave', '04:00'), punch('u-hr', '04:00'),
      ]);
      prisma.siteVisit.findMany.mockResolvedValue([]);
      prisma.attendanceMaster.upsert.mockResolvedValue({});

      const res = await service.reconcileAllForDate('2026-12-22');

      // Three reads for everyone, not two or three per person.
      expect(prisma.attendanceRawLog.findMany).toHaveBeenCalledTimes(1);
      expect(prisma.attendanceMaster.findUnique).not.toHaveBeenCalled();
      // u-same is unchanged, leave and HR-corrected days are kept: only u-new is written.
      expect(prisma.attendanceMaster.upsert).toHaveBeenCalledTimes(1);
      expect(prisma.attendanceMaster.upsert.mock.calls[0][0]).toMatchObject({
        where: { userId_attendanceDate: { userId: 'u-new', attendanceDate: day('2026-12-22') } },
        update: { officeHours: 5, totalWorkHours: 5, status: AttendanceStatus.HALF_DAY, firstPunchIn: at('04:00'), lastPunchOut: at('09:00') },
      });
      // u-none has nothing, so it is marked absent.
      expect(createMany.mock.calls[0][0].data.map((r: { userId: string }) => r.userId)).toEqual(['u-none']);
      expect(res).toMatchObject({ reconciledCount: 5, absentCount: 1 });
    });
  });
});
