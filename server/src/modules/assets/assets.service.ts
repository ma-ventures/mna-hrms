import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AssetStatus, AssetType, Prisma, Role } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { currentTeamMemberWhere } from '../../shared/utils/team-member.where.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AssignAssetDto } from './dto/assign-asset.dto.js';
import type { CreateAssetDto } from './dto/create-asset.dto.js';
import type { UpdateAssetDto } from './dto/update-asset.dto.js';

@Injectable()
export class AssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async listAssets(search?: string, status?: AssetStatus, page?: number, limit?: number) {
    const trimmed = search?.trim();
    const searchWhere: Prisma.AssetAssignmentWhereInput = {
      ...(trimmed
        ? {
            OR: [
              { employeeName: { contains: trimmed } },
              { employeeCode: { contains: trimmed } },
              { laptopBrand: { contains: trimmed } },
              { model: { contains: trimmed } },
              { serialNumber: { contains: trimmed } },
              { assetTag: { contains: trimmed } },
            ],
          }
        : {}),
    };
    const where: Prisma.AssetAssignmentWhereInput = { ...searchWhere, ...(status ? { status } : {}) };

    if (page !== undefined || limit !== undefined) {
      const safePage = Math.max(1, page ?? 1);
      const safeLimit = Math.min(100, Math.max(1, limit ?? 25));
      const [data, total, byStatus] = await Promise.all([
        this.prisma.assetAssignment.findMany({
          where,
          // id breaks ties so no asset shows on two pages or none.
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (safePage - 1) * safeLimit,
          take: safeLimit,
        }),
        this.prisma.assetAssignment.count({ where }),
        // The number cards count every asset matching the search, whatever status is picked.
        this.prisma.assetAssignment.groupBy({
          by: ['status'],
          where: searchWhere,
          _count: { _all: true },
        }),
      ]);
      const countOf = (...statuses: AssetStatus[]) =>
        byStatus
          .filter((row) => statuses.includes(row.status))
          .reduce((sum, row) => sum + row._count._all, 0);
      return {
        data,
        total,
        page: safePage,
        limit: safeLimit,
        totalPages: Math.max(1, Math.ceil(total / safeLimit)),
        summary: {
          total: byStatus.reduce((sum, row) => sum + row._count._all, 0),
          available: countOf(AssetStatus.AVAILABLE),
          assigned: countOf(AssetStatus.ASSIGNED),
          flagged: countOf(AssetStatus.RETURNED, AssetStatus.DAMAGED, AssetStatus.LOST),
        },
      };
    }

