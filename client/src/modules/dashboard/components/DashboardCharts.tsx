/**
 * Dashboard chart cards. Each card shapes data the dashboard already loads
 * (attendance, leave, employees, assets, candidates, leave balances) and
 * draws it with the small chart kit in components/charts.
 */
import type { ReactNode } from 'react';
import {
  BarList,
  ColumnChart,
  DonutChart,
  Legend,
  LineChart,
  MonthCalendar,
  fmtInt,
  type BarRow,
  type CalendarDay,
} from '../../../components/charts/Charts';
import type { AttendanceMasterRecord } from '../../attendance/types';
import type { LeaveRequest } from '../../leave/types';
import type { EmployeeRecord } from '../../employees/types';
import type { AssetAssignment } from '../../assets/types';
import type { Candidate } from '../../recruitment/types';

/* ------------------------------------------------------------------ */
/* Attendance categories (fixed order: validated colour-blind safe)    */
/* ------------------------------------------------------------------ */

export const ATTENDANCE = {
  ONTIME: { label: 'On time', color: 'var(--viz-green)' },
  WFH: { label: 'WFH', color: 'var(--viz-blue)' },
  LATE: { label: 'Late', color: 'var(--viz-yellow)' },
  LEAVE: { label: 'On leave', color: 'var(--viz-magenta)' },
  NOTIN: { label: 'Not in yet', color: 'var(--viz-neutral)' },
} as const;
export type AttendanceKind = keyof typeof ATTENDANCE;
export const ATTENDANCE_ORDER: AttendanceKind[] = ['ONTIME', 'WFH', 'LATE', 'LEAVE', 'NOTIN'];

const TZ = 'Asia/Kolkata';
const day10 = (v: string | null | undefined) => String(v ?? '').slice(0, 10);

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dayName(date: string, opts: Intl.DateTimeFormatOptions) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', ...opts });
}

function timeLabel(iso?: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true });
}

function hoursOf(r: AttendanceMasterRecord): number {
  if (r.totalWorkHours > 0) return r.totalWorkHours;
  if (r.firstPunchIn && r.lastPunchOut) {
    return Math.max(0, (new Date(r.lastPunchOut).getTime() - new Date(r.firstPunchIn).getTime()) / 3_600_000);
  }
  return 0;
}

export function leaveCovers(l: LeaveRequest, date: string) {
  return l.status === 'APPROVED' && day10(l.startDate) <= date && day10(l.endDate) >= date;
}

/** One person's attendance on a day: punch first, then approved leave. */
export function classifyDay(
  userId: string,
  rec: AttendanceMasterRecord | undefined,
  leaves: LeaveRequest[],
  date: string,
): AttendanceKind {
  if (rec?.status === 'WFH') return 'WFH';
  if (rec?.firstPunchIn) return rec.isLate ? 'LATE' : 'ONTIME';
  const lv = leaves.find((l) => l.userId === userId && leaveCovers(l, date));
  if (lv) return lv.leaveType === 'WFH' ? 'WFH' : 'LEAVE';
  if (rec?.status === 'ON_LEAVE') return 'LEAVE';
  return 'NOTIN';
}

/* ------------------------------------------------------------------ */
/* Card shell                                                          */
/* ------------------------------------------------------------------ */

