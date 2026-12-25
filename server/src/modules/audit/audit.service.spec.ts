import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { actorKindOf, isRoutineAction, moduleOf } from './audit-catalog.js';
import { AuditService, buildAuditWhere, redactSecrets } from './audit.service.js';

const person = (id: string, name: string) => ({
  id,
  name,
  email: `${id}@example.invalid`,
  employeeId: id.toUpperCase(),
  role: 'HR_ADMIN',
});

describe('audit catalog', () => {
  it('derives the module from the action name', () => {
    expect(moduleOf('LOGIN')).toBe('AUTH');
    expect(moduleOf('LOGIN_FAILED')).toBe('AUTH');
    expect(moduleOf('ROLE_PERMISSIONS_UPDATED')).toBe('ACCESS');
    expect(moduleOf('PAYSLIP_ADJUSTED')).toBe('PAYROLL');
    expect(moduleOf('INTERN_PPO_REJECTED')).toBe('EMPLOYEES');
    expect(moduleOf('INTERNSHIP_LETTER_GENERATED')).toBe('LETTERS');
    expect(moduleOf('INTERNSHIP_COMPLETED_NOTIFIED')).toBe('SYSTEM');
    expect(moduleOf('SOMETHING_NEW')).toBe('OTHER');
  });

  it('marks public and scheduled actions so the stand-in account is not blamed', () => {
    expect(actorKindOf('CANDIDATE_WALKIN_REGISTERED')).toBe('PUBLIC');
    expect(actorKindOf('PASSWORD_RESET_OTP_INVALID')).toBe('PUBLIC');
    expect(actorKindOf('NOTIFICATIONS_AUTO_CLEANED')).toBe('SYSTEM');
    expect(actorKindOf('PAYROLL_LOCKED')).toBe('USER');
  });

  it('treats sign-ins as routine but failed sign-ins as worth showing', () => {
    expect(isRoutineAction('LOGIN')).toBe(true);
    expect(isRoutineAction('LOGIN_FAILED')).toBe(false);
  });
});

describe('buildAuditWhere', () => {
  it('hides routine events unless they are asked for', () => {
    expect(buildAuditWhere({})).toEqual({ AND: [{ NOT: expect.any(Array) }] });
    expect(buildAuditWhere({ includeRoutine: true })).toEqual({});
  });

  it('a module section shows its routine events too (e.g. punches, sign-ins)', () => {
    expect(buildAuditWhere({ module: 'PUNCHES' })).toEqual({
      AND: [{ OR: [{ actionType: { startsWith: 'PUNCH_' } }, { actionType: { startsWith: 'SITE_PUNCH_' } }] }],
    });
    expect(buildAuditWhere({ action: 'PUNCH_IN' })).toEqual({ AND: [{ actionType: 'PUNCH_IN' }] });
  });

  it('files punches under Punches, not Attendance, and treats them as routine', () => {
    expect(moduleOf('PUNCH_IN')).toBe('PUNCHES');
    expect(moduleOf('SITE_PUNCH_OUT')).toBe('PUNCHES');
    expect(moduleOf('ATTENDANCE_EDITED_BY_HR')).toBe('ATTENDANCE');
    expect(isRoutineAction('PUNCH_OUT')).toBe(true);
  });

  it('combines module, date range and person search', () => {
    const where = buildAuditWhere({
      includeRoutine: true,
      module: 'PAYROLL',
      from: '2026-12-01T00:00:00.000Z',
      to: '2026-12-05T23:59:59.999Z',
      search: '  asha ',
    });

    expect(where).toEqual({
      AND: [
        {
          OR: [
            { actionType: { startsWith: 'PAYROLL_' } },
            { actionType: { startsWith: 'PAYSLIP_' } },
          ],
        },
        {
          createdAt: {
            gte: new Date('2026-12-01T00:00:00.000Z'),
            lte: new Date('2026-12-05T23:59:59.999Z'),
          },
        },
        {
          OR: [
            { actorUser: { OR: expect.arrayContaining([{ name: { contains: 'asha' } }]) } },
            { targetUser: { OR: expect.arrayContaining([{ name: { contains: 'asha' } }]) } },
          ],
        },
      ],
    });
  });
});

