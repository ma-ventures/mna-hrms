import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { APP_TIMEZONE } from '../../core/config/app.config.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OPEN_EXIT_WHERE } from '../../shared/utils/open-exit.where.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { WhatsAppService } from '../notifications/whatsapp.service.js';
import { MailService } from '../../shared/mail/mail.service.js';
import {
  CandidateRecruitmentStatus,
  InterviewRoundType,
  InterviewStatus,
  RoundEvaluationResult,
  RecruitmentDepartment,
  Role,
  type Prisma,
} from '@prisma/client';
import { CreateCandidateDto } from './dto/create-candidate.dto.js';
import { EvaluateRoundDto } from './dto/evaluate-round.dto.js';
import { UpdateCandidateStatusDto } from './dto/update-candidate-status.dto.js';
import { CandidateFilterDto } from './dto/candidate-filter.dto.js';
import { VerifyCandidateDto } from './dto/verify-candidate.dto.js';
import { ScheduleInterviewDto } from './dto/schedule-interview.dto.js';
import { UpdateInterviewDto } from './dto/update-interview.dto.js';
import { DB_TEXT_MAX } from '../../shared/validators/db-text.validator.js';

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

// Interviews run during office hours only: 9:00 am to 7:00 pm, India time.
const IST_OFFSET_MIN = 330;
/** A selected or rejected candidate's interviews never move again. */
const DECIDED_STATUSES: CandidateRecruitmentStatus[] = [
  CandidateRecruitmentStatus.SELECTED,
  CandidateRecruitmentStatus.REJECTED_HR,
  CandidateRecruitmentStatus.REJECTED_MR,
];
const OFFICE_OPEN_MIN = 9 * 60;
const OFFICE_CLOSE_MIN = 19 * 60;
/** Last start time used when a slot has to be pulled back inside office hours. */
const LAST_SLOT_MIN = 18 * 60 + 30;

function istMinutesOfDay(d: Date): number {
  return (d.getUTCHours() * 60 + d.getUTCMinutes() + IST_OFFSET_MIN) % 1440;
}

export function isWithinOfficeHours(d: Date): boolean {
  const m = istMinutesOfDay(d);
  return m >= OFFICE_OPEN_MIN && m < OFFICE_CLOSE_MIN;
}

/** Same India-time day, moved to 9:00 am if earlier or 6:30 pm if after closing. */
export function clampToOfficeHours(d: Date): Date {
  const m = istMinutesOfDay(d);
  if (m >= OFFICE_OPEN_MIN && m < OFFICE_CLOSE_MIN) return d;
  const target = m < OFFICE_OPEN_MIN ? OFFICE_OPEN_MIN : LAST_SLOT_MIN;
  return new Date(d.getTime() + (target - m) * 60_000 - d.getUTCSeconds() * 1000 - d.getUTCMilliseconds());
}

/** Sunday in India time. The office is closed, so no interviews are booked. */
export function isIstSunday(d: Date): boolean {
  return new Date(d.getTime() + IST_OFFSET_MIN * 60_000).getUTCDay() === 0;
}

const SUNDAY_ERROR = 'Sunday is a holiday. Pick another day for the interview.';

function assertOfficeHours(d: Date) {
  if (isIstSunday(d)) {
    throw new BadRequestException(SUNDAY_ERROR);
  }
  if (!isWithinOfficeHours(d)) {
    throw new BadRequestException('Pick a time between 9:00 am and 7:00 pm.');
  }
}

/**
 * A walk-in who never got past Walk-In Registered and whose interview was
 * cancelled isn't coming, so they drop off the board and its counts.
 */
const NOT_CANCELLED_WALKIN = {
  NOT: {
    status: CandidateRecruitmentStatus.REGISTERED,
    interviews: { some: {}, every: { status: InterviewStatus.CANCELLED } },
  },
};