export function ChartCard({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex-1 min-h-[260px] xl:min-h-0 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs flex flex-col gap-3 overflow-hidden ${className}`}
    >
      <div className="flex items-start justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">{title}</h2>
          {subtitle && <p className="text-[11px] text-slate-500 truncate">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Today's attendance (donut)                                          */
/* ------------------------------------------------------------------ */

export function AttendanceTodayCard({
  title,
  userIds,
  todayRows,
  leaves,
  today,
  action,
}: {
  title: string;
  userIds: string[];
  todayRows: AttendanceMasterRecord[] | null;
  leaves: LeaveRequest[];
  today: string;
  action?: ReactNode;
}) {
  const byUser = new Map((todayRows ?? []).map((r) => [r.userId, r]));
  const counts: Record<AttendanceKind, number> = { ONTIME: 0, WFH: 0, LATE: 0, LEAVE: 0, NOTIN: 0 };
  userIds.forEach((id) => {
    counts[classifyDay(id, byUser.get(id), leaves, today)] += 1;
  });
  const working = counts.ONTIME + counts.LATE + counts.WFH;
  return (
    <ChartCard title={title} subtitle={`${fmtInt(userIds.length)} people`} action={action}>
      {todayRows === null ? (
        <p className="text-xs text-slate-500 py-6 text-center">Loading…</p>
      ) : (
        <DonutChart
          centerValue={`${working}/${userIds.length}`}
          centerLabel="working today"
          segments={ATTENDANCE_ORDER.map((k) => ({ key: k, label: ATTENDANCE[k].label, value: counts[k], color: ATTENDANCE[k].color }))}
        />
      )}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Attendance trend (line, % of headcount who punched in)              */
/* ------------------------------------------------------------------ */

export function AttendanceTrendCard({
  rows,
  headcount,
  today,
  days,
  action,
}: {
  rows: AttendanceMasterRecord[];
  headcount: number;
  today: string;
  days: number;
  action?: ReactNode;
}) {
  const byDate = new Map<string, { in: Set<string>; late: number }>();
  rows.forEach((r) => {
    if (!r.firstPunchIn && r.status !== 'WFH') return;
    const d = day10(r.attendanceDate);
    const e = byDate.get(d) ?? { in: new Set<string>(), late: 0 };
    if (!e.in.has(r.userId)) {
      e.in.add(r.userId);
      if (r.isLate) e.late += 1;
    }
    byDate.set(d, e);
  });
  const points = Array.from({ length: days }, (_, i) => {
    const date = addDays(today, i - (days - 1));
    const e = byDate.get(date);
    const value = e && headcount > 0 ? Math.round((e.in.size / headcount) * 100) : null;
    const label = dayName(date, { weekday: 'short', day: '2-digit', month: 'short' });
    return {
      key: date,
      xLabel: dayName(date, { day: '2-digit', month: 'short' }),
      value,
      tooltip:
        value === null ? (
          <>
            <strong>{label}</strong> · no punches (holiday or Sunday)
          </>
        ) : (
          <>
            <strong>{label}</strong> · {e!.in.size} of {headcount} in ({value}%) · {e!.late} late
          </>
        ),
    };
  });
  const worked = points.filter((p) => p.value !== null);
  const avg = worked.length ? Math.round(worked.reduce((s, p) => s + (p.value ?? 0), 0) / worked.length) : null;
  return (
    <ChartCard
      title="Attendance trend"
      subtitle={`Share of employees who came in, last ${days} days${avg !== null ? ` · average ${avg}%` : ''}`}
      action={action}
    >
      {worked.length === 0 ? (
        <p className="text-xs text-slate-500 py-6 text-center">No attendance recorded in this period yet.</p>
      ) : (
        <LineChart points={points} yMax={100} yTicks={[0, 50, 100]} ySuffix="%" />
      )}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Team, last 7 days (stacked columns)                                 */
/* ------------------------------------------------------------------ */

export function TeamWeekCard({
  rows,
  userIds,
  leaves,
  today,
  action,
}: {
  rows: AttendanceMasterRecord[];
  userIds: string[];
  leaves: LeaveRequest[];
  today: string;
  action?: ReactNode;
}) {
  const kinds: AttendanceKind[] = ['ONTIME', 'WFH', 'LATE'];
  const rowMap = new Map(rows.map((r) => [`${r.userId}|${day10(r.attendanceDate)}`, r]));
  const totals: Record<string, number> = { ONTIME: 0, WFH: 0, LATE: 0 };
  const columns = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    const c: Record<string, number> = { ONTIME: 0, WFH: 0, LATE: 0 };
    userIds.forEach((id) => {
      const k = classifyDay(id, rowMap.get(`${id}|${date}`), leaves, date);
      if (k in c) c[k] += 1;
    });
    kinds.forEach((k) => (totals[k] += c[k]));
    const label = dayName(date, { weekday: 'short', day: '2-digit', month: 'short' });
    return {
      key: date,
      label: dayName(date, { weekday: 'short' }),
      segments: kinds.map((k) => ({ key: k, value: c[k], color: ATTENDANCE[k].color })),
      tooltip: (
        <>
          <strong>{label}</strong> · on time {c.ONTIME} · WFH {c.WFH} · late {c.LATE} of {userIds.length}
        </>
      ),
    };
  });
  const top = Math.max(1, userIds.length);
  const half = Math.round(top / 2);
  return (
    <ChartCard title="My team, last 7 days" subtitle="Who came in each day" action={action}>
      <ColumnChart columns={columns} yMax={top} yTicks={half > 0 && half < top ? [0, half, top] : [0, top]} />
      <Legend items={kinds.map((k) => ({ key: k, label: ATTENDANCE[k].label, color: ATTENDANCE[k].color, value: totals[k] }))} />
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Generic bar-list card                                               */
/* ------------------------------------------------------------------ */

export function BarCard({
  title,
  subtitle,
  rows,
  action,
  track,
  empty,
}: {
  title: string;
  subtitle?: ReactNode;
  rows: BarRow[];
  action?: ReactNode;
  track?: boolean;
  empty?: string;
}) {
  return (
    <ChartCard title={title} subtitle={subtitle} action={action}>
      <BarList rows={rows} track={track} empty={empty} />
    </ChartCard>
  );
}

/** Count by a label, largest first; "Unassigned" for blanks. */
function countBy<T>(items: T[], key: (x: T) => string | null | undefined, weight: (x: T) => number = () => 1) {
  const m = new Map<string, number>();
  items.forEach((x) => {
    const k = key(x)?.trim() || 'Unassigned';
    m.set(k, (m.get(k) ?? 0) + weight(x));
  });
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export function headcountByDepartment(employees: EmployeeRecord[]): BarRow[] {
  const total = employees.length;
  return countBy(employees, (e) => e.department?.name).map(([label, value]) => ({
    key: label,
    label,
    value,
    tooltip: `${label}: ${value} of ${total} people (${total ? Math.round((value / total) * 100) : 0}%)`,
  }));
}

export function lateByDepartment(rows: AttendanceMasterRecord[], monthPrefix: string): BarRow[] {
  const late = rows.filter((r) => r.isLate && day10(r.attendanceDate).startsWith(monthPrefix));
  return countBy(late, (r) => r.user?.employee?.department?.name ?? r.user?.team?.name).map(([label, value]) => ({
    key: label,
    label,
    value,
    color: 'var(--viz-yellow)',
    tooltip: `${label}: ${value} late arrivals this month`,
  }));
}

const LEAVE_LABEL: Record<string, string> = {
  CASUAL: 'Casual',
  SICK: 'Sick',
  EARNED: 'Earned',
  LOP: 'Loss of pay',
  HALF_DAY: 'Half day',
  WFH: 'Work from home',
};

export function leaveByType(leaves: LeaveRequest[], monthPrefix: string): BarRow[] {
  const inMonth = leaves.filter(
    (l) => l.status === 'APPROVED' && (day10(l.startDate).startsWith(monthPrefix) || day10(l.endDate).startsWith(monthPrefix)),
  );
  return countBy(inMonth, (l) => LEAVE_LABEL[l.leaveType] ?? l.leaveType, (l) => Number(l.totalDays || 1)).map(
    ([label, value]) => ({
      key: label,
      label,
      value,
      valueLabel: `${value} ${value === 1 ? 'day' : 'days'}`,
      tooltip: `${label}: ${value} approved ${value === 1 ? 'day' : 'days'} this month`,
    }),
  );
}

export function recruitmentFunnel(candidates: Candidate[], monthPrefix: string): BarRow[] {
  const month = candidates.filter((c) => day10(c.visitDate).startsWith(monthPrefix));
  const total = month.length;
  const reachedHr = month.filter((c) => c.status !== 'REGISTERED').length;
  const reachedMr = month.filter((c) => ['MR_ROUND', 'SELECTED', 'REJECTED_MR'].includes(c.status)).length;
  const selected = month.filter((c) => c.status === 'SELECTED').length;
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  return [
    { key: 'walkin', label: 'Walk-ins', value: total, tooltip: `${total} walk-ins this month` },
    { key: 'hr', label: 'Reached HR round', value: reachedHr, tooltip: `${reachedHr} of ${total} walk-ins (${pct(reachedHr)}%)` },
    { key: 'mr', label: 'Reached MR round', value: reachedMr, tooltip: `${reachedMr} of ${total} walk-ins (${pct(reachedMr)}%)` },
    { key: 'sel', label: 'Selected', value: selected, color: 'var(--viz-green)', tooltip: `${selected} of ${total} walk-ins (${pct(selected)}%)` },
  ].map((r) => ({ ...r, max: Math.max(1, total) }));
}

export function kycRows(employees: EmployeeRecord[]): BarRow[] {
  const total = employees.length;
  // KYC is approved manually by HR; there is no document-upload step.
  const verified = employees.filter((e) => e.kycVerified).length;
  const pending = total - verified;
  const max = Math.max(1, total);
  return [
    { key: 'ok', label: 'Verified', value: verified, color: 'var(--viz-green)', max, tooltip: `${verified} of ${total} verified` },
    { key: 'pending', label: 'Pending verification', value: pending, color: 'var(--viz-yellow)', max, tooltip: `${pending} still to be verified by HR` },
  ];
}

/**
 * Leave days of one request that fall in a month ("YYYY-MM"). A leave from
 * 30 Dec to 2 Jan counts 30 and 31 in December and 1 and 2 in January.
 * Like the server, weekly offs and company holidays inside the range are not
 * counted. The weekly off is Sunday, or Monday for Sales; the client doesn't
 * know which, so it takes the one that reproduces the server's totalDays.
 */
function leaveDaysInMonth(leave: LeaveRequest, monthPrefix: string, holidayKeys: Set<string>): number {
  const start = day10(leave.startDate);
  const end = day10(leave.endDate || leave.startDate);
  const perDay = leave.leaveType === 'HALF_DAY' ? 0.5 : 1;
  const days: string[] = [];
  for (let d = new Date(`${start}T00:00:00Z`); day10(d.toISOString()) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  const working = (weekOff: number) =>
    days.filter((k) => new Date(`${k}T00:00:00Z`).getUTCDay() !== weekOff && !holidayKeys.has(k));
  const total = Number(leave.totalDays) || 0;
  const weekOff = [0, 1].find((w) => working(w).length * perDay === total) ?? 0;
  return working(weekOff).filter((k) => k.startsWith(monthPrefix)).length * perDay;
}

/** Days of approved WFH, half-day and full-day (LOP) leave taken in a month ("YYYY-MM"). */
export function leaveBalanceRows(
  leaves: LeaveRequest[],
  monthPrefix: string,
  holidays: Array<{ date: string }> = [],
): BarRow[] {
  const types = [
    { type: 'WFH', label: 'Work from home' },
    { type: 'HALF_DAY', label: 'Half day' },
    { type: 'LOP', label: 'Full day' },
  ];
  const holidayKeys = new Set(holidays.map((h) => day10(h.date)));
  const rows = types.map(({ type, label }) => {
    const value = leaves
      .filter((l) => l.status === 'APPROVED' && l.leaveType === type)
      .reduce((sum, l) => sum + leaveDaysInMonth(l, monthPrefix, holidayKeys), 0);
    return {
      key: type,
      label,
      value,
      valueLabel: `${value} ${value === 1 ? 'day' : 'days'}`,
      tooltip: `${label}: ${value} approved ${value === 1 ? 'day' : 'days'} this month`,
    };
  });
  const max = Math.max(1, ...rows.map((r) => r.value));
  return rows.map((r) => ({ ...r, max }));
}

/* ------------------------------------------------------------------ */
/* Assets (donut)                                                      */
/* ------------------------------------------------------------------ */

export function AssetsDonutCard({ assets, action }: { assets: AssetAssignment[]; action?: ReactNode }) {
  const n = (s: string[]) => assets.filter((a) => s.includes(a.status)).length;
  const segments = [
    { key: 'assigned', label: 'Assigned', value: n(['ASSIGNED']), color: 'var(--viz-blue)' },
    { key: 'available', label: 'Available', value: n(['AVAILABLE']), color: 'var(--viz-aqua)' },
    { key: 'damaged', label: 'Damaged or lost', value: n(['DAMAGED', 'LOST']), color: 'var(--viz-orange)' },
    { key: 'returned', label: 'Returned', value: n(['RETURNED']), color: 'var(--viz-neutral)' },
  ];
  return (
    <ChartCard title="Assets" subtitle={`${fmtInt(assets.length)} items tracked`} action={action}>
      <DonutChart centerValue={fmtInt(assets.length)} centerLabel="assets" segments={segments} />
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Employee: my month (calendar) and my week (hours)                   */
/* ------------------------------------------------------------------ */

export function MyMonthCard({
  rows,
  leaves,
  holidays,
  today,
  userId,
  action,
}: {
  rows: AttendanceMasterRecord[];
  leaves: LeaveRequest[];
  holidays: Array<{ date: string; title: string }>;
  today: string;
  userId: string;
  action?: ReactNode;
}) {
  const [y, m] = today.split('-').map(Number);
  const monthPrefix = today.slice(0, 7);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const recByDate = new Map(rows.filter((r) => r.userId === userId).map((r) => [day10(r.attendanceDate), r]));
  const holidayByDate = new Map(holidays.map((h) => [day10(h.date), h.title]));
  const counts: Record<string, number> = { ONTIME: 0, WFH: 0, LATE: 0, LEAVE: 0, ABSENT: 0 };

  const days: CalendarDay[] = Array.from({ length: daysInMonth }, (_, i) => {
    const date = `${monthPrefix}-${String(i + 1).padStart(2, '0')}`;
    const pretty = dayName(date, { weekday: 'long', day: 'numeric', month: 'short' });
    const rec = recByDate.get(date);
    const holiday = holidayByDate.get(date);
    const base = { date, day: i + 1 };
    if (date > today) {
      return { ...base, color: null, outlined: true, muted: true, marker: holiday ? 'H' : undefined, tooltip: holiday ? `${pretty} · ${holiday}` : `${pretty} · upcoming` };
    }
    if (rec?.firstPunchIn || rec?.status === 'WFH') {
      const k = classifyDay(userId, rec, leaves, date);
      counts[k] += 1;
      const hrs = rec ? hoursOf(rec) : 0;
      return {
        ...base,
        color: ATTENDANCE[k].color,
        darkText: k === 'LATE',
        tooltip: (
          <>
            <strong>{pretty}</strong> · {ATTENDANCE[k].label}
            {rec?.firstPunchIn ? ` · in ${timeLabel(rec.firstPunchIn)} · out ${timeLabel(rec.lastPunchOut)}` : ''}
            {hrs > 0 ? ` · ${hrs.toFixed(1)}h` : ''}
          </>
        ),
      };
    }
    if (holiday) {
      return { ...base, color: null, marker: 'H', tooltip: `${pretty} · holiday: ${holiday}` };
    }
    const lv = leaves.find((l) => l.userId === userId && leaveCovers(l, date));
    if (lv) {
      const k: AttendanceKind = lv.leaveType === 'WFH' ? 'WFH' : 'LEAVE';
      counts[k] += 1;
      return { ...base, color: ATTENDANCE[k].color, marker: lv.leaveType === 'HALF_DAY' ? '½' : undefined, tooltip: `${pretty} · ${LEAVE_LABEL[lv.leaveType] ?? lv.leaveType} leave` };
    }
    if (new Date(`${date}T00:00:00Z`).getUTCDay() === 0) {
      return { ...base, color: null, muted: true, tooltip: `${pretty} · Sunday` };
    }
    if (rec && (rec.status === 'ABSENT' || rec.status === 'LOP')) {
      counts.ABSENT += 1;
      return { ...base, color: 'var(--viz-neutral)', darkText: true, tooltip: `${pretty} · absent` };
    }
    return { ...base, color: null, tooltip: `${pretty} · no punch recorded` };
  });

  const monthLabel = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  return (
    <ChartCard title="My month" subtitle={monthLabel} action={action}>
      <MonthCalendar days={days} firstWeekday={firstWeekday} />
      <Legend
        items={[
          ...(['ONTIME', 'WFH', 'LATE', 'LEAVE'] as AttendanceKind[]).map((k) => ({ key: k, label: ATTENDANCE[k].label, color: ATTENDANCE[k].color, value: counts[k] })),
          { key: 'ABSENT', label: 'Absent', color: 'var(--viz-neutral)', value: counts.ABSENT },
        ]}
      />
    </ChartCard>
  );
}

export function MyWeekHoursCard({
  rows,
  today,
  userId,
  action,
}: {
  rows: AttendanceMasterRecord[];
  today: string;
  userId: string;
  action?: ReactNode;
}) {
  const recByDate = new Map(rows.filter((r) => r.userId === userId).map((r) => [day10(r.attendanceDate), r]));
  let total = 0;
  const columns = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(today, i - 6);
    const rec = recByDate.get(date);
    const hrs = rec ? Math.round(hoursOf(rec) * 10) / 10 : 0;
    total += hrs;
    const pretty = dayName(date, { weekday: 'long', day: 'numeric', month: 'short' });
    return {
      key: date,
      label: dayName(date, { weekday: 'short' }),
      capLabel: hrs > 0 ? `${hrs}h` : undefined,
      segments: [{ key: 'h', value: hrs, color: hrs >= 9 ? 'var(--viz-green)' : 'var(--viz-blue)' }],
      tooltip: rec?.firstPunchIn ? (
        <>
          <strong>{pretty}</strong> · {hrs}h · in {timeLabel(rec.firstPunchIn)} · out {timeLabel(rec.lastPunchOut)}
        </>
      ) : (
        <>
          <strong>{pretty}</strong> · no punch
        </>
      ),
    };
  });
  const maxH = Math.max(10, ...columns.map((c) => c.segments[0].value));
  const top = Math.ceil(maxH / 3) * 3;
  return (
    <ChartCard title="My hours, last 7 days" subtitle={`${Math.round(total * 10) / 10}h in total · target 9h a day`} action={action}>
      <ColumnChart columns={columns} yMax={top} yTicks={[0, 3, 6, 9].filter((t) => t <= top)} ySuffix="h" reference={{ value: 9, label: '9h target' }} />
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Team leave in the next 14 days (list)                               */
/* ------------------------------------------------------------------ */

export function TeamLeaveAheadCard({ leaves, today, action }: { leaves: LeaveRequest[]; today: string; action?: ReactNode }) {
  const until = addDays(today, 14);
  const upcoming = leaves
    .filter((l) => (l.status === 'APPROVED' || l.status === 'PENDING') && day10(l.endDate) >= today && day10(l.startDate) <= until)
    .sort((a, b) => day10(a.startDate).localeCompare(day10(b.startDate)));
  const short = (d: string) => dayName(d, { day: '2-digit', month: 'short' });
  return (
    <ChartCard title="Team leave, next 14 days" subtitle={`${upcoming.length} ${upcoming.length === 1 ? 'request' : 'requests'}`} action={action}>
      {upcoming.length === 0 ? (
        <p className="text-xs text-slate-500 py-6 text-center">Nobody is away in the next two weeks.</p>
      ) : (
        <div className="fit-list gap-2">
          {upcoming.map((l) => {
            const kind: AttendanceKind = l.leaveType === 'WFH' ? 'WFH' : 'LEAVE';
            const s = day10(l.startDate);
            const e = day10(l.endDate);
            return (
              <div key={l.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex items-center gap-2.5 text-xs">
                <span className="w-1 self-stretch rounded-full" style={{ background: ATTENDANCE[kind].color }} />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-slate-900 dark:text-white truncate">{l.user?.name || 'Team member'}</div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {s === e ? short(s) : `${short(s)} – ${short(e)}`} · {LEAVE_LABEL[l.leaveType] ?? l.leaveType}
                  </div>
                </div>
                {l.status === 'PENDING' && (
                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
                    Pending
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </ChartCard>
  );
}
