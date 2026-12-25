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
  // Read so an entry saved without targetUserId can still name the person it was about.
  newValuePayload: true,
} satisfies Prisma.SystemAuditLogSelect;

const DETAIL_SELECT = {
  ...LIST_SELECT,
  userAgent: true,
  oldValuePayload: true,
} satisfies Prisma.SystemAuditLogSelect;

type Person = Prisma.UserGetPayload<{ select: typeof PERSON_SELECT }>;

/** Who an entry is about, for display. Not linked to an account when id is null (e.g. a candidate). */
export interface AuditTarget {
  id: string | null;
  name: string;
  email: string | null;
  employeeId: string | null;
  role: Person['role'] | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The person clues an entry's payload carries (letters, offboarding, candidates). */
export function targetHints(payload: unknown) {
  const o = payload && typeof payload === 'object' && !Array.isArray(payload) ? (payload as Record<string, unknown>) : {};
  const str = (k: string) => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim() : undefined);
  const rawId = str('employeeId');
  return {
    userId: rawId && UUID.test(rawId) ? rawId : undefined,
    code: str('employeeCode') ?? (rawId && !UUID.test(rawId) ? rawId : undefined),
    email: str('recipientEmail') ?? str('email'),
    name: str('recipientName') ?? str('employeeName') ?? str('candidateName') ?? str('fullName'),
    // Recruitment entries are about a candidate: their tracking code (MAV/CAND/2026/0042), or their record id to look it up.
    candidateCode: str('candidateCode'),
    candidateId: str('candidateId'),
  };
}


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

    const people = await this.inferTargets(rows);
    return { items: rows.map((row) => this.present(row, people)), total, page, pageSize };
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
      ...this.present(row, await this.inferTargets([row])),
      userAgent: row.userAgent,
      oldValue: redactSecrets(row.oldValuePayload),
      newValue: redactSecrets(row.newValuePayload),
    };
  }

  /**
   * Looks up the accounts named in the payloads of entries saved without a target
   * (by user id, then employee code, then email), in one query.
   */
  private async inferTargets(rows: { targetUser: Person | null; newValuePayload: Prisma.JsonValue }[]) {
    const ids = new Set<string>();
    const codes = new Set<string>();
    const emails = new Set<string>();
    for (const row of rows) {
      if (row.targetUser) continue;
      const h = targetHints(row.newValuePayload);
      if (h.userId) ids.add(h.userId);
      if (h.code) codes.add(h.code);
      if (h.email) emails.add(h.email.toLowerCase());
    }
    const or: Prisma.UserWhereInput[] = [];
    if (ids.size) or.push({ id: { in: [...ids] } });
    if (codes.size) or.push({ employeeId: { in: [...codes] } });
    if (emails.size) or.push({ email: { in: [...emails] } });
    const found = or.length ? await this.prisma.user.findMany({ where: { OR: or }, select: PERSON_SELECT }) : [];
    // Recruitment entries: fetch the candidates' tracking codes and names in the same pass.
    const candidateIds = new Set<string>();
    for (const row of rows) {
      if (row.targetUser) continue;
      const h = targetHints(row.newValuePayload);
      if (h.candidateId) candidateIds.add(h.candidateId);
    }
    const candidates = candidateIds.size
      ? await this.prisma.candidate.findMany({
          where: { id: { in: [...candidateIds] } },
          select: { id: true, candidateCode: true, fullName: true },
        })
      : [];
    return {
      candidates: new Map(candidates.map((c) => [c.id, c])),
      byId: new Map(found.map((u) => [u.id, u])),
      byCode: new Map(found.map((u) => [u.employeeId.toUpperCase(), u])),
      byEmail: new Map(found.map((u) => [u.email.toLowerCase(), u])),
    };
  }

  private targetOf(
    row: { targetUser: Person | null; newValuePayload: Prisma.JsonValue },
    people: Awaited<ReturnType<AuditService['inferTargets']>>,
  ): AuditTarget | null {
    if (row.targetUser) return row.targetUser;
    const h = targetHints(row.newValuePayload);
    // A recruitment entry is about the candidate, even if they were hired later: show their candidate ID.
    const candidate = h.candidateId ? people.candidates.get(h.candidateId) : undefined;
    if (candidate || h.candidateCode) {
      const name = h.name ?? candidate?.fullName;
      if (name) {
        return { id: null, name, email: h.email ?? null, employeeId: h.candidateCode ?? candidate?.candidateCode ?? null, role: null };
      }
    }
    const user =
      (h.userId && people.byId.get(h.userId)) ||
      (h.code && people.byCode.get(h.code.toUpperCase())) ||
      (h.email && people.byEmail.get(h.email.toLowerCase())) ||
      undefined;
    if (user) return user;
    if (!h.name) return null;
    return { id: null, name: h.name, email: h.email ?? null, employeeId: h.code ?? null, role: null };
  }

  private present(
    row: Prisma.SystemAuditLogGetPayload<{ select: typeof LIST_SELECT }>,
    people: Awaited<ReturnType<AuditService['inferTargets']>>,
  ) {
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
      target: this.targetOf(row, people),
      ipAddress: row.ipAddress,
    };
  }
}
