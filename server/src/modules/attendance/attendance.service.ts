import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { APP_TIMEZONE, todayInAppTimezone } from '../../core/config/app.config.js';
import {
  ApprovalDecision,
  AttendanceStatus,
  EmploymentStatus,
  Prisma,
  PunchDirection,
  PunchSource,
  Role,
} from '@prisma/client';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { calculateDistanceMeters } from '../../shared/utils/geo.util.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { HardwarePunchDto } from './dto/hardware-punch.dto.js';
import type { QueryAttendanceDto } from './dto/query-attendance.dto.js';
import type { RegularizationDecisionDto } from './dto/regularization-decision.dto.js';
import type { RegularizeAttendanceDto } from './dto/regularize-attendance.dto.js';
import type { SitePunchDto } from './dto/site-punch.dto.js';
import { type BiometricDay, buildDayRecord } from './agent/biometric-ingest.js';
import { isSalesStaff, latePolicies, latePolicyFor } from './late-policy.js';

/** Who started a job by hand, as opposed to the scheduler. */
export interface ManualTrigger {
  actorUserId: string;
  meta: RequestMeta;
}

const MAX_GEOFENCE_METERS = 300;
// Policy is 9 h for a full day; 8.5 h includes 30 minutes of grace.
const FULL_DAY_HOURS = 8.5;
const HALF_DAY_HOURS = 4.0;
/** Rows written by a device sync (the biometric agent, or the legacy CP TAMS sync). */
const DEVICE_SYNC_REMARK_PREFIX = 'Synced from';

/** A person whose punches today were just saved; shown in the node's console. */
export interface BiometricPerson {
  enroll: string;
  employeeId: string;
  name: string;
  department: string;
  late: boolean;
}
// One HR list request covers a month for the whole company (~45 people x 31 days).
const MASTER_RANGE_MAX_ROWS = 5000;
const MASTER_DEFAULT_MAX_ROWS = 200;