/** True when both dates fall on the same calendar day in India time. */
function sameIstDay(a: Date, b: Date): boolean {
  const day = (d: Date) => new Date(d.getTime() + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
  return day(a) === day(b);
}

@Injectable()
export class RecruitmentService {
  private readonly logger = new Logger(RecruitmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    private readonly mailService: MailService,
    private readonly whatsAppService: WhatsAppService,
  ) {}

  async getHrCoordinators() {
    const coordinators = await this.prisma.user.findMany({
      where: {
        role: Role.HR_COORDINATOR,
        isArchived: false,
        employmentStatus: { in: ['ACTIVE', 'ON_NOTICE'] },
      },
      select: {
        id: true,
        name: true,
        email: true,
        employeeId: true,
        employee: { select: { jobTitle: true } },
      },
      orderBy: { name: 'asc' },
    });

    return coordinators.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      employeeId: u.employeeId,
      jobTitle: u.employee?.jobTitle || 'HR Coordinator',
    }));
  }

  async getTeamLeaders() {
    const teamLeaders = await this.prisma.user.findMany({
      where: {
        role: 'TEAM_LEADER',
        isArchived: false,
        employmentStatus: { in: ['ACTIVE', 'ON_NOTICE'] },
        offboardingRequests: { none: OPEN_EXIT_WHERE },
      },
      select: {
        id: true,
        name: true,
        email: true,
        employeeId: true,
        employee: {
          select: {
            jobTitle: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    return teamLeaders.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      employeeId: u.employeeId,
      jobTitle: u.employee?.jobTitle || 'Team Leader',
    }));
  }

  async getRecruitmentStats(
    visitDate?: string,
    actor?: { id: string; name?: string; role?: string },
    teamLeaderId?: string,
    teamLeaderName?: string,
  ) {
    const where: any = { AND: [NOT_CANCELLED_WALKIN] };
    if (visitDate) {
      const start = new Date(visitDate);
      start.setHours(0, 0, 0, 0);
      const end = new Date(visitDate);
      end.setHours(23, 59, 59, 999);
      where.visitDate = { gte: start, lte: end };
    }

    const tlId = (actor?.role === 'TEAM_LEADER' ? actor.id : null) || teamLeaderId;
    const tlName = (actor?.role === 'TEAM_LEADER' ? actor.name : null) || teamLeaderName;

    if (tlId || tlName) {
      const tlOr: any[] = [];
      if (tlId) tlOr.push({ teamLeaderId: tlId });
      if (tlName) {
        tlOr.push({ teamLeaderName: { contains: tlName } });
        tlOr.push({ tags: { array_contains: `TL:${tlName}` } });
        tlOr.push({ tags: { array_contains: `TL: ${tlName}` } });
      }
      where.AND = where.AND || [];
      where.AND.push({ OR: tlOr });
    }

    const [
      totalWalkIns,
      digitalCount,
      salesCount,
      registeredCount,
      hrRoundCount,
      mrRoundCount,
      selectedCount,
      rejectedAtHrCount,
      rejectedAtMrCount,
    ] = await Promise.all([
      this.prisma.candidate.count({ where }),
      this.prisma.candidate.count({ where: { ...where, department: RecruitmentDepartment.DIGITAL } }),
      this.prisma.candidate.count({ where: { ...where, department: RecruitmentDepartment.SALES } }),
      this.prisma.candidate.count({
        where: { ...where, status: CandidateRecruitmentStatus.REGISTERED },
      }),
      this.prisma.candidate.count({
        where: { ...where, status: CandidateRecruitmentStatus.HR_ROUND },
      }),
      this.prisma.candidate.count({
        where: { ...where, status: CandidateRecruitmentStatus.MR_ROUND },
      }),
      this.prisma.candidate.count({
        where: { ...where, status: CandidateRecruitmentStatus.SELECTED },
      }),
      this.prisma.candidate.count({
        where: { ...where, status: CandidateRecruitmentStatus.REJECTED_HR },
      }),
      this.prisma.candidate.count({
        where: { ...where, status: CandidateRecruitmentStatus.REJECTED_MR },
      }),
    ]);

    const totalRejected = rejectedAtHrCount + rejectedAtMrCount;
    const selectionRate =
      totalWalkIns > 0 ? Number(((selectedCount / totalWalkIns) * 100).toFixed(1)) : 0;

    return {
      totalWalkIns,
      departments: {
        digital: digitalCount,
        sales: salesCount,
      },
      stages: {
        registered: registeredCount,
        inHrRound: hrRoundCount,
        inMrRound: mrRoundCount,
        selected: selectedCount,
      },
      rejections: {
        rejectedAtHr: rejectedAtHrCount,
        rejectedAtMr: rejectedAtMrCount,
        totalRejected,
      },
      selectionRate,
      dateFiltered: visitDate ?? 'All-Time',
    };
  }

  async getCandidates(
    filter?: CandidateFilterDto,
    actor?: { id: string; name?: string; role?: string },
  ) {
    const where: any = filter?.hideCancelled ? { AND: [NOT_CANCELLED_WALKIN] } : {};
    if (filter?.department) {
      where.department = filter.department;
    }
    if (filter?.status) {
      where.status = filter.status;
    }
    if (filter?.visitDate) {
      const start = new Date(filter.visitDate);
      start.setHours(0, 0, 0, 0);
      const end = new Date(filter.visitDate);
      end.setHours(23, 59, 59, 999);
      where.visitDate = { gte: start, lte: end };
    }

    const tlId = (actor?.role === 'TEAM_LEADER' ? actor.id : null) || filter?.teamLeaderId;
    const tlName = (actor?.role === 'TEAM_LEADER' ? actor.name : null) || filter?.teamLeaderName;

    if (tlId || tlName) {
      const tlOr: any[] = [];
      if (tlId) tlOr.push({ teamLeaderId: tlId });
      if (tlName) {
        tlOr.push({ teamLeaderName: { contains: tlName } });
        tlOr.push({ tags: { array_contains: `TL:${tlName}` } });
        tlOr.push({ tags: { array_contains: `TL: ${tlName}` } });
      }
      where.AND = where.AND || [];
      where.AND.push({ OR: tlOr });
    }

    if (filter?.search) {
      const searchOr = [
        { fullName: { contains: filter.search } },
        { candidateCode: { contains: filter.search } },
        { email: { contains: filter.search } },
        { appliedRole: { contains: filter.search } },
        { phone: { contains: filter.search } },
        { teamLeaderName: { contains: filter.search } },
      ];
      where.AND = where.AND || [];
      where.AND.push({ OR: searchOr });
    }

    if (filter?.page !== undefined || filter?.limit !== undefined) {
      const page = Math.max(1, filter.page ?? 1);
      const limit = Math.min(100, Math.max(1, filter.limit ?? 25));
      const [rawList, total] = await Promise.all([
        this.prisma.candidate.findMany({
          where,
          include: {
            evaluations: {
              orderBy: { evaluatedAt: 'desc' },
            },
            interviews: {
              orderBy: { scheduledAt: 'desc' },
              select: { id: true, round: true, status: true, notes: true, arrivedAt: true, scheduledAt: true },
            },
          },
          // id breaks ties so no candidate shows on two pages or none.
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        this.prisma.candidate.count({ where }),
      ]);
      const data =
        actor?.role === 'TEAM_LEADER'
          ? rawList.map(({ confidentialNotes: _hidden, ...rest }) => rest)
          : rawList;
      return {
        data,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    }

    const list = await this.prisma.candidate.findMany({
      where,
      include: {
        evaluations: {
          orderBy: { evaluatedAt: 'desc' },
        },
        interviews: {
          orderBy: { scheduledAt: 'desc' },
          select: { id: true, round: true, status: true, notes: true, arrivedAt: true, scheduledAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (actor?.role === 'TEAM_LEADER') {
      return list.map(({ confidentialNotes: _hidden, ...rest }) => rest);
    }
    return list;
  }

  async getCandidateById(id: string, actor?: { id?: string; role?: string; name?: string }) {
    const candidate = await this.prisma.candidate.findUnique({
      where: { id },
      include: {
        evaluations: {
          orderBy: { evaluatedAt: 'desc' },
        },
      },
    });
    if (!candidate) {
      throw new NotFoundException(`Candidate with ID ${id} not found.`);
    }
    if (actor?.role === 'TEAM_LEADER') {
      // A Team Lead only reaches candidates allotted to them, the same rule as their list.
      const allotted = actor.id
        ? await this.prisma.candidate.count({
            where: { id, ...this.allottedToTeamLead({ id: actor.id, name: actor.name }) },
          })
        : 0;
      if (!allotted) {
        throw new NotFoundException(`Candidate with ID ${id} not found.`);
      }
      const { confidentialNotes: _hidden, ...rest } = candidate;
      return rest;
    }
    return candidate;
  }

  async createCandidate(
    dto: CreateCandidateDto,
    actorUserId?: string,
    meta?: RequestMeta,
    source: 'HR_PORTAL' | 'QR_WALKIN' = 'HR_PORTAL',
    createWalkInSlot = true,
  ) {
    const normalizedEmail = dto.email.trim().toLowerCase();
    const trimmedPhone = dto.phone.trim();
    const phoneDigits = trimmedPhone.replace(/\D/g, '');
    const last10Digits = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;

    // 1. Ensure email & mobile number are unique across Candidates
    const existingCandidates = await this.prisma.candidate.findMany({
      where: {
        OR: [
          { email: { equals: normalizedEmail } },
          { phone: trimmedPhone },
          ...(last10Digits.length === 10 ? [{ phone: { endsWith: last10Digits } }] : []),
        ],
      },
      select: { id: true, email: true, phone: true, status: true },
    });

    // A booked candidate filling the walk-in QR form on arrival (on their day
    // or early) is not a duplicate: mark them arrived today and return their
    // existing record, instead of refusing them as "already registered".
    // Matched by mobile number, and only while still Walk-In Registered.
    if (source === 'QR_WALKIN') {
      const booked = existingCandidates.find((c) => {
        const d = c.phone.replace(/\D/g, '');
        return (
          c.status === CandidateRecruitmentStatus.REGISTERED &&
          last10Digits.length === 10 &&
          (d.length >= 10 ? d.slice(-10) : d) === last10Digits
        );
      });
      if (booked && (await this.arriveTodayIfBooked(booked.id, { includeToday: true, actorUserId, meta }))) {
        return this.prisma.candidate.findUniqueOrThrow({
          where: { id: booked.id },
          include: { evaluations: true },
        });
      }
    }

    for (const c of existingCandidates) {
      if (c.email.toLowerCase() === normalizedEmail) {
        throw new ConflictException('A candidate with this email address is already registered.');
      }
      const cDigits = c.phone.replace(/\D/g, '');
      const cLast10 = cDigits.length >= 10 ? cDigits.slice(-10) : cDigits;
      if (c.phone === trimmedPhone || (last10Digits && cLast10 === last10Digits)) {
        throw new ConflictException('A candidate with this mobile number is already registered.');
      }
    }

    // 2. Ensure email & mobile number do not collide with existing Employees/Users
    const existingUsers = await this.prisma.user.findMany({
      where: {
        isArchived: false,
        OR: [
          { email: { equals: normalizedEmail } },
          { phone: trimmedPhone },
          ...(last10Digits.length === 10 ? [{ phone: { endsWith: last10Digits } }] : []),
        ],
      },
      select: { email: true, phone: true },
    });

    for (const u of existingUsers) {
      if (u.email.toLowerCase() === normalizedEmail) {
        throw new ConflictException('This email address is already registered with an employee.');
      }
      if (u.phone) {
        const uDigits = u.phone.replace(/\D/g, '');
        const uLast10 = uDigits.length >= 10 ? uDigits.slice(-10) : uDigits;
        if (u.phone === trimmedPhone || (last10Digits && uLast10 === last10Digits)) {
          throw new ConflictException('This mobile number is already registered with an employee.');
        }
      }
    }

    const visitDate = dto.visitDate ? new Date(dto.visitDate) : new Date();
    // Someone standing at the desk on a Sunday is still registered; booking a
    // later Sunday visit is not, because no interviews happen that day.
    if (isIstSunday(visitDate) && !sameIstDay(visitDate, new Date())) {
      throw new BadRequestException(SUNDAY_ERROR);
    }

    let finalTeamLeaderId = dto.teamLeaderId;
    let finalTeamLeaderName = dto.teamLeaderName;

    // Check tags if teamLeaderName was not directly passed
    if (!finalTeamLeaderName && dto.tags && Array.isArray(dto.tags)) {
      const tagTl = dto.tags.find((t) => t.startsWith('TL:'))?.replace('TL:', '').trim();
      if (tagTl) finalTeamLeaderName = tagTl;
    }

    if (finalTeamLeaderId && !finalTeamLeaderName) {
      const tl = await this.prisma.user.findUnique({
        where: { id: finalTeamLeaderId },
        select: { name: true },
      });
      if (tl) finalTeamLeaderName = tl.name;
    } else if (!finalTeamLeaderId && finalTeamLeaderName) {
      const tl = await this.prisma.user.findFirst({
        where: { name: { contains: finalTeamLeaderName.trim() }, role: 'TEAM_LEADER' },
        select: { id: true, name: true },
      });
      if (tl) {
        finalTeamLeaderId = tl.id;
        finalTeamLeaderName = tl.name;
      }
    }

    const candidateCode = await this.nextCandidateCode(visitDate.getFullYear());

    const created = await this.prisma.candidate.create({
      data: {
        candidateCode,
        fullName: dto.fullName.trim(),
        email: normalizedEmail,
        phone: trimmedPhone,
        department: dto.department,
        appliedRole:
          dto.appliedRole?.trim() ||
          (dto.department === RecruitmentDepartment.DIGITAL
            ? 'Digital Marketing'
            : 'Sales Executive'),
        visitDate,
        experienceYears: dto.experienceYears ?? 0,
        currentCompany: dto.currentCompany,
        expectedSalary: dto.expectedSalary,
        tags: dto.tags ?? [],
        teamLeaderId: finalTeamLeaderId,
        teamLeaderName: finalTeamLeaderName,
        registrationSource: source,
        status: CandidateRecruitmentStatus.REGISTERED,
      },
      include: {
        evaluations: true,
      },
    });

    // Separated System Audit Log
    const actor = actorUserId || (await this.resolveFallbackActorId());
    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        actionType: source === 'QR_WALKIN' ? 'CANDIDATE_WALKIN_REGISTERED' : 'CANDIDATE_REGISTERED',
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        newValuePayload: {
          candidateId: created.id,
          fullName: created.fullName,
          department: created.department,
          appliedRole: created.appliedRole,
          email: created.email,
          phone: created.phone,
          visitDate: created.visitDate,
          experienceYears: created.experienceYears,
          expectedSalary: created.expectedSalary,
          teamLeaderId: created.teamLeaderId,
          teamLeaderName: created.teamLeaderName,
          registrationSource: source,
        },
      });
    }

    // Every walk-in (whether registered by HR at the desk or self-registered via
    // the QR form) is physically present, so surface them on the interview
    // calendar as a slot HR can pick up and mark arrived. Use the visit date
    // they were registered for so they land on the right day. Skipped when the
    // caller (scheduleInterview) is about to create its own interview slot.
    if (createWalkInSlot) {
      // The desk form sends just a date (midnight). Registered for today → use
      // the time they registered; for a later day → start of office hours.
      const now = new Date();
      const slotAt = clampToOfficeHours(sameIstDay(visitDate, now) ? now : visitDate);
      await this.prisma.interview.create({
        data: {
          candidateId: created.id,
          scheduledAt: slotAt,
          round: InterviewRoundType.HR_ROUND,
          status: InterviewStatus.SCHEDULED,
          mode: 'WALK_IN',
          notes:
            source === 'QR_WALKIN'
              ? 'Self-registered via walk-in QR form.'
              : 'Registered at reception as an office walk-in.',
        },
      });
    }

    if (source === 'QR_WALKIN') {
      await this.notificationsService.notifyRoles(
        [Role.HR_ADMIN, Role.HR_COORDINATOR, Role.SUPER_ADMIN],
        {
          title: 'New Walk-In Candidate Registered',
          message: `${created.fullName} scanned the Walk-In QR form for ${created.appliedRole} (${created.department}). Ready for HR verification & Team Lead assignment.`,
          type: 'RECRUITMENT_WALKIN',
          link: '/recruitment?tab=candidates',
        },
      );
      if (process.env.HR_WHATSAPP_PHONE) {
        const checkInTime = new Date(created.createdAt ?? Date.now()).toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
          dateStyle: 'medium',
          timeStyle: 'short',
        });
        const hrmsBaseUrl = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
        const message = [
          `*New Walk-In Candidate Arrived*`,
          ``,
          `*Name:* ${created.fullName}`,
          `*Phone:* ${created.phone}`,
          ...(created.email ? [`*Email:* ${created.email}`] : []),
          `*Department:* ${created.department}`,
          `*Applied Role:* ${created.appliedRole}`,
          `*Check-In Time:* ${checkInTime}`,
          ``,
          `*View in HRMS:* ${hrmsBaseUrl}/recruitment`,
          ``,
          `_~ Mark Anthony Ventures HRMS_`,
        ].join('\n');

        const recipients = process.env.HR_WHATSAPP_PHONE.split(',')
          .map((n) => n.trim())
          .filter(Boolean);
        for (const phone of recipients) {
          void this.whatsAppService.sendTemplate(
            phone,
            'walkincandidate',
            [
              created.fullName,
              created.phone,
              created.department,
              created.appliedRole,
              checkInTime,
            ],
            'en',
          );
        }
      }
    }

    return created;
  }

  async verifyAndForwardCandidate(
    candidateId: string,
    dto: VerifyCandidateDto,
    actor: { id: string; name?: string },
    meta?: RequestMeta,
  ) {
    const existing = await this.prisma.candidate.findUnique({
      where: { id: candidateId },
    });
    if (!existing) {
      throw new NotFoundException(`Candidate with ID ${candidateId} not found.`);
    }

    let finalTeamLeaderId = dto.teamLeaderId !== undefined ? dto.teamLeaderId || null : existing.teamLeaderId;
    let finalTeamLeaderName =
      dto.teamLeaderName !== undefined ? dto.teamLeaderName || null : existing.teamLeaderName;

    if (finalTeamLeaderId) {
      const tl = await this.prisma.user.findUnique({
        where: { id: finalTeamLeaderId },
        select: { name: true },
      });
      if (tl) finalTeamLeaderName = tl.name;
    }

    // Everything except the confidential notes is required to verify a walk-in.
    const finalAppliedRole = dto.appliedRole?.trim() || existing.appliedRole?.trim();
    const finalExpectedSalary =
      dto.expectedSalary !== undefined ? dto.expectedSalary.trim() : existing.expectedSalary?.trim();
    const missing = [
      !(dto.department ?? existing.department) && 'department',
      !finalTeamLeaderId && 'team lead',
      !finalAppliedRole && 'designation',
      !finalExpectedSalary && 'validated expected CTC',
    ].filter(Boolean);
    if (missing.length > 0) {
      throw new BadRequestException(`Please fill in: ${missing.join(', ')}.`);
    }

    const shouldForwardToHr =
      Boolean(dto.proceedToHr) && existing.status === CandidateRecruitmentStatus.REGISTERED;

    // Verifying means they are here: an early walk-in booked for a later day
    // moves to today so the board's Today view and the to-do show them, and a
    // slot booked for later today is marked Arrived now (they came early).
    if (shouldForwardToHr) {
      await this.arriveTodayIfBooked(candidateId, { includeToday: true, actorUserId: actor.id, meta });
    }

    const updated = await this.prisma.candidate.update({
      where: { id: candidateId },
      data: {
        department: dto.department ?? existing.department,
        appliedRole: dto.appliedRole?.trim() || existing.appliedRole,
        expectedSalary:
          dto.expectedSalary !== undefined ? dto.expectedSalary.trim() || null : existing.expectedSalary,
        teamLeaderId: finalTeamLeaderId,
        teamLeaderName: finalTeamLeaderName,
        confidentialNotes:
          dto.confidentialNotes !== undefined
            ? dto.confidentialNotes.trim() || null
            : existing.confidentialNotes,
        hrVerifiedBy: actor.name || 'HR Admin',
        hrVerifiedAt: new Date(),
        ...(shouldForwardToHr ? { status: CandidateRecruitmentStatus.HR_ROUND } : {}),
      },
      include: {
        evaluations: {
          orderBy: { evaluatedAt: 'desc' },
        },
      },
    });

    await this.auditService.log({
      actorUserId: actor.id,
      actionType: shouldForwardToHr ? 'CANDIDATE_FORWARDED_TO_HR' : 'CANDIDATE_HR_VERIFIED',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      oldValuePayload: {
        candidateId,
        status: existing.status,
        teamLeaderId: existing.teamLeaderId,
        teamLeaderName: existing.teamLeaderName,
        department: existing.department,
      },
      newValuePayload: {
        candidateId,
        candidateName: updated.fullName,
        status: updated.status,
        teamLeaderId: updated.teamLeaderId,
        teamLeaderName: updated.teamLeaderName,
        department: updated.department,
        hrVerifiedBy: updated.hrVerifiedBy,
        hasConfidentialNotes: Boolean(updated.confidentialNotes),
      },
    });

    if (shouldForwardToHr) {
      await this.notificationsService.notifyRoles(
        [Role.HR_COORDINATOR, Role.HR_ADMIN, Role.SUPER_ADMIN],
        {
          title: 'Candidate Ready for HR Round',
          message: `${updated.fullName} (${updated.appliedRole}) has been verified by ${actor.name || 'HR'} and moved to HR Round.`,
          type: 'RECRUITMENT_HR',
          link: '/recruitment?tab=candidates',
        },
      );
      if (updated.teamLeaderId) {
        await this.notificationsService.notifyUser(updated.teamLeaderId, {
          title: 'Candidate Assigned to You (HR Round)',
          message: `${updated.fullName} (${updated.appliedRole}) has been assigned to you and moved to HR Round.`,
          type: 'RECRUITMENT_HR',
          link: '/recruitment?tab=candidates',
        });
      }
    }

    return updated;
  }

  async evaluateRound(
    candidateId: string,
    dto: EvaluateRoundDto,
    currentActor: { id: string; role: string; name?: string },
    meta?: RequestMeta,
  ) {
    if (dto.round === InterviewRoundType.HR_ROUND && currentActor.role === 'TEAM_LEADER') {
      throw new ForbiddenException('Team Leaders can only evaluate the MR Round.');
    }
    if (
      dto.round === InterviewRoundType.MR_ROUND &&
      currentActor.role !== 'SUPER_ADMIN' &&
      currentActor.role !== 'TEAM_LEADER'
    ) {
      throw new ForbiddenException('Only Team Leaders or Management (MR) can evaluate the MR Round.');
    }

    const actorUserId = currentActor.id;
    const candidate = await this.getCandidateById(candidateId, currentActor);

    // 1. Guard against re-evaluating already finalized candidates
    if (
      candidate.status === CandidateRecruitmentStatus.SELECTED ||
      candidate.status === CandidateRecruitmentStatus.REJECTED_HR ||
      candidate.status === CandidateRecruitmentStatus.REJECTED_MR
    ) {
      throw new BadRequestException(
        `Candidate has already received a final decision (${candidate.status}) and cannot be evaluated further.`
      );
    }

    // 2. Non-reversible: Cannot go back to HR Round if candidate has already progressed to MR Round
    if (
      dto.round === InterviewRoundType.HR_ROUND &&
      candidate.status === CandidateRecruitmentStatus.MR_ROUND
    ) {
      throw new BadRequestException(
        'Candidate has already cleared Round 1 (HR Round) and progressed to MR Round. They cannot be returned to HR Round.'
      );
    }

    // 3. Sequential: Cannot jump straight to MR Round if HR Round is pending
    if (
      dto.round === InterviewRoundType.MR_ROUND &&
      candidate.status === CandidateRecruitmentStatus.REGISTERED
    ) {
      throw new BadRequestException(
        'Candidate must first be evaluated and clear Round 1 (HR Round) before Round 2 (MR Round).'
      );
    }

    if (dto.result === RoundEvaluationResult.REJECTED && !dto.rejectionReason) {
      throw new BadRequestException('A mandatory rejection reason must be provided when rejecting a candidate.');
    }

    let nextStatus: CandidateRecruitmentStatus;
    if (dto.round === InterviewRoundType.HR_ROUND) {
      nextStatus =
        dto.result === RoundEvaluationResult.PASSED
          ? CandidateRecruitmentStatus.MR_ROUND
          : CandidateRecruitmentStatus.REJECTED_HR;
    } else {
      nextStatus =
        dto.result === RoundEvaluationResult.PASSED
          ? CandidateRecruitmentStatus.SELECTED
          : CandidateRecruitmentStatus.REJECTED_MR;
    }

    const evaluation = await this.prisma.roundEvaluation.create({
      data: {
        candidateId,
        round: dto.round,
        result: dto.result,
        interviewerName: dto.interviewerName,
        rating: dto.rating,
        feedback: dto.feedback,
        rejectionReason: dto.result === RoundEvaluationResult.REJECTED ? dto.rejectionReason : null,
      },
    });

    const updateData: any = {
      status: nextStatus,
    };

    if (dto.round === InterviewRoundType.HR_ROUND) {
      updateData.hrInterviewer = dto.interviewerName;
      updateData.hrCoordinatorId = dto.hrCoordinatorId || null;
      updateData.hrRating = dto.rating;
      updateData.hrFeedback = dto.feedback;
      updateData.hrEvaluatedAt = new Date();
      if (dto.result === RoundEvaluationResult.REJECTED) {
        const delayMins = Number(process.env.REJECTION_EMAIL_DELAY_MINUTES) || 60;
        updateData.rejectionReason = dto.rejectionReason;
        updateData.rejectionEmailScheduledFor = new Date(Date.now() + delayMins * 60 * 1000);
        updateData.rejectionEmailSentAt = null;
      }
    } else {
      updateData.mrInterviewer = dto.interviewerName;
      updateData.mrRating = dto.rating;
      updateData.mrFeedback = dto.feedback;
      updateData.mrEvaluatedAt = new Date();
      if (dto.result === RoundEvaluationResult.REJECTED) {
        const delayMins = Number(process.env.REJECTION_EMAIL_DELAY_MINUTES) || 60;
        updateData.rejectionReason = dto.rejectionReason;
        updateData.rejectionEmailScheduledFor = new Date(Date.now() + delayMins * 60 * 1000);
        updateData.rejectionEmailSentAt = null;
      }
    }

    const updatedCandidate = await this.prisma.candidate.update({
      where: { id: candidateId },
      data: updateData,
      include: {
        evaluations: {
          orderBy: { evaluatedAt: 'desc' },
        },
      },
    });
    // A round evaluation means they were interviewed.
    await this.closeInterviewsForDecision(candidateId, nextStatus, true);

    // Separated System Audit Logs per round & outcome
    const actionType =
      dto.round === InterviewRoundType.HR_ROUND
        ? dto.result === RoundEvaluationResult.PASSED
          ? 'CANDIDATE_HR_ROUND_PASSED'
          : 'CANDIDATE_HR_ROUND_REJECTED'
        : dto.result === RoundEvaluationResult.PASSED
          ? 'CANDIDATE_MR_ROUND_PASSED'
          : 'CANDIDATE_MR_ROUND_REJECTED';

    const actor = actorUserId || (await this.resolveFallbackActorId());
    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        actionType,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        oldValuePayload: {
          candidateId,
          previousStatus: candidate.status,
        },
        newValuePayload: {
          candidateId,
          candidateName: candidate.fullName,
          department: candidate.department,
          round: dto.round,
          result: dto.result,
          newStatus: nextStatus,
          interviewerName: dto.interviewerName,
          hrCoordinatorId: dto.hrCoordinatorId || null,
          rating: dto.rating,
          feedback: dto.feedback,
          rejectionReason: dto.result === RoundEvaluationResult.REJECTED ? dto.rejectionReason : null,
        },
      });
    }

    // Dispatch role-targeted in-app notifications (no internal emails)
    if (dto.round === InterviewRoundType.HR_ROUND) {
      if (dto.result === RoundEvaluationResult.PASSED) {
        void this.whatsAppService.sendText(
          updatedCandidate.phone,
          `Hi ${updatedCandidate.fullName}, congratulations! You have cleared the HR Round for ${updatedCandidate.appliedRole} at Mark Anthony Ventures and have been moved to the MR Round.`,
        );
        await this.notificationsService.notifyRoles(
          [Role.SUPER_ADMIN, Role.HR_ADMIN, Role.HR_COORDINATOR],
          {
            title: 'Candidate Cleared HR Round — MR Round Ready',
            message: `${updatedCandidate.fullName} (${updatedCandidate.appliedRole}) passed HR Round (${dto.interviewerName}, ${dto.rating}/5). Moved to MR Round.`,
            type: 'RECRUITMENT_MR_PENDING',
            link: '/recruitment?tab=candidates',
          },
        );

        if (updatedCandidate.teamLeaderId) {
          await this.notificationsService.notifyUser(updatedCandidate.teamLeaderId, {
            title: 'MR Round Ready — Assigned Candidate Cleared HR',
            message: `${updatedCandidate.fullName} (${updatedCandidate.appliedRole}) passed HR Round (${dto.interviewerName}, ${dto.rating}/5). Please conduct & evaluate the MR Round.`,
            type: 'RECRUITMENT_MR_PENDING',
            link: '/recruitment?tab=candidates',
          });
        } else {
          await this.notificationsService.notifyRoles([Role.TEAM_LEADER], {
            title: 'MR Round Ready — Candidate Cleared HR',
            message: `${updatedCandidate.fullName} (${updatedCandidate.appliedRole}) passed HR Round (${dto.interviewerName}, ${dto.rating}/5). Ready for MR Round evaluation.`,
            type: 'RECRUITMENT_MR_PENDING',
            link: '/recruitment?tab=candidates',
          });
        }
      } else {
        await this.notificationsService.notifyRoles(
          [Role.HR_ADMIN, Role.HR_COORDINATOR, Role.SUPER_ADMIN],
          {
            title: 'Candidate Rejected in HR Round',
            message: `${updatedCandidate.fullName} (${updatedCandidate.appliedRole}) was rejected in HR Round by ${dto.interviewerName}. Reason: ${dto.rejectionReason}`,
            type: 'RECRUITMENT_HR_REJECTED',
            link: '/recruitment?tab=candidates',
          },
        );
        if (updatedCandidate.teamLeaderId) {
          await this.notificationsService.notifyUser(updatedCandidate.teamLeaderId, {
            title: 'Assigned Candidate Rejected (HR Round)',
            message: `${updatedCandidate.fullName} was rejected in HR Round.`,
            type: 'RECRUITMENT_HR_REJECTED',
            link: '/recruitment?tab=candidates',
          });
        }
      }
    } else {
      // MR_ROUND evaluated -> notify HR_ADMIN, HR_COORDINATOR, SUPER_ADMIN, and assigned TEAM_LEADER
      const isSelected = dto.result === RoundEvaluationResult.PASSED;
      const decisionLabel = isSelected ? 'SELECTED' : 'REJECTED';
      await this.notificationsService.notifyRoles(
        [Role.HR_ADMIN, Role.HR_COORDINATOR, Role.SUPER_ADMIN],
        {
          title: `MR Round Result: ${updatedCandidate.fullName} ${decisionLabel}`,
          message: isSelected
            ? `${updatedCandidate.fullName} (${updatedCandidate.appliedRole}) has been SELECTED in MR Round by ${dto.interviewerName}. Ready for Official Offer Letter.`
            : `${updatedCandidate.fullName} (${updatedCandidate.appliedRole}) was REJECTED in MR Round by ${dto.interviewerName}. Reason: ${dto.rejectionReason}`,
          type: isSelected ? 'RECRUITMENT_SELECTED' : 'RECRUITMENT_MR_REJECTED',
          link: '/recruitment?tab=candidates',
        },
      );
      if (updatedCandidate.teamLeaderId) {
        await this.notificationsService.notifyUser(updatedCandidate.teamLeaderId, {
          title: `MR Round ${decisionLabel}: ${updatedCandidate.fullName}`,
          message: `${updatedCandidate.fullName} (${updatedCandidate.appliedRole}) was ${decisionLabel} in MR Round by ${dto.interviewerName}.`,
          type: isSelected ? 'RECRUITMENT_SELECTED' : 'RECRUITMENT_MR_REJECTED',
          link: '/recruitment?tab=candidates',
        });
      }
    }

    return {
      candidate: updatedCandidate,
      evaluation,
    };
  }

  async updateStatus(
    candidateId: string,
    dto: UpdateCandidateStatusDto,
    actorUserId?: string,
    meta?: RequestMeta,
  ) {
    const candidate = await this.getCandidateById(candidateId);
    const isNewRejection =
      (dto.status === CandidateRecruitmentStatus.REJECTED_HR ||
        dto.status === CandidateRecruitmentStatus.REJECTED_MR) &&
      candidate.status !== dto.status;

    const delayMins = Number(process.env.REJECTION_EMAIL_DELAY_MINUTES) || 60;
    const updated = await this.prisma.candidate.update({
      where: { id: candidateId },
      data: {
        status: dto.status,
        rejectionReason: dto.rejectionReason ?? null,
        ...(isNewRejection
          ? {
              rejectionEmailScheduledFor: new Date(Date.now() + delayMins * 60 * 1000),
              rejectionEmailSentAt: null,
            }
          : {}),
      },
      include: {
        evaluations: {
          orderBy: { evaluatedAt: 'desc' },
        },
      },
    });

    await this.closeInterviewsForDecision(
      candidateId,
      dto.status,
      Boolean(candidate.hrEvaluatedAt || candidate.mrEvaluatedAt),
    );

    // Form System Audit Log for status override
    const actor = actorUserId || (await this.resolveFallbackActorId());
    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        actionType: 'CANDIDATE_STATUS_OVERRIDE',
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        oldValuePayload: {
          candidateId,
          status: candidate.status,
          rejectionReason: candidate.rejectionReason,
        },
        newValuePayload: {
          candidateId,
          status: dto.status,
          rejectionReason: dto.rejectionReason ?? null,
        },
      });
    }

    return updated;
  }

  /**
   * Runs every 5 minutes: dispatches candidate rejection emails 1 hour after
   * HR or MR round rejection.
   */
  @Cron(process.env.CRON_RECRUITMENT_REJECTION_EMAIL || '*/5 * * * *', { timeZone: APP_TIMEZONE })
  async processDelayedRejectionEmails() {
    if (!this.mailService.isConfigured()) return;

    const dueCandidates = await this.prisma.candidate.findMany({
      where: {
        status: {
          in: [
            CandidateRecruitmentStatus.REJECTED_HR,
            CandidateRecruitmentStatus.REJECTED_MR,
          ],
        },
        rejectionEmailSentAt: null,
        rejectionEmailScheduledFor: { lte: new Date() },
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        appliedRole: true,
        status: true,
        rejectionReason: true,
      },
    });

    for (const c of dueCandidates) {
      const stageLabel =
        c.status === CandidateRecruitmentStatus.REJECTED_HR
          ? 'HR Interview Round'
          : 'MR Interview Round';

      await this.sendRejectionEmail(
        c,
        stageLabel,
        c.rejectionReason ?? undefined,
      );

      await this.prisma.candidate.update({
        where: { id: c.id },
        data: { rejectionEmailSentAt: new Date() },
      });
    }
  }

  private async sendRejectionEmail(
    candidate: { id: string; fullName: string; email: string; appliedRole: string },
    stageLabel: string,
    rejectionReason?: string,
    actorUserId?: string,
    meta?: RequestMeta,
  ) {
    if (!candidate.email || !this.mailService.isConfigured()) {
      return;
    }

    const isMrRound = stageLabel.toLowerCase().includes('mr');
    const subject = isMrRound
      ? `Application Update (Management Round): ${candidate.appliedRole} — Mark Anthony Ventures`
      : `Application Update (HR Round): ${candidate.appliedRole} — Mark Anthony Ventures`;

    const text = isMrRound
      ? `Dear ${candidate.fullName},

Thank you for clearing the initial stage and taking the time to participate in the Management Round (MR Round) interview with Mark Anthony Ventures for the position of ${candidate.appliedRole}.

After careful review of your Management Round evaluation, we regret to inform you that we will not be moving forward with your candidature at this stage.

We truly appreciate the time and effort you invested in our selection process and wish you every success in your future career endeavors.

Best regards,
Shilpa Kumari.P
Head of Human Resource /Finance
Mark Anthony Ventures`
      : `Dear ${candidate.fullName},

Thank you for taking the time to attend the HR Round interview with Mark Anthony Ventures for the position of ${candidate.appliedRole}.

After careful consideration of your profile and HR Round discussion, we regret to inform you that we will not be moving forward to the next round at this time.

We appreciate your interest in Mark Anthony Ventures and wish you every success in your future career endeavors.

Best regards,
Shilpa Kumari.P
Head of Human Resource /Finance
Mark Anthony Ventures`;

    const paragraphs = text.split('\n\n');
    const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="font-family: Arial, Helvetica, sans-serif; font-size: 14px; line-height: 1.6; color: #1e293b; margin: 0; padding: 12px 0;">
  ${paragraphs
    .map(
      (p) =>
        `<p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.6; color: #1e293b;">${p.replace(/\n/g, '<br>')}</p>`,
    )
    .join('\n')}
</body>
</html>`.trim();

    try {
      const result = await this.mailService.sendMail({
        to: candidate.email,
        subject,
        text,
        html,
      });

      const actor = actorUserId || (await this.resolveFallbackActorId());
      if (actor) {
        await this.auditService.log({
          actorUserId: actor,
          actionType: 'CANDIDATE_REJECTION_EMAILED',
          ipAddress: meta?.ipAddress,
          userAgent: meta?.userAgent,
          newValuePayload: {
            candidateId: candidate.id,
            candidateName: candidate.fullName,
            recipientEmail: candidate.email,
            stage: stageLabel,
            rejectionReason: rejectionReason || null,
            subject,
            messageId: result.messageId,
            sentAt: new Date().toISOString(),
          },
        });
      }
    } catch (err) {
      this.logger.error(
        `Failed to send rejection email to ${candidate.email}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Interview tracker: schedule, list (calendar feed), today, reschedule/status.
  // ---------------------------------------------------------------------------

  private readonly interviewInclude = {
    candidate: {
      select: {
        id: true,
        candidateCode: true,
        fullName: true,
        email: true,
        phone: true,
        department: true,
        appliedRole: true,
        status: true,
        teamLeaderName: true,
        // The allotted Team Lead, so HR can see who is taking each interview.
        teamLeaderId: true,
        teamLeader: { select: { name: true } },
        // Which rounds have a result (decides whether an arrived slot can still move).
        hrEvaluatedAt: true,
        mrEvaluatedAt: true,
      },
    },
  } as const;

  /** Schedule an interview, creating the candidate inline when none is linked. */
  async scheduleInterview(
    dto: ScheduleInterviewDto,
    actorUserId?: string,
    meta?: RequestMeta,
  ) {
    let candidateId = dto.candidateId;
    const scheduledAt = new Date(dto.scheduledAt);
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    if (scheduledAt < startOfToday) {
      throw new BadRequestException('Cannot schedule an interview on a past date.');
    }
    assertOfficeHours(scheduledAt);
    await this.assertSlotFree(scheduledAt, dto.candidateId);

    // A candidate has one interview slot: HR and MR happen in the same visit.
    // Scheduling someone who already has an open slot moves that slot.
    let reuseSlotId: string | null = null;

    if (!candidateId) {
      if (!dto.fullName || !dto.phone || !dto.department) {
        throw new BadRequestException(
          'Provide candidateId, or fullName, phone and department to create a candidate.',
        );
      }
      // Reuse createCandidate so dedupe + team-leader resolution stay consistent.
      // Stamp the candidate's visit date as the interview day so they appear on
      // that date in the Candidates pipeline (which is filtered by visit date),
      // sitting in Walk-In Registered until they arrive and get a TL allotted.
      const candidate = await this.createCandidate(
        {
          fullName: dto.fullName,
          email: dto.email?.trim() || `${dto.phone.replace(/\D/g, '')}@placeholder.invalid`,
          phone: dto.phone,
          department: dto.department,
          appliedRole: dto.appliedRole,
          visitDate: dto.scheduledAt,
        },
        actorUserId,
        meta,
        'HR_PORTAL',
        false, // scheduleInterview creates its own slot below — don't double up.
      );
      candidateId = candidate.id;
    } else {
      const exists = await this.prisma.candidate.findUnique({
        where: { id: candidateId },
        select: {
          id: true,
          fullName: true,
          status: true,
          interviews: { select: { id: true, status: true, scheduledAt: true }, orderBy: { scheduledAt: 'desc' } },
        },
      });
      if (!exists) throw new NotFoundException('Candidate not found.');
      if (
        exists.status === CandidateRecruitmentStatus.SELECTED ||
        exists.status === CandidateRecruitmentStatus.REJECTED_HR ||
        exists.status === CandidateRecruitmentStatus.REJECTED_MR
      ) {
        const what =
          exists.status === CandidateRecruitmentStatus.SELECTED
            ? 'was already selected'
            : exists.status === CandidateRecruitmentStatus.REJECTED_HR
              ? 'was already rejected in the HR round'
              : 'was already rejected in the MR round';
        throw new BadRequestException(`${exists.fullName} ${what}, so no interview can be booked.`);
      }

      const visited = exists.interviews.find(
        (i) => i.status === InterviewStatus.ARRIVED || i.status === InterviewStatus.DONE,
      );
      if (visited) {
        const on = visited.scheduledAt.toLocaleDateString('en-IN', {
          timeZone: 'Asia/Kolkata',
          day: 'numeric',
          month: 'short',
        });
        throw new BadRequestException(
          `${exists.fullName} already came in for their interview on ${on}.`,
        );
      }
      // Reuse their open slot (scheduled, no-show or cancelled); drop any extras.
      const [keep, ...extras] = exists.interviews;
      reuseSlotId = keep?.id ?? null;
      if (extras.length) {
        await this.prisma.interview.deleteMany({ where: { id: { in: extras.map((i) => i.id) } } });
      }
      // Their card follows the slot to the new day.
      await this.prisma.candidate.update({ where: { id: candidateId }, data: { visitDate: scheduledAt } });
    }

    const slotData = {
      scheduledAt,
      round: dto.round ?? InterviewRoundType.HR_ROUND,
      mode: dto.mode ?? 'WALK_IN',
      interviewer: dto.interviewer?.trim() || null,
      notes: dto.notes?.trim() || null,
    };
    const created = reuseSlotId
      ? await this.prisma.interview.update({
          where: { id: reuseSlotId },
          data: { ...slotData, status: InterviewStatus.SCHEDULED, arrivedAt: null },
          include: this.interviewInclude,
        })
      : await this.prisma.interview.create({
          data: { candidateId, ...slotData, createdById: actorUserId ?? null },
          include: this.interviewInclude,
        });

    const actor = actorUserId || (await this.resolveFallbackActorId());
    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        actionType: 'CANDIDATE_INTERVIEW_SCHEDULED',
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        newValuePayload: {
          interviewId: created.id,
          candidateId,
          reusedExistingSlot: Boolean(reuseSlotId),
          scheduledAt: created.scheduledAt.toISOString(),
          round: created.round,
          mode: created.mode,
        },
      });
    }

    // Optionally move the candidate's pipeline stage forward to match this
    // round (HR decided this in the UI), so e.g. an MR-round interview surfaces
    // them in the MR Round column of the Candidates tab.
    if (dto.advanceStage) {
      await this.advanceCandidateStageForRound(candidateId, created.round, actor, meta);
    }

    return created;
  }

  /**
   * Once a candidate is selected or rejected their interview is over, so the
   * calendar never shows a decided candidate as still booked:
   * - an interview they came to, or whose time has passed, becomes Done;
   * - if they were actually evaluated (`interviewed`), a slot still ahead also
   *   becomes Done and moves to when it really happened (they came early);
   * - otherwise (decided without an interview) a slot still ahead is Cancelled.
   * No-shows are left as they are.
   */
  private async closeInterviewsForDecision(
    candidateId: string,
    status: CandidateRecruitmentStatus,
    interviewed: boolean,
  ) {
    const decided =
      status === CandidateRecruitmentStatus.SELECTED ||
      status === CandidateRecruitmentStatus.REJECTED_HR ||
      status === CandidateRecruitmentStatus.REJECTED_MR;
    if (!decided) return;
    const now = new Date();
    const outcome =
      status === CandidateRecruitmentStatus.SELECTED
        ? 'selected'
        : status === CandidateRecruitmentStatus.REJECTED_HR
          ? 'rejected in the HR round'
          : 'rejected in the MR round';
    await this.prisma.interview.updateMany({
      where: {
        candidateId,
        OR: [
          { status: InterviewStatus.ARRIVED },
          { status: InterviewStatus.SCHEDULED, scheduledAt: { lte: now } },
        ],
      },
      data: { status: InterviewStatus.DONE },
    });
    const ahead = await this.prisma.interview.findMany({
      where: { candidateId, status: InterviewStatus.SCHEDULED, scheduledAt: { gt: now } },
      select: { id: true, notes: true, scheduledAt: true },
    });
    for (const i of ahead) {
      // Older notes give way, so the added line always fits the column.
      const note = (why: string) =>
        i.notes ? `${i.notes.slice(0, Math.max(0, DB_TEXT_MAX - why.length - 1))}\n${why}` : why;
      if (interviewed) {
        const booked = i.scheduledAt.toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: 'numeric',
          minute: '2-digit',
        });
        await this.prisma.interview.update({
          where: { id: i.id },
          data: {
            status: InterviewStatus.DONE,
            scheduledAt: clampToOfficeHours(now),
            arrivedAt: now,
            notes: note(`Interviewed early (booked for ${booked}).`),
          },
        });
      } else {
        await this.prisma.interview.update({
          where: { id: i.id },
          data: { status: InterviewStatus.CANCELLED, notes: note(`Cancelled: candidate was ${outcome} before this interview.`) },
        });
      }
    }
  }

  /**
   * Candidates HR allotted to this Team Lead: by id, or (older records) by the
   * name typed in or a "TL:<name>" tag. Same match as their candidate list.
   */
  private allottedToTeamLead(actor: { id: string; name?: string }) {
    const or: Prisma.CandidateWhereInput[] = [{ teamLeaderId: actor.id }];
    if (actor.name) {
      or.push(
        { teamLeaderName: { contains: actor.name } },
        { tags: { array_contains: `TL:${actor.name}` } },
        { tags: { array_contains: `TL: ${actor.name}` } },
      );
    }
    return { OR: or };
  }

  /**
   * Calendar feed: interviews between `from` and `to` (inclusive of day bounds).
   * A Team Lead only gets interviews of candidates allotted to them.
   */
  async getInterviews(
    params: { from?: string; to?: string; status?: InterviewStatus },
    actor?: { id: string; name?: string; role?: string },
  ) {
    const where: {
      scheduledAt?: { gte?: Date; lte?: Date };
      status?: InterviewStatus;
      candidate?: Prisma.CandidateWhereInput;
    } = {};
    if (actor?.role === 'TEAM_LEADER') where.candidate = this.allottedToTeamLead(actor);
    if (params.from || params.to) {
      where.scheduledAt = {};
      if (params.from) where.scheduledAt.gte = new Date(params.from);
      if (params.to) where.scheduledAt.lte = new Date(params.to);
    }
    if (params.status) where.status = params.status;

    return this.prisma.interview.findMany({
      where,
      include: this.interviewInclude,
      orderBy: { scheduledAt: 'asc' },
    });
  }

  /**
   * Interviews scheduled for the current day in the app timezone (for the
   * dashboard to-do). A Team Lead counts only candidates HR assigned to them,
   * matched the same way as their candidate list.
   */
  async getTodayInterviews(actor?: { id: string; name?: string; role?: string }) {
    const now = new Date();
    // APP_TIMEZONE offset handling is kept simple: use IST day bounds (UTC+5:30).
    const istOffsetMs = 5.5 * 60 * 60 * 1000;
    const istNow = new Date(now.getTime() + istOffsetMs);
    const y = istNow.getUTCFullYear();
    const m = istNow.getUTCMonth();
    const d = istNow.getUTCDate();
    const start = new Date(Date.UTC(y, m, d, 0, 0, 0) - istOffsetMs);
    const end = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - istOffsetMs);

    // Only interviews still to be held: once a candidate is selected or rejected
    // (or the slot is done, cancelled or a no-show) it is no longer a to-do.
    const undecided = { status: { notIn: DECIDED_STATUSES } };
    const where: any = {
      scheduledAt: { gte: start, lte: end },
      status: { in: [InterviewStatus.SCHEDULED, InterviewStatus.ARRIVED] },
      candidate:
        actor?.role === 'TEAM_LEADER'
          ? { AND: [this.allottedToTeamLead(actor), undecided] }
          : undecided,
    };

    const items = await this.prisma.interview.findMany({
      where,
      include: this.interviewInclude,
      orderBy: { scheduledAt: 'asc' },
    });
    return { count: items.length, items };
  }

  /** Reschedule or change an interview's status. ARRIVED stamps arrivedAt. */
  async updateInterview(
    id: string,
    dto: UpdateInterviewDto,
    actorUserId?: string,
    meta?: RequestMeta,
  ) {
    const existing = await this.prisma.interview.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Interview not found.');

    const nowArriving =
      dto.status === InterviewStatus.ARRIVED && existing.status !== InterviewStatus.ARRIVED;

    // "Interview taken" means the visit is over: HR and MR happen in the same
    // visit, so it's only done once the candidate is selected or rejected (that
    // closes the interview automatically). Until then it stays Arrived, even
    // after the HR round, while the MR round is still to come.
    if (dto.status === InterviewStatus.DONE && existing.status !== InterviewStatus.DONE) {
      const cand = await this.prisma.candidate.findUnique({
        where: { id: existing.candidateId },
        select: { fullName: true, status: true },
      });
      if (!cand || !DECIDED_STATUSES.includes(cand.status)) {
        const where =
          cand?.status === CandidateRecruitmentStatus.MR_ROUND
            ? 'is still in the MR round'
            : cand?.status === CandidateRecruitmentStatus.HR_ROUND
              ? 'is still in the HR round'
              : "hasn't had their HR round yet";
        throw new BadRequestException(
          `${cand?.fullName ?? 'The candidate'} ${where}. The interview is marked taken automatically once they're selected or rejected.`,
        );
      }
    }

    // Only interviews that haven't happened yet can move. Done or cancelled
    // interviews are history. An arrived candidate whose round was never held
    // (no result yet) can still be rescheduled: they come back another time.
    const movingDate =
      !!dto.scheduledAt && new Date(dto.scheduledAt).getTime() !== existing.scheduledAt.getTime();
    let rebookingArrived = false;
    if (movingDate && existing.status === InterviewStatus.ARRIVED && dto.status !== InterviewStatus.ARRIVED) {
      const cand = await this.prisma.candidate.findUnique({
        where: { id: existing.candidateId },
        select: { status: true, hrEvaluatedAt: true, mrEvaluatedAt: true },
      });
      const round = dto.round ?? existing.round;
      const held = round === InterviewRoundType.MR_ROUND ? cand?.mrEvaluatedAt : cand?.hrEvaluatedAt;
      const decided = !!cand && DECIDED_STATUSES.includes(cand.status);
      rebookingArrived = !held && !decided;
    }
    const lockedStatuses: InterviewStatus[] = [
      ...(rebookingArrived ? [] : [InterviewStatus.ARRIVED]),
      InterviewStatus.DONE,
      InterviewStatus.CANCELLED,
    ];
    if (movingDate && lockedStatuses.includes(existing.status)) {
      throw new BadRequestException(
        existing.status === InterviewStatus.CANCELLED
          ? 'This interview was cancelled. Use Schedule to book the candidate again.'
          : "This interview has already happened and can't be moved.",
      );
    }
    // Arrival records the real time (pulled inside office hours by the caller);
    // every other move has to land inside office hours.
    if (movingDate && dto.status !== InterviewStatus.ARRIVED) {
      const to = new Date(dto.scheduledAt!);
      assertOfficeHours(to);
      await this.assertSlotFree(to, existing.candidateId);
    }
    // Moving a no-show rebooks them, so the slot is open again.
    const rebookingNoShow =
      movingDate && existing.status === InterviewStatus.NO_SHOW && !dto.status;

    // Re-linking to another candidate (mapping a walk-in registration to a
    // phone-booked slot). Confirm the target exists first.
    if (dto.candidateId && dto.candidateId !== existing.candidateId) {
      const target = await this.prisma.candidate.findUnique({
        where: { id: dto.candidateId },
        select: {
          id: true,
          fullName: true,
          interviews: { where: { id: { not: id } }, select: { id: true, status: true } },
        },
      });
      if (!target) throw new NotFoundException('Candidate to link not found.');
      // One slot per candidate: this slot replaces the walk-in's own slot.
      if (
        target.interviews.some(
          (i) => i.status === InterviewStatus.ARRIVED || i.status === InterviewStatus.DONE,
        )
      ) {
        throw new BadRequestException(
          `${target.fullName} already has an interview that took place, so this slot can't be linked to them.`,
        );
      }
      if (target.interviews.length) {
        await this.prisma.interview.deleteMany({
          where: { id: { in: target.interviews.map((i) => i.id) } },
        });
      }
    }

    const updated = await this.prisma.interview.update({
      where: { id },
      data: {
        ...(dto.candidateId ? { candidateId: dto.candidateId } : {}),
        ...(dto.scheduledAt ? { scheduledAt: new Date(dto.scheduledAt) } : {}),
        ...(dto.status ? { status: dto.status } : {}),
        ...(rebookingNoShow ? { status: InterviewStatus.SCHEDULED } : {}),
        // Arrived but the round wasn't held: it's a fresh booking again.
        ...(rebookingArrived && !dto.status ? { status: InterviewStatus.SCHEDULED, arrivedAt: null } : {}),
        ...(dto.round ? { round: dto.round } : {}),
        ...(dto.mode ? { mode: dto.mode } : {}),
        ...(dto.interviewer !== undefined ? { interviewer: dto.interviewer?.trim() || null } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
        ...(nowArriving ? { arrivedAt: new Date() } : {}),
      },
      include: this.interviewInclude,
    });

    // Give the super-admin audit screen a precise action name for each kind of
    // change, instead of one catch-all "updated".
    const statusChanged = dto.status && dto.status !== existing.status;
    const rescheduled =
      dto.scheduledAt && new Date(dto.scheduledAt).getTime() !== existing.scheduledAt.getTime();
    const reLinked = dto.candidateId && dto.candidateId !== existing.candidateId;

    // The Candidates board is filtered by visit date, so a reschedule has to
    // move the candidate's visit date too — otherwise their card stays on the
    // old day. Only the date moves; stage and round are untouched.
    if (rescheduled) {
      await this.prisma.candidate.update({
        where: { id: updated.candidateId },
        data: { visitDate: updated.scheduledAt },
      });
    }

    let actionType = 'CANDIDATE_INTERVIEW_UPDATED';
    if (statusChanged) {
      actionType = `CANDIDATE_INTERVIEW_${updated.status}`; // e.g. CANDIDATE_INTERVIEW_NO_SHOW
    } else if (reLinked) {
      actionType = 'CANDIDATE_INTERVIEW_RELINKED';
    } else if (rescheduled) {
      actionType = 'CANDIDATE_INTERVIEW_RESCHEDULED';
    }

    const actor = actorUserId || (await this.resolveFallbackActorId());
    if (actor) {
      await this.auditService.log({
        actorUserId: actor,
        actionType,
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        oldValuePayload: {
          interviewId: id,
          candidateId: existing.candidateId,
          status: existing.status,
          scheduledAt: existing.scheduledAt.toISOString(),
          round: existing.round,
          mode: existing.mode,
          interviewer: existing.interviewer,
        },
        newValuePayload: {
          interviewId: id,
          candidateId: updated.candidateId,
          candidateCode: updated.candidate?.candidateCode ?? null,
          candidateName: updated.candidate?.fullName ?? null,
          status: updated.status,
          scheduledAt: updated.scheduledAt.toISOString(),
          round: updated.round,
          mode: updated.mode,
          interviewer: updated.interviewer,
        },
      });
    }

    return updated;
  }

  /**
   * Mark a candidate as arrived for an interview: stamps the interview ARRIVED
   * and records that they turned up today. It deliberately does NOT change the
   * candidate's pipeline stage — everyone stays in Walk-In Registered until HR
   * verifies them and allots a Team Lead. Nobody jumps straight into HR or MR
   * round on arrival.
   *
   * Arrival always reflects today: a future-dated interview is pulled onto the
   * current date (and the candidate's visit date updated to match) so they
   * surface on today's calendar and pipeline rather than their old future slot.
   */
  /**
   * Interviews take 30-minute slots and can't overlap. Throws if another live
   * interview (scheduled / arrived / done) starts within 30 minutes of `at`.
   * The candidate's own interviews are ignored, since they're the ones moving.
   */
  private async assertSlotFree(at: Date, candidateId?: string) {
    const SLOT_MS = 30 * 60_000;
    const clash = await this.prisma.interview.findFirst({
      where: {
        ...(candidateId ? { candidateId: { not: candidateId } } : {}),
        status: { in: [InterviewStatus.SCHEDULED, InterviewStatus.ARRIVED, InterviewStatus.DONE] },
        scheduledAt: { gt: new Date(at.getTime() - SLOT_MS), lt: new Date(at.getTime() + SLOT_MS) },
      },
      select: { scheduledAt: true, candidate: { select: { fullName: true } } },
    });
    if (clash) {
      const when = clash.scheduledAt.toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: 'numeric',
        minute: '2-digit',
      });
      throw new BadRequestException(
        `${clash.candidate?.fullName ?? 'Another candidate'} already has the ${when} slot. Pick another time.`,
      );
    }
  }

  async markArrivedAndStartHr(id: string, actorUserId?: string, meta?: RequestMeta) {
    const interview = await this.prisma.interview.findUnique({
      where: { id },
      include: { candidate: { select: { id: true, status: true } } },
    });
    if (!interview) throw new NotFoundException('Interview not found.');

    const now = new Date();
    const updated = await this.updateInterview(
      id,
      { status: InterviewStatus.ARRIVED, scheduledAt: clampToOfficeHours(now).toISOString() },
      actorUserId,
      meta,
    );

    // They physically arrived today, so file them under today's visit date
    // (the Candidates pipeline is filtered by visit date).
    await this.prisma.candidate.update({
      where: { id: interview.candidate.id },
      data: { visitDate: now },
    });

    // If they turned up before the day they were booked for, tag it so the UI
    // can show an "Arrived early" badge (the original slot is otherwise lost
    // once we move the interview onto today).
    const istMs = 5.5 * 60 * 60 * 1000;
    const istDay = (d: Date) => Math.floor((d.getTime() + istMs) / 86_400_000);
    if (istDay(interview.scheduledAt) > istDay(now)) {
      const orig = new Date(interview.scheduledAt.getTime() + istMs);
      const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][orig.getUTCMonth()];
      const tag = `Arrived early (booked for ${orig.getUTCDate()} ${mon})`;
      const existing = (updated.notes ?? '').trim();
      if (!/^arrived early/i.test(existing)) {
        const notes = existing ? `${tag} · ${existing}` : tag;
        await this.prisma.interview.update({ where: { id }, data: { notes } });
        updated.notes = notes;
      }
    }


    return updated;
  }

  /**
   * A booked candidate who is here today. If their visit date is a later day
   * (an early walk-in), or today with `includeToday`, mark their pending
   * interview arrived — which moves the interview and the visit date to today
   * and tags "Arrived early" — so they show under Today on the board and in
   * the to-do. Without a pending interview only the visit date moves.
   * Returns true when the candidate is booked for today or later (with
   * `includeToday`), i.e. their arrival is handled here; false for a past
   * booking, which is left alone.
   */
  private async arriveTodayIfBooked(
    candidateId: string,
    opts: { includeToday?: boolean; actorUserId?: string; meta?: RequestMeta } = {},
  ): Promise<boolean> {
    const candidate = await this.prisma.candidate.findUnique({
      where: { id: candidateId },
      select: { id: true, visitDate: true },
    });
    if (!candidate?.visitDate) return false;
    const istMs = 5.5 * 60 * 60 * 1000;
    const istDay = (d: Date) => Math.floor((d.getTime() + istMs) / 86_400_000);
    const today = istDay(new Date());
    const booked = istDay(candidate.visitDate);
    if (booked < today || (booked === today && !opts.includeToday)) return false;

    const pending = await this.prisma.interview.findFirst({
      where: { candidateId, status: InterviewStatus.SCHEDULED },
      orderBy: { scheduledAt: 'asc' },
      select: { id: true },
    });
    if (pending) {
      await this.markArrivedAndStartHr(pending.id, opts.actorUserId, opts.meta);
    } else if (booked > today) {
      await this.prisma.candidate.update({ where: { id: candidateId }, data: { visitDate: new Date() } });
    }
    return true;
  }

  /**
   * Forward-only ranking of active pipeline stages. Terminal outcomes
   * (SELECTED, REJECTED_HR, REJECTED_MR) are absent on purpose: a candidate in
   * one of those is never auto-moved by scheduling an interview.
   */
  private static readonly ACTIVE_STAGE_RANK: Partial<Record<CandidateRecruitmentStatus, number>> = {
    [CandidateRecruitmentStatus.REGISTERED]: 0,
    [CandidateRecruitmentStatus.HR_ROUND]: 1,
    [CandidateRecruitmentStatus.MR_ROUND]: 2,
  };

  /**
   * Move a candidate into the stage matching a freshly scheduled interview
   * round, but only as a forward step from an active earlier stage. Does
   * nothing if the candidate is already at/ahead of the round, or has reached a
   * terminal outcome. Writes an audit entry when it changes anything.
   */
  private async advanceCandidateStageForRound(
    candidateId: string,
    round: InterviewRoundType,
    actorUserId?: string,
    meta?: RequestMeta,
    reason: 'INTERVIEW_SCHEDULED' | 'CANDIDATE_ARRIVED' = 'INTERVIEW_SCHEDULED',
  ): Promise<void> {
    const candidate = await this.prisma.candidate.findUnique({
      where: { id: candidateId },
      select: { id: true, status: true },
    });
    if (!candidate) return;

    const target =
      round === InterviewRoundType.MR_ROUND
        ? CandidateRecruitmentStatus.MR_ROUND
        : CandidateRecruitmentStatus.HR_ROUND;

    const currentRank = RecruitmentService.ACTIVE_STAGE_RANK[candidate.status];
    const targetRank = RecruitmentService.ACTIVE_STAGE_RANK[target];
    // Skip terminal stages (currentRank undefined) and non-forward moves.
    if (currentRank === undefined || targetRank === undefined || currentRank >= targetRank) {
      return;
    }

    await this.prisma.candidate.update({ where: { id: candidateId }, data: { status: target } });

    if (actorUserId) {
      await this.auditService.log({
        actorUserId,
        actionType: 'CANDIDATE_STAGE_ADVANCED',
        ipAddress: meta?.ipAddress,
        userAgent: meta?.userAgent,
        oldValuePayload: { candidateId, status: candidate.status },
        newValuePayload: { candidateId, status: target, reason },
      });
    }
  }

  /** Next sequential tracking code for a year, e.g. MAV/CAND/2026/0042. */
  private async nextCandidateCode(year: number): Promise<string> {
    const prefix = `MAV/CAND/${year}/`;
    const latest = await this.prisma.candidate.findFirst({
      where: { candidateCode: { startsWith: prefix } },
      orderBy: { candidateCode: 'desc' },
      select: { candidateCode: true },
    });
    const lastSeq = latest?.candidateCode ? parseInt(latest.candidateCode.slice(prefix.length), 10) || 0 : 0;
    return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
  }

  private async resolveFallbackActorId(): Promise<string | undefined> {
    const user = await this.prisma.user.findFirst({
      where: { role: { in: ['SUPER_ADMIN', 'HR_ADMIN', 'HR_COORDINATOR'] } },
      select: { id: true },
    });
    return user?.id;
  }
}
