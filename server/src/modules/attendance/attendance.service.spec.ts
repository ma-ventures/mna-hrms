import { BadRequestException } from '@nestjs/common';
import { AttendanceStatus, PunchDirection, PunchSource } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { AttendanceService } from './attendance.service.js';

describe('AttendanceService', () => {
  let service: AttendanceService;
  let prisma: {
    user: { findUnique: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn> };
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
    $transaction: ReturnType<typeof vi.fn>;
  };
  let auditService: { log: ReturnType<typeof vi.fn> };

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
      user: { findUnique: vi.fn(), findMany: vi.fn() },
      attendanceRawLog: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
      attendanceMaster: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]), upsert: vi.fn(), update: vi.fn() },
      siteVisit: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
      $transaction: vi.fn(async (cb) => cb(prisma)),
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };

    service = new AttendanceService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
      {
        notifyUser: vi.fn().mockResolvedValue(undefined),
        notifyRoles: vi.fn().mockResolvedValue([]),
      } as unknown as NotificationsService,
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
      prisma.attendanceMaster.update.mockResolvedValue({});
      const changed = await service.finalizeDeviceSyncedDay(PAST);
      const updates = Object.fromEntries(
        prisma.attendanceMaster.update.mock.calls.map(([a]) => [a.where.id, a.data.status]),
      );
      expect(updates).toEqual({
        half: AttendanceStatus.HALF_DAY,
        short: AttendanceStatus.ABSENT,
        single: AttendanceStatus.HALF_DAY,
      });
      expect(changed).toBe(3);
      const where = prisma.attendanceMaster.findMany.mock.calls[0][0].where;
      expect(where.status).toBe(AttendanceStatus.PRESENT);
      expect(where.remarks).toEqual({ startsWith: 'Synced from' });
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

});
