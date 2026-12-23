import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalDecision,
  AttendanceStatus,
  LeaveStatus,
  LeaveType,
  Prisma,
  Role,
} from '@prisma/client';
import { todayInAppTimezone } from '../../core/config/app.config.js';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { currentTeamMemberWhere } from '../../shared/utils/team-member.where.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { WhatsAppService } from '../notifications/whatsapp.service.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { ApplyLeaveDto } from './dto/apply-leave.dto.js';
import type { InitializeBalancesDto } from './dto/initialize-balances.dto.js';
import type { LeaveDecisionDto } from './dto/leave-decision.dto.js';
import type { QueryLeaveDto } from './dto/query-leave.dto.js';

const DEFAULT_ALLOCATIONS: Record<LeaveType, number> = {
  [LeaveType.CASUAL]: 0,
  [LeaveType.SICK]: 0,
  [LeaveType.EARNED]: 0,
  [LeaveType.LOP]: 0,
  [LeaveType.HALF_DAY]: 0,
  [LeaveType.WFH]: 0,
};

const LEAVE_REQUEST_INCLUDE = {
  user: {
    select: {
      id: true,
      employeeId: true,
      name: true,
      email: true,
      phone: true,
      role: true,
      teamId: true,
      team: { select: { id: true, name: true } },
      employee: {
        select: {
          jobTitle: true,
          department: { select: { id: true, name: true } },
        },
      },
    },
  },
  teamLeadApprovedBy: { select: { id: true, name: true, email: true } },
  hrApprovedBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.LeaveRequestInclude;

@Injectable()
export class LeaveService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    private readonly whatsAppService: WhatsAppService,
  ) {}

  async getMyBalances(userId: string, year = new Date().getUTCFullYear()) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (user?.role === Role.SUPER_ADMIN) {
      return [];
    }

    await this.ensureUserBalances(userId, year);
    return this.prisma.leaveBalance.findMany({
      where: { userId, year },
      orderBy: { leaveType: 'asc' },
    });
  }

  async initializeBalances(
    dto: InitializeBalancesDto,
    actorUserId: string,
    meta: RequestMeta,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: dto.userId } });
    if (!user) {
      throw new NotFoundException('Employee not found');
    }
    if (user.role === Role.SUPER_ADMIN) {
      throw new BadRequestException('Leave balances do not apply to SuperAdmin.');
    }

    const entries: Array<{ leaveType: LeaveType; allocatedDays: number }> = [
      { leaveType: LeaveType.CASUAL, allocatedDays: dto.casual },
      { leaveType: LeaveType.SICK, allocatedDays: dto.sick },
      { leaveType: LeaveType.EARNED, allocatedDays: dto.earned },
      { leaveType: LeaveType.LOP, allocatedDays: 0 },
    ];

    const results = await this.prisma.$transaction(async (tx) => {
      const updated = [];
      for (const entry of entries) {
        const existing = await tx.leaveBalance.findUnique({
          where: {
            userId_leaveType_year: {
              userId: dto.userId,
              leaveType: entry.leaveType,
              year: dto.year,
            },
          },
        });

        const usedDays = existing?.usedDays ?? 0;
        const remainingDays =
          entry.leaveType === LeaveType.LOP
            ? 0
            : Math.max(0, entry.allocatedDays - usedDays);

        const row = await tx.leaveBalance.upsert({
          where: {
            userId_leaveType_year: {
              userId: dto.userId,
              leaveType: entry.leaveType,
              year: dto.year,
            },
          },
          update: {
            allocatedDays: entry.allocatedDays,
            remainingDays,
          },
          create: {
            userId: dto.userId,
            leaveType: entry.leaveType,
            year: dto.year,
            allocatedDays: entry.allocatedDays,
            usedDays: 0,
            remainingDays,
          },
        });
        updated.push(row);
      }
      return updated;
    });

    await this.auditService.log({
      actorUserId,
      targetUserId: dto.userId,
      actionType: 'LEAVE_BALANCES_UPDATED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: { year: dto.year, casual: dto.casual, sick: dto.sick, earned: dto.earned },
    });

    return results;
  }

  /**
   * Visibility rules:
   * - SUPER_ADMIN, HR_ADMIN & HR_COORDINATOR: see all employee leave requests across the company
   * - TEAM_LEADER: see requests of employees in their team + their own
   * - EMPLOYEE: see only their own requests
   */
  async getVisibleRequests(currentUser: AuthenticatedUser, query: QueryLeaveDto) {
    const scopeWhere = await this.buildVisibilityWhere(currentUser);
    // `view` only ever narrows the role's scope; the AND keeps it from widening it.
    const viewWhere: Prisma.LeaveRequestWhereInput =
      query.view === 'mine'
        ? { AND: [{ userId: currentUser.id }] }
        : query.view === 'others'
          ? { AND: [{ userId: { not: currentUser.id } }] }
          : {};
    const inView: Prisma.LeaveRequestWhereInput = { ...scopeWhere, ...viewWhere };

    const where: Prisma.LeaveRequestWhereInput = {
      ...inView,
      ...(query.status
        ? { status: query.status }
        : query.booked
          ? { status: { in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] } }
          : {}),
      ...(query.leaveType ? { leaveType: query.leaveType } : {}),
      ...(query.year
        ? {
            startDate: {
              gte: new Date(Date.UTC(query.year, 0, 1)),
              lte: new Date(Date.UTC(query.year, 11, 31)),
            },
          }
        : {}),
    };

    // id breaks ties so no request shows on two pages or none.
    const orderBy: Prisma.LeaveRequestOrderByWithRelationInput[] = [
      { status: 'asc' },
      { createdAt: 'desc' },
      { id: 'asc' },
    ];

    if (query.page === undefined && query.limit === undefined && !query.focusId) {
      return this.prisma.leaveRequest.findMany({ where, include: LEAVE_REQUEST_INCLUDE, orderBy });
    }

    const limit = query.limit ?? 10;
    let page = query.page ?? 1;
    if (query.focusId) {
      // A notification link: open the page that holds that request, if it is in view.
      const ids = await this.prisma.leaveRequest.findMany({ where, select: { id: true }, orderBy });
      const index = ids.findIndex((r) => r.id === query.focusId);
      if (index >= 0) page = Math.floor(index / limit) + 1;
    }

    const yearStart = new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
    const nextYearStart = new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 1));
    const [data, total, pending, approved, lop] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where,
        include: LEAVE_REQUEST_INCLUDE,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.leaveRequest.count({ where }),
      // The number cards count everyone in view, whatever status the list is filtered to.
      this.prisma.leaveRequest.count({ where: { ...inView, status: LeaveStatus.PENDING } }),
      this.prisma.leaveRequest.count({ where: { ...inView, status: LeaveStatus.APPROVED } }),
      // Salary-cut days approved this year (WFH has no cut), the rule the LOP balance uses.
      this.prisma.leaveRequest.aggregate({
        where: {
          ...inView,
          status: LeaveStatus.APPROVED,
          leaveType: { not: LeaveType.WFH },
          startDate: { gte: yearStart, lt: nextYearStart },
        },
        _sum: { totalDays: true },
      }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      summary: {
        pending,
        approved,
        approvedLopDays: Math.max(0, lop._sum.totalDays ?? 0),
      },
    };
  }

  async getTeamCalendar(currentUser: AuthenticatedUser, month?: number, year?: number) {
    const now = new Date();
    const targetYear = year ?? now.getUTCFullYear();
    const targetMonth = month ?? now.getUTCMonth() + 1;

    const monthStart = new Date(Date.UTC(targetYear, targetMonth - 1, 1));
    const monthEnd = new Date(Date.UTC(targetYear, targetMonth, 0));

    const scopeWhere = await this.buildCalendarVisibilityWhere(currentUser);

    return this.prisma.leaveRequest.findMany({
      where: {
        ...scopeWhere,
        status: { in: [LeaveStatus.APPROVED, LeaveStatus.PENDING] },
        startDate: { lte: monthEnd },
        endDate: { gte: monthStart },
      },
      include: LEAVE_REQUEST_INCLUDE,
      orderBy: { startDate: 'asc' },
    });
  }

  private isSalesDepartment(deptName?: string | null, teamName?: string | null): boolean {
    const combined = `${deptName ?? ''} ${teamName ?? ''}`.toLowerCase();
    return combined.includes('sales');
  }

  private async getWeekOffDayForUser(userId: string): Promise<number> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        team: { select: { name: true } },
        employee: { select: { department: { select: { name: true } } } },
      },
    });
    // 1 = Monday (Sales), 0 = Sunday (Digital / other departments)
    return this.isSalesDepartment(u?.employee?.department?.name, u?.team?.name) ? 1 : 0;
  }

  /** Dates (YYYY-MM-DD) of company holidays between two days, inclusive. */
  private async getHolidayKeys(start: Date, end: Date): Promise<Set<string>> {
    const holidays = await this.prisma.companyHoliday.findMany({
      where: { date: { gte: start, lte: end } },
      select: { date: true },
    });
    return new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));
  }

  /**
   * Days of leave in a range: every day that is neither the weekly off nor a
   * company holiday. A holiday that falls on the weekly off is skipped once, not twice.
   */
  private countLeaveDays(
    start: Date,
    end: Date,
    weekOffDay: number,
    holidayKeys: Set<string>,
  ): number {
    let count = 0;
    const cursor = new Date(start);
    while (cursor <= end) {
      if (
        cursor.getUTCDay() !== weekOffDay &&
        !holidayKeys.has(cursor.toISOString().slice(0, 10))
      ) {
        count += 1;
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return count;
  }

  private countWorkingDaysExcludingWeekOff(start: Date, end: Date, weekOffDay: number): number {
    let count = 0;
    const cursor = new Date(start);
    while (cursor <= end) {
      if (cursor.getUTCDay() !== weekOffDay) {
        count += 1;
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return count;
  }

  async applyLeave(currentUser: AuthenticatedUser, dto: ApplyLeaveDto, meta: RequestMeta) {
    if (currentUser.role === AppRole.SUPER_ADMIN) {
      throw new ForbiddenException('SuperAdmin is not an employee and cannot apply for leave.');
    }

    const start = this.parseUtcDate(dto.startDate);
    const end = this.parseUtcDate(dto.endDate);

    if (end < start) {
      throw new BadRequestException('End date cannot be before start date');
    }
    if (start < todayInAppTimezone()) {
      throw new BadRequestException('Leave cannot be applied for a past date.');
    }

    const weekOffDay = await this.getWeekOffDayForUser(currentUser.id);
    const holidayKeys = await this.getHolidayKeys(start, end);

    // Leave has to start and end on a working day. Weekly offs and holidays
    // in the middle of a longer leave are fine: they are simply not counted.
    const isSingleDay = start.getTime() === end.getTime();
    const boundaries = isSingleDay
      ? [{ label: 'The selected date', day: start }]
      : [
          { label: 'The start date', day: start },
          { label: 'The end date', day: end },
        ];
    for (const { label, day } of boundaries) {
      const reason =
        day.getUTCDay() === weekOffDay
          ? `your weekly off (${weekOffDay === 1 ? 'Monday' : 'Sunday'})`
          : holidayKeys.has(day.toISOString().slice(0, 10))
            ? 'a company holiday'
            : null;
      if (reason) {
        throw new BadRequestException(
          `${label} is ${reason}. Leave cannot be applied on a weekly off or company holiday.`,
        );
      }
    }

    const effectiveWorkingDays = this.countLeaveDays(start, end, weekOffDay, holidayKeys);
    if (effectiveWorkingDays <= 0) {
      throw new BadRequestException(
        'Selected date(s) are company holidays or weekly offs. No leave application is required.',
      );
    }
    const year = start.getUTCFullYear();

    await this.ensureUserBalances(currentUser.id, year);

    const requestedType = dto.leaveType ?? LeaveType.LOP;
    const effectiveLeaveType =
      requestedType === LeaveType.HALF_DAY || requestedType === LeaveType.WFH
        ? requestedType
        : LeaveType.LOP;
    const totalDays =
      effectiveLeaveType === LeaveType.HALF_DAY
        ? effectiveWorkingDays * 0.5
        : effectiveWorkingDays;

    const requiresTeamLeadApproval = currentUser.role === AppRole.EMPLOYEE;

    const created = await this.prisma.$transaction(
      async (tx) => {
        const overlapping = await tx.leaveRequest.findFirst({
          where: {
            userId: currentUser.id,
            status: { in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] },
            startDate: { lte: end },
            endDate: { gte: start },
          },
          select: { id: true },
        });

        if (overlapping) {
          throw new ConflictException('You already have a pending or approved leave on these dates');
        }

        return tx.leaveRequest.create({
          data: {
            userId: currentUser.id,
            leaveType: effectiveLeaveType,
            startDate: start,
            endDate: end,
            totalDays,
            reason: dto.reason.trim(),
            status: LeaveStatus.PENDING,
            teamLeadStatus: requiresTeamLeadApproval
              ? ApprovalDecision.PENDING
              : ApprovalDecision.APPROVED,
            teamLeadRemarks: requiresTeamLeadApproval
              ? null
              : 'Auto-routed directly to HR',
            hrStatus: ApprovalDecision.PENDING,
          },
          include: LEAVE_REQUEST_INCLUDE,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: currentUser.id,
      actionType: 'LEAVE_APPLIED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        leaveRequestId: created.id,
        leaveType: created.leaveType,
        startDate: dto.startDate,
        endDate: dto.endDate,
        totalDays,
      },
    });

    if (requiresTeamLeadApproval) {
      const applicantTeam = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { teamId: true },
      });
      const tls = await this.prisma.user.findMany({
        where: {
          role: Role.TEAM_LEADER,
          isArchived: false,
          employmentStatus: 'ACTIVE',
          ...(applicantTeam?.teamId ? { teamId: applicantTeam.teamId } : {}),
        },
        select: { id: true },
      });
      await Promise.all(
        tls.map((tl) =>
          this.notificationsService.notifyUser(tl.id, {
            title: 'New Leave Request (Team Lead Review)',
            message: `${created.user.name} applied for ${totalDays} day(s) of ${created.leaveType} leave (${dto.startDate} to ${dto.endDate}).`,
            type: 'LEAVE_PENDING',
            link: `/leave?status=PENDING&request=${created.id}`,
          }),
        ),
      );
    } else {
      await this.notificationsService.notifyRoles(
        [Role.HR_ADMIN, Role.HR_COORDINATOR, Role.SUPER_ADMIN],
        {
          title: 'New Leave Request (HR Review)',
          message: `${created.user.name} applied for ${totalDays} day(s) of ${created.leaveType} leave (${dto.startDate} to ${dto.endDate}).`,
          type: 'LEAVE_PENDING',
          link: `/leave?status=PENDING&request=${created.id}`,
        },
      );
    }

    if (process.env.HR_WHATSAPP_PHONE) {
      const recipients = process.env.HR_WHATSAPP_PHONE.split(',')
        .map((n) => n.trim())
        .filter(Boolean);
      for (const phone of recipients) {
        void this.whatsAppService.sendTemplate(
          phone,
          'leave_request',
          [
            created.leaveType,
            String(totalDays),
            created.user.name,
            created.user.employeeId,
            dto.reason || 'No reason provided',
          ],
          'en',
        );
      }
    }

    return created;
  }

  async submitTeamLeadDecision(
    requestId: string,
    currentUser: AuthenticatedUser,
    dto: LeaveDecisionDto,
    meta: RequestMeta,
  ) {
    if (
      currentUser.role !== AppRole.TEAM_LEADER &&
      currentUser.role !== AppRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException('Only Team Lead or SuperAdmin can submit Team Lead approval');
    }

    const request = await this.prisma.leaveRequest.findUnique({
      where: { id: requestId },
      include: { user: { select: { id: true, teamId: true } } },
    });

    if (!request) {
      throw new NotFoundException('Leave request not found');
    }

    if (request.userId === currentUser.id && currentUser.role !== AppRole.SUPER_ADMIN) {
      throw new ForbiddenException('You cannot approve or reject your own leave request');
    }

    if (currentUser.role !== AppRole.SUPER_ADMIN) {
      const actor = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { teamId: true },
      });
      if (!actor?.teamId || actor.teamId !== request.user.teamId) {
        throw new ForbiddenException('You can only approve leave requests for members of your own team');
      }
    }

    return this.applyStageDecision(request.id, 'TEAM_LEAD', currentUser.id, dto, meta);
  }

  async submitHrDecision(
    requestId: string,
    currentUser: AuthenticatedUser,
    dto: LeaveDecisionDto,
    meta: RequestMeta,
  ) {
    if (
      currentUser.role !== AppRole.HR_ADMIN &&
      currentUser.role !== AppRole.HR_COORDINATOR &&
      currentUser.role !== AppRole.SUPER_ADMIN
    ) {
      throw new ForbiddenException('Only HR Admin, HR Coordinator, or SuperAdmin can submit HR approval');
    }

    const request = await this.prisma.leaveRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Leave request not found');
    }

    if (request.userId === currentUser.id && currentUser.role !== AppRole.SUPER_ADMIN) {
      throw new ForbiddenException('You cannot submit HR approval for your own leave request');
    }

    if (request.teamLeadStatus !== ApprovalDecision.APPROVED) {
      throw new BadRequestException(
        'Team Lead must approve this leave request before HR can review it.',
      );
    }

    return this.applyStageDecision(request.id, 'HR', currentUser.id, dto, meta);
  }

  async cancelLeave(requestId: string, currentUser: AuthenticatedUser, meta: RequestMeta) {
    const request = await this.prisma.leaveRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Leave request not found');
    }

    if (request.userId !== currentUser.id && currentUser.role !== AppRole.SUPER_ADMIN) {
      throw new ForbiddenException('You can only cancel your own leave request');
    }

    let wasApproved = false;
    const updated = await this.prisma.$transaction(async (tx) => {
      // Row lock first, so a cancel and an approval cannot both act on the same request.
      await tx.leaveRequest.updateMany({
        where: { id: requestId },
        data: { updatedAt: new Date() },
      });
      const current = await tx.leaveRequest.findUnique({ where: { id: requestId } });
      if (!current) {
        throw new NotFoundException('Leave request not found');
      }

      if (current.status === LeaveStatus.APPROVED) {
        if (current.startDate <= todayInAppTimezone()) {
          throw new BadRequestException(
            'This leave has already started and can no longer be cancelled.',
          );
        }
        wasApproved = true;
        await this.reverseApprovedLeave(tx, current);
      } else if (current.status !== LeaveStatus.PENDING) {
        throw new BadRequestException(`Leave request is already ${current.status}`);
      }

      return tx.leaveRequest.update({
        where: { id: requestId },
        data: { status: LeaveStatus.CANCELLED },
        include: LEAVE_REQUEST_INCLUDE,
      });
    });

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: request.userId,
      actionType: 'LEAVE_CANCELLED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      oldValuePayload: { status: wasApproved ? LeaveStatus.APPROVED : LeaveStatus.PENDING },
      newValuePayload: { leaveRequestId: requestId, status: LeaveStatus.CANCELLED },
    });

    if (wasApproved) {
      const from = updated.startDate.toISOString().slice(0, 10);
      const to = updated.endDate.toISOString().slice(0, 10);
      await this.notificationsService.notifyRoles(
        [Role.HR_ADMIN, Role.HR_COORDINATOR, Role.SUPER_ADMIN],
        {
          title: 'Approved Leave Cancelled',
          message: `${updated.user.name} cancelled an approved ${updated.leaveType} leave (${from} to ${to}).`,
          type: 'LEAVE_CANCELLED',
          link: `/leave?request=${updated.id}`,
        },
      );
    }

    return updated;
  }

  /** What each working day of an approved leave is marked as in attendance. */
  private attendanceMarkFor(leaveType: LeaveType): { status: AttendanceStatus; remarks: string } {
    if (leaveType === LeaveType.HALF_DAY) {
      return {
        status: AttendanceStatus.HALF_DAY,
        remarks: 'Approved Half Day leave (0.5 day salary deducted)',
      };
    }
    if (leaveType === LeaveType.WFH) {
      return {
        status: AttendanceStatus.WFH,
        remarks: 'Approved Work From Home (no salary deduction)',
      };
    }
    return { status: AttendanceStatus.LOP, remarks: 'Approved LOP leave (salary deducted)' };
  }

  /** Moves the used-leave count of an approved leave up or down by `days`. */
  private async adjustUsedDays(
    tx: Prisma.TransactionClient,
    leave: { userId: string; leaveType: LeaveType; startDate: Date },
    days: number,
  ) {
    if (leave.leaveType === LeaveType.WFH || days === 0) return;
    const where = {
      userId: leave.userId,
      leaveType: LeaveType.LOP,
      year: leave.startDate.getUTCFullYear(),
    };
    if (days > 0) {
      await tx.leaveBalance.updateMany({ where, data: { usedDays: { increment: days } } });
    } else {
      // Never below zero, whatever the history of the balance row.
      await tx.leaveBalance.updateMany({
        where: { ...where, usedDays: { gte: -days } },
        data: { usedDays: { decrement: -days } },
      });
    }
  }

  /** Undoes what approval did: the used-leave count and the attendance marks. */
  private async reverseApprovedLeave(
    tx: Prisma.TransactionClient,
    leave: {
      userId: string;
      leaveType: LeaveType;
      startDate: Date;
      endDate: Date;
      totalDays: number;
    },
  ) {
    await this.adjustUsedDays(tx, leave, -leave.totalDays);
    await tx.attendanceMaster.deleteMany({
      where: {
        userId: leave.userId,
        attendanceDate: { gte: leave.startDate, lte: leave.endDate },
        status: this.attendanceMarkFor(leave.leaveType).status,
      },
    });
  }

  /**
   * After holidays are added or removed between two dates, brings every pending
   * or approved leave that touches those dates back in line: the day count, the
   * used-leave count and the attendance marks. A leave left with no working day
   * is cancelled.
   */
  private async resyncLeavesAfterHolidayChange(from: Date, to: Date, actorUserId: string) {
    const affected = await this.prisma.leaveRequest.findMany({
      where: {
        status: { in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] },
        startDate: { lte: to },
        endDate: { gte: from },
      },
      select: { id: true, userId: true },
    });

    for (const { id, userId } of affected) {
      const weekOffDay = await this.getWeekOffDayForUser(userId);

      const change = await this.prisma.$transaction(async (tx) => {
        await tx.leaveRequest.updateMany({ where: { id }, data: { updatedAt: new Date() } });
        const leave = await tx.leaveRequest.findUnique({ where: { id } });
        if (
          !leave ||
          (leave.status !== LeaveStatus.PENDING && leave.status !== LeaveStatus.APPROVED)
        ) {
          return null;
        }

        const holidays = await tx.companyHoliday.findMany({
          where: { date: { gte: leave.startDate, lte: leave.endDate } },
          select: { date: true },
        });
        const holidayKeys = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));
        const workingDays = this.countLeaveDays(
          leave.startDate,
          leave.endDate,
          weekOffDay,
          holidayKeys,
        );
        const newTotal = leave.leaveType === LeaveType.HALF_DAY ? workingDays * 0.5 : workingDays;
        if (newTotal === leave.totalDays) return null;

        const isApproved = leave.status === LeaveStatus.APPROVED;

        if (newTotal <= 0) {
          if (isApproved) await this.reverseApprovedLeave(tx, leave);
          await tx.leaveRequest.update({
            where: { id },
            data: { status: LeaveStatus.CANCELLED },
          });
          return { leave, newTotal: 0, cancelled: true };
        }

        if (isApproved) {
          await this.adjustUsedDays(tx, leave, newTotal - leave.totalDays);

          // Only the days whose holiday status changed need their attendance mark fixed.
          const mark = this.attendanceMarkFor(leave.leaveType);
          const cursor = new Date(Math.max(from.getTime(), leave.startDate.getTime()));
          const last = new Date(Math.min(to.getTime(), leave.endDate.getTime()));
          while (cursor <= last) {
            const day = new Date(cursor);
            const where = { userId_attendanceDate: { userId, attendanceDate: day } };
            if (holidayKeys.has(day.toISOString().slice(0, 10))) {
              await tx.attendanceMaster.deleteMany({
                where: { userId, attendanceDate: day, status: mark.status },
              });
            } else if (day.getUTCDay() !== weekOffDay) {
              await tx.attendanceMaster.upsert({
                where,
                update: mark,
                create: { userId, attendanceDate: day, ...mark },
              });
            }
            cursor.setUTCDate(cursor.getUTCDate() + 1);
          }
        }

        await tx.leaveRequest.update({ where: { id }, data: { totalDays: newTotal } });
        return { leave, newTotal, cancelled: false };
      });

      if (!change) continue;

      const { leave, newTotal, cancelled } = change;
      const range = `${leave.startDate.toISOString().slice(0, 10)} to ${leave.endDate.toISOString().slice(0, 10)}`;
      await this.auditService.log({
        actorUserId,
        targetUserId: userId,
        actionType: cancelled ? 'LEAVE_CANCELLED_BY_HOLIDAY' : 'LEAVE_DAYS_RECALCULATED',
        oldValuePayload: { totalDays: leave.totalDays, status: leave.status },
        newValuePayload: {
          leaveRequestId: id,
          totalDays: newTotal,
          status: cancelled ? LeaveStatus.CANCELLED : leave.status,
        },
      });
      await this.notificationsService.notifyUser(userId, {
        title: cancelled ? 'Leave Cancelled (Company Holiday)' : 'Leave Days Updated',
        message: cancelled
          ? `Your ${leave.leaveType} leave (${range}) was cancelled because the date is now a company holiday. No leave is needed.`
          : `Your ${leave.leaveType} leave (${range}) now counts as ${newTotal} day(s) instead of ${leave.totalDays}, because the company holiday list changed.`,
        type: 'LEAVE_UPDATED',
        link: `/leave?request=${leave.id}`,
      });
    }
  }

  private async applyStageDecision(
    requestId: string,
    stage: 'TEAM_LEAD' | 'HR',
    actorUserId: string,
    dto: LeaveDecisionDto,
    meta: RequestMeta,
  ) {
    const decisionEnum =
      dto.decision === 'APPROVED' ? ApprovalDecision.APPROVED : ApprovalDecision.REJECTED;

    const result = await this.prisma.$transaction(async (tx) => {
      // Take the row lock before reading. A second decision on the same request
      // now waits here, then reads the first one's result and is rejected below,
      // instead of both deducting the leave balance.
      await tx.leaveRequest.updateMany({
        where: { id: requestId, status: LeaveStatus.PENDING },
        data: { updatedAt: new Date() },
      });

      const current = await tx.leaveRequest.findUnique({
        where: { id: requestId },
      });

      if (!current) {
        throw new NotFoundException('Leave request not found');
      }

      if (current.status !== LeaveStatus.PENDING) {
        throw new BadRequestException(`Leave request is already ${current.status}`);
      }

      const nextTeamLeadStatus =
        stage === 'TEAM_LEAD' ? decisionEnum : current.teamLeadStatus;
      const nextHrStatus = stage === 'HR' ? decisionEnum : current.hrStatus;

      let nextOverallStatus: LeaveStatus = LeaveStatus.PENDING;
      if (decisionEnum === ApprovalDecision.REJECTED) {
        nextOverallStatus = LeaveStatus.REJECTED;
      } else if (
        nextTeamLeadStatus === ApprovalDecision.APPROVED &&
        nextHrStatus === ApprovalDecision.APPROVED
      ) {
        nextOverallStatus = LeaveStatus.APPROVED;
      }

      if (nextOverallStatus === LeaveStatus.APPROVED) {
        await this.adjustUsedDays(tx, current, current.totalDays);

        // Sync every approved leave date into attendance_master
        const { status: attendanceStatus, remarks: attendanceRemarks } = this.attendanceMarkFor(
          current.leaveType,
        );

        const applicantMeta = await tx.user.findUnique({
          where: { id: current.userId },
          select: {
            team: { select: { name: true } },
            employee: { select: { department: { select: { name: true } } } },
          },
        });
        const weekOffDay = this.isSalesDepartment(
          applicantMeta?.employee?.department?.name,
          applicantMeta?.team?.name,
        )
          ? 1
          : 0;

        // A holiday inside the leave range stays a holiday in attendance, not a leave day.
        const holidaysInRange = await tx.companyHoliday.findMany({
          where: { date: { gte: current.startDate, lte: current.endDate } },
          select: { date: true },
        });
        const holidayKeys = new Set(
          holidaysInRange.map((h) => h.date.toISOString().slice(0, 10)),
        );

        const cursor = new Date(current.startDate);
        while (cursor <= current.endDate) {
          const day = new Date(cursor);
          if (
            day.getUTCDay() !== weekOffDay &&
            !holidayKeys.has(day.toISOString().slice(0, 10))
          ) {
            await tx.attendanceMaster.upsert({
              where: {
                userId_attendanceDate: {
                  userId: current.userId,
                  attendanceDate: day,
                },
              },
              update: {
                status: attendanceStatus,
                remarks: attendanceRemarks,
              },
              create: {
                userId: current.userId,
                attendanceDate: day,
                status: attendanceStatus,
                remarks: attendanceRemarks,
              },
            });
          }
          cursor.setUTCDate(cursor.getUTCDate() + 1);
        }
      }

      const stageUpdate: Prisma.LeaveRequestUpdateInput =
        stage === 'TEAM_LEAD'
          ? {
              teamLeadStatus: decisionEnum,
              teamLeadApprovedBy: { connect: { id: actorUserId } },
              teamLeadApprovedAt: new Date(),
              teamLeadRemarks: dto.remarks?.trim() ?? null,
              status: nextOverallStatus,
            }
          : {
              hrStatus: decisionEnum,
              hrApprovedBy: { connect: { id: actorUserId } },
              hrApprovedAt: new Date(),
              hrRemarks: dto.remarks?.trim() ?? null,
              status: nextOverallStatus,
            };

      return tx.leaveRequest.update({
        where: { id: requestId },
        data: stageUpdate,
        include: LEAVE_REQUEST_INCLUDE,
      });
    });

    let actionType = `LEAVE_${stage}_APPROVED`;
    if (result.status === LeaveStatus.REJECTED) {
      actionType = `LEAVE_${stage}_REJECTED`;
    } else if (result.status === LeaveStatus.APPROVED) {
      actionType = 'LEAVE_APPROVED_FINAL';
    }

    await this.auditService.log({
      actorUserId,
      targetUserId: result.userId,
      actionType,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        leaveRequestId: result.id,
        stage,
        decision: dto.decision,
        finalStatus: result.status,
        remarks: dto.remarks ?? null,
      },
    });

    if (result.status === LeaveStatus.REJECTED) {
      const rejectMsg = `Your ${result.leaveType} leave request was rejected.${dto.remarks ? ` Reason: ${dto.remarks}` : ''}`;
      await this.notificationsService.notifyUser(result.userId, {
        title: `Leave Request Rejected (${stage === 'TEAM_LEAD' ? 'Team Lead' : 'HR'})`,
        message: rejectMsg,
        type: 'LEAVE_REJECTED',
        link: `/leave?request=${result.id}`,
      });
      void this.whatsAppService.sendTemplate(
        result.user.phone,
        'leave_status_update',
        [
          result.user.name,
          result.leaveType,
          String(result.totalDays),
          `rejected by ${stage === 'TEAM_LEAD' ? 'Team Lead' : 'HR'}`,
          dto.remarks || 'Please check HRMS for details.',
        ],
        'en',
      );
    } else if (result.status === LeaveStatus.APPROVED) {
      const approveMsg = `Your ${result.leaveType} leave request (${result.totalDays} day(s)) has been approved by HR.`;
      await this.notificationsService.notifyUser(result.userId, {
        title: 'Leave Request Approved',
        message: approveMsg,
        type: 'LEAVE_APPROVED',
        link: `/leave?request=${result.id}`,
      });
      void this.whatsAppService.sendTemplate(
        result.user.phone,
        'leave_status_update',
        [
          result.user.name,
          result.leaveType,
          String(result.totalDays),
          'approved by HR',
          dto.remarks || 'Please check HRMS for details.',
        ],
        'en',
      );
    } else if (stage === 'TEAM_LEAD') {
      await this.notificationsService.notifyUser(result.userId, {
        title: 'Leave Approved by Team Lead',
        message: `Your ${result.leaveType} leave request was approved by Team Lead and forwarded to HR for final approval.`,
        type: 'LEAVE_PROGRESS',
        link: `/leave?request=${result.id}`,
      });
      await this.notificationsService.notifyRoles(
        [Role.HR_ADMIN, Role.HR_COORDINATOR, Role.SUPER_ADMIN],
        {
          title: 'Leave Request Ready for HR Approval',
          message: `${result.user.name}'s ${result.leaveType} leave (${result.totalDays} day(s)) was approved by Team Lead and awaits HR decision.`,
          type: 'LEAVE_PENDING',
          link: `/leave?status=PENDING&request=${result.id}`,
        },
      );
    }

    return result;
  }

  private async ensureUserBalances(userId: string, year: number) {
    const existing = await this.prisma.leaveBalance.findMany({
      where: { userId, year },
      select: { leaveType: true },
    });
    const existingTypes = new Set(existing.map((b) => b.leaveType));

    const missing = (Object.keys(DEFAULT_ALLOCATIONS) as LeaveType[]).filter(
      (lt) => !existingTypes.has(lt),
    );

    if (missing.length > 0) {
      await this.prisma.leaveBalance.createMany({
        data: missing.map((leaveType) => ({
          userId,
          leaveType,
          year,
          allocatedDays: DEFAULT_ALLOCATIONS[leaveType],
          usedDays: 0,
          remainingDays: DEFAULT_ALLOCATIONS[leaveType],
        })),
        skipDuplicates: true,
      });
    }
  }

  private async buildVisibilityWhere(
    currentUser: AuthenticatedUser,
  ): Promise<Prisma.LeaveRequestWhereInput> {
    if (
      currentUser.role === AppRole.SUPER_ADMIN ||
      currentUser.role === AppRole.HR_ADMIN ||
      currentUser.role === AppRole.HR_COORDINATOR
    ) {
      return {
        OR: [
          { userId: currentUser.id },
          { teamLeadStatus: ApprovalDecision.APPROVED },
        ],
      };
    }

    if (currentUser.role === AppRole.TEAM_LEADER) {
      const actor = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { teamId: true },
      });

      if (actor?.teamId) {
        return {
          OR: [
            { userId: currentUser.id },
            { user: { ...currentTeamMemberWhere(actor.teamId), role: Role.EMPLOYEE } },
          ],
        };
      }
    }

    return { userId: currentUser.id };
  }

  private async buildCalendarVisibilityWhere(
    currentUser: AuthenticatedUser,
  ): Promise<Prisma.LeaveRequestWhereInput> {
    if (
      currentUser.role === AppRole.SUPER_ADMIN ||
      currentUser.role === AppRole.HR_ADMIN ||
      currentUser.role === AppRole.HR_COORDINATOR
    ) {
      return {
        OR: [
          { userId: currentUser.id },
          { teamLeadStatus: ApprovalDecision.APPROVED },
        ],
      };
    }

    if (currentUser.role === AppRole.TEAM_LEADER) {
      const actor = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { teamId: true },
      });

      if (actor?.teamId) {
        return {
          OR: [
            { userId: currentUser.id },
            {
              user: currentTeamMemberWhere(actor.teamId),
            },
          ],
        };
      }
    }

    return { userId: currentUser.id };
  }

  private parseUtcDate(value: string): Date {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Invalid date format: ${value}`);
    }
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }

  async getHolidays() {
    return this.prisma.companyHoliday.findMany({
      orderBy: { date: 'asc' },
    });
  }

  async createHoliday(
    body: { date: string; endDate?: string; title: string },
    actorUserId: string,
    meta?: RequestMeta,
  ) {
    const start = new Date(`${body.date}T00:00:00.000Z`);
    const end = new Date(`${body.endDate || body.date}T00:00:00.000Z`);
    const createdList = [];
    for (const d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
      const dayDate = new Date(d);
      const item = await this.prisma.companyHoliday.upsert({
        where: { date: dayDate },
        update: { title: body.title.trim() },
        create: {
          date: dayDate,
          title: body.title.trim(),
          createdById: actorUserId,
        },
      });
      createdList.push(item);
    }

    await this.resyncLeavesAfterHolidayChange(start, end, actorUserId);

    const first = createdList[0];
    const isMultiDay = Boolean(body.endDate && body.endDate !== body.date);

    await this.auditService.log({
      actorUserId,
      actionType: 'HOLIDAY_MARKED',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      newValuePayload: {
        id: first?.id,
        date: body.date,
        endDate: body.endDate || body.date,
        title: body.title.trim(),
        days: createdList.length,
      },
    });

    const activeUsers = await this.prisma.user.findMany({
      where: { isArchived: false },
      select: { id: true },
    });
    const fmt = (s: string) => s.split('-').reverse().join('-');
    const dateText = isMultiDay
      ? `from ${fmt(body.date)} to ${fmt(body.endDate!)}`
      : `on ${fmt(body.date)}`;
    await Promise.all(
      activeUsers.map((u) =>
        this.notificationsService.notifyUser(u.id, {
          title: 'Company Holiday Announced',
          message: `${body.title.trim()} has been marked as a company holiday ${dateText}.`,
          type: 'HOLIDAY_ANNOUNCED',
          link: '/leave?tab=calendar',
        }),
      ),
    );
    return first;
  }

  async deleteHoliday(id: string, actorUserId: string, meta?: RequestMeta) {
    const existing = await this.prisma.companyHoliday.findUnique({ where: { id } });
    if (!existing) return { success: true };
    const deleted = await this.prisma.companyHoliday.delete({ where: { id } });
    await this.auditService.log({
      actorUserId,
      actionType: 'HOLIDAY_REMOVED',
      ipAddress: meta?.ipAddress,
      userAgent: meta?.userAgent,
      oldValuePayload: { id: deleted.id, date: deleted.date, title: deleted.title },
    });
    // The day is a working day again, so leaves across it count it once more.
    await this.resyncLeavesAfterHolidayChange(deleted.date, deleted.date, actorUserId);

    const activeUsers = await this.prisma.user.findMany({
      where: { isArchived: false },
      select: { id: true },
    });
    const dateText = deleted.date.toISOString().slice(0, 10).split('-').reverse().join('-');
    await Promise.all(
      activeUsers.map((u) =>
        this.notificationsService.notifyUser(u.id, {
          title: 'Company Holiday Removed',
          message: `${deleted.title} on ${dateText} is no longer a company holiday. It is a working day now.`,
          type: 'HOLIDAY_REMOVED',
          link: '/leave?tab=calendar',
        }),
      ),
    );
    return { success: true };
  }
}
