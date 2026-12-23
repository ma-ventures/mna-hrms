import { BadRequestException, ConflictException } from '@nestjs/common';
import { AssetStatus, AssetType } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AuditService } from '../audit/audit.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { AssetsService } from './assets.service.js';

describe('AssetsService', () => {
  let service: AssetsService;
  let prisma: {
    assetAssignment: {
      findUnique: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
      groupBy: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    employee: { updateMany: ReturnType<typeof vi.fn> };
    user: { findUnique: ReturnType<typeof vi.fn> };
  };
  let auditService: { log: ReturnType<typeof vi.fn> };
  let notificationsService: { notifyUser: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    prisma = {
      assetAssignment: {
        findUnique: vi.fn(),
        findMany: vi.fn().mockResolvedValue([{ assetTag: 'MAV/IT/AST/2026/0001' }]),
        count: vi.fn().mockResolvedValue(0),
        groupBy: vi.fn().mockResolvedValue([]),
        create: vi.fn(),
        update: vi.fn(),
      },
      employee: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'u-5' }) },
    };
    auditService = { log: vi.fn().mockResolvedValue({}) };
    notificationsService = { notifyUser: vi.fn().mockResolvedValue(undefined) };

    service = new AssetsService(
      prisma as unknown as PrismaService,
      auditService as unknown as AuditService,
      notificationsService as unknown as NotificationsService,
    );
  });

  it('adds an unassigned asset to inventory with AVAILABLE status', async () => {
    prisma.assetAssignment.findUnique.mockResolvedValue(null);
    prisma.assetAssignment.create.mockResolvedValue({
      id: 'ast-1',
      assetTag: 'MAV/IT/AST/2026/0001',
      assetType: AssetType.LAPTOP,
      serialNumber: 'DL-9988',
      status: AssetStatus.AVAILABLE,
    });

    const created = await service.createAsset(
      {
        assetType: AssetType.LAPTOP,
        laptopBrand: 'Dell',
        model: 'Latitude 5430',
        serialNumber: 'DL-9988',
        chargerReceived: true,
      },
      'hr-1',
      {},
    );

    expect(created.status).toBe(AssetStatus.AVAILABLE);
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'ASSET_ADDED_TO_INVENTORY' }),
    );
  });

  it('assigns an AVAILABLE inventory asset to an employee and syncs assignedAssetIds', async () => {
    prisma.assetAssignment.findUnique.mockResolvedValue({
      id: 'ast-1',
      assetTag: 'MAV/IT/AST/2026/0001',
      status: AssetStatus.AVAILABLE,
      chargerReceived: true,
      mouseReceived: false,
      keyboardReceived: false,
      simCardReceived: false,
      simCardNumber: null,
    });
    prisma.assetAssignment.update.mockResolvedValue({
      id: 'ast-1',
      assetTag: 'MAV/IT/AST/2026/0001',
      employeeCode: 'EMP-005',
      status: AssetStatus.ASSIGNED,
    });

    const assigned = await service.assignAsset(
      'ast-1',
      {
        reportDate: '2026-11-28',
        employeeName: 'Priya Menon',
        employeeCode: 'EMP-005',
        department: 'Sales',
        designation: 'Executive',
        contactNumber: '9876543210',
        collectedAt: '2026-11-28T10:00:00Z',
      },
      'hr-1',
      {},
    );

    expect(assigned.status).toBe(AssetStatus.ASSIGNED);
    expect(prisma.employee.updateMany).toHaveBeenCalled();
    expect(auditService.log).toHaveBeenCalledWith(
      expect.objectContaining({ actionType: 'ASSET_ASSIGNED' }),
    );
    expect(notificationsService.notifyUser).toHaveBeenCalledWith('u-5', expect.any(Object));
  });

  it('rejects assigning an already ASSIGNED asset', async () => {
    prisma.assetAssignment.findUnique.mockResolvedValue({
      id: 'ast-1',
      assetTag: 'MAV/IT/AST/2026/0001',
      employeeName: 'Priya Menon',
      status: AssetStatus.ASSIGNED,
    });

    await expect(
      service.assignAsset(
        'ast-1',
        {
          reportDate: '2026-11-28',
          employeeName: 'Other',
          employeeCode: 'EMP-006',
          department: 'Sales',
          designation: 'Executive',
          contactNumber: '9876543210',
          collectedAt: '2026-11-28T10:00:00Z',
        },
        'hr-1',
        {},
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects duplicate laptop serial number with ConflictException', async () => {
    prisma.assetAssignment.findUnique.mockResolvedValue({ id: 'existing' });

    await expect(
      service.createAsset(
        {
          laptopBrand: 'Dell',
          model: 'Latitude 5430',
          serialNumber: 'DUP-123',
        },
        'hr-1',
        {},
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('pages the inventory and counts every status matching the search, not just the page', async () => {
    prisma.assetAssignment.findMany.mockResolvedValueOnce([{ id: 'a-11' }]);
    prisma.assetAssignment.count.mockResolvedValueOnce(14);
    prisma.assetAssignment.groupBy.mockResolvedValueOnce([
      { status: 'AVAILABLE', _count: { _all: 5 } },
      { status: 'ASSIGNED', _count: { _all: 14 } },
      { status: 'DAMAGED', _count: { _all: 2 } },
      { status: 'LOST', _count: { _all: 1 } },
    ]);

    const res = await service.listAssets('dell', 'ASSIGNED' as never, 2, 10);

    const args = prisma.assetAssignment.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ skip: 10, take: 10, where: { status: 'ASSIGNED' } });
    // The counts ignore the status filter but keep the search.
    const groupWhere = prisma.assetAssignment.groupBy.mock.calls[0][0].where;
    expect(groupWhere.status).toBeUndefined();
    expect(groupWhere.OR).toBeDefined();
    expect(res).toMatchObject({
      total: 14,
      page: 2,
      summary: { total: 22, available: 5, assigned: 14, flagged: 3 },
    });
  });
});
