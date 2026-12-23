import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import { SettingsService } from './settings.service.js';

describe('SettingsService', () => {
  let service: SettingsService;
  let prisma: {
    user: {
      findUnique: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    department: { findUnique: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> };
    shiftSetting: {
      findUnique: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
    };
    $transaction: ReturnType<typeof vi.fn>;
  };
  let auditService: { log: ReturnType<typeof vi.fn> };

  const superAdmin: AuthenticatedUser = {
    id: 'sa-1',
    email: 'superadmin@markanthony.in',
    employeeId: 'EMP-001',
    name: 'Mark',
    role: AppRole.SUPER_ADMIN,
    permissions: [],
  };

  beforeEach(() => {
    prisma = {
      user: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn(), count: vi.fn() },
      department: { findUnique: vi.fn(), delete: vi.fn() },
      shiftSetting: { findUnique: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
      $transaction: vi.fn(async (cb) => cb(prisma)),
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };

    service = new SettingsService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
    );
  });

  it('should return one page of users, searched on the server', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 'u-11' }]);
    prisma.user.count.mockResolvedValueOnce(12).mockResolvedValueOnce(294);

    const result = await service.listUsers({ page: 2, limit: 10, search: ' asha ' });

    const args = prisma.user.findMany.mock.calls[0][0];
    expect(args.skip).toBe(10);
    expect(args.take).toBe(10);
    expect(args.where).toEqual({
      OR: [
        { name: { contains: 'asha' } },
        { email: { contains: 'asha' } },
        { employeeId: { contains: 'asha' } },
      ],
    });
    expect(args.orderBy).toEqual([{ employeeId: 'asc' }, { id: 'asc' }]);
    expect(result).toEqual({
      data: [{ id: 'u-11' }],
      total: 12,
      allUsers: 294,
      page: 2,
      limit: 10,
      totalPages: 2,
    });
  });

  it('should return the full user list when no page is asked for', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 'u-1' }]);

    await expect(service.listUsers()).resolves.toEqual([{ id: 'u-1' }]);
    expect(prisma.user.findMany.mock.calls[0][0].skip).toBeUndefined();
    expect(prisma.user.count).not.toHaveBeenCalled();
  });

  it('should prevent archiving own active account', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'sa-1' });

    await expect(
      service.updateUserAccess('sa-1', { isArchived: true }, superAdmin, {}),
    ).rejects.toThrow(BadRequestException);
  });

  it('should stop an HR Admin from deactivating a Super Admin', async () => {
    prisma.user.findUnique.mockResolvedValue({ id: 'sa-2', role: AppRole.SUPER_ADMIN });
    const hrAdmin = { ...superAdmin, id: 'hr-1', role: AppRole.HR_ADMIN };

    await expect(
      service.updateUserAccess('sa-2', { isArchived: true }, hrAdmin, {}),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('should prevent deleting a department that still has employees', async () => {
    prisma.department.findUnique.mockResolvedValue({
      id: 'd-1',
      name: 'Sales',
      _count: { employees: 5 },
    });

    await expect(service.deleteDepartment('d-1', superAdmin.id, {})).rejects.toThrow(
      BadRequestException,
    );
  });

  it('should clear previous default shift when creating a new default shift', async () => {
    prisma.shiftSetting.findUnique.mockResolvedValue(null);
    prisma.shiftSetting.updateMany.mockResolvedValue({ count: 1 });
    prisma.shiftSetting.create.mockResolvedValue({
      id: 'shift-2',
      name: 'Morning Field Shift',
      gracePeriodMinutes: 15,
      isDefault: true,
    });

    const shift = await service.createShift(
      {
        name: 'Morning Field Shift',
        startTime: '09:30',
        endTime: '18:30',
        gracePeriodMinutes: 15,
        fullDayHours: 8.5,
        halfDayHours: 4.0,
        isDefault: true,
      },
      superAdmin.id,
      {},
    );

    expect(shift.isDefault).toBe(true);
    expect(prisma.shiftSetting.updateMany).toHaveBeenCalledWith({
      data: { isDefault: false },
    });
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'SHIFT_CREATED' }),
    );
  });
});
