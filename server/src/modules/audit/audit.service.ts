import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  actorKindOf,
  excludeRoutineWhere,
  isRoutineAction,
  moduleOf,
  moduleWhere,
  type AuditModule,
} from './audit-catalog.js';
import {
  AUDIT_DEFAULT_PAGE_SIZE,
  type QueryAuditLogsDto,
} from './dto/query-audit-logs.dto.js';

export interface CreateAuditLogInput {
  actorUserId: string;
  targetUserId?: string;
  actionType: string;
  ipAddress?: string;
  userAgent?: string;
  oldValuePayload?: Prisma.InputJsonValue;
  newValuePayload?: Prisma.InputJsonValue;
}

const PERSON_SELECT = {
  id: true,
  name: true,
  email: true,
  employeeId: true,
  role: true,
} satisfies Prisma.UserSelect;

const LIST_SELECT = {
  id: true,
  createdAt: true,
  actionType: true,
  ipAddress: true,
  actorUser: { select: PERSON_SELECT },
  targetUser: { select: PERSON_SELECT },
} satisfies Prisma.SystemAuditLogSelect;

const DETAIL_SELECT = {
  ...LIST_SELECT,
  userAgent: true,
  oldValuePayload: true,
  newValuePayload: true,
} satisfies Prisma.SystemAuditLogSelect;

type AuditListRow = Prisma.SystemAuditLogGetPayload<{ select: typeof LIST_SELECT }>;

const SECRET_KEY = /password|passcode|otp|token|secret|hash/i;
const REDACTED = '[hidden]';

/** Removes credentials from a stored payload before it leaves the server. */
export function redactSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, inner]) => [
        key,
        SECRET_KEY.test(key) ? REDACTED : redactSecrets(inner),
      ]),
    );
  }
  return value;
}

export function buildAuditWhere(query: QueryAuditLogsDto): Prisma.SystemAuditLogWhereInput {
  const and: Prisma.SystemAuditLogWhereInput[] = [];

  if (query.module) and.push(moduleWhere(query.module));
  if (query.action) and.push({ actionType: query.action });
  // A module's own section shows everything in it; only "All" hides routine noise.
  if (!query.module && !query.action && !query.includeRoutine) and.push(excludeRoutineWhere());

  if (query.from || query.to) {
    and.push({
      createdAt: {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      },
    });
  }

  const search = query.search?.trim();
  if (search) {
    const person: Prisma.UserWhereInput = {
      OR: [
        { name: { contains: search } },
        { email: { contains: search } },
        { employeeId: { contains: search } },
      ],
    };
    and.push({ OR: [{ actorUser: person }, { targetUser: person }] });
  }

  return and.length ? { AND: and } : {};
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Tier 2 strictly append-only security & impersonation audit log.
   */
  async log(input: CreateAuditLogInput) {
    return this.prisma.systemAuditLog.create({
      data: {
        actorUserId: input.actorUserId,
        targetUserId: input.targetUserId,
        actionType: input.actionType,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        oldValuePayload: input.oldValuePayload,
        newValuePayload: input.newValuePayload,
      },
    });
  }

  /**
   * Many entries at once (e.g. punches from a biometric upload). `at` stamps an
   * entry with when it happened, when that's earlier than now.
   */
  async logMany(inputs: (CreateAuditLogInput & { at?: Date })[]) {
    if (!inputs.length) return { count: 0 };
    return this.prisma.systemAuditLog.createMany({
      data: inputs.map((input) => ({
        actorUserId: input.actorUserId,
        targetUserId: input.targetUserId,
        actionType: input.actionType,
        ipAddress: input.ipAddress,
        userAgent: input.userAgent,
        oldValuePayload: input.oldValuePayload,
        newValuePayload: input.newValuePayload,
        ...(input.at ? { createdAt: input.at } : {}),
      })),
    });
  }

  async findLogs(query: QueryAuditLogsDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? AUDIT_DEFAULT_PAGE_SIZE;
    const where = buildAuditWhere(query);

    const [rows, total] = await Promise.all([
      this.prisma.systemAuditLog.findMany({
        where,
        select: LIST_SELECT,
        // id breaks ties so rows written in the same millisecond keep a stable order across pages.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.systemAuditLog.count({ where }),
    ]);

    return { items: rows.map((row) => this.present(row)), total, page, pageSize };
  }

  /** The distinct actions recorded, optionally in one module (for the action filter). */
  async listActions(module?: AuditModule) {
    const rows = await this.prisma.systemAuditLog.findMany({
      where: module ? moduleWhere(module) : {},
      distinct: ['actionType'],
      select: { actionType: true },
      orderBy: { actionType: 'asc' },
    });
    return rows.map((r) => r.actionType);
  }

  async findLogById(id: string) {
    const row = await this.prisma.systemAuditLog.findUnique({
      where: { id },
      select: DETAIL_SELECT,
    });
    if (!row) {
      throw new NotFoundException('Audit log entry not found');
    }

    return {
      ...this.present(row),
      userAgent: row.userAgent,
      oldValue: redactSecrets(row.oldValuePayload),
      newValue: redactSecrets(row.newValuePayload),
    };
  }

  private present(row: AuditListRow) {
    const actorKind = actorKindOf(row.actionType);
    return {
      id: row.id,
      createdAt: row.createdAt,
      actionType: row.actionType,
      module: moduleOf(row.actionType),
      isRoutine: isRoutineAction(row.actionType),
      actorKind,
      // Scheduled jobs and public pages are stored under a stand-in account; do not present it as the actor.
      actor: actorKind === 'USER' ? row.actorUser : null,
      target: row.targetUser,
      ipAddress: row.ipAddress,
    };
  }
}
