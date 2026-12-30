import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AttendanceStatus,
  EmploymentStatus,
  OffboardingStatus,
  PayrollRunStatus,
  Prisma,
  Role,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { OPEN_EXIT_WHERE } from '../../shared/utils/open-exit.where.js';
import { AuditService } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { GeneratePayrollDto } from './dto/generate-payroll.dto.js';
import {
  PAYSLIP_DEFAULT_PAGE_SIZE,
  type QueryPayrollRunDto,
} from './dto/query-payroll-run.dto.js';
import type { UpdatePayslipDto } from './dto/update-payslip.dto.js';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const PAYSLIP_INCLUDE = {
  user: {
    select: {
      id: true,
      employeeId: true,
      name: true,
      email: true,
      role: true,
      employee: {
        select: {
          jobTitle: true,
          bankName: true,
          bankAccountNumber: true,
          bankIfsc: true,
          panNumber: true,
          uanNumber: true,
          department: { select: { id: true, name: true } },
        },
      },
    },
  },
} satisfies Prisma.PayslipInclude;

/** The run and who acted on it, without its payslips. */
const PAYROLL_RUN_HEADER_INCLUDE = {
  generatedBy: { select: { id: true, name: true, email: true } },
  lockedBy: { select: { id: true, name: true, email: true } },
  paidBy: { select: { id: true, name: true, email: true } },
} satisfies Prisma.PayrollRunInclude;

const PAYROLL_RUN_INCLUDE = {
  ...PAYROLL_RUN_HEADER_INCLUDE,
  payslips: {
    include: PAYSLIP_INCLUDE,
    orderBy: { user: { employeeId: 'asc' } },
  },
} satisfies Prisma.PayrollRunInclude;

export interface ComputedSalary {
  basicPay: number;
  hra: number;
  specialAllowance: number;
  lopDeduction: number;
  professionalTax: number;
  netPay: number;
}

/**
 * Computes 100% In-Hand Monthly Salary, proportional LOP deduction,
 * and Professional Tax (INR 200 when monthly salary >= 25,000).
 * `payableDays` is how many days `monthlyGross` pays for when someone joined or left during
 * the month: a LOP day is then the gross over those days, i.e. one day of the full salary.
 * Without it (a full month) it is the gross over the month's days. It is not stored: the
 * caller works it out from the hire date and last working day (PayrollService.payableDaysFor).
 */
