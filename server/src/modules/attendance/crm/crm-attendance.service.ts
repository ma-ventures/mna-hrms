import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import {
  AttendanceRecordSource,
  AttendanceSourceSetting,
  AttendanceStatus,
  EmploymentStatus,
  PayrollRunStatus,
  Prisma,
  Role,
  WorkOffice,
} from '@prisma/client';
import { todayInAppTimezone } from '../../../core/config/app.config.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import type { RequestMeta } from '../../auth/auth.service.js';
import type { AuthenticatedUser } from '../../auth/types/jwt-payload.type.js';
import { AttendanceService } from '../attendance.service.js';
import { PunchNotifierService, type PunchEvent } from '../punch-notifier.service.js';
import { latePolicyFor } from '../late-policy.js';
import { exitsFor, punchedAfterExit } from '../exit-flags.js';
import { REGULARIZED_REMARK_PREFIX } from '../regularization.js';
import { CrmClientService, CrmUnavailableError, type CrmLiveRow } from './crm-client.service.js';
import {
  CRM_MAX_EVENTS,
  type CrmEvent,
  crmDayValues,
  crmWorkedMinutes,
  effectiveSource,
  eventDay,
  parseCrmEvent,
  unmappedKey,
} from './crm-day.js';

type EventResult = { index: number; status: 'applied' | 'stale' | 'held' | 'rejected'; reason?: string };

/** What the Live tab shows for one person right now. */
export type LiveState =
  | 'IN_OFFICE'
  | 'ON_SITE'
  | 'ON_BREAK'
  | 'DAY_ENDED'
  | 'PRESENT'
  | 'NOT_IN_YET'
  | 'ON_LEAVE'
  | 'WFH'
  | 'WEEK_OFF'
  | 'ABSENT';

