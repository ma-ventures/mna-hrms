import { BadRequestException, ConflictException } from '@nestjs/common';
import { AttendanceStatus, PayrollRunStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { computePayslipNumbers, PayrollService } from './payroll.service.js';

/** Money is calculated as Decimal; tests compare plain numbers. */
const toNumbers = (values: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, Number(value)]));

describe('PayrollService', () => {
  let service: PayrollService;
  let prisma: {
    payrollRun: {
      findUnique: ReturnType<typeof vi.fn>;
      findUniqueOrThrow: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    payslip: {
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
      deleteMany: ReturnType<typeof vi.fn>;
      createMany: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    user: { findMany: ReturnType<typeof vi.fn> };
    attendanceMaster: { findMany: ReturnType<typeof vi.fn> };
    companyHoliday: { findMany: ReturnType<typeof vi.fn> };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let auditService: { log: ReturnType<typeof vi.fn> };
  let notificationsService: { notifyUser: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      payrollRun: {
        findUnique: vi.fn(),
        findUniqueOrThrow: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      payslip: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
        update: vi.fn(),
      },
      user: { findMany: vi.fn() },
      attendanceMaster: { findMany: vi.fn() },
      companyHoliday: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (cb) => cb(prisma)),
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };
    notificationsService = { notifyUser: vi.fn().mockResolvedValue(undefined) };

    service = new PayrollService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
      notificationsService as unknown as NotificationsService,
    );
  });

  it('computes 100% in-hand salary, proportional LOP, and PT=200 when salary >= 25000', () => {
    const res = computePayslipNumbers(60000, 30, 2, 1000, 500);
    expect(toNumbers(res)).toEqual({
      basicPay: 60000,
      hra: 0,
      specialAllowance: 0,
      lopDeduction: 4000,
      professionalTax: 200,
      netPay: 56300,
    });

    const underThreshold = computePayslipNumbers(24000, 30, 0, 0, 0);
    expect(underThreshold.professionalTax.toNumber()).toBe(0);
    expect(underThreshold.netPay.toNumber()).toBe(24000);
  });

  it('rejects regenerating a LOCKED or PAID payroll run', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollRunStatus.LOCKED,
      payslips: [],
    });

    await expect(
      service.generateRun({ month: 11, year: 2026 }, 'admin-1', {}),
    ).rejects.toThrow(ConflictException);
  });

  it('generates a DRAFT run with auto-calculated LOP deductions from attendance', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue(null);
    prisma.user.findMany.mockResolvedValue([
      {
        id: 'u-1',
        employeeId: 'EMP-005',
        name: 'Priya Menon',
        email: 'priya@markanthony.in',
        team: null,
        employee: { salary: 30000, hireDate: null, department: { name: 'Digital' } },
      },
    ]);
    // 1 Nov 2026 is a Sunday, the weekly off for non-Sales staff, so it must not count as LOP.
    prisma.attendanceMaster.findMany.mockResolvedValue([
      { userId: 'u-1', status: AttendanceStatus.ABSENT, attendanceDate: new Date('2026-11-01T00:00:00Z') },
      { userId: 'u-1', status: AttendanceStatus.PRESENT, attendanceDate: new Date('2026-11-02T00:00:00Z') },
      { userId: 'u-1', status: AttendanceStatus.LOP, attendanceDate: new Date('2026-11-03T00:00:00Z') },
      { userId: 'u-1', status: AttendanceStatus.HALF_DAY, attendanceDate: new Date('2026-11-04T00:00:00Z') },
    ]);
    prisma.payrollRun.create.mockResolvedValue({ id: 'run-nov' });
    prisma.payrollRun.findUniqueOrThrow.mockResolvedValue({
      id: 'run-nov',
      status: PayrollRunStatus.DRAFT,
      totalEmployees: 1,
      totalGross: 30000,
      totalDeductions: 1500,
      totalNetPay: 28500,
      payslips: [],
    });

    const run = await service.generateRun({ month: 11, year: 2026 }, 'admin-1', {});
    expect(run.id).toBe('run-nov');
    const { data } = prisma.payslip.createMany.mock.calls[0][0];
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      userId: 'u-1',
      workingDaysInMonth: 30,
      presentDays: 1.5,
      halfDays: 1,
      lopDays: 1.5,
    });
    expect(
      toNumbers({
        monthlyGross: data[0].monthlyGross,
        lopDeduction: data[0].lopDeduction,
        professionalTax: data[0].professionalTax,
        netPay: data[0].netPay,
      }),
    ).toEqual({ monthlyGross: 30000, lopDeduction: 1500, professionalTax: 200, netPay: 28300 });
  });

  describe('joiners and leavers', () => {
    const person = (id: string, extra: Record<string, unknown>) => ({
      id,
      employeeId: id.toUpperCase(),
      name: id,
      email: `${id}@gmail.com`,
      team: null,
      offboardingRequests: [],
      employee: { salary: 31000, hireDate: new Date('2025-01-01T00:00:00Z'), department: { name: 'Digital' } },
      ...extra,
    });

    beforeEach(() => {
      prisma.payrollRun.findUnique.mockResolvedValue(null);
      prisma.payrollRun.create.mockResolvedValue({ id: 'run-dec' });
      prisma.payrollRun.findUniqueOrThrow.mockResolvedValue({ id: 'run-dec', status: PayrollRunStatus.DRAFT, payslips: [] });
    });

    it('pays a leaver up to their last day, skips one who left earlier, and keeps LOP inside the paid days', async () => {
      prisma.user.findMany.mockResolvedValue([
        person('stays', {}),
        // Left on the 22nd (still ACTIVE: the deactivation job has not run).
        person('left-mid', { offboardingRequests: [{ lastWorkingDay: new Date('2026-12-22T00:00:00Z'), completedAt: null }] }),
        // Left in November: no December payslip.
        person('left-before', { offboardingRequests: [{ lastWorkingDay: new Date('2026-11-28T00:00:00Z'), completedAt: null }] }),
        // Joined on the 2nd: 30 of 31 days, Sundays included.
        person('joiner', { employee: { salary: 31000, hireDate: new Date('2026-12-02T00:00:00Z'), department: { name: 'Digital' } } }),
      ]);
      prisma.attendanceMaster.findMany.mockResolvedValue([
        { userId: 'left-mid', status: AttendanceStatus.ABSENT, attendanceDate: new Date('2026-12-15T00:00:00Z') }, // Tue: LOP
        { userId: 'left-mid', status: AttendanceStatus.ABSENT, attendanceDate: new Date('2026-12-23T00:00:00Z') }, // after leaving: ignored
      ]);

      await service.generateRun({ month: 12, year: 2026 }, 'admin-1', {});

      const { data } = prisma.payslip.createMany.mock.calls[0][0];
      const byUser = Object.fromEntries(
        data.map((p: { userId: string; monthlyGross: unknown; lopDays: number }) => [p.userId, { gross: Number(p.monthlyGross), lop: p.lopDays }]),
      );
      expect(byUser).toEqual({
        stays: { gross: 31000, lop: 0 },
        'left-mid': { gross: 22000, lop: 1 },
        joiner: { gross: 30000, lop: 0 },
      });
      // Deactivated leavers are still looked up, so they are paid for the days they worked.
      const where = prisma.user.findMany.mock.calls[0][0].where;
      expect(where.OR[1]).toEqual({
        employmentStatus: 'INACTIVE',
        offboardingRequests: { some: { status: 'COMPLETED', lastWorkingDay: { gte: new Date('2026-12-01T00:00:00Z') } } },
      });
    });
  });

  it('prevents marking a DRAFT run as PAID before locking', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      status: PayrollRunStatus.DRAFT,
    });

    await expect(service.markPaid('run-1', 'admin-1', {})).rejects.toThrow(BadRequestException);
  });

  it('prevents releasing a DRAFT run to employee portal and allows LOCKED runs', async () => {
    prisma.payrollRun.findUnique.mockResolvedValueOnce({
      id: 'run-1',
      status: PayrollRunStatus.DRAFT,
    });
    await expect(service.setPayslipVisibility('run-1', true, 'hr-1', {})).rejects.toThrow(
      BadRequestException,
    );

    prisma.payrollRun.findUnique.mockResolvedValueOnce({
      id: 'run-1',
      month: 11,
      year: 2026,
      status: PayrollRunStatus.LOCKED,
    });
    prisma.payrollRun.update.mockResolvedValueOnce({
      id: 'run-1',
      isPayslipVisible: true,
    });
    prisma.payslip.findMany.mockResolvedValueOnce([{ userId: 'u-1' }]);

    const res = await service.setPayslipVisibility('run-1', true, 'hr-1', {});
    expect(res.isPayslipVisible).toBe(true);
    expect(notificationsService.notifyUser).toHaveBeenCalledWith(
      'u-1',
      expect.objectContaining({ title: 'Salary Slip Available — November 2026' }),
    );

    // Hiding the slips again must not notify anyone.
    notificationsService.notifyUser.mockClear();
    prisma.payrollRun.findUnique.mockResolvedValueOnce({
      id: 'run-1',
      month: 11,
      year: 2026,
      status: PayrollRunStatus.LOCKED,
    });
    prisma.payrollRun.update.mockResolvedValueOnce({ id: 'run-1', isPayslipVisible: false });
    await service.setPayslipVisibility('run-1', false, 'hr-1', {});
    expect(notificationsService.notifyUser).not.toHaveBeenCalled();
  });

  it('returns one page of payslips with the match count, searching by name, ID or job title', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      month: 12,
      year: 2026,
      status: PayrollRunStatus.LOCKED,
      totalEmployees: 105,
    });
    const pageRows = [{ id: 'slip-11' }, { id: 'slip-12' }];
    prisma.payslip.findMany.mockResolvedValue(pageRows);
    prisma.payslip.count.mockResolvedValue(12);

    const result = await service.getRunById('run-1', { page: 2, pageSize: 10, search: ' priya ' });

    const args = prisma.payslip.findMany.mock.calls[0][0];
    expect(args.skip).toBe(10);
    expect(args.take).toBe(10);
    expect(args.where).toEqual({
      payrollRunId: 'run-1',
      user: {
        OR: [
          { name: { contains: 'priya' } },
          { employeeId: { contains: 'priya' } },
          { employee: { is: { jobTitle: { contains: 'priya' } } } },
        ],
      },
    });
    expect(prisma.payslip.count).toHaveBeenCalledWith({ where: args.where });
    expect(result).toMatchObject({
      payslips: pageRows,
      payslipsTotal: 12,
      page: 2,
      pageSize: 10,
      totalEmployees: 105,
      attendanceOutOfSync: 0,
    });
  });

  it('defaults to the first page of 10 payslips', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-1',
      month: 12,
      year: 2026,
      status: PayrollRunStatus.PAID,
    });
    prisma.payslip.findMany.mockResolvedValue([]);
    prisma.payslip.count.mockResolvedValue(0);

    await service.getRunById('run-1');

    const args = prisma.payslip.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ skip: 0, take: 10, where: { payrollRunId: 'run-1' } });
  });
});