export function computePayslipNumbers(
  monthlyGross: Decimal.Value,
  workingDaysInMonth: number,
  lopDays: number,
  bonus: Decimal.Value,
  otherDeductions: Decimal.Value,
  payableDays?: number | null,
): {
  basicPay: Decimal;
  hra: Decimal;
  specialAllowance: Decimal;
  lopDeduction: Decimal;
  professionalTax: Decimal;
  netPay: Decimal;
} {
  const zero = new Decimal(0);
  const rawGross = new Decimal(monthlyGross || 0);
  const gross = rawGross.gt(0) ? rawGross.toDecimalPlaces(2, Decimal.ROUND_HALF_UP) : zero;
  const basicPay = gross;
  const hra = zero;
  const specialAllowance = zero;
  const safeLopDays = Math.max(0, lopDays);
  const rateDays = payableDays ?? workingDaysInMonth;
  const lopDeduction =
    rateDays > 0 && safeLopDays > 0
      ? gross.div(rateDays).mul(safeLopDays).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : zero;
  const professionalTax = gross.gte(25000) ? new Decimal(200) : zero;
  const safeBonus = Decimal.max(zero, new Decimal(bonus || 0)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const safeOtherDeductions = Decimal.max(zero, new Decimal(otherDeductions || 0)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const rawNetPay = gross
    .plus(safeBonus)
    .minus(lopDeduction)
    .minus(professionalTax)
    .minus(safeOtherDeductions);
  const netPay = Decimal.max(zero, rawNetPay).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  return {
    basicPay,
    hra,
    specialAllowance,
    lopDeduction,
    professionalTax,
    netPay,
  };
}

/** Monday (1) is the weekly off for Sales; Sunday (0) for Digital and every other department. */
function weekOffDayFor(emp: {
  team?: { name: string } | null;
  employee?: { department?: { name: string } | null } | null;
}): number {
  const deptAndTeam = `${emp.employee?.department?.name ?? ''} ${emp.team?.name ?? ''}`.toLowerCase();
  return deptAndTeam.includes('sales') ? 1 : 0;
}

/**
 * Present / half / LOP days from a month of attendance rows, skipping the weekly
 * off and company holidays. A half day is 0.5 present + 0.5 LOP.
 */
export function countAttendanceDays(
  rows: Array<{ status: AttendanceStatus; attendanceDate: Date }>,
  weekOffDay: number,
  holidaySet: Set<string>,
) {
  let presentDays = 0;
  let halfDays = 0;
  let lopDays = 0;
  for (const row of rows) {
    const dateKey = row.attendanceDate.toISOString().slice(0, 10);
    if (row.attendanceDate.getUTCDay() === weekOffDay || holidaySet.has(dateKey)) continue;
    const st = row.status;
    if (st === AttendanceStatus.PRESENT || st === AttendanceStatus.WFH) {
      presentDays += 1;
    } else if (st === AttendanceStatus.HALF_DAY) {
      halfDays += 1;
      presentDays += 0.5;
      lopDays += 0.5;
    } else if (
      st === AttendanceStatus.LOP ||
      st === AttendanceStatus.ABSENT ||
      st === AttendanceStatus.ON_LEAVE
    ) {
      lopDays += 1;
    }
  }
  return { presentDays, halfDays, lopDays };
}

/**
 * The attendance rows on or after the joining day (the hire date's calendar day, as the
 * salary proration reads it). All rows when no hire date is set.
 */
export function rowsFromJoining<T extends { attendanceDate: Date }>(rows: T[], hireDate: Date | null): T[] {
  if (!hireDate) return rows;
  const joiningKey = hireDate.toISOString().slice(0, 10);
  return rows.filter((row) => row.attendanceDate.toISOString().slice(0, 10) >= joiningKey);
}

/** A date's calendar day at midnight UTC (the form attendance and payroll dates use). */
function utcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** A completed offboarding; `withdrawnAt` is the day they came back, if HR made them active again. */
interface CompletedExit {
  lastWorkingDay: Date;
  completedAt: Date | null;
  withdrawnAt?: Date | null;
}

/** The last day before someone was gone: the last working day, or the day HR completed it if earlier. */
function lastDayBeforeExit(off: CompletedExit): Date {
  const completed = off.completedAt ? utcDay(off.completedAt) : null;
  return completed && completed < off.lastWorkingDay ? completed : utcDay(off.lastWorkingDay);
}

/**
 * The last day someone is paid for, from their completed offboardings: the earlier of the
 * last working day and the day HR completed it (attendance stops at the same day). An
 * offboarding that ended before the current hire date belongs to an earlier stint and is
 * ignored, and so is one they came back from (see daysAway). Null when they haven't left.
 */
export function lastPaidDayOf(offboardings: CompletedExit[], hireDate: Date | null): Date | null {
  let last: Date | null = null;
  for (const off of offboardings) {
    if (off.withdrawnAt) continue;
    const day = lastDayBeforeExit(off);
    if (hireDate && day < utcDay(hireDate)) continue;
    if (!last || day > last) last = day;
  }
  return last;
}

/**
 * The days (YYYY-MM-DD) from `from` to `to` on which someone who left and came back was gone:
 * after their last day and before the day HR made them active again. These days are not
 * paid and not LOP, except the ones they worked (see withoutDaysAway).
 */
export function daysAway(offboardings: CompletedExit[], from: Date, to: Date): Set<string> {
  const away = new Set<string>();
  for (const off of offboardings) {
    if (!off.withdrawnAt) continue;
    const back = utcDay(off.withdrawnAt);
    const day = lastDayBeforeExit(off);
    day.setUTCDate(day.getUTCDate() + 1);
    if (day < from) day.setTime(from.getTime());
    for (; day < back && day <= to; day.setUTCDate(day.getUTCDate() + 1)) {
      away.add(day.toISOString().slice(0, 10));
    }
  }
  return away;
}

const WORKED_STATUSES: AttendanceStatus[] = [
  AttendanceStatus.PRESENT,
  AttendanceStatus.WFH,
  AttendanceStatus.HALF_DAY,
];

/**
 * Takes the days someone was away out of their attendance: a day they worked anyway is kept
 * and counts, any other row on those days is dropped. `unpaid` is the days away not worked.
 */
export function withoutDaysAway<T extends { status: AttendanceStatus; attendanceDate: Date }>(
  rows: T[],
  away: Set<string>,
): { rows: T[]; unpaid: Set<string> } {
  const unpaid = new Set(away);
  if (!away.size) return { rows, unpaid };
  const kept = rows.filter((row) => {
    const key = row.attendanceDate.toISOString().slice(0, 10);
    if (!away.has(key)) return true;
    if (!WORKED_STATUSES.includes(row.status)) return false;
    unpaid.delete(key);
    return true;
  });
  return { rows: kept, unpaid };
}

/**
 * Calendar days in the month someone is employed for: from the joining day (or the 1st)
 * to the last day (or the month end), both included. A full month is every day of it, week
 * offs included, so a joiner or leaver is paid for their share of the same calendar.
 * `unpaidDays` (days away before coming back) are taken off.
 */
export function payableDaysInMonth(
  monthStart: Date,
  monthEnd: Date,
  hireDate: Date | null,
  lastDay: Date | null,
  unpaidDays: Set<string> = new Set(),
): number {
  const from = hireDate && utcDay(hireDate) > monthStart ? utcDay(hireDate) : monthStart;
  const to = lastDay && lastDay < monthEnd ? lastDay : monthEnd;
  if (to < from) return 0;
  const fromKey = from.toISOString().slice(0, 10);
  const toKey = to.toISOString().slice(0, 10);
  const unpaid = [...unpaidDays].filter((key) => key >= fromKey && key <= toKey).length;
  return Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1 - unpaid;
}

@Injectable()
export class PayrollService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async listRuns() {
    return this.prisma.payrollRun.findMany({
      include: {
        generatedBy: { select: { id: true, name: true, email: true } },
        lockedBy: { select: { id: true, name: true, email: true } },
        paidBy: { select: { id: true, name: true, email: true } },
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
  }

  /**
   * A payroll run with one page of its payslips. The run's totals (employees,
   * gross, deductions, net) always cover the whole run; `payslipsTotal` counts the
   * payslips that match `search`, for the pager.
   */
  async getRunById(runId: string, query: QueryPayrollRunDto = {}) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? PAYSLIP_DEFAULT_PAGE_SIZE;
    const run = await this.prisma.payrollRun.findUnique({
      where: { id: runId },
      include: PAYROLL_RUN_HEADER_INCLUDE,
    });
    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }

    const search = query.search?.trim();
    const where: Prisma.PayslipWhereInput = {
      payrollRunId: runId,
      ...(search && {
        user: {
          OR: [
            { name: { contains: search } },
            { employeeId: { contains: search } },
            { employee: { is: { jobTitle: { contains: search } } } },
          ],
        },
      }),
    };

    const [payslips, payslipsTotal, attendanceOutOfSync] = await Promise.all([
      this.prisma.payslip.findMany({
        where,
        include: PAYSLIP_INCLUDE,
        // id breaks ties so no payslip shows on two pages or none.
        orderBy: [{ user: { employeeId: 'asc' } }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.payslip.count({ where }),
      // A draft is a snapshot of attendance taken when it was generated. Tell HR how
      // many payslips no longer match today's attendance so they can recalculate.
      run.status === PayrollRunStatus.DRAFT ? this.countPayslipsOutOfSync(run) : 0,
    ]);

    return { ...run, payslips, payslipsTotal, page, pageSize, attendanceOutOfSync };
  }

  /** A payroll run with every payslip, for the Excel export. */
  async getRunForExport(runId: string) {
    const run = await this.prisma.payrollRun.findUnique({
      where: { id: runId },
      include: PAYROLL_RUN_INCLUDE,
    });
    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }
    return run;
  }

  /** Payslips whose present / half / LOP days differ from the current attendance. */
  private async countPayslipsOutOfSync(run: {
    id: string;
    month: number;
    year: number;
  }): Promise<number> {
    const payslips = await this.prisma.payslip.findMany({
      where: { payrollRunId: run.id },
      select: {
        userId: true,
        presentDays: true,
        halfDays: true,
        lopDays: true,
        lopDaysOverride: true,
      },
    });
    if (payslips.length === 0) return 0;
    const lastDay = new Date(Date.UTC(run.year, run.month, 0)).getUTCDate();
    const monthStart = new Date(Date.UTC(run.year, run.month - 1, 1));
    const monthEnd = new Date(Date.UTC(run.year, run.month - 1, lastDay));
    const userIds = payslips.map((p) => p.userId);
    const [users, rows, holidays] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: {
          id: true,
          team: { select: { name: true } },
          employee: { select: { department: { select: { name: true } } } },
          offboardingRequests: {
            where: { status: OffboardingStatus.COMPLETED },
            select: { lastWorkingDay: true, completedAt: true, withdrawnAt: true },
          },
        },
      }),
      this.prisma.attendanceMaster.findMany({
        where: { userId: { in: userIds }, attendanceDate: { gte: monthStart, lte: monthEnd } },
        select: { userId: true, status: true, attendanceDate: true },
      }),
      this.prisma.companyHoliday.findMany({
        where: { date: { gte: monthStart, lte: monthEnd } },
        select: { date: true },
      }),
    ]);
    const holidaySet = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));
    const userById = new Map(users.map((u) => [u.id, u]));
    const rowsByUser = new Map<string, typeof rows>();
    for (const r of rows) rowsByUser.set(r.userId, [...(rowsByUser.get(r.userId) ?? []), r]);

    let outOfSync = 0;
    for (const slip of payslips) {
      const user = userById.get(slip.userId);
      const now = countAttendanceDays(
        withoutDaysAway(
          rowsByUser.get(slip.userId) ?? [],
          daysAway(user?.offboardingRequests ?? [], monthStart, monthEnd),
        ).rows,
        user ? weekOffDayFor(user) : 0,
        holidaySet,
      );
      if (
        Number(slip.presentDays) !== now.presentDays ||
        Number(slip.halfDays) !== now.halfDays ||
        // A hand-set LOP is meant to differ from attendance; recalculating keeps it anyway.
        (slip.lopDaysOverride == null && Number(slip.lopDays) !== now.lopDays)
      ) {
        outOfSync++;
      }
    }
    return outOfSync;
  }

  async getMyPayslips(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
    if (user?.role === Role.SUPER_ADMIN) {
      return [];
    }

    return this.prisma.payslip.findMany({
      where: {
        userId,
        payrollRun: {
          status: { in: [PayrollRunStatus.LOCKED, PayrollRunStatus.PAID] },
          isPayslipVisible: true,
        },
      },
      include: {
        payrollRun: {
          select: {
            id: true,
            status: true,
            lockedAt: true,
            paidAt: true,
            isPayslipVisible: true,
            payslipsReleasedAt: true,
          },
        },
        ...PAYSLIP_INCLUDE,
      },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
  }

  /** Returns non-revoked official letters (Offer Letters, etc.) matching the logged-in user. */
  async getMyOfficialLetters(user: { id: string; employeeId: string; email: string }) {
    return this.prisma.officialLetter.findMany({
      where: {
        status: { not: 'REVOKED' },
        OR: [
          { employeeId: user.id },
          { employee: { userId: user.id } },
          { employeeCode: user.employeeId },
          { recipientEmail: user.email },
        ],
      },
      select: {
        id: true,
        refNumber: true,
        letterType: true,
        status: true,
        recipientName: true,
        recipientEmail: true,
        designation: true,
        department: true,
        annualGrossCtc: true,
        monthlyGross: true,
        joiningDate: true,
        relievingDate: true,
        workLocation: true,
        // Everything the letter itself prints, so the employee's copy matches what HR issued.
        reportingManager: true,
        noticePeriodProbation: true,
        noticePeriodConfirmed: true,
        salaryPayoutDate: true,
        probationMonths: true,
        ceoName: true,
        ceoTitle: true,
        headOfHrName: true,
        headOfHrTitle: true,
        customNotes: true,
        employeeCode: true,
        recipientGender: true,
        candidateResponse: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Generates or recalculates a DRAFT payroll run for the requested month/year.
   * Rejects if the month is already LOCKED or PAID.
   */
  async generateRun(dto: GeneratePayrollDto, actorUserId: string, meta: RequestMeta) {
    const existingRun = await this.prisma.payrollRun.findUnique({
      where: { month_year: { month: dto.month, year: dto.year } },
      include: { payslips: true },
    });

    if (existingRun && existingRun.status !== PayrollRunStatus.DRAFT) {
      throw new ConflictException(
        `Payroll for ${MONTH_NAMES[dto.month - 1]} ${dto.year} is already ${existingRun.status} and cannot be regenerated.`,
      );
    }

    const workingDaysInMonth = new Date(Date.UTC(dto.year, dto.month, 0)).getUTCDate();
    const monthStart = new Date(Date.UTC(dto.year, dto.month - 1, 1));
    const monthEnd = new Date(Date.UTC(dto.year, dto.month - 1, workingDaysInMonth));

    const candidates = await this.prisma.user.findMany({
      where: {
        isArchived: false,
        role: { not: Role.SUPER_ADMIN },
        employee: { isNot: null },
        OR: [
          { employmentStatus: { in: [EmploymentStatus.ACTIVE, EmploymentStatus.ON_NOTICE] } },
          // Left during this month and already deactivated: still paid for the days worked.
          {
            employmentStatus: EmploymentStatus.INACTIVE,
            offboardingRequests: {
              some: { ...OPEN_EXIT_WHERE, lastWorkingDay: { gte: monthStart } },
            },
          },
        ],
      },
      select: {
        id: true,
        offboardingRequests: {
          where: { status: OffboardingStatus.COMPLETED },
          select: { lastWorkingDay: true, completedAt: true, withdrawnAt: true },
        },
        employeeId: true,
        name: true,
        email: true,
        team: { select: { name: true } },
        employee: {
          select: {
            salary: true,
            hireDate: true,
            department: { select: { name: true } },
          },
        },
      },
      orderBy: { employeeId: 'asc' },
    });
    // Anyone who left before this month starts gets no payslip (their status may still be ACTIVE).
    const employees = candidates
      .map((emp) => {
        const hireDate = emp.employee?.hireDate ? new Date(emp.employee.hireDate) : null;
        return { ...emp, hireDate, lastDay: lastPaidDayOf(emp.offboardingRequests ?? [], hireDate) };
      })
      .filter((emp) => !emp.lastDay || emp.lastDay >= monthStart);

    const attendanceRows = await this.prisma.attendanceMaster.findMany({
      where: {
        userId: { in: employees.map((e) => e.id) },
        attendanceDate: { gte: monthStart, lte: monthEnd },
      },
      select: { userId: true, status: true, attendanceDate: true },
    });

    const attendanceByUser = new Map<
      string,
      Array<{ status: AttendanceStatus; attendanceDate: Date }>
    >();
    for (const row of attendanceRows) {
      const list = attendanceByUser.get(row.userId) ?? [];
      list.push({ status: row.status, attendanceDate: row.attendanceDate });
      attendanceByUser.set(row.userId, list);
    }

    const existingPayslipByUser = new Map(
      (existingRun?.payslips ?? []).map((p) => [p.userId, p]),
    );

    const holidays = await this.prisma.companyHoliday.findMany({
      where: {
        date: { gte: monthStart, lte: monthEnd },
      },
      select: { date: true },
    });
    const holidaySet = new Set(holidays.map((h) => h.date.toISOString().slice(0, 10)));

    const preparedPayslips = employees.flatMap((emp) => {
      const { hireDate, lastDay } = emp;
      // Left and came back: the days in between count only if they worked them.
      const away = daysAway(emp.offboardingRequests ?? [], monthStart, monthEnd);
      const { rows, unpaid } = withoutDaysAway(attendanceByUser.get(emp.id) ?? [], away);
      const payableDays = payableDaysInMonth(monthStart, monthEnd, hireDate, lastDay, unpaid);
      // Away the whole month: no payslip.
      if (away.size && payableDays === 0) return [];
      const weekOffDay = weekOffDayFor(emp);
      // Attendance counts from the joining day to the last day: days outside are never LOP
      // (the salary is already prorated to those days below).
      const attendance = countAttendanceDays(
        rowsFromJoining(rows, hireDate).filter(
          (row) => !lastDay || row.attendanceDate <= lastDay,
        ),
        weekOffDay,
        holidaySet,
      );
      const { presentDays, halfDays } = attendance;

      const prev = existingPayslipByUser.get(emp.id);
      // HR's manual LOP days survive a recalculation; otherwise LOP comes from attendance.
      const lopDaysOverride = prev?.lopDaysOverride ?? null;
      const lopDays = lopDaysOverride ?? attendance.lopDays;
      const bonus = prev?.bonus ?? 0;
      const otherDeductions = prev?.otherDeductions ?? 0;
      const rawMonthlyGross = emp.employee?.salary ?? 0;
      let monthlyGross = new Decimal(rawMonthlyGross || 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      // Joined or left during the month: paid for the calendar days employed.
      if (payableDays < workingDaysInMonth && workingDaysInMonth > 0) {
        monthlyGross = new Decimal(rawMonthlyGross || 0)
          .mul(payableDays)
          .div(workingDaysInMonth)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      }

      const computed = computePayslipNumbers(
        monthlyGross,
        workingDaysInMonth,
        lopDays,
        bonus,
        otherDeductions,
        payableDays,
      );

      return [{
        userId: emp.id,
        month: dto.month,
        year: dto.year,
        workingDaysInMonth,
        presentDays,
        halfDays,
        lopDays,
        lopDaysOverride,
        monthlyGross,
        ...computed,
        bonus,
        otherDeductions,
        remarks: prev?.remarks ?? null,
      }];
    });

    const totalEmployees = preparedPayslips.length;
    const totalGross = preparedPayslips.reduce(
      (sum, p) => sum.plus(new Decimal(p.monthlyGross)),
      new Decimal(0),
    );
    const totalDeductions = preparedPayslips.reduce(
      (sum, p) =>
        sum
          .plus(new Decimal(p.lopDeduction))
          .plus(new Decimal(p.professionalTax))
          .plus(new Decimal(p.otherDeductions)),
      new Decimal(0),
    );
    const totalNetPay = preparedPayslips.reduce(
      (sum, p) => sum.plus(new Decimal(p.netPay)),
      new Decimal(0),
    );

    const run = await this.prisma.$transaction(async (tx) => {
      const savedRun = existingRun
        ? await tx.payrollRun.update({
            where: { id: existingRun.id },
            data: {
              totalEmployees,
              totalGross,
              totalDeductions,
              totalNetPay,
              generatedById: actorUserId,
              notes: dto.notes ?? existingRun.notes,
            },
          })
        : await tx.payrollRun.create({
            data: {
              month: dto.month,
              year: dto.year,
              status: PayrollRunStatus.DRAFT,
              totalEmployees,
              totalGross,
              totalDeductions,
              totalNetPay,
              generatedById: actorUserId,
              notes: dto.notes?.trim() || null,
            },
          });

      await tx.payslip.deleteMany({ where: { payrollRunId: savedRun.id } });
      if (preparedPayslips.length > 0) {
        await tx.payslip.createMany({
          data: preparedPayslips.map((p) => ({
            payrollRunId: savedRun.id,
            ...p,
          })),
        });
      }

      return tx.payrollRun.findUniqueOrThrow({
        where: { id: savedRun.id },
        include: PAYROLL_RUN_HEADER_INCLUDE,
      });
    });

    await this.auditService.log({
      actorUserId,
      actionType: 'PAYROLL_GENERATED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        payrollRunId: run.id,
        month: dto.month,
        year: dto.year,
        totalEmployees,
        totalNetPay,
      },
    });

    return run;
  }

  /** Adjusts bonus, otherDeductions, lopDays, or remarks on a DRAFT payslip. */
  /**
   * The days of a month someone is paid for (joined or left during it), worked out again
   * from their hire date, completed offboardings and any days away, the way generateRun prorated it.
   */
  private async payableDaysFor(userId: string, month: number, year: number): Promise<number> {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStart = new Date(Date.UTC(year, month - 1, 1));
    const monthEnd = new Date(Date.UTC(year, month - 1, daysInMonth));
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        employee: { select: { hireDate: true } },
        offboardingRequests: {
          where: { status: OffboardingStatus.COMPLETED },
          select: { lastWorkingDay: true, completedAt: true, withdrawnAt: true },
        },
      },
    });
    const hireDate = user?.employee?.hireDate ? new Date(user.employee.hireDate) : null;
    const lastDay = lastPaidDayOf(user?.offboardingRequests ?? [], hireDate);
    const away = daysAway(user?.offboardingRequests ?? [], monthStart, monthEnd);
    const rows = away.size
      ? await this.prisma.attendanceMaster.findMany({
          where: { userId, attendanceDate: { gte: monthStart, lte: monthEnd } },
          select: { status: true, attendanceDate: true },
        })
      : [];
    return payableDaysInMonth(monthStart, monthEnd, hireDate, lastDay, withoutDaysAway(rows, away).unpaid);
  }

  async updatePayslip(
    payslipId: string,
    dto: UpdatePayslipDto,
    actorUserId: string,
    meta: RequestMeta,
  ) {
    const existing = await this.prisma.payslip.findUnique({
      where: { id: payslipId },
      include: { payrollRun: true },
    });

    if (!existing) {
      throw new NotFoundException('Payslip not found');
    }

    if (existing.payrollRun.status !== PayrollRunStatus.DRAFT) {
      throw new BadRequestException(
        `Cannot modify payslip when payroll run is ${existing.payrollRun.status}.`,
      );
    }

    const lopDays = dto.lopDays ?? existing.lopDays;
    // The adjust form always sends LOP days; only a changed value counts as HR overriding attendance.
    const lopDaysOverride =
      dto.lopDays !== undefined && dto.lopDays !== existing.lopDays
        ? dto.lopDays
        : existing.lopDaysOverride;
    const bonus = dto.bonus ?? existing.bonus;
    const otherDeductions = dto.otherDeductions ?? existing.otherDeductions;

    const computed = computePayslipNumbers(
      existing.monthlyGross,
      existing.workingDaysInMonth,
      lopDays,
      bonus,
      otherDeductions,
      await this.payableDaysFor(existing.userId, existing.month, existing.year),
    );

    const updated = await this.prisma.$transaction(async (tx) => {
      const slip = await tx.payslip.update({
        where: { id: payslipId },
        data: {
          lopDays,
          lopDaysOverride,
          bonus,
          otherDeductions,
          remarks: dto.remarks !== undefined ? dto.remarks : existing.remarks,
          ...computed,
        },
        include: PAYSLIP_INCLUDE,
      });

      const allSlips = await tx.payslip.findMany({
        where: { payrollRunId: existing.payrollRunId },
      });

      await tx.payrollRun.update({
        where: { id: existing.payrollRunId },
        data: {
          totalGross: allSlips.reduce(
            (s, p) => s.plus(new Decimal(p.monthlyGross.toString())),
            new Decimal(0),
          ),
          totalDeductions: allSlips.reduce(
            (s, p) =>
              s
                .plus(new Decimal(p.lopDeduction.toString()))
                .plus(new Decimal(p.professionalTax.toString()))
                .plus(new Decimal(p.otherDeductions.toString())),
            new Decimal(0),
          ),
          totalNetPay: allSlips.reduce(
            (s, p) => s.plus(new Decimal(p.netPay.toString())),
            new Decimal(0),
          ),
        },
      });

      return slip;
    });

    await this.auditService.log({
      actorUserId,
      targetUserId: existing.userId,
      actionType: 'PAYSLIP_ADJUSTED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        payslipId,
        lopDays,
        bonus,
        otherDeductions,
        netPay: updated.netPay,
      },
    });

    return updated;
  }

  /** Transitions DRAFT -> LOCKED (SuperAdmin only). */
  async lockRun(runId: string, actorUserId: string, meta: RequestMeta) {
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }
    if (run.status !== PayrollRunStatus.DRAFT) {
      throw new BadRequestException(`Only DRAFT payroll runs can be locked (current: ${run.status}).`);
    }

    const updated = await this.prisma.payrollRun.update({
      where: { id: runId },
      data: {
        status: PayrollRunStatus.LOCKED,
        lockedById: actorUserId,
        lockedAt: new Date(),
      },
      include: PAYROLL_RUN_HEADER_INCLUDE,
    });

    await this.auditService.log({
      actorUserId,
      actionType: 'PAYROLL_LOCKED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: { payrollRunId: runId, month: run.month, year: run.year },
    });

    return updated;
  }

  /** Transitions LOCKED -> PAID. */
  async markPaid(runId: string, actorUserId: string, meta: RequestMeta) {
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }
    if (run.status !== PayrollRunStatus.LOCKED) {
      throw new BadRequestException(
        `Payroll run must be LOCKED before marking as PAID (current: ${run.status}).`,
      );
    }

    const updated = await this.prisma.payrollRun.update({
      where: { id: runId },
      data: {
        status: PayrollRunStatus.PAID,
        paidById: actorUserId,
        paidAt: new Date(),
      },
      include: PAYROLL_RUN_HEADER_INCLUDE,
    });

    await this.auditService.log({
      actorUserId,
      actionType: 'PAYROLL_PAID',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: { payrollRunId: runId, month: run.month, year: run.year },
    });

    const slips = await this.prisma.payslip.findMany({
      where: { payrollRunId: runId },
      select: { userId: true },
    });
    await Promise.all(
      slips.map((s) =>
        this.notificationsService.notifyUser(s.userId, {
          title: `Salary Paid — ${run.month}/${run.year}`,
          message: `Payroll for ${run.month}/${run.year} has been marked as PAID.`,
          type: 'PAYROLL_PAID',
          link: '/official-letters',
        }),
      ),
    );

    return updated;
  }

  /** Releases or hides LOCKED/PAID payslips in the employee self-service portal. */
  async setPayslipVisibility(
    runId: string,
    visible: boolean,
    actorUserId: string,
    meta: RequestMeta,
  ) {
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) {
      throw new NotFoundException('Payroll run not found');
    }
    if (run.status === PayrollRunStatus.DRAFT) {
      throw new BadRequestException(
        'Lock the payroll run before releasing salary slips to employees.',
      );
    }

    const updated = await this.prisma.payrollRun.update({
      where: { id: runId },
      data: {
        isPayslipVisible: visible,
        payslipsReleasedAt: visible ? new Date() : null,
      },
      include: PAYROLL_RUN_HEADER_INCLUDE,
    });

    await this.auditService.log({
      actorUserId,
      actionType: 'PAYROLL_PORTAL_VISIBILITY_UPDATED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      newValuePayload: {
        payrollRunId: runId,
        month: run.month,
        year: run.year,
        isPayslipVisible: visible,
      },
    });

    // Hiding slips again is silent; only a release is news for employees.
    if (visible) {
      const period = `${MONTH_NAMES[run.month - 1]} ${run.year}`;
      const slips = await this.prisma.payslip.findMany({
        where: { payrollRunId: runId },
        select: { userId: true },
      });
      await Promise.all(
        slips.map((s) =>
          this.notificationsService.notifyUser(s.userId, {
            title: `Salary Slip Available — ${period}`,
            message: `Your salary slip for ${period} is now available under Official Letters.`,
            type: 'PAYSLIP_RELEASED',
            link: '/official-letters',
          }),
        ),
      );
    }

    return updated;
  }
}
