import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { APP_TIMEZONE, todayInAppTimezone } from '../../core/config/app.config.js';
import {
  ApprovalDecision,
  AttendanceRecordSource,
  AttendanceStatus,
  EmploymentStatus,
  LeaveStatus,
  LeaveType,
  OffboardingStatus,
  PayrollRunStatus,
  Prisma,
  PunchDirection,
  PunchSource,
  Role,
} from '@prisma/client';
import { dateColumnDay, punchDay, tagAfterExit } from './exit-flags.js';
import { AppRole } from '../../core/decorators/roles.decorator.js';
import { isPrivilegedRole } from '../../core/utils/role-assignment.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { calculateDistanceMeters } from '../../shared/utils/geo.util.js';
import { currentTeamMemberWhere } from '../../shared/utils/team-member.where.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { AuthenticatedUser } from '../auth/types/jwt-payload.type.js';
import type { HardwarePunchDto } from './dto/hardware-punch.dto.js';
import type { QueryAttendanceDto } from './dto/query-attendance.dto.js';
import type { RegularizationDecisionDto } from './dto/regularization-decision.dto.js';
import type { RegularizeAttendanceDto } from './dto/regularize-attendance.dto.js';
import type { SitePunchDto } from './dto/site-punch.dto.js';
import {
  type BiometricDay,
  PUNCH_IN_ACTION,
  PUNCH_OUT_ACTION,
  buildDayRecord,
  devicePunchAudits,
  istToday,
  punchAuditKey,
} from './agent/biometric-ingest.js';
import { isSalesStaff, latePolicies, latePolicyFor, weekOffDayFor } from './late-policy.js';
import { effectiveSource } from './crm/crm-day.js';
import type { HrEditAttendanceDto } from './dto/hr-edit-attendance.dto.js';
import type { HrFullDayDto } from './dto/hr-full-day.dto.js';
import {
  type ApprovedTimes,
  type MergedTimes,
  REGULARIZED_REMARK_PREFIX,
  combineApproved,
  FULL_DAY_CREDIT_HOURS,
  mergeTimes,
  regularizedRemark,
} from './regularization.js';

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
/** Remark on the ABSENT rows written for a finished day with no punch and no record. */
export const AUTO_ABSENT_REMARK = 'Auto-marked absent: no punch';

