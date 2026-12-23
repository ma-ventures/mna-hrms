import { BadRequestException } from '@nestjs/common';
import { AttendanceStatus } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmAttendanceService } from './crm-attendance.service.js';

const fn = () => vi.fn();

describe('CrmAttendanceService', () => {
  let prisma: Record<string, Record<string, ReturnType<typeof vi.fn>>>;
  let service: CrmAttendanceService;

  const salesRep = {
    id: 'u-sales',
    employeeId: 'MNA0031',
    name: 'Priya',
    role: 'EMPLOYEE',
    team: null,
    employee: { office: null, attendanceSource: 'AUTO', photoUrl: null, department: { id: 'd1', name: 'Sales' } },
  };
  const digital = { ...salesRep, id: 'u-dig', employeeId: 'MNA0040', employee: { ...salesRep.employee, department: { id: 'd2', name: 'Digital' } } };

  const sessionEvent = (over: Record<string, unknown> = {}, session: Record<string, unknown> = {}) => ({
    type: 'session.upsert',
    code: 'MNA0031',
    version: '2026-12-22T12:00:00.000Z',
    session: {
      id: 'visit-1',
      date: '2026-12-22',
      kind: 'site',
      siteName: 'Concorde Neo',
      inAt: '2026-12-22T04:25:00.000Z', // 09:55 IST
      outAt: '2026-12-22T13:25:00.000Z', // 18:55 IST
      ...session,
    },
    ...over,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T06:30:00Z')); // 12:00 IST, 23 Dec
    prisma = {
      user: { findMany: fn(), findUnique: fn(), findFirst: fn() },
      crmSession: { findUnique: fn(), upsert: fn(), findMany: fn() },
      crmBreak: { findUnique: fn(), upsert: fn() },
      crmDayFlags: { findUnique: fn(), upsert: fn() },
      crmUnmappedEvent: { findUnique: fn(), upsert: fn(), findMany: fn(), deleteMany: fn() },
      attendanceMaster: { findUnique: fn(), upsert: fn() },
      payrollRun: { findUnique: fn() },
    };
    prisma.user.findMany.mockResolvedValue([{ id: 'u-sales', employeeId: 'MNA0031' }]);
    prisma.user.findUnique.mockResolvedValue(salesRep);
    prisma.crmSession.findUnique.mockResolvedValue(null);
    prisma.crmUnmappedEvent.findUnique.mockResolvedValue(null);
    prisma.crmUnmappedEvent.findMany.mockResolvedValue([]);
    prisma.attendanceMaster.findUnique.mockResolvedValue(null);
    prisma.payrollRun.findUnique.mockResolvedValue(null);
    prisma.crmSession.findMany.mockImplementation(async () =>
      prisma.crmSession.upsert.mock.calls.map(([a]) => a.create),
    );
    service = new CrmAttendanceService(
      prisma as never,
      {} as never,
      { log: vi.fn() } as never,
      { isConfigured: () => false } as never,
    );
  });

  afterEach(() => vi.useRealTimers());

  it('needs an events list of at most 200', async () => {
    await expect(service.ingest({})).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.ingest({ events: new Array(201).fill({}) })).rejects.toBeInstanceOf(BadRequestException);
  });

  it("saves a new session and writes the Sales person's finished day", async () => {
    const res = await service.ingest({ events: [sessionEvent()] });
    expect(res).toMatchObject({ received: 1, applied: 1, rejected: 0 });
    const saved = prisma.crmSession.upsert.mock.calls[0][0];
    expect(saved.where).toEqual({ crmId: 'visit-1' });
    expect(saved.create.attendanceDate).toEqual(new Date('2026-12-22T00:00:00Z'));
    const written = prisma.attendanceMaster.upsert.mock.calls[0][0];
    expect(written.create).toMatchObject({
      userId: 'u-sales',
      status: AttendanceStatus.PRESENT,
      totalWorkHours: 9,
      isLate: false,
      source: 'CRM',
      remarks: 'Synced from CRM app',
    });
  });

  it('skips an event HRMS already has in the same or a newer version', async () => {
    prisma.crmSession.findUnique.mockResolvedValue({
      version: new Date('2026-12-22T12:00:00.000Z'),
      userId: 'u-sales',
      attendanceDate: new Date('2026-12-22T00:00:00Z'),
    });
    const res = await service.ingest({ events: [sessionEvent()] });
    expect(res.stale).toBe(1);
    expect(prisma.crmSession.upsert).not.toHaveBeenCalled();
    expect(prisma.attendanceMaster.upsert).not.toHaveBeenCalled();
  });

  it('holds events whose code matches nobody, and still applies the good ones', async () => {
    const res = await service.ingest({
      events: [sessionEvent({ code: 'MNA9999' }, { id: 'visit-2' }), { type: 'nope' }, sessionEvent()],
    });
    expect(res).toMatchObject({ applied: 1, held: 1, rejected: 1 });
    expect(res.results.map((r) => r.status)).toEqual(['held', 'rejected', 'applied']);
    expect(prisma.crmUnmappedEvent.upsert.mock.calls[0][0].where).toEqual({ eventKey: 'session:visit-2' });
  });

  it("keeps days HR corrected, leave days, and locked payroll months", async () => {
    const day = new Date('2026-12-22T00:00:00Z');
    prisma.crmSession.findMany.mockResolvedValue([
      { kind: 'site', inAt: new Date('2026-12-22T04:25:00Z'), outAt: new Date('2026-12-22T13:25:00Z'), autoClosed: false },
    ]);

    prisma.attendanceMaster.findUnique.mockResolvedValueOnce({ status: 'PRESENT', remarks: 'Regularized: forgot to punch' });
    expect(await service.recomputeDay('u-sales', day)).toBe('kept');
    prisma.attendanceMaster.findUnique.mockResolvedValueOnce({ status: 'ON_LEAVE', remarks: null });
    expect(await service.recomputeDay('u-sales', day)).toBe('kept');

    prisma.payrollRun.findUnique.mockResolvedValueOnce({ status: 'LOCKED' });
    expect(await service.recomputeDay('u-sales', day)).toBe('locked');

    expect(prisma.attendanceMaster.upsert).not.toHaveBeenCalled();
    expect(await service.recomputeDay('u-sales', day)).toBe('written');
  });

  it("never writes the day of someone whose attendance comes from the machine", async () => {
    prisma.user.findUnique.mockResolvedValue(digital);
    expect(await service.recomputeDay('u-dig', new Date('2026-12-22T00:00:00Z'))).toBe('not-crm');
  });

  it('replaces a machine fallback row once CRM punches arrive', async () => {
    prisma.attendanceMaster.findUnique.mockResolvedValue({ status: 'PRESENT', remarks: 'Synced from biometric device', source: 'MACHINE' });
    await service.ingest({ events: [sessionEvent()] });
    expect(prisma.attendanceMaster.upsert.mock.calls[0][0].update.source).toBe('CRM');
  });

  it('applies held events once the code exists, then deletes them', async () => {
    prisma.crmUnmappedEvent.findMany
      .mockResolvedValueOnce([{ employeeCode: 'MNA0031' }])
      .mockResolvedValueOnce([{ id: 'h1', employeeCode: 'MNA0031', payload: sessionEvent() }]);
    expect(await service.applyHeld()).toBe(1);
    expect(prisma.crmSession.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.crmUnmappedEvent.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['h1'] } } });
    expect(prisma.attendanceMaster.upsert).toHaveBeenCalledTimes(1);
  });
});