describe('redactSecrets', () => {
  it('hides credentials at any depth and keeps everything else', () => {
    expect(
      redactSecrets({
        email: 'a@example.invalid',
        initialPassword: '123456',
        nested: [{ refreshTokenHash: 'x', salary: 50000 }],
      }),
    ).toEqual({
      email: 'a@example.invalid',
      initialPassword: '[hidden]',
      nested: [{ refreshTokenHash: '[hidden]', salary: 50000 }],
    });
  });
});

describe('AuditService', () => {
  let prisma: {
    systemAuditLog: {
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
      findUnique: ReturnType<typeof vi.fn>;
    };
    user: { findMany: ReturnType<typeof vi.fn> };
    candidate: { findMany: ReturnType<typeof vi.fn> };
  };
  let service: AuditService;

  beforeEach(() => {
    prisma = {
      systemAuditLog: { findMany: vi.fn(), count: vi.fn(), findUnique: vi.fn() },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      candidate: { findMany: vi.fn().mockResolvedValue([]) },
    };
    service = new AuditService(prisma as unknown as PrismaService);
  });

  it('pages newest first and never returns payloads in the list', async () => {
    prisma.systemAuditLog.findMany.mockResolvedValue([
      {
        id: 'log-1',
        createdAt: new Date('2026-12-05T10:00:00.000Z'),
        actionType: 'PAYROLL_LOCKED',
        ipAddress: '10.0.0.1',
        actorUser: person('u1', 'Asha'),
        targetUser: null,
      },
    ]);
    prisma.systemAuditLog.count.mockResolvedValue(51);

    const result = await service.findLogs({ page: 3, pageSize: 25 });

    const args = prisma.systemAuditLog.findMany.mock.calls[0][0];
    expect(args.skip).toBe(50);
    expect(args.take).toBe(25);
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(args.select.oldValuePayload).toBeUndefined();
    expect(result).toMatchObject({ total: 51, page: 3, pageSize: 25 });
    expect(result.items[0]).not.toHaveProperty('newValuePayload');
    expect(result.items[0]).not.toHaveProperty('newValue');
    expect(result.items[0]).toMatchObject({
      module: 'PAYROLL',
      actorKind: 'USER',
      actor: { name: 'Asha' },
    });
  });

  it('does not present the stand-in account as the actor of a public action', async () => {
    prisma.systemAuditLog.findMany.mockResolvedValue([
      {
        id: 'log-2',
        createdAt: new Date(),
        actionType: 'CANDIDATE_WALKIN_REGISTERED',
        ipAddress: null,
        actorUser: person('admin', 'Super Admin'),
        targetUser: null,
      },
    ]);
    prisma.systemAuditLog.count.mockResolvedValue(1);

    const { items } = await service.findLogs({});

    expect(items[0].actorKind).toBe('PUBLIC');
    expect(items[0].actor).toBeNull();
  });

  it('returns one entry with redacted before/after values', async () => {
    prisma.systemAuditLog.findUnique.mockResolvedValue({
      id: 'log-3',
      createdAt: new Date(),
      actionType: 'EMPLOYEE_CREATED',
      ipAddress: '10.0.0.1',
      userAgent: 'test-agent',
      actorUser: person('u1', 'Asha'),
      targetUser: person('u2', 'Ravi'),
      oldValuePayload: null,
      newValuePayload: { name: 'Ravi', password: '123456' },
    });

    const entry = await service.findLogById('log-3');

    expect(entry.newValue).toEqual({ name: 'Ravi', password: '[hidden]' });
    expect(entry.oldValue).toBeNull();
    expect(entry.target).toMatchObject({ name: 'Ravi' });
  });

  it('names the person from the payload when no target was saved', async () => {
    const row = (id: string, newValuePayload: unknown) => ({
      id,
      createdAt: new Date(),
      actionType: 'EXPERIENCE_LETTER_GENERATED',
      ipAddress: null,
      actorUser: person('u1', 'Asha'),
      targetUser: null,
      newValuePayload,
    });
    const mayur = { ...person('9f1c2d3e-0000-4000-8000-000000000001', 'Mayur'), employeeId: 'EMP-1' };
    const amar = { ...person('9f1c2d3e-0000-4000-8000-000000000002', 'Amar'), employeeId: 'EMP-035' };
    const ravi = { ...person('9f1c2d3e-0000-4000-8000-000000000003', 'Ravi'), email: 'ravi@example.invalid' };
    prisma.systemAuditLog.findMany.mockResolvedValue([
      row('a', { employeeId: mayur.id, recipientName: 'Mayur' }),
      row('b', { employeeId: 'EMP-035', employeeName: 'Amar' }),
      row('c', { recipientEmail: 'RAVI@example.invalid', recipientName: 'Ravi' }),
      row('d', { candidateId: 'c1', candidateName: 'Neha' }),
      row('e', { totalEmployees: 40 }),
    ]);
    prisma.systemAuditLog.count.mockResolvedValue(5);
    prisma.user.findMany.mockResolvedValue([mayur, amar, ravi]);

    const { items } = await service.findLogs({});

    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(items.map((i) => i.target?.name ?? null)).toEqual(['Mayur', 'Amar', 'Ravi', 'Neha', null]);
    expect(items[2].target?.id).toBe(ravi.id);
    expect(items[3].target).toMatchObject({ id: null, name: 'Neha' });
  });

  it("shows the candidate's ID on recruitment entries, even after they were hired", async () => {
    const row = (id: string, newValuePayload: unknown) => ({
      id,
      createdAt: new Date(),
      actionType: 'CANDIDATE_INTERVIEW_RESCHEDULED',
      ipAddress: null,
      actorUser: person('u1', 'Asha'),
      targetUser: null,
      newValuePayload,
    });
    const rohan = { ...person('9f1c2d3e-0000-4000-8000-000000000009', 'Rohan'), employeeId: 'MNA0588', email: 'rohan@example.invalid' };
    prisma.systemAuditLog.findMany.mockResolvedValue([
      // Code saved in the entry.
      row('a', { candidateId: 'c1', candidateCode: 'MAV/CAND/2026/0022', candidateName: 'Kavya' }),
      // Only the record id: code looked up.
      row('b', { candidateId: 'c2', candidateName: 'Rohan' }),
      // Walk-in before he was hired: his email now matches an employee, but the entry is about the candidate.
      row('c', { candidateId: 'c2', fullName: 'Rohan', email: 'rohan@example.invalid' }),
      // No name saved: taken from the candidate record.
      row('d', { candidateId: 'c2', round: 'HR_ROUND' }),
    ]);
    prisma.systemAuditLog.count.mockResolvedValue(4);
    prisma.user.findMany.mockResolvedValue([rohan]);
    prisma.candidate.findMany.mockResolvedValue([
      { id: 'c1', candidateCode: 'MAV/CAND/2026/0022', fullName: 'Kavya Iyer' },
      { id: 'c2', candidateCode: 'MAV/CAND/2026/0040', fullName: 'Rohan Desmuskh' },
    ]);

    const { items } = await service.findLogs({});

    expect(items.map((i) => [i.target?.employeeId, i.target?.name])).toEqual([
      ['MAV/CAND/2026/0022', 'Kavya'],
      ['MAV/CAND/2026/0040', 'Rohan'],
      ['MAV/CAND/2026/0040', 'Rohan'],
      ['MAV/CAND/2026/0040', 'Rohan Desmuskh'],
    ]);
    expect(prisma.candidate.findMany).toHaveBeenCalledTimes(1);
  });

  it('throws NotFoundException for an unknown entry', async () => {
    prisma.systemAuditLog.findUnique.mockResolvedValue(null);
    await expect(service.findLogById('missing')).rejects.toThrow(NotFoundException);
  });
});