const LIVE_MAP_CACHE_MS = 30_000;
const HELD_BATCH = 500;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const PERSON_SELECT = {
  id: true,
  employeeId: true,
  name: true,
  role: true,
  team: { select: { id: true, name: true } },
  employee: {
    select: {
      office: true,
      attendanceSource: true,
      photoUrl: true,
      department: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.UserSelect;

type Person = Prisma.UserGetPayload<{ select: typeof PERSON_SELECT }>;

const sourceOf = (p: Person) =>
  effectiveSource({
    attendanceSource: p.employee?.attendanceSource,
    office: p.employee?.office,
    departmentName: p.employee?.department?.name,
    teamName: p.team?.name,
  });

/**
 * CRM app attendance in HRMS: takes the CRM's webhook events, keeps each session,
 * break and flag count, works out the day for people whose attendance comes from
 * the CRM, and serves the Live attendance tab, a person's day and the live map.
 */
/**
 * An employee ID as the CRM may type it, made comparable with HRMS's: MNA IDs are always
 * MNA + digits, so a letter O in the number is a zero (MNAO275 -> MNA0275) and spaces or a
 * dash after MNA are dropped. Other IDs (e.g. EMP-031) are only trimmed and upper-cased.
 */
export function canonicalEmployeeCode(code: string): string {
  const c = String(code ?? '').trim().toUpperCase();
  const m = /^MNA[\s-]*([0-9O]+)$/.exec(c);
  return m && /\d/.test(m[1]) ? `MNA${m[1].replace(/O/g, '0')}` : c;
}

/** Map key for an employee ID, so the CRM's and HRMS's spellings meet. */
const codeKey = (code: string) => canonicalEmployeeCode(code).toLowerCase();

@Injectable()
export class CrmAttendanceService {
  private readonly logger = new Logger(CrmAttendanceService.name);
  private liveMapCache: { key: string; at: number; rows: CrmLiveRow[] } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly audit: AuditService,
    private readonly crm: CrmClientService,
    @Optional() private readonly punchNotifier?: PunchNotifierService,
  ) {}

  /* --------------------------------- webhook --------------------------------- */

  /**
   * One webhook call: up to 200 events. Each is applied, skipped as stale (HRMS already
   * has a newer version), held (its code matches nobody yet) or rejected (bad shape).
   * A rejected event never fails the others, so the CRM can mark the rest as sent.
   */
  async ingest(body: unknown) {
    const list = (body as { events?: unknown } | null)?.events;
    if (!Array.isArray(list)) throw new BadRequestException('Send { "events": [...] }');
    if (list.length > CRM_MAX_EVENTS) throw new BadRequestException(`At most ${CRM_MAX_EVENTS} events per call`);

    const results: EventResult[] = [];
    const valid: Array<{ index: number; event: CrmEvent; raw: unknown }> = [];
    list.forEach((raw, index) => {
      const p = parseCrmEvent(raw);
      if (p.ok) valid.push({ index, event: p.event, raw });
      else results.push({ index, status: 'rejected', reason: p.reason });
    });

    const userOf = await this.usersForCodes(valid.map((v) => v.event.code));
    const touched = new Set<string>();
    const punches: PunchEvent[] = [];
    for (const { index, event, raw } of valid) {
      try {
        const userId = userOf.get(codeKey(event.code));
        const status = userId ? await this.apply(event, userId, touched, punches) : await this.hold(event, raw);
        results.push({ index, status });
      } catch (err) {
        this.logger.warn(`CRM event ${index} failed: ${err instanceof Error ? err.message : err}`);
        results.push({ index, status: 'rejected', reason: 'Could not be saved; send it again' });
      }
    }
    await this.recomputeTouched(touched);
    await this.punchNotifier?.notify(punches);
    // Codes HR added since the last call pick up their held events.
    await this.applyHeld().catch((err) =>
      this.logger.warn(`Could not apply held CRM events: ${err instanceof Error ? err.message : err}`),
    );

    results.sort((a, b) => a.index - b.index);
    const count = (s: EventResult['status']) => results.filter((r) => r.status === s).length;
    return {
      received: list.length,
      applied: count('applied'),
      stale: count('stale'),
      held: count('held'),
      rejected: count('rejected'),
      results,
    };
  }

  /** codeKey(code) -> user id, for the codes that exist in HRMS (typos like MNAO275 included). */
  private async usersForCodes(codes: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(codes.flatMap((c) => [c.trim(), canonicalEmployeeCode(c)]))].filter(Boolean);
    if (!unique.length) return new Map();
    const users = await this.prisma.user.findMany({
      where: { employeeId: { in: unique } },
      select: { id: true, employeeId: true },
    });
    return new Map(users.map((u) => [codeKey(u.employeeId), u.id]));
  }

  /**
   * Saves one event unless HRMS already holds the same or a newer version of it.
   * `punches` collects the check-ins and check-outs it brings, for the punch notifications:
   * a session HRMS has not seen is a check-in; a saved open session that now has an
   * out time is a check-out (unless the CRM closed it by itself at night).
   */
  private async apply(
    event: CrmEvent,
    userId: string,
    touched: Set<string>,
    punches?: PunchEvent[],
  ): Promise<'applied' | 'stale'> {
    const day = eventDay(event);
    const dayKey = (d: Date) => `${userId}|${d.toISOString().slice(0, 10)}`;

    if (event.type === 'session.upsert') {
      const s = event.session;
      const existing = await this.prisma.crmSession.findUnique({
        where: { crmId: s.id },
        select: { version: true, userId: true, attendanceDate: true, outAt: true },
      });
      if (existing && existing.version >= event.version) return 'stale';
      if (punches) {
        const source = s.kind === 'site' ? `CRM app, site visit${s.siteName ? `: ${s.siteName}` : ''}` : 'CRM app';
        if (!existing) punches.push({ userId, kind: 'in', at: s.inAt, source });
        if (s.outAt && !s.autoClosed && !existing?.outAt) punches.push({ userId, kind: 'out', at: s.outAt, source });
      }
      const data = {
        userId,
        employeeCode: event.code,
        attendanceDate: day,
        kind: s.kind,
        siteName: s.siteName,
        inAt: s.inAt,
        outAt: s.outAt,
        autoClosed: s.autoClosed,
        withinFenceIn: s.withinFenceIn,
        withinFenceOut: s.withinFenceOut,
        flagged: s.flagged,
        version: event.version,
      };
      await this.prisma.crmSession.upsert({ where: { crmId: s.id }, update: data, create: { crmId: s.id, ...data } });
      if (existing) touched.add(`${existing.userId}|${existing.attendanceDate.toISOString().slice(0, 10)}`);
      touched.add(dayKey(day));
      return 'applied';
    }

    if (event.type === 'break.upsert') {
      const b = event.break;
      const existing = await this.prisma.crmBreak.findUnique({ where: { crmId: b.id }, select: { version: true } });
      if (existing && existing.version >= event.version) return 'stale';
      const data = {
        userId,
        employeeCode: event.code,
        attendanceDate: day,
        type: b.type,
        startAt: b.startAt,
        endAt: b.endAt,
        capMinutes: b.capMinutes,
        overCap: b.overCap,
        autoClosed: b.autoClosed,
        version: event.version,
      };
      await this.prisma.crmBreak.upsert({ where: { crmId: b.id }, update: data, create: { crmId: b.id, ...data } });
      return 'applied';
    }

    const where = { userId_attendanceDate: { userId, attendanceDate: day } };
    const existing = await this.prisma.crmDayFlags.findUnique({ where, select: { version: true } });
    if (existing && existing.version >= event.version) return 'stale';
    const data = { openFlags: event.openFlags, totalFlags: event.totalFlags, version: event.version };
    await this.prisma.crmDayFlags.upsert({ where, update: data, create: { userId, attendanceDate: day, ...data } });
    return 'applied';
  }

  /** Keeps an event whose code matches nobody yet; a newer version replaces an older one. */
  private async hold(event: CrmEvent, raw: unknown): Promise<'held' | 'stale'> {
    const eventKey = unmappedKey(event);
    const existing = await this.prisma.crmUnmappedEvent.findUnique({ where: { eventKey }, select: { version: true } });
    if (existing && existing.version >= event.version) return 'stale';
    const data = {
      employeeCode: event.code,
      type: event.type,
      payload: raw as Prisma.InputJsonValue,
      version: event.version,
    };
    await this.prisma.crmUnmappedEvent.upsert({ where: { eventKey }, update: data, create: { eventKey, ...data } });
    return 'held';
  }

  /** Applies held events whose code now belongs to an employee, then deletes them. */
  async applyHeld(): Promise<number> {
    const codes = await this.prisma.crmUnmappedEvent.findMany({ distinct: ['employeeCode'], select: { employeeCode: true } });
    if (!codes.length) return 0;
    const userOf = await this.usersForCodes(codes.map((c) => c.employeeCode));
    if (!userOf.size) return 0;
    const held = await this.prisma.crmUnmappedEvent.findMany({
      where: { employeeCode: { in: codes.map((c) => c.employeeCode).filter((c) => userOf.has(codeKey(c))) } },
      orderBy: { version: 'asc' },
      take: HELD_BATCH,
    });
    const touched = new Set<string>();
    const punches: PunchEvent[] = [];
    const done: string[] = [];
    for (const h of held) {
      const parsed = parseCrmEvent(h.payload);
      const userId = userOf.get(codeKey(h.employeeCode));
      if (parsed.ok && userId) await this.apply(parsed.event, userId, touched, punches);
      done.push(h.id);
    }
    if (done.length) await this.prisma.crmUnmappedEvent.deleteMany({ where: { id: { in: done } } });
    await this.recomputeTouched(touched);
    await this.punchNotifier?.notify(punches);
    if (done.length) this.logger.log(`Applied ${done.length} held CRM event(s).`);
    return done.length;
  }

  private async recomputeTouched(touched: Set<string>) {
    for (const key of touched) {
      const [userId, ymd] = key.split('|');
      try {
        await this.recomputeDay(userId, new Date(`${ymd}T00:00:00Z`));
      } catch (err) {
        this.logger.warn(`Could not work out ${ymd} for ${userId}: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  /**
   * Rewrites one person's day in attendance_master from their CRM sessions, when their
   * attendance comes from the CRM. Left alone: leave, LOP and WFH days, days HR corrected
   * (approved regularizations), and months whose payroll is locked or paid.
   * Returns what it did, for tests and logs.
   */
  async recomputeDay(userId: string, day: Date): Promise<'written' | 'unchanged' | 'not-crm' | 'kept' | 'locked' | 'no-sessions'> {
    const person = await this.prisma.user.findUnique({ where: { id: userId }, select: PERSON_SELECT });
    if (!person || person.role === Role.SUPER_ADMIN || sourceOf(person) !== 'CRM') return 'not-crm';
    if (await this.payrollLocked(day)) return 'locked';

    const where = { userId_attendanceDate: { userId, attendanceDate: day } };
    const existing = await this.prisma.attendanceMaster.findUnique({ where });
    if (
      existing &&
      (existing.status === AttendanceStatus.ON_LEAVE ||
        existing.status === AttendanceStatus.LOP ||
        existing.status === AttendanceStatus.WFH ||
        !!existing.remarks?.startsWith(REGULARIZED_REMARK_PREFIX))
    ) {
      return 'kept';
    }

    const sessions = await this.prisma.crmSession.findMany({ where: { userId, attendanceDate: day } });
    const values = crmDayValues(sessions, {
      cutoffMinutes: latePolicyFor(person.employee?.department?.name, person.team?.name).cutoffMinutes,
      finished: day < todayInAppTimezone(),
    });
    if (!values) return 'no-sessions';
    if (
      existing &&
      existing.source === AttendanceRecordSource.CRM &&
      existing.firstPunchIn?.getTime() === values.firstPunchIn.getTime() &&
      (existing.lastPunchOut?.getTime() ?? null) === (values.lastPunchOut?.getTime() ?? null) &&
      existing.totalWorkHours === values.totalWorkHours &&
      existing.officeHours === values.officeHours &&
      existing.siteVisitHours === values.siteVisitHours &&
      existing.status === values.status &&
      existing.isLate === values.isLate
    ) {
      return 'unchanged';
    }
    await this.prisma.attendanceMaster.upsert({ where, update: values, create: { userId, attendanceDate: day, ...values } });
    return 'written';
  }

  private async payrollLocked(day: Date): Promise<boolean> {
    const run = await this.prisma.payrollRun.findUnique({
      where: { month_year: { month: day.getUTCMonth() + 1, year: day.getUTCFullYear() } },
      select: { status: true },
    });
    return run?.status === PayrollRunStatus.LOCKED || run?.status === PayrollRunStatus.PAID;
  }

  /* ------------------------------- live attendance ------------------------------- */

  private parseDay(date?: string): Date {
    if (!date) return todayInAppTimezone();
    const ymd = date.slice(0, 10);
    if (!DATE_RE.test(ymd)) throw new BadRequestException('date must be yyyy-MM-dd');
    return new Date(`${ymd}T00:00:00Z`);
  }

  /**
   * The Live attendance tab: everyone the caller may see, with where they are right
   * now (today) or how their day went (an earlier date), from both sources.
   */
  async live(currentUser: AuthenticatedUser, opts: { date?: string; team?: boolean }, now: Date = new Date()) {
    const today = todayInAppTimezone(now);
    const day = this.parseDay(opts.date);
    const dateKey = day.toISOString().slice(0, 10);
    const isToday = day.getTime() === today.getTime();
    if (day > today) return { date: dateKey, isToday: false, holiday: null, machineLastData: null, crmLastData: null, rows: [] };

    const scope = await this.attendance.scopedUserWhere(currentUser);
    const people = await this.prisma.user.findMany({
      where: {
        AND: [
          scope,
          { isArchived: false, role: { not: Role.SUPER_ADMIN } },
          // Active staff, plus anyone who has left but still has a punch this day (flagged below).
          { OR: [{ employmentStatus: EmploymentStatus.ACTIVE }, { attendanceMaster: { some: { attendanceDate: day } } }] },
          ...(opts.team ? [{ id: { not: currentUser.id } }] : []),
        ],
      },
      select: PERSON_SELECT,
      orderBy: { name: 'asc' },
    });
    const ids = people.map((p) => p.id);

    const [masters, sessions, breaks, flags, missing, machineLast, crmLast] = await Promise.all([
      this.prisma.attendanceMaster.findMany({ where: { attendanceDate: day, userId: { in: ids } } }),
      this.prisma.crmSession.findMany({ where: { attendanceDate: day, userId: { in: ids } }, orderBy: { inAt: 'asc' } }),
      this.prisma.crmBreak.findMany({ where: { attendanceDate: day, userId: { in: ids } }, orderBy: { startAt: 'asc' } }),
      this.prisma.crmDayFlags.findMany({ where: { attendanceDate: day, userId: { in: ids } } }),
      this.attendance.getMissingForDay(currentUser, { startDate: dateKey, team: opts.team }, now),
      this.prisma.attendanceMaster.aggregate({
        where: { attendanceDate: day, source: AttendanceRecordSource.MACHINE },
        _max: { updatedAt: true },
      }),
      this.prisma.crmSession.aggregate({ where: { attendanceDate: day }, _max: { updatedAt: true } }),
    ]);
    const masterOf = new Map(masters.map((m) => [m.userId, m]));
    const exits = await exitsFor(this.prisma, ids);
    const group = <T extends { userId: string }>(rows: T[]) => {
      const map = new Map<string, T[]>();
      for (const r of rows) map.set(r.userId, [...(map.get(r.userId) ?? []), r]);
      return map;
    };
    const sessionsOf = group(sessions);
    const breaksOf = group(breaks);
    const flagsOf = new Map(flags.map((f) => [f.userId, f]));
    const missingOf = new Map(missing.people.map((p) => [p.user.id, p]));

    const rows = people.map((p) => {
      const source = sourceOf(p);
      const m = masterOf.get(p.id);
      const mySessions = sessionsOf.get(p.id) ?? [];
      const myBreaks = breaksOf.get(p.id) ?? [];
      const open = isToday ? [...mySessions].reverse().find((s) => !s.outAt && !s.autoClosed) : undefined;
      const openBreak = isToday ? myBreaks.find((b) => !b.endAt && !b.autoClosed) : undefined;
      const miss = missingOf.get(p.id);
      // Same priority as the Attendance page: an HR correction wins, then the CRM app (for CRM
      // people with app punches that day), then the machine (also the CRM people's fallback).
      const hrDay = m?.source === AttendanceRecordSource.HR;
      const useCrm = source === 'CRM' && mySessions.length > 0 && !hrDay;
      const lastCrmOut = useCrm && !open ? mySessions.reduce<Date | null>((a, s) => (s.outAt && (!a || s.outAt > a) ? s.outAt : a), null) : null;

      let state: LiveState;
      if (m?.status === AttendanceStatus.ON_LEAVE || m?.status === AttendanceStatus.LOP) state = 'ON_LEAVE';
      else if (m?.status === AttendanceStatus.WFH) state = 'WFH';
      else if (useCrm) state = openBreak ? 'ON_BREAK' : open ? (open.kind === 'office' ? 'IN_OFFICE' : 'ON_SITE') : 'DAY_ENDED';
      else if (m?.firstPunchIn) state = 'PRESENT';
      else if (miss) state = miss.state as LiveState;
      else state = 'ABSENT';

      const workedMinutes = useCrm
        ? Math.round(crmWorkedMinutes(mySessions, isToday ? now : undefined).total)
        : Math.round((m?.totalWorkHours ?? 0) * 60);
      const f = flagsOf.get(p.id);
      return {
        user: {
          id: p.id,
          employeeId: p.employeeId,
          name: p.name,
          department: p.employee?.department?.name ?? null,
          team: p.team?.name ?? null,
          photoUrl: p.employee?.photoUrl ?? null,
        },
        office: p.employee?.office ?? null,
        sourceSetting: p.employee?.attendanceSource ?? AttendanceSourceSetting.AUTO,
        hasEmployeeRecord: !!p.employee,
        source,
        /** Where the times shown came from: HR correction, the CRM app, or the machine (a CRM person's fallback). */
        recordSource: hrDay ? AttendanceRecordSource.HR : useCrm ? AttendanceRecordSource.CRM : (m?.source ?? null),
        /** Set when this day is after the person's completed exit (terminated or resigned). */
        afterExit: punchedAfterExit(exits.get(p.id), dateKey),
        state,
        status: m?.status ?? null,
        isLate: m?.isLate ?? false,
        firstIn: useCrm ? mySessions[0].inAt : (m?.firstPunchIn ?? null),
        lastOut: useCrm ? (open ? null : (lastCrmOut ?? m?.lastPunchOut ?? null)) : (m?.lastPunchOut ?? null),
        /** How the biometric machine verified the punches (face, fingerprint...); none for app or HR times. */
        punchInMethod: useCrm || hrDay ? null : (m?.punchInMethod ?? null),
        punchOutMethod: useCrm || hrDay ? null : (m?.punchOutMethod ?? null),
        workedMinutes,
        sessions: mySessions.length,
        openSession: open ? { kind: open.kind, siteName: open.siteName, inAt: open.inAt } : null,
        openBreak: openBreak ? { type: openBreak.type, startAt: openBreak.startAt, capMinutes: openBreak.capMinutes } : null,
        breaksOverCap: myBreaks.filter((b) => b.overCap).length,
        outsideFence: mySessions.some((s) => s.withinFenceIn === false || s.withinFenceOut === false),
        autoClosed: mySessions.some((s) => s.autoClosed),
        flags: { open: f?.openFlags ?? 0, total: f?.totalFlags ?? 0 },
        leaveType: miss?.leaveType ?? null,
        cutoffLabel: miss?.cutoffLabel ?? latePolicyFor(p.employee?.department?.name, p.team?.name).cutoffLabel,
      };
    });

    return {
      date: dateKey,
      isToday,
      holiday: missing.holiday,
      rules: missing.rules,
      machineLastData: machineLast._max.updatedAt,
      crmLastData: crmLast._max.updatedAt,
      rows,
    };
  }

  /** One person the caller may see, or a 403. */
  private async personInScope(currentUser: AuthenticatedUser, userId: string): Promise<Person> {
    const scope = await this.attendance.scopedUserWhere(currentUser);
    const person = await this.prisma.user.findFirst({ where: { AND: [scope, { id: userId }] }, select: PERSON_SELECT });
    if (!person) throw new ForbiddenException("You can't see this person's attendance");
    return person;
  }

  /**
   * One person's day: what HRMS holds (attendance row, CRM sessions, breaks, flag
   * counts), plus the CRM's details read live (locations, fence distance, photos,
   * flags, location checks). The CRM part is optional: if it can't be reached the
   * rest still shows, with a note.
   */
  async dayDetail(currentUser: AuthenticatedUser, userId: string, date?: string) {
    const person = await this.personInScope(currentUser, userId);
    const day = this.parseDay(date);
    const dateKey = day.toISOString().slice(0, 10);
    const [master, sessions, breaks, flags] = await Promise.all([
      this.prisma.attendanceMaster.findUnique({ where: { userId_attendanceDate: { userId, attendanceDate: day } } }),
      this.prisma.crmSession.findMany({ where: { userId, attendanceDate: day }, orderBy: { inAt: 'asc' } }),
      this.prisma.crmBreak.findMany({ where: { userId, attendanceDate: day }, orderBy: { startAt: 'asc' } }),
      this.prisma.crmDayFlags.findUnique({ where: { userId_attendanceDate: { userId, attendanceDate: day } } }),
    ]);
    const source = sourceOf(person);

    let crm = null;
    let crmError: string | null = null;
    const wantsCrm = source === 'CRM' || sessions.length > 0;
    if (wantsCrm) {
      try {
        crm = await this.crm.day(person.employeeId, dateKey, currentUser.id);
      } catch (err) {
        crmError = err instanceof CrmUnavailableError ? err.message : 'Could not read the CRM.';
        if (!(err instanceof CrmUnavailableError)) this.logger.warn(`CRM day read failed: ${err instanceof Error ? err.message : err}`);
      }
    }
    return {
      date: dateKey,
      user: {
        id: person.id,
        employeeId: person.employeeId,
        name: person.name,
        department: person.employee?.department?.name ?? null,
        team: person.team?.name ?? null,
      },
      source,
      master,
      sessions,
      breaks,
      flags: flags ? { open: flags.openFlags, total: flags.totalFlags } : { open: 0, total: 0 },
      crm,
      crmError,
      afterExit: punchedAfterExit((await exitsFor(this.prisma, [person.id])).get(person.id), dateKey),
    };
  }

  /**
   * Live map: the last known position of everyone whose attendance comes from the
   * CRM app, read from the CRM (cached for 30 seconds). Positions are never stored in HRMS.
   */
  async liveMap(currentUser: AuthenticatedUser) {
    const people = (
      await this.prisma.user.findMany({
        where: { isArchived: false, employmentStatus: EmploymentStatus.ACTIVE, role: { not: Role.SUPER_ADMIN } },
        select: PERSON_SELECT,
        orderBy: { name: 'asc' },
      })
    ).filter((p) => sourceOf(p) === 'CRM');
    const base = { configured: this.crm.isConfigured(), now: new Date(), error: null as string | null };
    if (!base.configured) return { ...base, rows: [] };

    const codes = people.map((p) => p.employeeId).sort();
    const key = codes.join(',');
    let live: CrmLiveRow[] = [];
    if (this.liveMapCache && this.liveMapCache.key === key && Date.now() - this.liveMapCache.at < LIVE_MAP_CACHE_MS) {
      live = this.liveMapCache.rows;
    } else {
      try {
        live = await this.crm.live(codes, currentUser.id);
        this.liveMapCache = { key, at: Date.now(), rows: live };
      } catch (err) {
        return { ...base, error: err instanceof Error ? err.message : 'Could not read the CRM.', rows: [] };
      }
    }
    const liveOf = new Map(live.map((r) => [codeKey(String(r.code)), r]));
    return {
      ...base,
      rows: people.map((p) => {
        const r = liveOf.get(codeKey(p.employeeId));
        return {
          user: {
            id: p.id,
            employeeId: p.employeeId,
            name: p.name,
            department: p.employee?.department?.name ?? null,
            team: p.team?.name ?? null,
          },
          inCrm: !!r,
          state: r?.state ?? 'not_in',
          siteName: r?.siteName ?? null,
          breakType: r?.breakType ?? null,
          last: r?.last ?? null,
        };
      }),
    };
  }

  /* --------------------------------- settings --------------------------------- */

  /** HR sets where someone works and where their attendance comes from. */
  async updateSettings(
    actor: AuthenticatedUser,
    userId: string,
    dto: { office?: WorkOffice | null; attendanceSource?: AttendanceSourceSetting },
    meta: RequestMeta,
  ) {
    if (dto.office === undefined && dto.attendanceSource === undefined) {
      throw new BadRequestException('Give an office, an attendance source, or both');
    }
    const employee = await this.prisma.employee.findUnique({
      where: { userId },
      select: { id: true, office: true, attendanceSource: true },
    });
    if (!employee) throw new NotFoundException('This person has no employee record yet. Add it in the Employee Directory first.');
    const data = {
      ...(dto.office !== undefined ? { office: dto.office } : {}),
      ...(dto.attendanceSource !== undefined ? { attendanceSource: dto.attendanceSource } : {}),
    };
    const updated = await this.prisma.employee.update({
      where: { userId },
      data,
      select: { office: true, attendanceSource: true },
    });
    await this.audit.log({
      actorUserId: actor.id,
      targetUserId: userId,
      actionType: 'ATTENDANCE_SOURCE_CHANGED',
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      oldValuePayload: { office: employee.office, attendanceSource: employee.attendanceSource },
      newValuePayload: updated,
    });
    // A person moved to the CRM gets today's CRM punches straight away.
    await this.recomputeDay(userId, todayInAppTimezone()).catch(() => undefined);
    this.liveMapCache = null;
    return updated;
  }

  /** CRM employee codes that match nobody in HRMS, with how many events wait for each. */
  async listUnmapped() {
    await this.applyHeld().catch(() => undefined);
    const groups = await this.prisma.crmUnmappedEvent.groupBy({
      by: ['employeeCode'],
      _count: { _all: true },
      _max: { updatedAt: true },
      orderBy: { employeeCode: 'asc' },
    });
    return groups.map((g) => ({ code: g.employeeCode, events: g._count._all, lastSeen: g._max.updatedAt }));
  }
}