    return this.prisma.assetAssignment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
  }

  async getMyAssets(userId: string, employeeCode: string) {
    return this.prisma.assetAssignment.findMany({
      where: {
        OR: [{ userId }, { employeeCode }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getTeamAssets(userId: string) {
    const actor = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { teamId: true },
    });
    if (!actor?.teamId) return [];

    const members = await this.prisma.user.findMany({
      where: { ...currentTeamMemberWhere(actor.teamId), id: { not: userId } },
      select: { id: true, employeeId: true },
    });
    if (members.length === 0) return [];

    const memberIds = members.map((m) => m.id);
    const memberCodes = members.map((m) => m.employeeId).filter(Boolean);

    return this.prisma.assetAssignment.findMany({
      where: {
        status: AssetStatus.ASSIGNED,
        OR: [{ userId: { in: memberIds } }, { employeeCode: { in: memberCodes } }],
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOne(id: string) {
    const asset = await this.prisma.assetAssignment.findUnique({ where: { id } });
    if (!asset) {
      throw new NotFoundException('Asset record not found');
    }
    return asset;
  }

  private async resolveUserId(userId?: string, employeeCode?: string): Promise<string | null> {
    if (userId?.trim()) {
      const target = await this.prisma.user.findUnique({
        where: { id: userId.trim() },
        select: { id: true, role: true },
      });
      if (target?.role === Role.SUPER_ADMIN) {
        throw new BadRequestException('Assets cannot be assigned to SuperAdmin.');
      }
      return userId.trim();
    }
    if (!employeeCode?.trim()) return null;
    const matched = await this.prisma.user.findUnique({
      where: { employeeId: employeeCode.trim() },
      select: { id: true, role: true },
    });
    if (matched?.role === Role.SUPER_ADMIN) {
      throw new BadRequestException('Assets cannot be assigned to SuperAdmin.');
    }
    return matched?.id ?? null;
  }

  /** Registers an asset into inventory (AVAILABLE) or immediately assigns it if employee details are provided. */
  async createAsset(dto: CreateAssetDto, actorUserId: string, meta: RequestMeta) {
    const serial = dto.serialNumber.trim();
    const existingSerial = await this.prisma.assetAssignment.findUnique({
      where: { serialNumber: serial },
      select: { id: true },
    });

    if (existingSerial) {
      throw new ConflictException(`Serial number "${serial}" is already registered.`);
    }

    const isImmediateAssign = Boolean(dto.employeeCode?.trim() && dto.employeeName?.trim());
    const linkedUserId = isImmediateAssign
      ? await this.resolveUserId(dto.userId, dto.employeeCode)
      : null;

    const count = await this.prisma.assetAssignment.count();
    const year = new Date().getUTCFullYear();
    const assetTag = `MAV/IT/AST/${year}/${String(count + 1).padStart(4, '0')}`;

    const created = await this.prisma.assetAssignment.create({
      data: {
        assetTag,
        assetType: dto.assetType ?? AssetType.LAPTOP,
        laptopBrand: dto.laptopBrand.trim(),
        model: dto.model.trim(),
        serialNumber: serial,
        chargerReceived: dto.chargerReceived ?? true,
        mouseReceived: dto.mouseReceived ?? false,
        keyboardReceived: dto.keyboardReceived ?? false,
        simCardReceived: dto.simCardReceived ?? false,
        simCardNumber: dto.simCardNumber?.trim() || null,
        status: isImmediateAssign ? AssetStatus.ASSIGNED : AssetStatus.AVAILABLE,
        userId: linkedUserId,
        reportDate: isImmediateAssign ? new Date(dto.reportDate ?? Date.now()) : null,
        employeeName: isImmediateAssign ? dto.employeeName!.trim() : null,
        employeeCode: isImmediateAssign ? dto.employeeCode!.trim() : null,
        department: isImmediateAssign ? dto.department?.trim() || 'General' : null,
        designation: isImmediateAssign ? dto.designation?.trim() || 'Employee' : null,
        contactNumber: isImmediateAssign ? dto.contactNumber?.trim() || '' : null,
        collectedAt: isImmediateAssign ? new Date(dto.collectedAt ?? Date.now()) : null,
        employeeSignature: isImmediateAssign ? dto.employeeSignature?.trim() || null : null,
        employeeSignedDate:
          isImmediateAssign && dto.employeeSignedDate ? new Date(dto.employeeSignedDate) : null,
        authorizedRepresentative: isImmediateAssign
          ? dto.authorizedRepresentative?.trim() || null
          : null,
        authorizedSignedDate:
          isImmediateAssign && dto.authorizedSignedDate
            ? new Date(dto.authorizedSignedDate)
            : null,
        createdById: actorUserId,
      },
    });

    if (linkedUserId) {
      await this.syncEmployeeAssignedAssets(linkedUserId);
    }

    await this.auditService.log({
      actorUserId,
      targetUserId: linkedUserId ?? undefined,
      actionType: isImmediateAssign ? 'ASSET_ASSIGNED' : 'ASSET_ADDED_TO_INVENTORY',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        assetId: created.id,
        assetTag: created.assetTag,
        serialNumber: created.serialNumber,
        status: created.status,
      },
    });

    if (linkedUserId) {
      await this.notificationsService.notifyUser(linkedUserId, {
        title: `Company Asset Assigned (${created.assetTag})`,
        message: `${created.laptopBrand} ${created.model} (SN: ${created.serialNumber}) has been assigned to you.`,
        type: 'ASSET_ASSIGNED',
        link: '/assets',
      });
    }

    return created;
  }

  /** Assigns an AVAILABLE or RETURNED inventory asset to an employee and records the Collection Report. */
  async assignAsset(id: string, dto: AssignAssetDto, actorUserId: string, meta: RequestMeta) {
    const existing = await this.getOne(id);
    if (existing.status === AssetStatus.ASSIGNED) {
      throw new BadRequestException(
        `Asset ${existing.assetTag} is already assigned to ${existing.employeeName}.`,
      );
    }
    if (existing.status === AssetStatus.LOST) {
      throw new BadRequestException(`Cannot assign a LOST asset (${existing.assetTag}).`);
    }

    const linkedUserId = await this.resolveUserId(dto.userId, dto.employeeCode);

    const updated = await this.prisma.assetAssignment.update({
      where: { id },
      data: {
        status: AssetStatus.ASSIGNED,
        userId: linkedUserId,
        reportDate: new Date(dto.reportDate),
        employeeName: dto.employeeName.trim(),
        employeeCode: dto.employeeCode.trim(),
        department: dto.department.trim(),
        designation: dto.designation.trim(),
        contactNumber: dto.contactNumber.trim(),
        collectedAt: new Date(dto.collectedAt),
        chargerReceived: dto.chargerReceived ?? existing.chargerReceived,
        mouseReceived: dto.mouseReceived ?? existing.mouseReceived,
        keyboardReceived: dto.keyboardReceived ?? existing.keyboardReceived,
        simCardReceived: dto.simCardReceived ?? existing.simCardReceived,
        simCardNumber:
          dto.simCardNumber !== undefined
            ? dto.simCardNumber?.trim() || null
            : existing.simCardNumber,
        employeeSignature: dto.employeeSignature?.trim() || null,
        employeeSignedDate: dto.employeeSignedDate ? new Date(dto.employeeSignedDate) : null,
        authorizedRepresentative: dto.authorizedRepresentative?.trim() || null,
        authorizedSignedDate: dto.authorizedSignedDate
          ? new Date(dto.authorizedSignedDate)
          : null,
        returnedAt: null,
        returnNotes: null,
      },
    });

    await this.syncEmployeeAssignedAssets(linkedUserId);

    await this.auditService.log({
      actorUserId,
      targetUserId: linkedUserId ?? undefined,
      actionType: 'ASSET_ASSIGNED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        assetId: updated.id,
        assetTag: updated.assetTag,
        employeeCode: updated.employeeCode,
      },
    });

    if (linkedUserId) {
      await this.notificationsService.notifyUser(linkedUserId, {
        title: `Company Asset Assigned (${updated.assetTag})`,
        message: `${updated.laptopBrand} ${updated.model} (SN: ${updated.serialNumber}) has been assigned to you.`,
        type: 'ASSET_ASSIGNED',
        link: '/assets',
      });
    }

    return updated;
  }

  async updateAsset(id: string, dto: UpdateAssetDto, actorUserId: string, meta: RequestMeta) {
    const existing = await this.getOne(id);

    if (dto.serialNumber && dto.serialNumber.trim() !== existing.serialNumber) {
      const conflict = await this.prisma.assetAssignment.findUnique({
        where: { serialNumber: dto.serialNumber.trim() },
        select: { id: true },
      });
      if (conflict) {
        throw new ConflictException(`Serial number "${dto.serialNumber.trim()}" is already registered.`);
      }
    }

    const releasingToInventory = dto.status === AssetStatus.AVAILABLE;

    const updated = await this.prisma.assetAssignment.update({
      where: { id },
      data: {
        ...(dto.assetType !== undefined ? { assetType: dto.assetType } : {}),
        ...(dto.reportDate ? { reportDate: new Date(dto.reportDate) } : {}),
        ...(dto.employeeName !== undefined ? { employeeName: dto.employeeName?.trim() || null } : {}),
        ...(dto.employeeCode !== undefined ? { employeeCode: dto.employeeCode?.trim() || null } : {}),
        ...(dto.department !== undefined ? { department: dto.department?.trim() || null } : {}),
        ...(dto.designation !== undefined ? { designation: dto.designation?.trim() || null } : {}),
        ...(dto.contactNumber !== undefined ? { contactNumber: dto.contactNumber?.trim() || null } : {}),
        ...(dto.laptopBrand !== undefined ? { laptopBrand: dto.laptopBrand.trim() } : {}),
        ...(dto.model !== undefined ? { model: dto.model.trim() } : {}),
        ...(dto.serialNumber !== undefined ? { serialNumber: dto.serialNumber.trim() } : {}),
        ...(dto.chargerReceived !== undefined ? { chargerReceived: dto.chargerReceived } : {}),
        ...(dto.mouseReceived !== undefined ? { mouseReceived: dto.mouseReceived } : {}),
        ...(dto.keyboardReceived !== undefined ? { keyboardReceived: dto.keyboardReceived } : {}),
        ...(dto.simCardReceived !== undefined ? { simCardReceived: dto.simCardReceived } : {}),
        ...(dto.simCardNumber !== undefined
          ? { simCardNumber: dto.simCardNumber?.trim() || null }
          : {}),
        ...(dto.collectedAt ? { collectedAt: new Date(dto.collectedAt) } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(releasingToInventory
          ? {
              userId: null,
              employeeName: null,
              employeeCode: null,
              department: null,
              designation: null,
              contactNumber: null,
              reportDate: null,
              collectedAt: null,
              employeeSignature: null,
              employeeSignedDate: null,
              authorizedRepresentative: null,
              authorizedSignedDate: null,
            }
          : {}),
        ...(dto.returnedAt !== undefined
          ? { returnedAt: dto.returnedAt ? new Date(dto.returnedAt) : null }
          : dto.status === AssetStatus.RETURNED && !existing.returnedAt
            ? { returnedAt: new Date() }
            : {}),
        ...(dto.returnNotes !== undefined ? { returnNotes: dto.returnNotes?.trim() || null } : {}),
      },
    });

    if (existing.userId) {
      await this.syncEmployeeAssignedAssets(existing.userId);
    }
    if (updated.userId && updated.userId !== existing.userId) {
      await this.syncEmployeeAssignedAssets(updated.userId);
    }

    await this.auditService.log({
      actorUserId,
      targetUserId: (updated.userId ?? existing.userId) ?? undefined,
      actionType: dto.status === AssetStatus.RETURNED ? 'ASSET_RETURNED' : 'ASSET_UPDATED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        assetId: updated.id,
        status: updated.status,
        serialNumber: updated.serialNumber,
      },
    });

    return updated;
  }

  async deleteAsset(id: string, actorUserId: string, meta: RequestMeta) {
    const existing = await this.getOne(id);
    await this.prisma.assetAssignment.delete({ where: { id } });
    await this.syncEmployeeAssignedAssets(existing.userId);

    await this.auditService.log({
      actorUserId,
      targetUserId: existing.userId ?? undefined,
      actionType: 'ASSET_DELETED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        assetId: id,
        assetTag: existing.assetTag,
        serialNumber: existing.serialNumber,
      },
    });

    return { success: true };
  }

  /** Keeps employees.assignedAssetIds in sync with all ASSIGNED assets for the user. */
  private async syncEmployeeAssignedAssets(userId: string | null) {
    if (!userId) return;
    const activeAssets = await this.prisma.assetAssignment.findMany({
      where: { userId, status: AssetStatus.ASSIGNED },
      select: { assetTag: true },
      orderBy: { createdAt: 'asc' },
    });
    await this.prisma.employee.updateMany({
      where: { userId },
      data: { assignedAssetIds: activeAssets.map((a) => a.assetTag) },
    });
  }
}