/** A person whose punches today were just saved; shown in the node's console. */
export interface BiometricPerson {
  enroll: string;
  employeeId: string;
  name: string;
  department: string;
  late: boolean;
  /** HR corrected this day, so HR's times were kept over the device's. */
  regularized?: boolean;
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

/**
 * Device enroll number -> user id. The device only knows people by number
 * (e.g. 31), so it is matched against employee IDs:
 *  1. an exact ID match ("31"),
 *  2. a real employee whose MNA ID carries the number (MNA0031),
 *  3. any other non-test ID carrying it (e.g. old CPTAMS placeholders).
 * Test accounts (EMP-...) are never matched by number: they must not pick up
 * a real person's punches (EMP-031 once took MNA0031's attendance).
 */
export function biometricCodeMap(users: Array<{ id: string; employeeId: string | null }>) {
  const map = new Map<string, string>();
  const rank = new Map<string, number>();
  const offer = (key: string, userId: string, r: number) => {
    if (!key) return;
    const cur = rank.get(key);
    if (cur === undefined || r < cur) {
      map.set(key, userId);
      rank.set(key, r);
    }
  };
  for (const u of users) {
    if (!u.employeeId) continue;
    const id = u.employeeId.trim().toLowerCase();
    offer(id, u.id, 0);
    if (/^emp-/.test(id)) continue;
    const numeric = id.replace(/\D/g, '').replace(/^0+/, '');
    offer(numeric, u.id, /^mna\d+$/.test(id) ? 1 : 2);
  }
  return map;
}

/** Device enroll numbers without leading zeros ("0475" -> "475"). */
export function canonicalEnroll(enroll: string): string {
  return String(enroll ?? '').trim().replace(/^0+(?=\d)/, '');
}

/**
 * A device number not in HRMS that has not punched for this many days is dropped from
 * the "not in HRMS" list with its held punches: it belongs to someone who has left
 * (removed from the device and HRMS, but still in the device's punch log). A full
 * device read re-sends that old log, so such numbers are also not held again.
 */
export const UNMAPPED_STALE_DAYS = 30;

/**
 * Time allowed for writing a batch of biometric days in one transaction. Each row is a
 * round trip to the remote database (about 0.4 s from the office), so a 50-day full-read
 * batch overran the default 20 s. Kept under the node's 60 s wait for the server's reply.
 */
export function biometricBatchTimeoutMs(rows: number): number {
  return Math.min(50_000, Math.max(20_000, rows * 800));
}

/** Oldest day (yyyy-MM-dd, IST) that still counts as a recent punch for an unknown number. */
export function unmappedStaleCutoff(now: Date = new Date()): string {
  const today = todayInAppTimezone(now);
  return new Date(today.getTime() - UNMAPPED_STALE_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** Enroll numbers whose latest day is before the cutoff. */
function staleEnrolls(days: Array<{ enroll: string; date: string }>, cutoff: string): Set<string> {
  const latest = new Map<string, string>();
  for (const d of days) {
    const cur = latest.get(d.enroll);
    if (!cur || d.date > cur) latest.set(d.enroll, d.date);
  }
  return new Set([...latest].filter(([, date]) => date < cutoff).map(([enroll]) => enroll));
}

/** HRMS employee ID for a device enroll number: 475 -> MNA0475. */
export function employeeIdForEnroll(enroll: string): string {
  return `MNA${canonicalEnroll(enroll).padStart(4, '0')}`;
}

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  /** The day (IST) on which this server last settled the finished days; null after a restart. */
  private settledOn: string | null = null;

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
    await this.auditService
      .log({
        actorUserId: user.id,
        targetUserId: user.id,
        actionType: dto.direction === PunchDirection.IN ? PUNCH_IN_ACTION : PUNCH_OUT_ACTION,
        ipAddress: dto.deviceIp ?? meta.ipAddress,
        newValuePayload: {
          time: punchTime.toISOString(),
          source: 'Face scan device',
          ...(dto.faceConfidence !== undefined ? { faceConfidence: dto.faceConfidence } : {}),
        },
      })
      .catch((err) => this.logger.warn(`Could not record punch in the audit log: ${err instanceof Error ? err.message : err}`));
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
    await this.auditService
      .log({
        actorUserId: currentUser.id,
        targetUserId: currentUser.id,
        actionType: dto.direction === PunchDirection.IN ? 'SITE_PUNCH_IN' : 'SITE_PUNCH_OUT',
        newValuePayload: {
          time: now.toISOString(),
          source: 'Site visit (GPS)',
          project: dto.projectName,
          distanceFromSiteMeters: Math.round(distanceMeters),
          latitude: dto.latitude,
          longitude: dto.longitude,
        },
      })
      .catch((err) => this.logger.warn(`Could not record site punch in the audit log: ${err instanceof Error ? err.message : err}`));
    return result;
  }

  async getRawLogs(currentUser: AuthenticatedUser, query: QueryAttendanceDto) {
    const scopeWhere = query.mine ? { userId: currentUser.id } : await this.buildUserScope(currentUser);
    const dateFilter = this.buildDateRange(query.startDate, query.endDate);

    const logs = await this.prisma.attendanceRawLog.findMany({
      where: {
        ...scopeWhere,
        ...(dateFilter ? { rawTimestamp: dateFilter } : {}),
      },
      include: { user: { select: USER_SUMMARY_SELECT } },
      orderBy: { rawTimestamp: 'desc' },
      take: 200,
    });
    return tagAfterExit(this.prisma, logs, (l) => punchDay(l.rawTimestamp));
  }

  /**
   * Per-day counts for a date range (the dashboard's year heatmap), worked out here so the
   * browser gets about 365 small rows instead of every person's record for a year.
   * Same visibility as getMasterRecords: role scope, narrowed by mine / team / userId.
   */
  async getDailySummary(currentUser: AuthenticatedUser, query: QueryAttendanceDto) {
    const scopeWhere = query.mine ? { userId: currentUser.id } : await this.buildUserScope(currentUser);
    const dateFilter = this.buildDateRange(query.startDate, query.endDate);
    const narrow = [
      ...(query.team && !query.mine ? [{ userId: { not: currentUser.id } }] : []),
      ...(query.userId ? [{ userId: query.userId }] : []),
      ...(query.employeeIdPrefix ? [{ user: { employeeId: { startsWith: query.employeeIdPrefix } } }] : []),
    ];
    const rows = await this.prisma.attendanceMaster.findMany({
      where: {
        ...scopeWhere,
        ...(narrow.length ? { AND: narrow } : {}),
        ...(dateFilter ? { attendanceDate: dateFilter } : {}),
      },
      select: { attendanceDate: true, status: true, isLate: true, totalWorkHours: true },
    });

    const days = new Map<string, { date: string; present: number; late: number; absent: number; onLeave: number; hours: number }>();
    for (const r of rows) {
      const date = dateColumnDay(r.attendanceDate);
      let d = days.get(date);
      if (!d) days.set(date, (d = { date, present: 0, late: 0, absent: 0, onLeave: 0, hours: 0 }));
      if (r.status === 'ON_LEAVE') d.onLeave++;
      else if (r.status === 'ABSENT' || r.status === 'LOP') d.absent++;
      else {
        d.present++;
        if (r.isLate) d.late++;
        d.hours += r.totalWorkHours ?? 0;
      }
    }
    return [...days.values()]
      .map((d) => ({ ...d, hours: Math.round(d.hours * 10) / 10 }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async getMasterRecords(currentUser: AuthenticatedUser, query: QueryAttendanceDto) {
    // `mine` only ever narrows to the caller's own rows.
    const scopeWhere = query.mine ? { userId: currentUser.id } : await this.buildUserScope(currentUser);
    const dateFilter = this.buildDateRange(query.startDate, query.endDate);

    // `team` drops the caller's own rows and `userId` picks one person; both go in an AND
    // so they can only narrow the role scope, never widen it.
    const narrow = [
      ...(query.team && !query.mine ? [{ userId: { not: currentUser.id } }] : []),
      ...(query.userId ? [{ userId: query.userId }] : []),
    ];
    const where = {
      ...scopeWhere,
      ...(narrow.length ? { AND: narrow } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(dateFilter ? { attendanceDate: dateFilter } : {}),
    };

    if (query.page !== undefined || query.limit !== undefined) {
      const page = Math.max(1, query.page ?? 1);
      const limit = Math.min(100, Math.max(1, query.limit ?? 25));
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
        data: await tagAfterExit(this.prisma, data, (r) => dateColumnDay(r.attendanceDate)),
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      };
    }

    const records = await this.prisma.attendanceMaster.findMany({
      where,
      include: { user: { select: USER_SUMMARY_SELECT } },
      orderBy: [{ attendanceDate: 'desc' }, { user: { employeeId: 'asc' } }],
      // With a date range the caller asked for exactly that window (e.g. a month), so
      // return all of it; a 200-row cap cut whole days off for HR, who see everyone.
      take: dateFilter ? MASTER_RANGE_MAX_ROWS : MASTER_DEFAULT_MAX_ROWS,
    });
    // Days after someone's exit (terminated or resigned) are flagged for HR.
    return tagAfterExit(this.prisma, records, (r) => dateColumnDay(r.attendanceDate));
  }

  /**
   * People with no attendance record for a day, worked out live (read-only, nothing is
   * written). The day view shows them without waiting for the scheduled jobs that
   * create ABSENT rows, which run on one server only.
   * Each person gets a state:
   *  - ON_LEAVE / WFH: an approved leave request covers the day,
   *  - WEEK_OFF: their weekly off (Monday for Sales, Sunday for everyone else),
   *  - NOT_IN_YET: today, before their late cutoff (late-policy.ts),
   *  - ABSENT: today after their cutoff, or an earlier day.
   * Nobody before their joining date; nobody on a company holiday or a future day.
   * Same visibility as getMasterRecords (HR everyone, a Team Lead their team).
   */
  async getMissingForDay(currentUser: AuthenticatedUser, query: QueryAttendanceDto, now: Date = new Date()) {
    const today = todayInAppTimezone(now);
    const day = query.startDate ? this.toUtcDay(new Date(query.startDate)) : today;
    const dateKey = day.toISOString().slice(0, 10);
    // The overnight job's thresholds, so the day view can preview today's half days with the same rule.
    const rules = { fullDayHours: FULL_DAY_HOURS, halfDayHours: HALF_DAY_HOURS };
    if (day > today) return { date: dateKey, holiday: null, rules, people: [] };

    const holiday = await this.prisma.companyHoliday.findUnique({
      where: { date: day },
      select: { title: true },
    });
    if (holiday) return { date: dateKey, holiday: holiday.title, rules, people: [] };

    const scopeUserWhere = await this.scopedUserWhere(currentUser, query.mine);

    const nextDay = new Date(day);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const [users, recorded, leaves] = await Promise.all([
      this.prisma.user.findMany({
        where: {
          AND: [
            scopeUserWhere,
            attendanceStaffWhere(day),
            ...(query.team && !query.mine ? [{ id: { not: currentUser.id } }] : []),
          ],
        },
        select: {
          ...USER_SUMMARY_SELECT,
          dateOfJoining: true,
          employee: { select: { hireDate: true, department: { select: { id: true, name: true } } } },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.attendanceMaster.findMany({
        where: { attendanceDate: { gte: day, lt: nextDay } },
        select: { userId: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: { status: LeaveStatus.APPROVED, startDate: { lte: day }, endDate: { gte: day } },
        select: { userId: true, leaveType: true },
      }),
    ]);

    const hasRecord = new Set(recorded.map((r) => r.userId));
    const leaveOf = new Map(leaves.map((l) => [l.userId, l.leaveType]));
    const isToday = day.getTime() === today.getTime();
    const nowMinutes = minutesNowInAppTimezone(now);
    const dow = day.getUTCDay();

    const people = [];
    for (const u of users) {
      if (hasRecord.has(u.id)) continue;
      const joining = joiningDayOf(u.employee?.hireDate, u.dateOfJoining);
      if (joining && joining > day) continue;
      const deptName = u.employee?.department?.name;
      const teamName = u.team?.name;
      const policy = latePolicyFor(deptName, teamName);
      const leaveType = leaveOf.get(u.id);
      const state = leaveType
        ? leaveType === LeaveType.WFH
          ? 'WFH'
          : 'ON_LEAVE'
        : dow === (isSalesStaff(deptName, teamName) ? 1 : 0)
          ? 'WEEK_OFF'
          : isToday && nowMinutes <= policy.cutoffMinutes
            ? 'NOT_IN_YET'
            : 'ABSENT';
      const { dateOfJoining: _doj, employee, ...summary } = u;
      people.push({
        user: { ...summary, employee: { department: employee?.department ?? null } },
        state,
        leaveType: leaveType ?? null,
        cutoffLabel: policy.cutoffLabel,
      });
    }
    return { date: dateKey, holiday: null, rules, people };
  }

  async getSiteVisits(currentUser: AuthenticatedUser, query: QueryAttendanceDto) {
    const scopeWhere = query.mine ? { userId: currentUser.id } : await this.buildUserScope(currentUser);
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
    // HR decides. The Team Lead only sees the request and its result in their Corrections list.
    await this.notificationsService.notifyRoles([Role.HR_ADMIN, Role.HR_COORDINATOR], regNotice);

    return created;
  }

  async getRegularizations(currentUser: AuthenticatedUser, mine?: boolean) {
    const scopeWhere = mine ? { userId: currentUser.id } : await this.buildUserScope(currentUser);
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
      currentUser.role !== AppRole.HR_COORDINATOR
    ) {
      throw new ForbiddenException('Only HR can approve or reject attendance corrections');
    }

    const reg = await this.prisma.attendanceRegularization.findUnique({
      where: { id },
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
        await this.applyRegularization(tx, reg.userId, reg.attendanceDate, {
          requestedIn: reg.requestedIn,
          requestedOut: reg.requestedOut,
          reason: reg.reason,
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
      message: `Your attendance regularization request was ${dto.decision.toLowerCase()} by HR.${dto.remarks ? ` Remarks: ${dto.remarks}` : ''}`,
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
      where: attendanceStaffWhere(today),
      select: {
        id: true,
        employeeId: true,
        dateOfJoining: true,
        team: { select: { name: true } },
        employee: { select: { hireDate: true, department: { select: { name: true } } } },
      },
    });

    const todayDow = today.getUTCDay();
    const nowMinutes = minutesNowInAppTimezone();
    let flaggedCount = 0;

    for (const u of activeUsers) {
      // Attendance counts from the joining date: no absent mark before someone has joined.
      const joining = joiningDayOf(u.employee?.hireDate, u.dateOfJoining);
      if (joining && joining > today) continue;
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
      where: attendanceStaffWhere(day),
      select: { id: true },
    });

    // The whole day in three reads, instead of two or three queries per person.
    const userIds = activeUsers.map((u) => u.id);
    const nextDay = new Date(day);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const [existingRows, rawLogs, siteVisits] = await Promise.all([
      this.prisma.attendanceMaster.findMany({ where: { attendanceDate: day, userId: { in: userIds } } }),
      this.prisma.attendanceRawLog.findMany({
        where: { userId: { in: userIds }, rawTimestamp: { gte: day, lt: nextDay } },
        orderBy: { rawTimestamp: 'asc' },
      }),
      this.prisma.siteVisit.findMany({
        where: { userId: { in: userIds }, checkInTime: { gte: day, lt: nextDay }, checkOutTime: { not: null } },
      }),
    ]);
    const existingOf = new Map(existingRows.map((r) => [r.userId, r]));
    const logsOf = groupByUser(rawLogs);
    const visitsOf = groupByUser(siteVisits);

    // Same rules as reconcileUserDay; only rows whose values change are written.
    const writes: Array<() => Promise<unknown>> = [];
    for (const userId of userIds) {
      const existing = existingOf.get(userId);
      if (this.keepsReconciledRow(existing)) continue;
      const values = dayFromPunches(logsOf.get(userId) ?? [], visitsOf.get(userId) ?? []);
      if (!values || (existing && sameDayValues(existing, values))) continue;
      writes.push(() =>
        this.prisma.attendanceMaster.upsert({
          where: { userId_attendanceDate: { userId, attendanceDate: day } },
          update: values,
          create: { userId, attendanceDate: day, ...values },
        }),
      );
    }
    await runInBatches(writes, RECONCILE_WRITE_CONCURRENCY);

    const finalizedCount = await this.finalizeDeviceSyncedDay(day);
    const absentCount = await this.markAbsentees(day, day);
    const summary = {
      date: day.toISOString().slice(0, 10),
      reconciledCount: userIds.length,
      finalizedCount,
      absentCount,
    };
    await this.logManualTrigger('ATTENDANCE_RECONCILE_TRIGGERED', trigger, summary);
    return summary;
  }

  /**
   * Device syncs write PRESENT while the day is still going (hours keep growing).
   * Once the day is over, set the real status from the hours worked:
   * >= 8.5 h full day, >= 4 h half day, less is absent; a single punch (no out) is a half day.
   * Only touches PRESENT rows written by the device sync or by an HR correction, so leave,
   * LOP and WFH rows are never changed. A full day's hours (including HR's full-day credit
   * with no times) stays present. Returns how many rows changed.
   */
  /**
   * Settles the last 7 finished days (short day -> half day, no punch out -> half day).
   * A day is uploaded as PRESENT while it's still in progress; this used to wait for the
   * 00:05 job alone, so wherever scheduled jobs are off the days never settled. The first
   * upload of each day runs it too, and so does any upload with punches for a past day (the
   * node catching up after being offline); other uploads leave finished days alone.
   * Idempotent: rows already settled are left alone. Never fails the upload; false = failed.
   */
  private async finalizeRecentDays(): Promise<boolean> {
    try {
      const today = todayInAppTimezone();
      for (let back = 1; back <= 7; back++) {
        const day = new Date(today);
        day.setUTCDate(day.getUTCDate() - back);
        await this.finalizeDeviceSyncedDay(day);
      }
      // Then mark the people who never punched on those days.
      const from = new Date(today);
      from.setUTCDate(from.getUTCDate() - 7);
      const to = new Date(today);
      to.setUTCDate(to.getUTCDate() - 1);
      await this.markAbsentees(from, to);
      return true;
    } catch (err) {
      this.logger.warn(`Could not settle recent attendance days: ${err instanceof Error ? err.message : err}`);
      return false;
    }
  }

  /**
   * Writes ABSENT for every finished day from `from` to `to` (inclusive) on which an employee
   * (active or on notice, up to the day they leave) has no attendance row at all: no punch, no leave mark, nothing. Same rules as
   * the live day view (getMissingForDay): no row on a company holiday, on their weekly off
   * (Monday for Sales, Sunday for everyone else), on a day an approved leave or WFH covers,
   * or before their joining date. Today and later are never touched.
   * Only creates rows: an existing row is never changed, and a later device sync, app punch,
   * approved leave or HR edit replaces the ABSENT (they all upsert). Returns how many it wrote.
   */
  async markAbsentees(from: Date, to: Date): Promise<number> {
    const today = todayInAppTimezone();
    const lastDay = new Date(Math.min(to.getTime(), today.getTime() - 24 * 60 * 60_000));
    if (from > lastDay) return 0;
    const afterLast = new Date(lastDay);
    afterLast.setUTCDate(afterLast.getUTCDate() + 1);

    const [users, recorded, leaves, holidays] = await Promise.all([
      this.prisma.user.findMany({
        // Gone for the whole range: not covered at all (per-day check below for the rest).
        where: attendanceStaffWhere(from, lastDay),
        select: {
          id: true,
          dateOfJoining: true,
          offboardingRequests: {
            where: { status: OffboardingStatus.COMPLETED },
            select: { lastWorkingDay: true, completedAt: true, withdrawnAt: true },
          },
          team: { select: { name: true } },
          employee: { select: { hireDate: true, department: { select: { name: true } } } },
        },
      }),
      this.prisma.attendanceMaster.findMany({
        where: { attendanceDate: { gte: from, lt: afterLast } },
        select: { userId: true, attendanceDate: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: { status: LeaveStatus.APPROVED, startDate: { lt: afterLast }, endDate: { gte: from } },
        select: { userId: true, startDate: true, endDate: true },
      }),
      this.prisma.companyHoliday.findMany({
        where: { date: { gte: from, lt: afterLast } },
        select: { date: true },
      }),
    ]);

    const dayKey = (d: Date) => d.toISOString().slice(0, 10);
    const hasRecord = new Set(recorded.map((r) => `${r.userId}|${dayKey(r.attendanceDate)}`));
    const holidayKeys = new Set(holidays.map((h) => dayKey(h.date)));
    const leavesOf = new Map<string, { startDate: Date; endDate: Date }[]>();
    for (const l of leaves) leavesOf.set(l.userId, [...(leavesOf.get(l.userId) ?? []), l]);

    const rows: Prisma.AttendanceMasterCreateManyInput[] = [];
    for (const day = new Date(from); day <= lastDay; day.setUTCDate(day.getUTCDate() + 1)) {
      const key = dayKey(day);
      if (holidayKeys.has(key)) continue;
      for (const u of users) {
        if (hasRecord.has(`${u.id}|${key}`)) continue;
        const joining = joiningDayOf(u.employee?.hireDate, u.dateOfJoining);
        if (joining && joining > day) continue;
        if (u.offboardingRequests.some((off) => hasLeftBy(off, day))) continue;
        const weekOffDay = isSalesStaff(u.employee?.department?.name, u.team?.name) ? 1 : 0;
        if (day.getUTCDay() === weekOffDay) continue;
        if (leavesOf.get(u.id)?.some((l) => l.startDate <= day && l.endDate >= day)) continue;
        rows.push({
          userId: u.id,
          attendanceDate: new Date(day),
          status: AttendanceStatus.ABSENT,
          remarks: AUTO_ABSENT_REMARK,
        });
      }
    }
    if (!rows.length) return 0;
    // skipDuplicates: a row written meanwhile (a sync, another server) is kept as it is.
    const { count } = await this.prisma.attendanceMaster.createMany({ data: rows, skipDuplicates: true });
    if (count) {
      this.logger.log(`Marked ${count} absent row(s) from ${dayKey(from)} to ${dayKey(lastDay)}.`);
    }
    return count;
  }

  async finalizeDeviceSyncedDay(day: Date): Promise<number> {
    if (day >= todayInAppTimezone()) return 0;
    const rows = await this.prisma.attendanceMaster.findMany({
      where: {
        attendanceDate: day,
        status: AttendanceStatus.PRESENT,
        firstPunchIn: { not: null },
        OR: [{ remarks: { startsWith: DEVICE_SYNC_REMARK_PREFIX } }, { remarks: { startsWith: REGULARIZED_REMARK_PREFIX } }],
      },
      select: { id: true, totalWorkHours: true, lastPunchOut: true },
    });
    // One update per new status (half day / absent), not one per row.
    const idsByStatus = new Map<AttendanceStatus, string[]>();
    for (const r of rows) {
      // A full day's hours (incl. HR's full-day credit) is present even without an out punch.
      const status =
        r.totalWorkHours >= FULL_DAY_HOURS ? AttendanceStatus.PRESENT : this.deviceDayStatus(r.totalWorkHours, !!r.lastPunchOut);
      if (status === AttendanceStatus.PRESENT) continue;
      idsByStatus.set(status, [...(idsByStatus.get(status) ?? []), r.id]);
    }
    let changed = 0;
    for (const [status, ids] of idsByStatus) {
      // status: PRESENT again, so a row a sync changed meanwhile is left as it is.
      const res = await this.prisma.attendanceMaster.updateMany({
        where: { id: { in: ids }, status: AttendanceStatus.PRESENT },
        data: { status },
      });
      changed += res.count;
    }
    if (changed) {
      this.logger.log(`Finalized ${changed} device-synced row(s) for ${day.toISOString().slice(0, 10)}.`);
    }
    return changed;
  }

  private resolveStatus(totalHours: number): AttendanceStatus {
    if (totalHours >= FULL_DAY_HOURS) return AttendanceStatus.PRESENT;
    if (totalHours >= HALF_DAY_HOURS) return AttendanceStatus.HALF_DAY;
    return AttendanceStatus.ABSENT;
  }

  /** Final status for a completed day from a device: a lone punch (no out) counts as a half day. */
  private deviceDayStatus(totalHours: number, hasOutPunch: boolean): AttendanceStatus {
    return hasOutPunch ? this.resolveStatus(totalHours) : AttendanceStatus.HALF_DAY;
  }

  /**
   * Status of a corrected day. A full-day credit is PRESENT. Today stays PRESENT while it is in
   * progress (the 00:05 job finalizes it); a past day follows its hours, and a day with only an
   * in or only an out time is a half day, like a lone device punch.
   */
  private regularizedStatus(day: Date, merged: MergedTimes): AttendanceStatus {
    if (merged.fullDayCredit) return AttendanceStatus.PRESENT;
    if (day >= todayInAppTimezone()) return AttendanceStatus.PRESENT;
    return this.deviceDayStatus(merged.totalWorkHours, !!merged.firstPunchIn && !!merged.lastPunchOut);
  }

  /**
   * Writes an approved correction into attendance_master. Times HR approved win; times it
   * didn't touch come from what is already recorded for the day. Returns the row before and
   * the values written, for the audit log.
   */
  private async applyRegularization(
    tx: Prisma.TransactionClient,
    userId: string,
    day: Date,
    approved: ApprovedTimes,
  ) {
    const where = { userId_attendanceDate: { userId, attendanceDate: day } };
    const before = await tx.attendanceMaster.findUnique({
      where,
      select: {
        firstPunchIn: true,
        lastPunchOut: true,
        totalWorkHours: true,
        status: true,
        isLate: true,
        remarks: true,
        punchInMethod: true,
        punchOutMethod: true,
      },
    });
    const merged = mergeTimes(approved, {
      firstPunchIn: before?.firstPunchIn ?? null,
      lastPunchOut: before?.lastPunchOut ?? null,
      isLate: before?.isLate ?? false,
    });
    // Keep how the device verified a punch only where HR kept the device's time.
    const same = (a: Date | null | undefined, b: Date | null | undefined) => !!a && !!b && a.getTime() === b.getTime();
    const values = {
      firstPunchIn: merged.firstPunchIn,
      lastPunchOut: merged.lastPunchOut,
      punchInMethod: same(merged.firstPunchIn, before?.firstPunchIn) ? (before?.punchInMethod ?? null) : null,
      punchOutMethod: same(merged.lastPunchOut, before?.lastPunchOut) ? (before?.punchOutMethod ?? null) : null,
      totalWorkHours: merged.totalWorkHours,
      officeHours: merged.totalWorkHours,
      status: this.regularizedStatus(day, merged),
      isLate: merged.isLate,
      remarks: regularizedRemark(approved.reason),
      source: AttendanceRecordSource.HR,
    };
    await tx.attendanceMaster.upsert({ where, update: values, create: { userId, attendanceDate: day, ...values } });
    return { before, after: values };
  }

  /**
   * HR corrects one person's day directly: new times, or a full day whatever the hours. Recorded as a regularization that is already
   * approved by the HR user, so it shows in the Regularizations tab and audit log, and the
   * biometric sync keeps HR's times.
   */
  async hrEditAttendance(currentUser: AuthenticatedUser, dto: HrEditAttendanceDto, meta: RequestMeta) {
    if (currentUser.role !== AppRole.SUPER_ADMIN && currentUser.role !== AppRole.HR_ADMIN) {
      throw new ForbiddenException('Only HR Admin or Super Admin can edit attendance');
    }
    if (dto.userId === currentUser.id) {
      throw new ForbiddenException('You cannot edit your own attendance; ask another HR admin');
    }
    const target = await this.prisma.user.findUnique({
      where: { id: dto.userId },
      select: { id: true, name: true, isArchived: true },
    });
    if (!target || target.isArchived) throw new NotFoundException('Employee not found');

    const day = this.toUtcDay(new Date(dto.attendanceDate));
    if (Number.isNaN(day.getTime())) throw new BadRequestException('Invalid date');
    if (day > todayInAppTimezone()) throw new BadRequestException('Attendance for a future date cannot be edited');

    const inTime = dto.inTime ? new Date(dto.inTime) : null;
    const outTime = dto.outTime ? new Date(dto.outTime) : null;
    // A full day is saved as an approved correction with no times (see regularization.ts).
    if (dto.fullDay && (inTime || outTime)) throw new BadRequestException('Mark a full day or change the times, not both');
    if (!dto.fullDay && !inTime && !outTime) throw new BadRequestException('Give an in time, an out time, or both');
    const dayKey = day.toISOString().slice(0, 10);
    for (const t of [inTime, outTime]) {
      if (t && officeDateKey(t) !== dayKey) {
        throw new BadRequestException('Times must fall on the date being edited');
      }
    }
    if (inTime && outTime && outTime <= inTime) throw new BadRequestException('Out time must be after the in time');
    const reason = dto.reason.trim();

    const { reg, change } = await this.prisma.$transaction(async (tx) => {
      const reg = await tx.attendanceRegularization.create({
        data: {
          userId: dto.userId,
          attendanceDate: day,
          requestedIn: inTime,
          requestedOut: outTime,
          reason,
          status: ApprovalDecision.APPROVED,
          reviewedById: currentUser.id,
          reviewedAt: new Date(),
          remarks: 'Edited directly by HR',
        },
        include: {
          user: { select: USER_SUMMARY_SELECT },
          reviewedBy: { select: { id: true, name: true, email: true } },
        },
      });
      const change = await this.applyRegularization(tx, dto.userId, day, { requestedIn: inTime, requestedOut: outTime, reason });
      return { reg, change };
    });

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: dto.userId,
      actionType: 'ATTENDANCE_EDITED_BY_HR',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      // JSON round-trip turns Dates into ISO strings for the JSON columns.
      oldValuePayload: change.before ? JSON.parse(JSON.stringify(change.before)) : undefined,
      newValuePayload: JSON.parse(JSON.stringify({ regularizationId: reg.id, attendanceDate: dayKey, fullDay: !!dto.fullDay, ...change.after })),
    });

    const fmt = (d: Date) =>
      new Intl.DateTimeFormat('en-GB', { timeZone: APP_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
    const parts = dto.fullDay
      ? 'marked as a full day'
      : [inTime ? `in ${fmt(inTime)}` : '', outTime ? `out ${fmt(outTime)}` : ''].filter(Boolean).join(', ');
    await this.notificationsService.notifyUser(dto.userId, {
      title: 'Attendance updated by HR',
      message: `${currentUser.name} updated your attendance for ${dayKey}: ${parts}. Reason: ${reason}`,
      type: 'ATTENDANCE_EDITED',
      link: '/attendance?tab=regularizations',
    });

    return reg;
  }

  /** The date of a full-day-for-everyone action: a real day, not in the future. */
  private hrFullDayDate(currentUser: AuthenticatedUser, date: string | undefined): Date {
    if (currentUser.role !== AppRole.SUPER_ADMIN && currentUser.role !== AppRole.HR_ADMIN) {
      throw new ForbiddenException('Only HR Admin or Super Admin can edit attendance');
    }
    const day = this.toUtcDay(new Date(date ?? ''));
    if (Number.isNaN(day.getTime())) throw new BadRequestException('Invalid date');
    if (day > todayInAppTimezone()) throw new BadRequestException('Attendance for a future date cannot be edited');
    return day;
  }

  /**
   * People who came in on a day but are short of a full day: who HR can mark as a full day
   * together. Not the caller, and nobody on approved leave (incl. half-day leave) or WFH.
   */
  async getShortDays(currentUser: AuthenticatedUser, date: string | undefined) {
    const day = this.hrFullDayDate(currentUser, date);
    const [rows, leaves] = await Promise.all([
      this.prisma.attendanceMaster.findMany({
        where: {
          attendanceDate: day,
          userId: { not: currentUser.id },
          user: attendanceStaffWhere(day),
          firstPunchIn: { not: null },
          // Today is still in progress, so everyone is PRESENT until tonight: go by the hours.
          ...(day.getTime() === todayInAppTimezone().getTime()
            ? {
                status: { in: [AttendanceStatus.PRESENT, AttendanceStatus.HALF_DAY, AttendanceStatus.ABSENT] },
                totalWorkHours: { lt: FULL_DAY_HOURS },
              }
            : { status: { in: [AttendanceStatus.HALF_DAY, AttendanceStatus.ABSENT] } }),
        },
        select: {
          userId: true,
          firstPunchIn: true,
          lastPunchOut: true,
          totalWorkHours: true,
          status: true,
          isLate: true,
          remarks: true,
          user: { select: { id: true, employeeId: true, name: true } },
        },
        orderBy: { user: { name: 'asc' } },
      }),
      this.prisma.leaveRequest.findMany({
        where: { status: LeaveStatus.APPROVED, startDate: { lte: day }, endDate: { gte: day } },
        select: { userId: true },
      }),
    ]);
    const onLeave = new Set(leaves.map((l) => l.userId));
    return rows.filter((r) => !onLeave.has(r.userId));
  }

  /**
   * HR counts a day as a full day for several people at once (e.g. the office closed early).
   * Each gets the same record as a single full-day edit: an approved correction with no times.
   */
  async hrMarkFullDay(currentUser: AuthenticatedUser, dto: HrFullDayDto, meta: RequestMeta) {
    const day = this.hrFullDayDate(currentUser, dto.attendanceDate);
    const reason = dto.reason.trim();
    if (reason.length < 3) throw new BadRequestException('Write a reason');

    const run = await this.prisma.payrollRun.findUnique({
      where: { month_year: { month: day.getUTCMonth() + 1, year: day.getUTCFullYear() } },
      select: { status: true },
    });
    if (run?.status === PayrollRunStatus.LOCKED || run?.status === PayrollRunStatus.PAID) {
      throw new BadRequestException('Payroll for this month is already locked, so this day cannot be changed for everyone');
    }

    // Checked again here: the list may have changed since HR opened it.
    const wanted = new Set(dto.userIds);
    const rows = (await this.getShortDays(currentUser, dto.attendanceDate)).filter((r) => wanted.has(r.userId));
    if (!rows.length) throw new BadRequestException('Nobody to mark: these people already have a full day or are on leave');
    const userIds = rows.map((r) => r.userId);

    await this.prisma.$transaction([
      this.prisma.attendanceRegularization.createMany({
        data: userIds.map((userId) => ({
          userId,
          attendanceDate: day,
          reason,
          status: ApprovalDecision.APPROVED,
          reviewedById: currentUser.id,
          reviewedAt: new Date(),
          remarks: 'Edited directly by HR',
        })),
      }),
      // The punches (and how they were verified) stay as they are.
      this.prisma.attendanceMaster.updateMany({
        where: { attendanceDate: day, userId: { in: userIds } },
        data: {
          status: AttendanceStatus.PRESENT,
          totalWorkHours: FULL_DAY_CREDIT_HOURS,
          officeHours: FULL_DAY_CREDIT_HOURS,
          isLate: false,
          remarks: regularizedRemark(reason),
          source: AttendanceRecordSource.HR,
        },
      }),
    ]);

    const dayKey = day.toISOString().slice(0, 10);
    await this.auditService.logMany(
      rows.map((r) => ({
        actorUserId: currentUser.id,
        targetUserId: r.userId,
        actionType: 'ATTENDANCE_EDITED_BY_HR',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        oldValuePayload: { status: r.status, totalWorkHours: r.totalWorkHours, isLate: r.isLate, remarks: r.remarks },
        newValuePayload: {
          attendanceDate: dayKey,
          fullDay: true,
          forEveryone: true,
          status: AttendanceStatus.PRESENT,
          totalWorkHours: FULL_DAY_CREDIT_HOURS,
          isLate: false,
          reason,
        },
      })),
    );
    await this.notificationsService.notifyUsers(userIds, {
      title: 'Attendance updated by HR',
      message: `${currentUser.name} updated your attendance for ${dayKey}: marked as a full day. Reason: ${reason}`,
      type: 'ATTENDANCE_EDITED',
      link: '/attendance?tab=regularizations',
    });
    return { marked: rows.length };
  }

  async reconcileUserDay(userId: string, day: Date) {
    const existing = await this.prisma.attendanceMaster.findUnique({
      where: { userId_attendanceDate: { userId, attendanceDate: day } },
    });

    if (this.keepsReconciledRow(existing)) return existing;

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

    const values = dayFromPunches(rawLogs, siteVisits);
    if (!values) return existing ?? null;

    return this.prisma.attendanceMaster.upsert({
      where: { userId_attendanceDate: { userId, attendanceDate: day } },
      update: values,
      create: { userId, attendanceDate: day, ...values },
    });
  }

  /** Days reconcile must leave alone: approved leave / LOP, and days HR corrected. */
  private keepsReconciledRow(existing: { status: AttendanceStatus; remarks: string | null } | null | undefined) {
    return (
      existing?.status === AttendanceStatus.ON_LEAVE ||
      existing?.status === AttendanceStatus.LOP ||
      !!existing?.remarks?.startsWith(REGULARIZED_REMARK_PREFIX)
    );
  }

  /**
   * The people whose attendance the caller may see, as a user filter: HR everyone,
   * a Team Lead their team and themselves, anyone else only themselves.
   */
  async scopedUserWhere(currentUser: AuthenticatedUser, mine?: boolean): Promise<Prisma.UserWhereInput> {
    // The attendance scope is written for attendance rows (userId / user); turn it into a user filter.
    const scope = mine ? { userId: currentUser.id } : await this.buildUserScope(currentUser);
    return scope.userId
      ? { id: scope.userId }
      : scope.OR
        ? {
            OR: scope.OR.map((c) =>
              'userId' in c ? { id: c.userId as string } : (c.user as Prisma.UserWhereInput),
            ),
          }
        : {};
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
          OR: [{ userId: currentUser.id }, { user: currentTeamMemberWhere(actor.teamId) }],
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

    // Same matching rules as the biometric node (real employees win, test accounts never match by number).
    const byCode = biometricCodeMap(users);
    const byEmail = new Map<string, string>();
    const byName = new Map<string, string>();
    for (const u of users) {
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
          punchInMethod: null, // CP TAMs doesn't say how the punch was verified
          punchOutMethod: null,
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
    await this.saveDeviceNames(days);
    const res = await this.writeBiometricDays(days);
    await this.holdUnmappedDays(res.unmatchedDays);
    // Numbers HR mapped (or employees added) since the last upload pick up their held days.
    const held = await this.applyHeldBiometricDays();
    // Finished days are settled once a day, and again only when punches for one of them arrive.
    const todayKey = istToday();
    if (this.settledOn !== todayKey || held.applied > 0 || days.some((d) => d.date < todayKey)) {
      if (await this.finalizeRecentDays()) this.settledOn = todayKey;
    }
    return {
      upserted: res.upserted,
      unmatchedEnrollNos: res.unmatchedEnrollNos,
      people: res.people,
    };
  }

  /** Remembers the device's name for each number (labels only; never fails the upload). */
  private async saveDeviceNames(days: BiometricDay[]) {
    const names = new Map<string, string>();
    for (const d of days) if (d.name) names.set(canonicalEnroll(d.enroll), d.name);
    if (!names.size) return;
    try {
      const existing = await this.prisma.biometricDeviceUser.findMany({
        where: { enroll: { in: [...names.keys()] } },
        select: { enroll: true, name: true },
      });
      const same = new Map(existing.map((e) => [e.enroll, e.name]));
      const changed = [...names].filter(([enroll, name]) => same.get(enroll) !== name);
      if (!changed.length) return;
      await this.prisma.$transaction(
        changed.map(([enroll, name]) =>
          this.prisma.biometricDeviceUser.upsert({ where: { enroll }, update: { name }, create: { enroll, name } }),
        ),
      );
    } catch (err) {
      this.logger.warn(`Could not save biometric device names: ${err instanceof Error ? err.message : err}`);
    }
  }

  /** Device names for these numbers, as { enroll: name }. */
  private async deviceNamesFor(enrolls: string[]): Promise<Map<string, string>> {
    if (!enrolls.length) return new Map();
    try {
      const rows = await this.prisma.biometricDeviceUser.findMany({
        where: { enroll: { in: enrolls } },
        select: { enroll: true, name: true },
      });
      return new Map(rows.map((r) => [r.enroll, r.name]));
    } catch {
      return new Map();
    }
  }

  /** Writes the days whose enroll number matches an employee; returns the rest untouched. */
  private async writeBiometricDays(days: BiometricDay[]) {
    const today = todayInAppTimezone();
    const users = await this.prisma.user.findMany({
      where: { isArchived: false },
      select: {
        id: true,
        employeeId: true,
        name: true,
        team: { select: { name: true } },
        employee: { select: { office: true, attendanceSource: true, department: { select: { name: true } } } },
      },
    });
    const byCode = biometricCodeMap(users);
    const userById = new Map(users.map((u) => [u.id, u]));
    // People whose attendance comes from the CRM app: a day the CRM already wrote is
    // theirs, so the machine leaves it alone. With no CRM punch that day, the machine's
    // punches still count (fallback), until a CRM punch arrives and replaces them.
    const crmUserIds = users
      .filter(
        (u) =>
          effectiveSource({
            attendanceSource: u.employee?.attendanceSource,
            office: u.employee?.office,
            departmentName: u.employee?.department?.name,
            teamName: u.team?.name,
          }) === 'CRM',
      )
      .map((u) => u.id);
    const crmDays = crmUserIds.length && days.length
      ? await this.prisma.attendanceMaster.findMany({
          where: {
            userId: { in: crmUserIds },
            source: AttendanceRecordSource.CRM,
            attendanceDate: { in: [...new Set(days.map((d) => d.date))].map((d) => new Date(`${d}T00:00:00Z`)) },
          },
          select: { userId: true, attendanceDate: true },
        })
      : [];
    const crmDayKeys = new Set(crmDays.map((r) => `${r.userId}|${r.attendanceDate.toISOString().slice(0, 10)}`));
    // Late cutoff per person: Sales and everyone else start at different times (late-policy.ts).
    const cutoffByUser = new Map<string, number>();
    for (const u of users) {
      cutoffByUser.set(u.id, latePolicyFor(u.employee?.department?.name, u.team?.name).cutoffMinutes);
    }
    let weekOffIgnored = 0;

    // Days HR corrected: their approved times win over the device's (see regularization.ts).
    const dayDates = [...new Set(days.map((d) => d.date))].map((d) => new Date(`${d}T00:00:00Z`));
    const approvedRegs = dayDates.length
      ? await this.prisma.attendanceRegularization.findMany({
          where: { status: ApprovalDecision.APPROVED, attendanceDate: { in: dayDates } },
          orderBy: { reviewedAt: 'asc' },
          select: { userId: true, attendanceDate: true, requestedIn: true, requestedOut: true, reason: true },
        })
      : [];
    const regsByDay = new Map<string, ApprovedTimes[]>();
    for (const r of approvedRegs) {
      const key = `${r.userId}|${r.attendanceDate.toISOString().slice(0, 10)}`;
      regsByDay.set(key, [...(regsByDay.get(key) ?? []), r]);
    }

    const unmatched = new Set<string>();
    const unmatchedDays: BiometricDay[] = [];
    const writes: Prisma.PrismaPromise<unknown>[] = [];
    // Who punched today, so the node's console can name them (past days stay anonymous).
    const people: BiometricPerson[] = [];
    const matchedDays: { userId: string; day: BiometricDay }[] = [];
    for (const day of days) {
      const userId = byCode.get(day.enroll.replace(/^0+/, ''));
      if (!userId) {
        unmatched.add(day.enroll);
        unmatchedDays.push(day);
        continue;
      }
      // A punch on the weekly off (Monday for Sales, Sunday for everyone else) is not
      // attendance: no row, no punch alert. If they did work, HR's correction makes it count.
      if (!regsByDay.has(`${userId}|${day.date}`)) {
        const u = userById.get(userId);
        const weekOffDay = weekOffDayFor(u?.employee?.department?.name, u?.team?.name);
        if (new Date(`${day.date}T00:00:00Z`).getUTCDay() === weekOffDay) {
          weekOffIgnored++;
          continue;
        }
      }
      matchedDays.push({ userId, day });
      if (crmDayKeys.has(`${userId}|${day.date}`)) continue;
      const rec = buildDayRecord(day, cutoffByUser.get(userId)!);
      const approved = combineApproved(regsByDay.get(`${userId}|${day.date}`) ?? []);
      let values;
      if (approved) {
        const merged = mergeTimes(approved, rec);
        // A method only describes a device punch: blank it where HR's time replaced the device's.
        const same = (a: Date | null, b: Date | null) => !!a && !!b && a.getTime() === b.getTime();
        values = {
          firstPunchIn: merged.firstPunchIn,
          lastPunchOut: merged.lastPunchOut,
          punchInMethod: same(merged.firstPunchIn, rec.firstPunchIn) ? rec.punchInMethod : null,
          punchOutMethod: same(merged.lastPunchOut, rec.lastPunchOut) ? rec.punchOutMethod : null,
          officeHours: merged.totalWorkHours,
          totalWorkHours: merged.totalWorkHours,
          status: this.regularizedStatus(rec.attendanceDate, merged),
          isLate: merged.isLate,
          remarks: regularizedRemark(approved.reason),
          source: AttendanceRecordSource.HR,
        };
      } else {
        // Today is still in progress, so it stays PRESENT; the 00:05 job finalizes it.
        // A past day is complete, so its status comes from the hours.
        const status =
          rec.attendanceDate < today
            ? this.deviceDayStatus(rec.totalWorkHours, !!rec.lastPunchOut)
            : AttendanceStatus.PRESENT;
        values = {
          firstPunchIn: rec.firstPunchIn,
          lastPunchOut: rec.lastPunchOut,
          punchInMethod: rec.punchInMethod,
          punchOutMethod: rec.punchOutMethod,
          officeHours: rec.totalWorkHours,
          totalWorkHours: rec.totalWorkHours,
          status,
          isLate: rec.isLate,
          remarks: `${DEVICE_SYNC_REMARK_PREFIX} biometric device`,
          source: AttendanceRecordSource.MACHINE,
        };
      }
      if (rec.attendanceDate.getTime() === today.getTime()) {
        const u = userById.get(userId);
        people.push({
          enroll: day.enroll,
          employeeId: u?.employeeId ?? '',
          name: u?.name ?? '',
          department: u?.employee?.department?.name ?? u?.team?.name ?? '',
          late: values.isLate,
          ...(approved ? { regularized: true } : {}),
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
    if (weekOffIgnored) this.logger.log(`Ignored ${weekOffIgnored} biometric day(s) on a weekly off.`);
    // All-or-nothing, so the node never records a half-written batch as done.
    if (writes.length) {
      await this.prisma.$transaction(writes, { timeout: biometricBatchTimeoutMs(writes.length), maxWait: 10_000 });
    }
    await this.clearLateFlagsForOnTimePunches(today, cutoffByUser);
    await this.auditDevicePunches(matchedDays);
    return {
      upserted: writes.length,
      unmatchedEnrollNos: [...unmatched].sort((a, b) => Number(a) - Number(b)),
      unmatchedDays,
      people,
    };
  }

  /**
   * Records each new device punch (yesterday and today) in the audit log, stamped
   * with the punch time; the live pop-ups read them from there. Never fails the upload:
   * the attendance is already saved.
   */
  private async auditDevicePunches(matchedDays: { userId: string; day: BiometricDay }[]) {
    try {
      const yesterday = istToday(new Date(Date.now() - 24 * 60 * 60_000));
      const recent = matchedDays.filter((m) => m.day.date >= yesterday);
      if (!recent.length) return;
      const logged = await this.prisma.systemAuditLog.findMany({
        where: {
          actionType: { in: [PUNCH_IN_ACTION, PUNCH_OUT_ACTION] },
          targetUserId: { in: [...new Set(recent.map((m) => m.userId))] },
          createdAt: { gte: new Date(`${yesterday}T00:00:00+05:30`) },
        },
        select: { targetUserId: true, createdAt: true },
      });
      const already = new Set(logged.map((l) => punchAuditKey(l.targetUserId!, l.createdAt)));
      const entries = devicePunchAudits(recent, already, yesterday);
      await this.auditService.logMany(
        entries.map((e) => ({
          actorUserId: e.userId,
          targetUserId: e.userId,
          actionType: e.actionType,
          newValuePayload: e.details,
          at: e.at,
        })),
      );
    } catch (err) {
      this.logger.warn(`Could not record punches in the audit log: ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Keeps device days nobody in HRMS matches, so nothing is lost: the node marks
   * them as sent and would not upload them again. HR is told once per new number.
   */
  private async holdUnmappedDays(unmatched: BiometricDay[]) {
    // Numbers with no recent punch are people who have left: don't hold or announce them.
    const cutoff = unmappedStaleCutoff();
    const stale = await this.withoutWfh(
      staleEnrolls(unmatched.map((d) => ({ enroll: canonicalEnroll(d.enroll), date: d.date })), cutoff),
      cutoff,
    );
    const days = unmatched.filter((d) => !stale.has(canonicalEnroll(d.enroll)));
    if (!days.length) return;
    const enrolls = [...new Set(days.map((d) => canonicalEnroll(d.enroll)))];
    const known = await this.prisma.unmappedBiometricDay.findMany({
      where: { enroll: { in: enrolls } },
      select: { enroll: true },
      distinct: ['enroll'],
    });
    const knownSet = new Set(known.map((k) => k.enroll));

    await this.prisma.$transaction(
      days.map((d) => {
        const enroll = canonicalEnroll(d.enroll);
        return this.prisma.unmappedBiometricDay.upsert({
          where: { enroll_date: { enroll, date: d.date } },
          update: { times: d.times },
          create: { enroll, date: d.date, times: d.times },
        });
      }),
      { timeout: biometricBatchTimeoutMs(days.length), maxWait: 10_000 },
    );

    const fresh = enrolls.filter((e) => !knownSet.has(e)).sort((a, b) => Number(a) - Number(b));
    if (fresh.length) {
      const names = await this.deviceNamesFor(fresh);
      const list = fresh.map((e) => (names.get(e) ? `${employeeIdForEnroll(e)} (${names.get(e)})` : employeeIdForEnroll(e))).join(', ');
      await this.notificationsService.notifyRoles([Role.SUPER_ADMIN, Role.HR_ADMIN, Role.HR_COORDINATOR], {
        title: fresh.length === 1 ? `Employee no. ${list} is not in HRMS` : 'Employee numbers not in HRMS',
        message: `Employee no${fresh.length === 1 ? '.' : 's.'} ${list} punched on the biometric but ${fresh.length === 1 ? 'is' : 'are'} not in HRMS. Link ${fresh.length === 1 ? 'it' : 'them'} to an employee or add a new employee; the punches are kept until then.`,
        type: 'BIOMETRIC_UNMAPPED',
        link: '/attendance?biometric=unmapped',
      });
    }
  }

  /**
   * Writes held days whose number now matches an employee, then forgets them. Numbers
   * still unknown with no punch in UNMAPPED_STALE_DAYS are dropped (people who left).
   */
  async applyHeldBiometricDays(): Promise<{ applied: number; purgedEnrolls: string[] }> {
    const rows = await this.prisma.unmappedBiometricDay.findMany({
      select: { id: true, enroll: true, date: true, times: true },
    });
    if (!rows.length) return { applied: 0, purgedEnrolls: [] };
    const res = await this.writeBiometricDays(
      rows.map((r) => ({ enroll: r.enroll, date: r.date, times: (r.times as string[]) ?? [] })),
    );
    const stillUnmatched = new Set(res.unmatchedEnrollNos);
    const appliedIds = rows.filter((r) => !stillUnmatched.has(r.enroll)).map((r) => r.id);
    if (appliedIds.length) {
      await this.prisma.unmappedBiometricDay.deleteMany({ where: { id: { in: appliedIds } } });
    }

    const cutoff = unmappedStaleCutoff();
    const purgedEnrolls = [
      ...(await this.withoutWfh(staleEnrolls(rows.filter((r) => stillUnmatched.has(r.enroll)), cutoff), cutoff)),
    ].sort((a, b) => Number(a) - Number(b));
    if (purgedEnrolls.length) {
      await this.prisma.unmappedBiometricDay.deleteMany({ where: { enroll: { in: purgedEnrolls } } });
      this.logger.log(
        `Dropped biometric numbers not in HRMS with no punch in ${UNMAPPED_STALE_DAYS} days: ${purgedEnrolls.join(', ')}`,
      );
    }
    return { applied: appliedIds.length, purgedEnrolls };
  }

  /**
   * Of these unknown numbers, the ones that are safe to drop: a number is kept when an HRMS
   * user with that ID (active or archived) has WFH since the cutoff or coming up, a WFH
   * request (pending or approved) or a day marked WFH, as they are away, not gone.
   */
  private async withoutWfh(stale: Set<string>, cutoff: string): Promise<Set<string>> {
    if (!stale.size) return stale;
    const byCode = biometricCodeMap(await this.prisma.user.findMany({ select: { id: true, employeeId: true } }));
    const userByEnroll = new Map<string, string>();
    for (const e of stale) {
      const userId = byCode.get(e);
      if (userId) userByEnroll.set(e, userId);
    }
    if (!userByEnroll.size) return stale;

    const userIds = [...new Set(userByEnroll.values())];
    const since = new Date(`${cutoff}T00:00:00.000Z`);
    const [requests, days] = await Promise.all([
      this.prisma.leaveRequest.findMany({
        where: {
          userId: { in: userIds },
          leaveType: LeaveType.WFH,
          status: { in: [LeaveStatus.PENDING, LeaveStatus.APPROVED] },
          endDate: { gte: since },
        },
        select: { userId: true },
      }),
      this.prisma.attendanceMaster.findMany({
        where: { userId: { in: userIds }, status: AttendanceStatus.WFH, attendanceDate: { gte: since } },
        select: { userId: true },
      }),
    ]);
    const onWfh = new Set([...requests, ...days].map((r) => r.userId));
    return new Set([...stale].filter((e) => !onWfh.has(userByEnroll.get(e) ?? '')));
  }

  /** Device numbers waiting for HR, with how many days and when they punched. */
  async listUnmappedBiometric() {
    await this.applyHeldBiometricDays();
    const rows = await this.prisma.unmappedBiometricDay.findMany({
      select: { enroll: true, date: true, times: true, createdAt: true },
      orderBy: { date: 'asc' },
    });
    const byEnroll = new Map<
      string,
      { enroll: string; suggestedEmployeeId: string; deviceName: string | null; days: number; firstDate: string; lastDate: string; lastTimes: string[]; firstSeenAt: Date }
    >();
    for (const r of rows) {
      const cur = byEnroll.get(r.enroll);
      if (!cur) {
        byEnroll.set(r.enroll, {
          enroll: r.enroll,
          suggestedEmployeeId: employeeIdForEnroll(r.enroll),
          deviceName: null,
          days: 1,
          firstDate: r.date,
          lastDate: r.date,
          lastTimes: (r.times as string[]) ?? [],
          firstSeenAt: r.createdAt,
        });
      } else {
        cur.days += 1;
        cur.lastDate = r.date;
        cur.lastTimes = (r.times as string[]) ?? [];
        if (r.createdAt < cur.firstSeenAt) cur.firstSeenAt = r.createdAt;
      }
    }
    const names = await this.deviceNamesFor([...byEnroll.keys()]);
    for (const row of byEnroll.values()) row.deviceName = names.get(row.enroll) ?? null;
    return [...byEnroll.values()].sort((a, b) => Number(a.enroll) - Number(b.enroll));
  }

  /**
   * The biometric number wins: the employee's HRMS ID becomes the one the device
   * uses (enroll 475 -> MNA0475), copies of the old ID are updated, and the
   * punches held for that number are written to their attendance.
   */
  async mapBiometricToEmployee(
    enrollRaw: string,
    targetUserId: string,
    currentUser: AuthenticatedUser,
    meta: RequestMeta,
  ) {
    const enroll = canonicalEnroll(enrollRaw);
    if (!/^\d{1,9}$/.test(enroll)) {
      throw new BadRequestException('Biometric number must be digits only.');
    }
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, employeeId: true, name: true, role: true, isArchived: true },
    });
    if (!target || target.isArchived) {
      throw new NotFoundException('Employee not found.');
    }
    if (currentUser.role !== AppRole.SUPER_ADMIN && isPrivilegedRole(target.role)) {
      throw new ForbiddenException('Only a Super Admin can change the ID of a Super Admin or HR Admin.');
    }

    // Who the device number reaches today; it must be nobody, or this employee already.
    const users = await this.prisma.user.findMany({
      where: { isArchived: false },
      select: { id: true, employeeId: true, name: true },
    });
    const holderId = biometricCodeMap(users).get(enroll);
    if (holderId && holderId !== target.id) {
      const holder = users.find((u) => u.id === holderId);
      throw new ConflictException(
        `Biometric number ${enroll} already belongs to ${holder?.name ?? 'another employee'} (${holder?.employeeId ?? ''}). Change their ID first.`,
      );
    }

    const newEmployeeId = employeeIdForEnroll(enroll);
    const oldEmployeeId = target.employeeId;
    if (oldEmployeeId !== newEmployeeId && !holderId) {
      const taken = await this.prisma.user.findUnique({
        where: { employeeId: newEmployeeId },
        select: { name: true },
      });
      if (taken) {
        throw new ConflictException(`Employee ID ${newEmployeeId} is already used by ${taken.name}.`);
      }
      await this.prisma.$transaction([
        this.prisma.user.update({ where: { id: target.id }, data: { employeeId: newEmployeeId } }),
        // Plain-text copies of the old ID (asset and letter records match on them).
        this.prisma.assetAssignment.updateMany({
          where: { employeeCode: oldEmployeeId },
          data: { employeeCode: newEmployeeId },
        }),
        this.prisma.officialLetter.updateMany({
          where: { employeeCode: oldEmployeeId },
          data: { employeeCode: newEmployeeId },
        }),
      ]);
    }

    const { applied } = await this.applyHeldBiometricDays();

    await this.auditService.log({
      actorUserId: currentUser.id,
      targetUserId: target.id,
      actionType: 'BIOMETRIC_NUMBER_MAPPED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      oldValuePayload: { employeeId: oldEmployeeId },
      newValuePayload: { employeeId: newEmployeeId, enroll, appliedDays: applied },
    });

    return { userId: target.id, name: target.name, oldEmployeeId, employeeId: newEmployeeId, appliedDays: applied };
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

/** Who attendance covers: people working (active) and people serving their notice. */
const ATTENDANCE_STATUSES = [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE];

/**
 * Someone whose offboarding is completed has left after the earlier of their last working
 * day and the moment HR completed it. Their status stays ACTIVE until a later job turns it
 * INACTIVE, so attendance checks this itself. If HR made them active again, `withdrawnAt`
 * is the day they came back and attendance covers them from that day on; the days in
 * between are neither present nor absent unless they punched.
 */
function hasLeftBy(
  off: { lastWorkingDay: Date; completedAt: Date | null; withdrawnAt: Date | null },
  day: Date,
): boolean {
  if (off.withdrawnAt && off.withdrawnAt <= day) return false;
  return off.lastWorkingDay < day || (!!off.completedAt && off.completedAt < day);
}

/**
 * The people attendance covers on `day`: active or on notice, not archived, not Super Admin,
 * not left (or back again by then). For a range of days pass its last day too, so someone
 * who came back during the range is included.
 */
export function attendanceStaffWhere(day: Date, lastDay: Date = day): Prisma.UserWhereInput {
  return {
    isArchived: false,
    employmentStatus: { in: ATTENDANCE_STATUSES },
    role: { not: Role.SUPER_ADMIN },
    offboardingRequests: {
      none: {
        status: OffboardingStatus.COMPLETED,
        AND: [
          { OR: [{ lastWorkingDay: { lt: day } }, { completedAt: { lt: day } }] },
          { OR: [{ withdrawnAt: null }, { withdrawnAt: { gt: lastDay } }] },
        ],
      },
    },
  };
}

/** How many reconcile writes go to the database at once (the pool holds about 10 connections). */
const RECONCILE_WRITE_CONCURRENCY = 8;

type DayPunchValues = {
  firstPunchIn: Date;
  lastPunchOut: Date;
  punchInMethod: null;
  punchOutMethod: null;
  officeHours: number;
  siteVisitHours: number;
  totalWorkHours: number;
  status: AttendanceStatus;
};

/**
 * A day's attendance from its app / GPS punches and finished site visits, or null with no
 * punch. Office hours run from the first to the last non-GPS punch; site-visit hours add on.
 * >= 8.5 h present, >= 4 h half day, less is absent; a lone punch with no hours is a half day.
 */
export function dayFromPunches(
  rawLogs: Array<{ rawTimestamp: Date; source: PunchSource }>,
  siteVisits: Array<{ checkInTime: Date; checkOutTime: Date | null }>,
): DayPunchValues | null {
  if (rawLogs.length === 0) return null;
  const officeLogs = rawLogs.filter((l) => l.source !== PunchSource.SITE_VISIT_GPS);
  let officeHours = 0;
  if (officeLogs.length >= 2) {
    const diffMs = officeLogs[officeLogs.length - 1].rawTimestamp.getTime() - officeLogs[0].rawTimestamp.getTime();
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
      : totalWorkHours >= FULL_DAY_HOURS
        ? AttendanceStatus.PRESENT
        : totalWorkHours >= HALF_DAY_HOURS
          ? AttendanceStatus.HALF_DAY
          : AttendanceStatus.ABSENT;
  return {
    firstPunchIn: rawLogs[0].rawTimestamp,
    lastPunchOut: rawLogs[rawLogs.length - 1].rawTimestamp,
    // App/GPS punches aren't biometric, so no face/fingerprint label.
    punchInMethod: null,
    punchOutMethod: null,
    officeHours,
    siteVisitHours,
    totalWorkHours,
    status,
  };
}

/** True when the stored row already holds these values, so writing it again changes nothing. */
function sameDayValues(
  row: { firstPunchIn: Date | null; lastPunchOut: Date | null; punchInMethod?: string | null; punchOutMethod?: string | null; officeHours: number; siteVisitHours: number; totalWorkHours: number; status: AttendanceStatus },
  v: DayPunchValues,
): boolean {
  return (
    row.firstPunchIn?.getTime() === v.firstPunchIn.getTime() &&
    row.lastPunchOut?.getTime() === v.lastPunchOut.getTime() &&
    (row.punchInMethod ?? null) === null &&
    (row.punchOutMethod ?? null) === null &&
    row.officeHours === v.officeHours &&
    row.siteVisitHours === v.siteVisitHours &&
    row.totalWorkHours === v.totalWorkHours &&
    row.status === v.status
  );
}

function groupByUser<T extends { userId: string }>(items: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(item.userId, [...(map.get(item.userId) ?? []), item]);
  return map;
}

/** Runs the tasks a few at a time, so a big day doesn't wait on one write after another. */
async function runInBatches(tasks: Array<() => Promise<unknown>>, size: number) {
  for (let i = 0; i < tasks.length; i += size) {
    await Promise.all(tasks.slice(i, i + size).map((task) => task()));
  }
}

/**
 * Someone's joining day (the employee record's hire date, else the account's date
 * of joining) as an office-calendar date at midnight UTC, the form attendance dates
 * use. Null when neither is set.
 */
export function joiningDayOf(
  hireDate: Date | null | undefined,
  dateOfJoining: Date | null | undefined,
): Date | null {
  const date = hireDate ?? dateOfJoining;
  return date ? todayInAppTimezone(date) : null;
}

/** yyyy-MM-dd of a moment on the office clock (APP_TIMEZONE). */
function officeDateKey(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE }).format(d);
}
