import { ForbiddenException } from '@nestjs/common';
import { NocStatus, OffboardingStatus } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { OffboardingService } from './offboarding.service.js';

describe('OffboardingService notifications', () => {
  let service: OffboardingService;
  let notifyUser: ReturnType<typeof vi.fn>;
  let prisma: {
    offboardingRequest: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    assetAssignment: { findMany: ReturnType<typeof vi.fn> };
    asset: { findMany: ReturnType<typeof vi.fn> };
  };

  const meta = { ipAddress: '127.0.0.1', userAgent: 'vitest' };
  const hrUser = { id: 'hr-1', name: 'Ananya Sharma', role: 'HR_ADMIN' } as AuthenticatedUser;
  const employee = { id: 'emp-1', name: 'Priya Menon', role: 'EMPLOYEE' } as AuthenticatedUser;

  const request = (status: OffboardingStatus) => ({
    id: 'off-1',
    userId: 'emp-1',
    status,
    offboardingType: 'RESIGNATION',
    assetsNocStatus: NocStatus.CLEARED,
    hrNocStatus: NocStatus.CLEARED,
    lastWorkingDay: new Date('2027-01-16T00:00:00Z'),
    user: { id: 'emp-1', name: 'Priya Menon', employeeId: 'EMP-99905', email: 'priya@example.invalid' },
  });

  beforeEach(() => {
    notifyUser = vi.fn();
    prisma = {
      offboardingRequest: {
        findUnique: vi.fn(),
        update: vi.fn().mockImplementation(({ data }) => ({ ...request(data.status), ...data })),
      },
      assetAssignment: { findMany: vi.fn().mockResolvedValue([]) },
      asset: { findMany: vi.fn().mockResolvedValue([]) },
    };
    service = new OffboardingService(
      prisma as unknown as PrismaService,
      { log: vi.fn() } as unknown as AuditService,
      { isConfigured: vi.fn().mockReturnValue(false) } as unknown as MailService,
      { notifyUser } as unknown as NotificationsService,
    );
  });

  it('tells the employee their resignation was withdrawn by HR, not that offboarding completed', async () => {
    prisma.offboardingRequest.findUnique.mockResolvedValue(request(OffboardingStatus.IN_NOTICE));

    await service.withdrawOffboarding('off-1', hrUser, meta);

    expect(notifyUser).toHaveBeenCalledTimes(1);
    const [userId, payload] = notifyUser.mock.calls[0];
    expect(userId).toBe('emp-1');
    expect(payload.title).toBe('Resignation Withdrawn');
    expect(payload.type).toBe('OFFBOARDING_WITHDRAWN');
    expect(payload.message).toContain('withdrawn by HR (Ananya Sharma)');
    expect(payload.message).not.toMatch(/complete/i);
  });

  it('words the withdrawal for the employee when they withdraw it themselves', async () => {
    prisma.offboardingRequest.findUnique.mockResolvedValue(
      request(OffboardingStatus.PENDING_APPROVAL),
    );

    await service.withdrawOffboarding('off-1', employee, meta);

    expect(notifyUser.mock.calls[0][1].message).toBe(
      'You have withdrawn your resignation request. You remain an active employee.',
    );
  });

  it('sends the 7-day letter access notification when offboarding is completed', async () => {
    prisma.offboardingRequest.findUnique.mockResolvedValue(request(OffboardingStatus.IN_NOTICE));

    await service.completeOffboarding('off-1', hrUser, meta);

    const payload = notifyUser.mock.calls.at(-1)?.[1];
    expect(payload.title).toBe('Offboarding Completed — 7-Day Letter Access');
    expect(payload.type).toBe('OFFBOARDING_COMPLETED');
    expect(payload.link).toBe('/official-letters');
  });
});

function setup(targetRole: AppRole) {
  const prisma = {
    employee: {
      findFirst: vi.fn().mockResolvedValue({ id: 'e-9', userId: 'u-9', user: { role: targetRole } }),
    },
    $transaction: vi.fn(),
  };
  const service = new OffboardingService(
    prisma as unknown as PrismaService,
    { log: vi.fn() } as unknown as AuditService,
    {} as MailService,
    {} as NotificationsService,
  );
  return { prisma, service };
}

const actor = (role: AppRole): AuthenticatedUser => ({
  id: 'u-1',
  email: 'hr@example.com',
  employeeId: 'EMP-1',
  name: 'HR',
  role,
  permissions: [],
});

describe('OffboardingService.terminateEmployee', () => {
  it.each([AppRole.SUPER_ADMIN, AppRole.HR_ADMIN])(
    'stops an HR Coordinator from terminating a %s',
    async (targetRole) => {
      const { prisma, service } = setup(targetRole);
      await expect(
        service.terminateEmployee({ employeeId: 'u-9' } as never, actor(AppRole.HR_COORDINATOR), {}),
      ).rejects.toThrow(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('stops an HR Admin from terminating a Super Admin', async () => {
    const { service } = setup(AppRole.SUPER_ADMIN);
    await expect(
      service.terminateEmployee({ employeeId: 'u-9' } as never, actor(AppRole.HR_ADMIN), {}),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe('OffboardingService paged list', () => {
  const findMany = vi.fn();
  const count = vi.fn();
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue({ teamId: 'team-east' }) },
    offboardingRequest: { findMany, count },
    assetAssignment: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const service = new OffboardingService(
    prisma as unknown as PrismaService,
    { log: vi.fn() } as unknown as AuditService,
    { isConfigured: vi.fn().mockReturnValue(false) } as unknown as MailService,
    { notifyUser: vi.fn() } as unknown as NotificationsService,
  );
  const teamLead = { id: 'tl-1', name: 'Rahul', role: AppRole.TEAM_LEADER } as AuthenticatedUser;

  beforeEach(() => {
    findMany.mockReset();
    count.mockReset();
  });

  it("pages on the server, keeps a Team Lead's view to the team, and counts everyone in view", async () => {
    findMany.mockResolvedValue([{ id: 'off-11', userId: 'emp-3' }]);
    count
      .mockResolvedValueOnce(12) // matching the filter
      .mockResolvedValueOnce(2) // pending approval
      .mockResolvedValueOnce(5) // in notice
      .mockResolvedValueOnce(7); // completed

    const res = await service.listOffboardings(teamLead, {
      status: OffboardingStatus.IN_NOTICE,
      view: 'others',
      page: 2,
      limit: 10,
    });

    const args = findMany.mock.calls[0][0];
    expect(args).toMatchObject({ skip: 10, take: 10, where: { status: OffboardingStatus.IN_NOTICE } });
    expect(args.where.AND).toEqual([{ userId: { not: 'tl-1' } }]);
    // The number cards ignore the status filter but keep the view.
    expect(count.mock.calls[1][0].where).toMatchObject({
      status: OffboardingStatus.PENDING_APPROVAL,
      AND: [{ userId: { not: 'tl-1' } }],
    });
    expect(res).toMatchObject({
      total: 12,
      page: 2,
      summary: { pending: 2, inNotice: 5, completed: 7 },
      data: [{ id: 'off-11', assignedAssets: [] }],
    });
  });

  it('still returns the plain list when no page is asked for (the dashboard to-do card)', async () => {
    findMany.mockResolvedValue([]);
    const res = await service.listOffboardings(teamLead, { status: OffboardingStatus.PENDING_APPROVAL });
    expect(res).toEqual([]);
    expect(count).not.toHaveBeenCalled();
  });
});
