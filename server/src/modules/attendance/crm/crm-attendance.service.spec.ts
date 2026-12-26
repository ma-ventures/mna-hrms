import { BadRequestException } from '@nestjs/common';
import { AttendanceStatus } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmAttendanceService, canonicalEmployeeCode } from './crm-attendance.service.js';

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

  it('passes check-ins and check-outs on for punch notifications', async () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const withNotifier = new CrmAttendanceService(
      prisma as never,
      {} as never,
      { log: vi.fn() } as never,
      { isConfigured: () => false } as never,
      { notify } as never,
    );

    // A session HRMS has not seen, already closed: a check-in and a check-out.
    await withNotifier.ingest({ events: [sessionEvent()] });
    expect(notify.mock.calls[0][0]).toEqual([
      { userId: 'u-sales', kind: 'in', at: new Date('2026-12-22T04:25:00.000Z'), source: 'CRM app, site visit: Concorde Neo' },
      { userId: 'u-sales', kind: 'out', at: new Date('2026-12-22T13:25:00.000Z'), source: 'CRM app, site visit: Concorde Neo' },
    ]);

    // The open session now gets its out time: only the check-out.
    prisma.crmSession.findUnique.mockResolvedValue({
      version: '2026-12-22T11:00:00.000Z',
      userId: 'u-sales',
      attendanceDate: new Date('2026-12-22T00:00:00Z'),
      outAt: null,
    });
    await withNotifier.ingest({ events: [sessionEvent()] });
    expect(notify.mock.calls[1][0].map((p: { kind: string }) => p.kind)).toEqual(['out']);

    // Closed by the CRM itself at night: not a punch.
    prisma.crmSession.findUnique.mockResolvedValue(null);
    await withNotifier.ingest({ events: [sessionEvent({}, { inAt: '2026-12-22T04:25:00.000Z', autoClosed: true })] });
    expect(notify.mock.calls[2][0].map((p: { kind: string }) => p.kind)).toEqual(['in']);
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

  it('matches an ID the CRM typed with a letter O for a zero (MNAO031 -> MNA0031)', async () => {
    const res = await service.ingest({ events: [sessionEvent({ code: 'MNAO031' })] });
    expect(res).toMatchObject({ applied: 1, held: 0 });
    expect(prisma.user.findMany.mock.calls[0][0].where.employeeId.in).toContain('MNA0031');
    expect(prisma.crmSession.upsert.mock.calls[0][0].create.userId).toBe('u-sales');
  });

  it('applies events held under a typo once the fix is in', async () => {
    prisma.crmUnmappedEvent.findMany
      .mockResolvedValueOnce([{ employeeCode: 'MNAO031' }])
      .mockResolvedValueOnce([{ id: 'h2', employeeCode: 'MNAO031', payload: sessionEvent({ code: 'MNAO031' }) }]);
    expect(await service.applyHeld()).toBe(1);
    expect(prisma.crmUnmappedEvent.findMany.mock.calls[1][0].where.employeeCode.in).toEqual(['MNAO031']);
    expect(prisma.crmUnmappedEvent.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['h2'] } } });
  });
});

describe('canonicalEmployeeCode', () => {
  it('turns a letter O in an MNA number into a zero and drops a dash or space', () => {
    expect(canonicalEmployeeCode('MNAO275')).toBe('MNA0275');
    expect(canonicalEmployeeCode(' mnaoo31 ')).toBe('MNA0031');
    expect(canonicalEmployeeCode('MNA-0275')).toBe('MNA0275');
    expect(canonicalEmployeeCode('MNA 275')).toBe('MNA275');
  });
  it('leaves other IDs alone', () => {
    expect(canonicalEmployeeCode('EMP-031')).toBe('EMP-031');
    expect(canonicalEmployeeCode('MNAOO')).toBe('MNAOO');
    expect(canonicalEmployeeCode('MNA0275')).toBe('MNA0275');
  });
});

describe('CrmAttendanceService.live picks punches like the Attendance page', () => {
  const NOW = new Date('2026-12-23T08:30:00Z'); // 14:00 IST
  const DAY = new Date('2026-12-23T00:00:00Z');
  const sales = {
    id: 'u-sales',
    employeeId: 'MNA0031',
    name: 'Priya',
    team: null,
    employee: { office: null, attendanceSource: 'AUTO', photoUrl: null, department: { name: 'Sales' } },
  };
  const at = (hhmmIst: string) => new Date(`2026-12-23T${hhmmIst}:00+05:30`);
  const session = (inAt: string, outAt: string | null) => ({
    userId: 'u-sales', kind: 'office', siteName: null, inAt: at(inAt), outAt: outAt ? at(outAt) : null,
    autoClosed: false, withinFenceIn: true, withinFenceOut: true,
  });
  const machineMaster = (over: Record<string, unknown> = {}) => ({
    userId: 'u-sales', attendanceDate: DAY, source: 'MACHINE', status: AttendanceStatus.PRESENT, isLate: false,
    firstPunchIn: at('09:05'), lastPunchOut: at('09:40'), totalWorkHours: 0.6, ...over,
  });

  const run = async (masters: unknown[], sessions: unknown[]) => {
    const prisma = {
      user: { findMany: vi.fn().mockResolvedValue([sales]) },
      attendanceMaster: { findMany: vi.fn().mockResolvedValue(masters), aggregate: vi.fn().mockResolvedValue({ _max: {} }) },
      crmSession: { findMany: vi.fn().mockResolvedValue(sessions), aggregate: vi.fn().mockResolvedValue({ _max: {} }) },
      crmBreak: { findMany: vi.fn().mockResolvedValue([]) },
      crmDayFlags: { findMany: vi.fn().mockResolvedValue([]) },
      offboardingRequest: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const attendance = {
      scopedUserWhere: vi.fn().mockResolvedValue({}),
      getMissingForDay: vi.fn().mockResolvedValue({ people: [], holiday: null }),
    };
    const service = new CrmAttendanceService(prisma as never, attendance as never, { log: vi.fn() } as never, { isConfigured: () => false } as never);
    const board = await service.live({ id: 'hr' } as never, { date: '2026-12-23' }, NOW);
    return board.rows[0]!;
  };

  it('uses the CRM app times for a CRM person with app punches, first in and last out alike', async () => {
    const row = await run([machineMaster()], [session('09:55', '12:00'), session('12:30', '13:30')]);
    expect(row.recordSource).toBe('CRM');
    expect(row.firstIn).toEqual(at('09:55'));
    expect(row.lastOut).toEqual(at('13:30'));
  });

  it('shows no last out while an app session is still open', async () => {
    const row = await run([machineMaster()], [session('09:55', '12:00'), session('12:30', null)]);
    expect(row.state).toBe('IN_OFFICE');
    expect(row.lastOut).toBeNull();
  });

  it('falls back to the machine when the CRM person has no app punch', async () => {
    const row = await run([machineMaster()], []);
    expect(row.recordSource).toBe('MACHINE');
    expect(row.firstIn).toEqual(at('09:05'));
    expect(row.lastOut).toEqual(at('09:40'));
  });

  it('keeps an HR correction over the app punches', async () => {
    const hr = machineMaster({ source: 'HR', firstPunchIn: at('09:30'), lastPunchOut: at('18:30'), totalWorkHours: 9 });
    const row = await run([hr], [session('09:55', '12:00')]);
    expect(row.recordSource).toBe('HR');
    expect(row.state).toBe('PRESENT');
    expect(row.firstIn).toEqual(at('09:30'));
    expect(row.lastOut).toEqual(at('18:30'));
    expect(row.workedMinutes).toBe(540);
  });
});
