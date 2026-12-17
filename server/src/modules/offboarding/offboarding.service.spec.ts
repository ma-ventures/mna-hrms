import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { MailService } from '../../shared/mail/mail.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { OffboardingService } from './offboarding.service.js';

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