const USER_SUMMARY_SELECT = {
  id: true,
  employeeId: true,
  name: true,
  email: true,
  role: true,
  teamId: true,
  team: { select: { id: true, name: true } },
  employee: { select: { department: { select: { id: true, name: true } } } },
} satisfies Prisma.UserSelect;

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  /**
   * Stream 1: Office Facial Scan Hardware Webhook (Tier 1 Append-Only)
   */
  async recordHardwarePunch(dto: HardwarePunchDto, meta: RequestMeta) {
    if (dto.faceConfidence !== undefined) {
      const normalized = dto.faceConfidence <= 1 ? dto.faceConfidence * 100 : dto.faceConfidence;
      if (normalized < 85) {
        throw new BadRequestException(
          `Facial confidence too low (${normalized.toFixed(1)}%). Minimum 85% required.`,
        );
      }
    }

    const user = await this.prisma.user.findUnique({
      where: { employeeId: dto.employeeId },
      select: { id: true, employeeId: true, role: true, isArchived: true, employmentStatus: true },
    });

    if (!user || user.isArchived || user.employmentStatus === EmploymentStatus.ARCHIVED) {
      throw new NotFoundException(`Active employee "${dto.employeeId}" not found`);
    }
    if (user.role === Role.SUPER_ADMIN) {
      throw new BadRequestException('SuperAdmin is not an employee and does not record attendance.');
    }

    const punchTime = dto.timestamp ? new Date(dto.timestamp) : new Date();

    const rawLog = await this.prisma.attendanceRawLog.create({
      data: {
        userId: user.id,
        source: PunchSource.FACIAL_DEVICE,
        direction: dto.direction,
        rawTimestamp: punchTime,
        deviceIp: dto.deviceIp ?? meta.ipAddress,
        faceConfidence: dto.faceConfidence,
        status: 'VALIDATED',
      },
      include: { user: { select: USER_SUMMARY_SELECT } },
    });

    await this.reconcileUserDay(user.id, this.toUtcDay(punchTime));
    return rawLog;
  }

  /**
   * Stream 2: Field Sales CRM Mobile GPS Site Visit Punch (<= 300m Geofence)
   */
  async recordSiteVisitPunch(currentUser: AuthenticatedUser, dto: SitePunchDto) {
    if (currentUser.role === AppRole.SUPER_ADMIN) {
      throw new ForbiddenException('SuperAdmin is not an employee and does not record attendance.');
    }

    const distanceMeters = calculateDistanceMeters(
      dto.latitude,
      dto.longitude,
      dto.projectLat,
      dto.projectLng,
    );

    if (distanceMeters > MAX_GEOFENCE_METERS) {
      throw new BadRequestException(
        `Outside project geofence: ${Math.round(distanceMeters)}m away (maximum ${MAX_GEOFENCE_METERS}m allowed).`,
      );
    }

    const now = new Date();

    const result = await this.prisma.$transaction(async (tx) => {
      const rawLog = await tx.attendanceRawLog.create({
        data: {
          userId: currentUser.id,
          source: PunchSource.SITE_VISIT_GPS,
          direction: dto.direction,
          rawTimestamp: now,
          latitude: dto.latitude,
          longitude: dto.longitude,
          projectId: dto.projectId,
          status: 'VALIDATED',
        },
      });

      let siteVisit;
      if (dto.direction === PunchDirection.IN) {
        siteVisit = await tx.siteVisit.create({
          data: {
            userId: currentUser.id,
            projectId: dto.projectId,
            projectName: dto.projectName,
            leadId: dto.leadId,
            checkInTime: now,
            checkInLat: dto.latitude,
            checkInLng: dto.longitude,
            distanceMeters: Math.round(distanceMeters),
            notes: dto.notes,
            status: 'VALIDATED',
          },
          include: { user: { select: USER_SUMMARY_SELECT } },
        });
      } else {
        const openVisit = await tx.siteVisit.findFirst({
          where: {
            userId: currentUser.id,
            projectId: dto.projectId,
            checkOutTime: null,
          },
          orderBy: { checkInTime: 'desc' },
        });

        if (openVisit) {
          siteVisit = await tx.siteVisit.update({
            where: { id: openVisit.id },
            data: {
              checkOutTime: now,
              checkOutLat: dto.latitude,
              checkOutLng: dto.longitude,
              notes: dto.notes ?? openVisit.notes,
            },
            include: { user: { select: USER_SUMMARY_SELECT } },
          });
        } else {
          siteVisit = await tx.siteVisit.create({
            data: {
              userId: currentUser.id,
              projectId: dto.projectId,
              projectName: dto.projectName,
              leadId: dto.leadId,
              checkInTime: now,
              checkOutTime: now,
              checkInLat: dto.latitude,
              checkInLng: dto.longitude,
              checkOutLat: dto.latitude,
              checkOutLng: dto.longitude,
              distanceMeters: Math.round(distanceMeters),
              notes: dto.notes,
              status: 'VALIDATED',
            },
            include: { user: { select: USER_SUMMARY_SELECT } },
          });
        }
      }

      return { rawLog, siteVisit };
    });

    await this.reconcileUserDay(currentUser.id, this.toUtcDay(now));
    return result;
  }

  async getRawLogs(currentUser: AuthenticatedUser, query: QueryAttendanceDto) {
    const scopeWhere = await this.buildUserScope(currentUser);
    const dateFilter = this.buildDateRange(query.startDate, query.endDate);

    return this.prisma.attendanceRawLog.findMany({
      where: {
        ...scopeWhere,
        ...(dateFilter ? { rawTimestamp: dateFilter } : {}),
      },
      include: { user: { select: USER_SUMMARY_SELECT } },
      orderBy: { rawTimestamp: 'desc' },
      take: 200,
    });
  }

  async getMasterRecords(currentUser: AuthenticatedUser, query: QueryAttendanceDto) {
    // `mine` only ever narrows to the caller's own rows.
    const scopeWhere = query.mine ? { userId: currentUser.id } : await this.buildUserScope(currentUser);
    const dateFilter = this.buildDateRange(query.startDate, query.endDate);

    const where = {
      ...scopeWhere,
      ...(query.status ? { status: query.status } : {}),
      ...(dateFilter ? { attendanceDate: dateFilter } : {}),
    };

    if (query.page !== undefined || query.limit !== undefined) {
      const page = Math.max(1, query.page ?? 1);
      const limit = Math.min(100, Math.max(1, query.limit ?? 10));
      const [data, total] = await Promise.all([
        this.prisma.attendanceMaster.findMany({
          where,
          include: { user: { select: USER_SUMMARY_SELECT } },
          orderBy: [{ attendanceDate: 'desc' }, { user: { employeeId: 'asc' } }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        this.prisma.attendanceMaster.count({ where }),
      ]);
      return {
        data,
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    }

    return this.prisma.attendanceMaster.findMany({
      where,
      include: { user: { select: USER_SUMMARY_SELECT } },
      orderBy: [{ attendanceDate: 'desc' }, { user: { employeeId: 'asc' } }],
      // With a date range the caller asked for exactly that window (e.g. a month), so
      // return all of it; a 200-row cap cut whole days off for HR, who see everyone.
      take: dateFilter ? MASTER_RANGE_MAX_ROWS : MASTER_DEFAULT_MAX_ROWS,
    });
  }

  async getSiteVisits(currentUser: AuthenticatedUser, query: QueryAttendanceDto) {
    const scopeWhere = await this.buildUserScope(currentUser);
    const dateFilter = this.buildDateRange(query.startDate, query.endDate);

    return this.prisma.siteVisit.findMany({
      where: {
        ...scopeWhere,
        ...(dateFilter ? { checkInTime: dateFilter } : {}),
      },
      include: { user: { select: USER_SUMMARY_SELECT } },
      orderBy: { checkInTime: 'desc' },
      take: 100,
    });
  }

  async requestRegularization(
    currentUser: AuthenticatedUser,
    dto: RegularizeAttendanceDto,
    meta: RequestMeta,
  ) {
    if (currentUser.role === AppRole.SUPER_ADMIN) {
      throw new ForbiddenException(
        'SuperAdmin is not an employee and cannot request attendance regularization.',
      );
    }

    const day = this.toUtcDay(new Date(dto.attendanceDate));

    const created = await this.prisma.attendanceRegularization.create({
      data: {
        userId: currentUser.id,
        attendanceDate: day,
        requestedIn: dto.requestedIn ? new Date(dto.requestedIn) : null,
        requestedOut: dto.requestedOut ? new Date(dto.requestedOut) : null,
        reason: dto.reason.trim(),
        status: ApprovalDecision.PENDING,
      },
      include: {
        user: { select: USER_SUMMARY_SELECT },
        reviewedBy: { select: { id: true, name: true, email: true } },
      },
    });

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: currentUser.id,
      actionType: 'ATTENDANCE_REGULARIZATION_REQUESTED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: { regularizationId: created.id, attendanceDate: dto.attendanceDate },
    });

    const regNotice = {
      title: 'Attendance Regularization Request',
      message: `${created.user.name} (${created.user.employeeId}) requested attendance regularization for ${dto.attendanceDate}.`,
      type: 'ATTENDANCE_REGULARIZATION',
      link: '/attendance?tab=regularizations',
    };
    await this.notificationsService.notifyRoles([Role.HR_ADMIN, Role.HR_COORDINATOR], regNotice);

    // Only the requester's own Team Lead(s) can review it, so only they are told.
    const requester = await this.prisma.user.findUnique({
      where: { id: currentUser.id },
      select: { teamId: true },
    });
    if (requester?.teamId) {
      const teamLeads = await this.prisma.user.findMany({
        where: {
          role: Role.TEAM_LEADER,
          teamId: requester.teamId,
          id: { not: currentUser.id },
          isArchived: false,
          employmentStatus: { in: ['ACTIVE', 'ON_NOTICE'] },
        },
        select: { id: true },
      });
      for (const tl of teamLeads) {
        await this.notificationsService.notifyUser(tl.id, regNotice);
      }
    }

    return created;
  }

  async getRegularizations(currentUser: AuthenticatedUser) {
    const scopeWhere = await this.buildUserScope(currentUser);
    return this.prisma.attendanceRegularization.findMany({
      where: scopeWhere,
      include: {
        user: { select: USER_SUMMARY_SELECT },
        reviewedBy: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async decideRegularization(
    id: string,
    currentUser: AuthenticatedUser,
    dto: RegularizationDecisionDto,
    meta: RequestMeta,
  ) {
    if (
      currentUser.role !== AppRole.SUPER_ADMIN &&
      currentUser.role !== AppRole.HR_ADMIN &&
      currentUser.role !== AppRole.HR_COORDINATOR &&
      currentUser.role !== AppRole.TEAM_LEADER
    ) {
      throw new ForbiddenException('Not authorized to review attendance regularizations');
    }

    const reg = await this.prisma.attendanceRegularization.findUnique({
      where: { id },
      include: { user: { select: { id: true, teamId: true } } },
    });

    if (!reg) {
      throw new NotFoundException('Regularization request not found');
    }

    if (reg.status !== ApprovalDecision.PENDING) {
      throw new BadRequestException(`Regularization is already ${reg.status}`);
    }

    if (reg.userId === currentUser.id && currentUser.role !== AppRole.SUPER_ADMIN) {
      throw new ForbiddenException('You cannot approve your own regularization request');
    }

    if (currentUser.role === AppRole.TEAM_LEADER) {
      const actor = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { teamId: true },
      });
      if (!actor?.teamId || actor.teamId !== reg.user.teamId) {
        throw new ForbiddenException('You can only review regularizations for your own team');
      }
    }

    const decisionEnum =
      dto.decision === 'APPROVED' ? ApprovalDecision.APPROVED : ApprovalDecision.REJECTED;

    const updated = await this.prisma.$transaction(async (tx) => {
      const updatedReg = await tx.attendanceRegularization.update({
        where: { id },
        data: {
          status: decisionEnum,
          reviewedById: currentUser.id,
          reviewedAt: new Date(),
          remarks: dto.remarks?.trim() ?? null,
        },
        include: {
          user: { select: USER_SUMMARY_SELECT },
          reviewedBy: { select: { id: true, name: true, email: true } },
        },
      });

      if (decisionEnum === ApprovalDecision.APPROVED) {
        let totalHours = 8.5;
        if (reg.requestedIn && reg.requestedOut) {
          const diff = (reg.requestedOut.getTime() - reg.requestedIn.getTime()) / 3_600_000;
          totalHours = Math.max(0, Number(diff.toFixed(2)));
        }
        const status = this.resolveStatus(totalHours);

        await tx.attendanceMaster.upsert({
          where: {
            userId_attendanceDate: {
              userId: reg.userId,
              attendanceDate: reg.attendanceDate,
            },
          },
          update: {
            firstPunchIn: reg.requestedIn ?? undefined,
            lastPunchOut: reg.requestedOut ?? undefined,
            totalWorkHours: totalHours,
            officeHours: totalHours,
            status,
            isLate: false,
            remarks: `Regularized: ${reg.reason}`,
          },
          create: {
            userId: reg.userId,
            attendanceDate: reg.attendanceDate,
            firstPunchIn: reg.requestedIn,
            lastPunchOut: reg.requestedOut,
            totalWorkHours: totalHours,
            officeHours: totalHours,
            status,
            isLate: false,
            remarks: `Regularized: ${reg.reason}`,
          },
        });
      }

      return updatedReg;
    });

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: reg.userId,
      actionType: `ATTENDANCE_REGULARIZATION_${dto.decision}`,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: { regularizationId: id, decision: dto.decision },
    });

    await this.notificationsService.notifyUser(reg.userId, {
      title: `Attendance Regularization ${dto.decision}`,
      message: `Your attendance regularization request was ${dto.decision.toLowerCase()}.${dto.remarks ? ` Remarks: ${dto.remarks}` : ''}`,
      type: `ATTENDANCE_${dto.decision}`,
      link: '/attendance?tab=regularizations',
    });

    return updated;
  }

  /** The signed-in user's late cutoff, and both groups' rules, for the attendance page. */
  async getLatePolicy(userId: string) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { team: { select: { name: true } }, employee: { select: { department: { select: { name: true } } } } },
    });
    const all = latePolicies();
    return { mine: latePolicyFor(u?.employee?.department?.name, u?.team?.name), sales: all.sales, default: all.default };
  }

  /**
   * Automated latecomer engine. Each employee has their own cutoff from .env
   * (late-policy.ts): 9:30 + grace for most, 10:00 for Sales. A run flags only
   * people whose cutoff has already passed and who have no punch yet, so it
   * runs every few minutes through the morning and picks up each group on
   * time. Working days: Monday is week off for Sales, Sunday for everyone else;
   * company holidays are skipped for everyone.
   */
  @Cron(process.env.CRON_ATTENDANCE_LATECOMER || '*/5 9-11 * * *', { timeZone: APP_TIMEZONE })
  async runLatecomerScan(trigger?: ManualTrigger) {
    const today = todayInAppTimezone();
    const tomorrow = new Date(today);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

    const holidayToday = await this.prisma.companyHoliday.findUnique({
      where: { date: today },
      select: { id: true },
    });
    if (holidayToday) {
      if (trigger) this.logger.log('Latecomer scan skipped: company holiday.');
      return { flaggedCount: 0 };
    }

    const activeUsers = await this.prisma.user.findMany({
      where: {
        isArchived: false,
        employmentStatus: EmploymentStatus.ACTIVE,
        role: { not: Role.SUPER_ADMIN },
      },
      select: {
        id: true,
        employeeId: true,
        team: { select: { name: true } },
        employee: { select: { department: { select: { name: true } } } },
      },
    });

    const todayDow = today.getUTCDay();
    const nowMinutes = minutesNowInAppTimezone();
    let flaggedCount = 0;

    for (const u of activeUsers) {
      const deptName = u.employee?.department?.name;
      const teamName = u.team?.name;
      const weekOffDay = isSalesStaff(deptName, teamName) ? 1 : 0;
      if (todayDow === weekOffDay) continue;
      const policy = latePolicyFor(deptName, teamName);
      if (nowMinutes <= policy.cutoffMinutes) continue; // still on time
      const [punchCount, master] = await Promise.all([
        this.prisma.attendanceRawLog.count({
          where: {
            userId: u.id,
            rawTimestamp: { gte: today, lt: tomorrow },
          },
        }),
        this.prisma.attendanceMaster.findUnique({
          where: { userId_attendanceDate: { userId: u.id, attendanceDate: today } },
        }),
      ]);

      if (
        punchCount === 0 &&
        !master?.firstPunchIn &&
        !master?.isLate && // already flagged by an earlier run

        master?.status !== AttendanceStatus.PRESENT &&
        master?.status !== AttendanceStatus.WFH &&
        master?.status !== AttendanceStatus.HALF_DAY &&
        master?.status !== AttendanceStatus.ON_LEAVE &&
        master?.status !== AttendanceStatus.LOP
      ) {
        const where = { userId_attendanceDate: { userId: u.id, attendanceDate: today } };
        const lateFlag = { isLate: true, remarks: `Latecomer Alert (No punch by ${policy.cutoffLabel})` };
        try {
          await this.prisma.attendanceMaster.upsert({
            where,
            update: lateFlag,
            create: {
              userId: u.id,
              attendanceDate: today,
              status: AttendanceStatus.ABSENT,
              ...lateFlag,
            },
          });
        } catch (error) {
          // Another copy of the server running the same scan created the row a
          // moment earlier. The row exists now, so flag it and carry on with the rest.
          const isDuplicate =
            error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
          if (!isDuplicate) throw error;
          await this.prisma.attendanceMaster.update({ where, data: lateFlag });
        }
        flaggedCount++;
      }
    }

    if (flaggedCount > 0 || trigger) {
      this.logger.log(`Latecomer scan complete: ${flaggedCount} employee(s) flagged.`);
    }
    await this.logManualTrigger('ATTENDANCE_LATECOMER_SCAN_TRIGGERED', trigger, {
      date: today.toISOString().slice(0, 10),
      flaggedCount,
    });
    return { flaggedCount };
  }

  /**
   * 00:05 AM Daily Midnight Reconciliation
   */
  @Cron(process.env.CRON_ATTENDANCE_MIDNIGHT || '5 0 * * *', { timeZone: APP_TIMEZONE })
  async runMidnightReconciliation() {
    // Runs just after midnight India time, when the UTC date is still "yesterday".
    const yesterday = todayInAppTimezone();
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    return this.reconcileAllForDate(yesterday);
  }

  /** Scheduled runs pass no trigger and are not audited; a person starting one is. */
  private async logManualTrigger(
    actionType: string,
    trigger: ManualTrigger | undefined,
    result: Record<string, string | number>,
  ) {
    if (!trigger) return;
    await this.auditService.log({
      actorUserId: trigger.actorUserId,
      actionType,
      ipAddress: trigger.meta.ipAddress,
      userAgent: trigger.meta.userAgent,
      newValuePayload: result,
    });
  }

  async reconcileAllForDate(targetDate?: string | Date, trigger?: ManualTrigger) {
    const day = this.toUtcDay(targetDate ? new Date(targetDate) : new Date());
    const activeUsers = await this.prisma.user.findMany({
      where: {
        isArchived: false,
        employmentStatus: EmploymentStatus.ACTIVE,
        role: { not: Role.SUPER_ADMIN },
      },
      select: { id: true },
    });

    const results = [];
    for (const u of activeUsers) {
      results.push(await this.reconcileUserDay(u.id, day));
    }
    const finalizedCount = await this.finalizeDeviceSyncedDay(day);
    const summary = {
      date: day.toISOString().slice(0, 10),
      reconciledCount: results.length,
      finalizedCount,
    };
    await this.logManualTrigger('ATTENDANCE_RECONCILE_TRIGGERED', trigger, summary);
    return summary;
  }

  /**
   * Device syncs write PRESENT while the day is still going (hours keep growing).
   * Once the day is over, set the real status from the hours worked:
   * >= 8.5 h full day, >= 4 h half day, less is absent; a single punch (no out) is a half day.
   * Only touches device-synced PRESENT rows, so leave, LOP, WFH and HR-regularized
   * rows are never changed. Returns how many rows changed.
   */
  async finalizeDeviceSyncedDay(day: Date): Promise<number> {
    if (day >= todayInAppTimezone()) return 0;
    const rows = await this.prisma.attendanceMaster.findMany({
      where: {
        attendanceDate: day,
        status: AttendanceStatus.PRESENT,
        firstPunchIn: { not: null },
        remarks: { startsWith: DEVICE_SYNC_REMARK_PREFIX },
      },
      select: { id: true, totalWorkHours: true, lastPunchOut: true },
    });
    let changed = 0;
    for (const r of rows) {
      const status = this.deviceDayStatus(r.totalWorkHours, !!r.lastPunchOut);
      if (status === AttendanceStatus.PRESENT) continue;
      await this.prisma.attendanceMaster.update({ where: { id: r.id }, data: { status } });
      changed++;
    }
    if (changed) {
      this.logger.log(`Finalized ${changed} device-synced row(s) for ${day.toISOString().slice(0, 10)}.`);
    }
    return changed;
  }

  /** Final status for a completed day from a device: a lone punch (no out) counts as a half day. */
  private deviceDayStatus(totalHours: number, hasOutPunch: boolean): AttendanceStatus {
    return hasOutPunch ? this.resolveStatus(totalHours) : AttendanceStatus.HALF_DAY;
  }

  async reconcileUserDay(userId: string, day: Date) {
    const existing = await this.prisma.attendanceMaster.findUnique({
      where: { userId_attendanceDate: { userId, attendanceDate: day } },
    });

    // Preserve approved Leave / LOP records synced from LeaveModule
    if (
      existing?.status === AttendanceStatus.ON_LEAVE ||
      existing?.status === AttendanceStatus.LOP
    ) {
      return existing;
    }

    const nextDay = new Date(day);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);

    const [rawLogs, siteVisits] = await Promise.all([
      this.prisma.attendanceRawLog.findMany({
        where: {
          userId,
          rawTimestamp: { gte: day, lt: nextDay },
        },
        orderBy: { rawTimestamp: 'asc' },
      }),
      this.prisma.siteVisit.findMany({
        where: {
          userId,
          checkInTime: { gte: day, lt: nextDay },
          checkOutTime: { not: null },
        },
      }),
    ]);

    if (rawLogs.length === 0) {
      return existing ?? null;
    }

    const firstPunchIn = rawLogs[0].rawTimestamp;
    const lastPunchOut = rawLogs[rawLogs.length - 1].rawTimestamp;

    const officeLogs = rawLogs.filter((l) => l.source !== PunchSource.SITE_VISIT_GPS);
    let officeHours = 0;
    if (officeLogs.length >= 2) {
      const diffMs =
        officeLogs[officeLogs.length - 1].rawTimestamp.getTime() -
        officeLogs[0].rawTimestamp.getTime();
      officeHours = Math.max(0, Number((diffMs / 3_600_000).toFixed(2)));
    }

    const siteVisitHours = Number(
      siteVisits
        .reduce((sum, sv) => {
          if (!sv.checkOutTime) return sum;
          return sum + Math.max(0, (sv.checkOutTime.getTime() - sv.checkInTime.getTime()) / 3_600_000);
        }, 0)
        .toFixed(2),
    );

    const totalWorkHours = Number((officeHours + siteVisitHours).toFixed(2));
    const status =
      rawLogs.length === 1 && totalWorkHours === 0
        ? AttendanceStatus.HALF_DAY
        : this.resolveStatus(totalWorkHours);

    return this.prisma.attendanceMaster.upsert({
      where: { userId_attendanceDate: { userId, attendanceDate: day } },
      update: {
        firstPunchIn,
        lastPunchOut,
        officeHours,
        siteVisitHours,
        totalWorkHours,
        status,
      },
      create: {
        userId,
        attendanceDate: day,
        firstPunchIn,
        lastPunchOut,
        officeHours,
        siteVisitHours,
        totalWorkHours,
        status,
      },
    });
  }

  private resolveStatus(totalHours: number): AttendanceStatus {
    if (totalHours >= FULL_DAY_HOURS) return AttendanceStatus.PRESENT;
    if (totalHours >= HALF_DAY_HOURS) return AttendanceStatus.HALF_DAY;
    return AttendanceStatus.ABSENT;
  }

  private async buildUserScope(
    currentUser: AuthenticatedUser,
  ): Promise<{ userId?: string; OR?: Array<Record<string, unknown>> }> {
    if (
      currentUser.role === AppRole.SUPER_ADMIN ||
      currentUser.role === AppRole.HR_ADMIN ||
      currentUser.role === AppRole.HR_COORDINATOR
    ) {
      return {};
    }

    if (currentUser.role === AppRole.TEAM_LEADER) {
      const actor = await this.prisma.user.findUnique({
        where: { id: currentUser.id },
        select: { teamId: true },
      });
      if (actor?.teamId) {
        return {
          OR: [{ userId: currentUser.id }, { user: { teamId: actor.teamId } }],
        };
      }
    }

    return { userId: currentUser.id };
  }

  private buildDateRange(startDate?: string, endDate?: string) {
    if (!startDate && !endDate) return undefined;
    const range: { gte?: Date; lt?: Date } = {};
    if (startDate) {
      range.gte = this.toUtcDay(new Date(startDate));
    }
    if (endDate) {
      const end = this.toUtcDay(new Date(endDate));
      end.setUTCDate(end.getUTCDate() + 1);
      range.lt = end;
    }
    return range;
  }

  async syncCptamsRecords(
    records: Array<{
      empCode: string;
      employeeName?: string;
      email?: string;
      date: string;
      inTime?: string | null;
      outTime?: string | null;
      hours?: number;
      minutes?: number;
      status?: string;
      lateMinutes?: number;
    }>,
    apiKey?: string,
  ) {
    const expectedKey = process.env.CPTAMS_API_KEY;
    if (expectedKey && apiKey !== expectedKey) {
      throw new ForbiddenException('Invalid CPTAMS API key');
    }

    const users = await this.prisma.user.findMany({
      where: { isArchived: false },
      select: { id: true, employeeId: true, email: true, name: true },
    });

    const byCode = new Map<string, string>();
    const byEmail = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const u of users) {
      if (u.employeeId) {
        byCode.set(u.employeeId.trim().toLowerCase(), u.id);
        const numeric = u.employeeId.replace(/\D/g, '').replace(/^0+/, '');
        if (numeric) byCode.set(numeric, u.id);
      }
      if (u.email) byEmail.set(u.email.trim().toLowerCase(), u.id);
      if (u.name) byName.set(u.name.trim().toLowerCase(), u.id);
    }

    let synced = 0;
    let skipped = 0;

    for (const rec of records) {
      const rawCode = String(rec.empCode ?? '').trim();
      const normalizedNum = rawCode.replace(/^0+/, '');
      const userId =
        byCode.get(rawCode.toLowerCase()) ||
        byCode.get(normalizedNum) ||
        (rec.email ? byEmail.get(rec.email.trim().toLowerCase()) : undefined) ||
        (rec.employeeName && rec.employeeName !== 'NONAME'
          ? byName.get(rec.employeeName.trim().toLowerCase())
          : undefined);

      if (!userId || !rec.date) {
        skipped++;
        continue;
      }

      const attendanceDate = this.toUtcDay(new Date(rec.date));
      const totalWorkHours =
        Math.round((((rec.hours ?? 0) + (rec.minutes ?? 0) / 60) || 0) * 100) / 100;
      const rawStatus = (rec.status ?? '').trim().toUpperCase();
      const status: AttendanceStatus =
        rawStatus === 'NOP' || rawStatus === 'A' || rawStatus === 'ABS'
          ? AttendanceStatus.ABSENT
          : rawStatus === 'HD' || rawStatus === 'HALF'
            ? AttendanceStatus.HALF_DAY
            : rawStatus === 'WFH'
              ? AttendanceStatus.WFH
              : AttendanceStatus.PRESENT;

      const isLate = (rec.lateMinutes ?? 0) > 0;
      const firstPunchIn = rec.inTime ? new Date(rec.inTime) : null;
      const lastPunchOut = rec.outTime ? new Date(rec.outTime) : null;

      await this.prisma.attendanceMaster.upsert({
        where: { userId_attendanceDate: { userId, attendanceDate } },
        update: {
          firstPunchIn,
          lastPunchOut,
          officeHours: totalWorkHours,
          totalWorkHours,
          status,
          isLate,
          remarks: 'Synced from CPTAMS Pro',
        },
        create: {
          userId,
          attendanceDate,
          firstPunchIn,
          lastPunchOut,
          officeHours: totalWorkHours,
          siteVisitHours: 0,
          totalWorkHours,
          status,
          isLate,
          remarks: 'Synced from CPTAMS Pro',
        },
      });
      synced++;
    }

    return { synced, skipped, total: records.length };
  }

  /**
   * Writes biometric employee-days uploaded by the Windows node. Device enroll
   * "335" matches HRMS employeeId "MNA0335" (digits, leading zeros stripped)
   * or a plain "335". Days for enroll numbers with no active employee are
   * reported back, not written.
   */
  async ingestBiometricDays(days: BiometricDay[]) {
    const today = todayInAppTimezone();
    const users = await this.prisma.user.findMany({
      where: { isArchived: false },
      select: {
        id: true,
        employeeId: true,
        name: true,
        team: { select: { name: true } },
        employee: { select: { department: { select: { name: true } } } },
      },
    });
    const byCode = new Map<string, string>();
    const userById = new Map(users.map((u) => [u.id, u]));
    // Late cutoff per person: Sales and everyone else start at different times (late-policy.ts).
    const cutoffByUser = new Map<string, number>();
    for (const u of users) {
      cutoffByUser.set(u.id, latePolicyFor(u.employee?.department?.name, u.team?.name).cutoffMinutes);
      if (!u.employeeId) continue;
      const id = u.employeeId.trim().toLowerCase();
      byCode.set(id, u.id);
      const numeric = id.replace(/\D/g, '').replace(/^0+/, '');
      if (numeric && !byCode.has(numeric)) byCode.set(numeric, u.id);
    }

    const unmatched = new Set<string>();
    const writes: Prisma.PrismaPromise<unknown>[] = [];
    // Who punched today, so the node's console can name them (past days stay anonymous).
    const people: BiometricPerson[] = [];
    for (const day of days) {
      const userId = byCode.get(day.enroll.replace(/^0+/, ''));
      if (!userId) {
        unmatched.add(day.enroll);
        continue;
      }
      const rec = buildDayRecord(day, cutoffByUser.get(userId)!);
      // Today is still in progress, so it stays PRESENT; the 00:05 job finalizes it.
      // A past day is complete, so its status comes from the hours.
      const status =
        rec.attendanceDate < today
          ? this.deviceDayStatus(rec.totalWorkHours, !!rec.lastPunchOut)
          : AttendanceStatus.PRESENT;
      const values = {
        firstPunchIn: rec.firstPunchIn,
        lastPunchOut: rec.lastPunchOut,
        officeHours: rec.totalWorkHours,
        totalWorkHours: rec.totalWorkHours,
        status,
        isLate: rec.isLate,
        remarks: `${DEVICE_SYNC_REMARK_PREFIX} biometric device`,
      };
      if (rec.attendanceDate.getTime() === today.getTime()) {
        const u = userById.get(userId);
        people.push({
          enroll: day.enroll,
          employeeId: u?.employeeId ?? '',
          name: u?.name ?? '',
          department: u?.employee?.department?.name ?? u?.team?.name ?? '',
          late: rec.isLate,
        });
      }
      writes.push(
        this.prisma.attendanceMaster.upsert({
          where: { userId_attendanceDate: { userId, attendanceDate: rec.attendanceDate } },
          update: values,
          create: { userId, attendanceDate: rec.attendanceDate, siteVisitHours: 0, ...values },
        }),
      );
    }
    // All-or-nothing, so the node never records a half-written batch as done.
    if (writes.length) await this.prisma.$transaction(writes);
    await this.clearLateFlagsForOnTimePunches(today, cutoffByUser);
    return {
      upserted: writes.length,
      unmatchedEnrollNos: [...unmatched].sort((a, b) => Number(a) - Number(b)),
      people,
    };
  }

  /**
   * Nobody whose first punch is at or before their cutoff can be late. Clears
   * today's late flags that break that rule, e.g. set by a server running old
   * code. Runs after every node sync, so a bad flag lasts about 10 minutes.
   * Only rows written by machines are touched (remark from the device sync or
   * the latecomer scan), so a late mark HR set by hand stays.
   */
  private async clearLateFlagsForOnTimePunches(today: Date, cutoffByUser: Map<string, number>) {
    const flagged = await this.prisma.attendanceMaster.findMany({
      where: {
        attendanceDate: today,
        isLate: true,
        firstPunchIn: { not: null },
        OR: [{ remarks: { startsWith: 'Latecomer Alert' } }, { remarks: { startsWith: DEVICE_SYNC_REMARK_PREFIX } }],
      },
      select: { id: true, userId: true, firstPunchIn: true, remarks: true },
    });
    const wrong = flagged.filter((r) => {
      const cutoff = cutoffByUser.get(r.userId);
      return cutoff !== undefined && minutesNowInAppTimezone(r.firstPunchIn!) <= cutoff;
    });
    if (!wrong.length) return;
    await this.prisma.$transaction(
      wrong.map((r) =>
        this.prisma.attendanceMaster.update({
          where: { id: r.id },
          data: {
            isLate: false,
            ...(r.remarks?.startsWith('Latecomer Alert') ? { remarks: `${DEVICE_SYNC_REMARK_PREFIX} biometric device` } : {}),
          },
        }),
      ),
    );
    this.logger.log(`Cleared ${wrong.length} late flag(s) on punches before the cutoff`);
  }

  private toUtcDay(date: Date): Date {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  }
}

/** Minutes since midnight right now, on the office clock (APP_TIMEZONE). */
function minutesNowInAppTimezone(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: APP_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return get('hour') * 60 + get('minute');
}
