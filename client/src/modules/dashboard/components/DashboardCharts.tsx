/**
 * Dashboard chart cards. Each card shapes data the dashboard already loads
 * (attendance, leave, employees, assets, candidates, leave balances) and
 * draws it with the small chart kit in components/charts.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  BarList,
  ColumnChart,
  DonutChart,
  Legend,
  LineChart,
  MonthCalendar,
  fmtInt,
  useHoverTip,
  type BarRow,
  type CalendarDay,
  type LinePoint,
} from '../../../components/charts/Charts';
import { ListEnd } from '../../../components/ui/ListEnd';
import type { AttendanceMasterRecord } from '../../attendance/types';
import {
  DAY_KIND,
  DAY_KIND_ORDER,
  LEAVE_TYPE_COLOR,
  classifyMonthDay,
  joiningDayOf,
  hoursOf,
  weekOffDayFor,
  type DayKind,
} from '../../attendance/dayKind';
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
  // Out at a client site right now (a site visit open in the CRM app). Kept between yellow
  // and magenta, away from the green it could be mistaken for; every slice is also labelled.
  SITE: { label: 'On site', color: 'var(--viz-aqua)' },
  LEAVE: { label: 'On leave', color: 'var(--viz-magenta)' },
  NOTIN: { label: 'Not in yet', color: 'var(--viz-neutral)' },
} as const;
export type AttendanceKind = keyof typeof ATTENDANCE;
export const ATTENDANCE_ORDER: AttendanceKind[] = ['ONTIME', 'WFH', 'LATE', 'SITE', 'LEAVE', 'NOTIN'];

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

export function leaveCovers(l: LeaveRequest, date: string) {
  return l.status === 'APPROVED' && day10(l.startDate) <= date && day10(l.endDate) >= date;
}


/** Hours as clock time: 9.32 -> "9h 19m" ("9h19m" when compact), so 9.3 isn't read as 9 h 30 min. */
function hoursMinutes(hours: number, compact = false): string {
  const total = Math.round(hours * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!m) return `${h}h`;
  return compact ? `${h}h${m}m` : `${h}h ${m}m`;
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
      className={`dash-card flex-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs flex flex-col gap-3 overflow-hidden ${className}`}
    >
      {/* The title keeps at least 8rem; a wide action (range buttons) wraps under it on a phone. */}
      <div className="flex flex-wrap items-start justify-between gap-2 shrink-0">
        <div className="min-w-0 flex-1 basis-32">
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
  onSiteIds,
  action,
}: {
  title: string;
  userIds: string[];
  todayRows: AttendanceMasterRecord[] | null;
  leaves: LeaveRequest[];
  today: string;
  /** People with a site visit open in the CRM app right now (from the live board). */
  onSiteIds?: Set<string>;
  action?: ReactNode;
}) {
  const byUser = new Map((todayRows ?? []).map((r) => [r.userId, r]));
  const counts: Record<AttendanceKind, number> = { ONTIME: 0, WFH: 0, LATE: 0, SITE: 0, LEAVE: 0, NOTIN: 0 };
  userIds.forEach((id) => {
    const kind = classifyDay(id, byUser.get(id), leaves, today);
    // Out on a site visit counts as working, shown as its own slice (unless on leave or WFH).
    counts[onSiteIds?.has(id) && kind !== 'LEAVE' && kind !== 'WFH' ? 'SITE' : kind] += 1;
  });
  const working = counts.ONTIME + counts.LATE + counts.WFH + counts.SITE;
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

type TrendRange = number | 'MONTH';

/**
 * The axis fits the data (with a little room) instead of always 0–100%, so a few points'
 * difference between days is visible. Ticks fall on round numbers.
 */
function trendAxis(values: Array<number | null | undefined>): { min: number; max: number; ticks: number[] } {
  const v = values.filter((x): x is number => typeof x === 'number');
  if (!v.length) return { min: 0, max: 100, ticks: [0, 25, 50, 75, 100] };
  const lo = Math.max(0, Math.min(...v) - 5);
  const hi = Math.min(100, Math.max(...v) + 5);
  const step = [5, 10, 20, 25].find((st) => (Math.ceil(hi / st) - Math.floor(lo / st)) <= 8) ?? 25;
  let min = Math.floor(lo / step) * step;
  let max = Math.min(100, Math.ceil(hi / step) * step);
  if (max - min < step * 2) {
    if (max + step <= 100) max += step;
    else min = Math.max(0, min - step);
  }
  const ticks: number[] = [];
  for (let t = min; t <= max + 1e-9; t += step) ticks.push(t);
  return { min, max, ticks };
}

export function AttendanceTrendCard({
  rows,
  headcount,
  today,
  ranges = [7, 30, 'MONTH'],
  defaultRange = 30,
  action,
}: {
  rows: AttendanceMasterRecord[];
  headcount: number;
  today: string;
  /** Ranges to switch between: a number of days, or 'MONTH' (this month vs last month). */
  ranges?: TrendRange[];
  defaultRange?: TrendRange;
  action?: ReactNode;
}) {
  const [range, setRange] = useState<TrendRange>(ranges.includes(defaultRange) ? defaultRange : ranges[0]);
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
  const pctOn = (date: string) => {
    const e = byDate.get(date);
    return e && headcount > 0 ? Math.round((e.in.size / headcount) * 100) : null;
  };
  const longLabel = (date: string) => dayName(date, { weekday: 'short', day: '2-digit', month: 'short' });
  const dayLine = (date: string) => {
    const e = byDate.get(date);
    return e ? `${e.in.size} of ${headcount} in (${pctOn(date)}%) · ${e.late} late` : 'no punches (holiday or Sunday)';
  };
  const average = (vals: Array<number | null | undefined>) => {
    const got = vals.filter((v): v is number => v !== null && v !== undefined);
    return got.length ? Math.round(got.reduce((s, v) => s + v, 0) / got.length) : null;
  };

  let points: LinePoint[];
  let subtitle: string;
  let legend: { now: string; prev: string } | null = null;

  if (range === 'MONTH') {
    // This month vs last month, lined up by day of the month (1st with 1st).
    const thisStart = `${today.slice(0, 7)}-01`;
    const prevStart = addDays(thisStart, -1).slice(0, 7) + '-01';
    const daysIn = (start: string) => Number(addDays(addDays(start, 32).slice(0, 7) + '-01', -1).slice(8, 10));
    const nThis = daysIn(thisStart);
    const nPrev = daysIn(prevStart);
    const thisMon = dayName(thisStart, { month: 'short' });
    const prevMon = dayName(prevStart, { month: 'short' });
    points = Array.from({ length: Math.max(nThis, nPrev) }, (_, i) => {
      const dNow = addDays(thisStart, i);
      const dPrev = addDays(prevStart, i);
      const nowOk = i < nThis && dNow <= today;
      const prevOk = i < nPrev;
      return {
        key: `d${i + 1}`,
        xLabel: `${i + 1}`,
        hoverLabel: `${i + 1} ${thisMon} / ${i + 1} ${prevMon}`,
        value: nowOk ? pctOn(dNow) : null,
        compare: prevOk ? pctOn(dPrev) : null,
        tooltip: (
          <>
            {nowOk ? (
              <>
                <strong>{longLabel(dNow)}</strong> · {dayLine(dNow)}
              </>
            ) : i < nThis ? (
              <>
                <strong>{longLabel(dNow)}</strong> · not yet
              </>
            ) : null}
            {prevOk && (
              <>
                {i < nThis && <br />}
                <span className="opacity-75">
                  {longLabel(dPrev)} · {dayLine(dPrev)}
                </span>
              </>
            )}
          </>
        ),
      };
    });
    const avgNow = average(points.map((p) => p.value));
    const avgPrev = average(points.map((p) => p.compare));
    const diff = avgNow !== null && avgPrev !== null ? avgNow - avgPrev : null;
    subtitle =
      `${thisMon} so far ${avgNow ?? '–'}% vs ${prevMon} ${avgPrev ?? '–'}%` +
      (diff !== null ? ` · ${diff > 0 ? '▲' : diff < 0 ? '▼' : ''}${diff === 0 ? 'same' : `${Math.abs(diff)} pts`}` : '');
    legend = { now: thisMon, prev: prevMon };
  } else {
    const days = range;
    points = Array.from({ length: days }, (_, i) => {
      const date = addDays(today, i - (days - 1));
      return {
        key: date,
        // A week fits every day; longer ranges fall back to dates only.
        xLabel: days <= 10 ? dayName(date, { weekday: 'short', day: 'numeric' }) : dayName(date, { day: 'numeric', month: 'short' }),
        hoverLabel: dayName(date, { weekday: 'short', day: 'numeric', month: 'short' }),
        value: pctOn(date),
        tooltip: (
          <>
            <strong>{longLabel(date)}</strong> · {dayLine(date)}
          </>
        ),
      };
    });
    const avg = average(points.map((p) => p.value));
    subtitle = `Share of employees who came in, last ${days} days${avg !== null ? ` · average ${avg}%` : ''}`;
  }

  const hasData = points.some((p) => p.value !== null || (p.compare ?? null) !== null);
  const axis = trendAxis(points.flatMap((p) => [p.value, p.compare ?? null]));
  return (
    <ChartCard
      title="Attendance trend"
      subtitle={subtitle}
      action={
        <div className="flex flex-wrap items-center gap-x-2 sm:gap-x-3 gap-y-1">
          {ranges.length > 1 && (
            <div role="group" aria-label="Range" className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800/60">
              {ranges.map((r) => (
                <button
                  key={String(r)}
                  type="button"
                  onClick={() => setRange(r)}
                  aria-pressed={range === r}
                  className={`px-1.5 sm:px-2 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap transition cursor-pointer ${
                    range === r
                      ? 'bg-white dark:bg-slate-700 text-[#072b53] dark:text-amber-300 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {r === 'MONTH' ? 'Month vs last' : `${r} days`}
                </button>
              ))}
            </div>
          )}
          {action}
        </div>
      }
    >
      {!hasData ? (
        <p className="text-xs text-slate-500 py-6 text-center">No attendance recorded in this period yet.</p>
      ) : (
        <>
          <LineChart points={points} yMin={axis.min} yMax={axis.max} yTicks={axis.ticks} ySuffix="%" animateKey={String(range)} pointLabels={points.length <= 10} />
          {legend && (
            <div className="flex items-center gap-4 text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <svg width="18" height="6" aria-hidden><line x1="1" x2="17" y1="3" y2="3" stroke="var(--viz-blue)" strokeWidth="2.25" strokeLinecap="round" /></svg>
                {legend.now} (this month)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <svg width="18" height="6" aria-hidden><line x1="1" x2="17" y1="3" y2="3" stroke="var(--viz-text-2)" strokeWidth="1.75" strokeDasharray="5 4" /></svg>
                {legend.prev} (last month)
              </span>
            </div>
          )}
        </>
      )}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Team, last 7 days (person × day grid)                               */
/* ------------------------------------------------------------------ */

/**
 * One row per team member, one cell per day: each cell is that person's day
 * (full, late, half, WFH, leave, absent, holiday, week off) in the same
 * colours as "My month", so a Team Lead sees who had what at a glance.
 */
export function TeamWeekCard({
  employees,
  rows,
  leaves,
  holidays,
  today,
  action,
}: {
  employees: EmployeeRecord[];
  rows: AttendanceMasterRecord[];
  leaves: LeaveRequest[];
  holidays: Array<{ date: string; title: string }>;
  today: string;
  action?: ReactNode;
}) {
  const hover = useHoverTip();
  const dates = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
  const rowMap = new Map(rows.map((r) => [`${r.userId}|${day10(r.attendanceDate)}`, r]));
  const holidayByDate = new Map(holidays.map((h) => [day10(h.date), h.title]));
  const totals = Object.fromEntries(DAY_KIND_ORDER.map((k) => [k, 0])) as Record<DayKind, number>;

  const people = [...employees]
    .sort((a, b) => (a.user?.name || '').localeCompare(b.user?.name || ''))
    .map((emp) => {
      const weekOffDay = weekOffDayFor(emp.department?.name, emp.user?.team?.name);
      const joiningDate = joiningDayOf(emp.hireDate, emp.user?.dateOfJoining);
      const days = dates.map((date) => {
        const leave = leaves.find((l) => l.userId === emp.userId && leaveCovers(l, date));
        const info = classifyMonthDay({
          date,
          today,
          rec: rowMap.get(`${emp.userId}|${date}`),
          leave,
          holiday: holidayByDate.get(date),
          weekOffDay,
          joiningDate,
        });
        if (info.kind) totals[info.kind] += 1;
        return { date, ...info };
      });
      return { emp, days };
    });

  const shown = DAY_KIND_ORDER.filter((k) => totals[k] > 0);
  // Big teams get slimmer rows so more people fit before the list scrolls.
  const compact = people.length > 8;
  const cellH = compact ? 'h-5' : 'h-6';
  // Sticky cells (not the thead) with a solid background: rows slide under
  // the header instead of painting over it.
  const headCell = 'sticky top-0 z-10 bg-white dark:bg-slate-900 pb-1 align-bottom';
  return (
    <ChartCard
      title="My team, last 7 days"
      subtitle={`${fmtInt(employees.length)} people · each square is one person's day${compact ? ' · scroll for everyone' : ''}`}
      action={action}
    >
      {people.length === 0 ? (
        <p className="text-xs text-slate-500 py-6 text-center">No team members to show.</p>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          <div
            className="team-week flex-1 min-h-0 max-h-80 dash-fit-unclamp overflow-y-auto -mx-1 px-1"
            style={{ '--team-size': people.length } as CSSProperties}
          >
            <table className="w-full border-separate border-spacing-0 text-[11px] table-fixed">
              <thead>
                <tr>
                  <th className={`${headCell} text-left font-semibold text-slate-500 pr-2 w-[30%]`}>Name</th>
                  {dates.map((d) => (
                    <th
                      key={d}
                      className={`${headCell} font-semibold text-center leading-tight ${d === today ? 'text-[#072b53] dark:text-amber-400' : 'text-slate-500'}`}
                    >
                      <div>{dayName(d, { weekday: 'short' })}</div>
                      <div className="font-mono text-[10px] font-normal">{d.slice(8)}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map(({ emp, days }) => (
                  <tr key={emp.id}>
                    <td className="pr-2 py-[1.5px]">
                      <div
                        className="truncate font-semibold text-slate-800 dark:text-slate-100 cursor-default"
                        onMouseMove={(e) =>
                          hover.show(
                            e,
                            <>
                              <strong>{emp.user?.name}</strong>
                              {emp.user?.employeeId ? ` · ${emp.user.employeeId}` : ''}
                            </>,
                          )
                        }
                        onMouseLeave={hover.hide}
                      >
                        {emp.user?.name}
                      </div>
                    </td>
                    {days.map((d) => {
                      const meta = d.kind ? DAY_KIND[d.kind] : null;
                      const date = dayName(d.date, { weekday: 'short', day: '2-digit', month: 'short' });
                      return (
                        <td key={d.date} className="px-[1.5px] py-[1.5px]">
                          <div
                            onMouseMove={(e) =>
                              hover.show(
                                e,
                                <>
                                  <strong>{emp.user?.name}</strong> · {date} · {d.label}
                                </>,
                              )
                            }
                            onMouseLeave={hover.hide}
                            className={`team-week-cell ${cellH} rounded flex items-center justify-center text-[10px] font-bold cursor-default ${
                              meta ? '' : 'border border-dashed border-slate-300 dark:border-slate-700 text-slate-400'
                            }`}
                            style={meta ? { background: meta.color, color: meta.darkText ? '#1e293b' : '#fff' } : undefined}
                          >
                            {d.marker ?? (meta ? '' : '·')}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hover.tooltip}
        </div>
      )}
      {shown.length > 0 && (
        <Legend items={shown.map((k) => ({ key: k, label: DAY_KIND[k].label, color: DAY_KIND[k].color, value: totals[k] }))} />
      )}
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

const LEAVE_SHORT: Record<string, string> = {
  CASUAL: 'Casual',
  SICK: 'Sick',
  EARNED: 'Earned',
  LOP: 'LOP',
  HALF_DAY: 'Half day',
  WFH: 'WFH',
};
const LEAVE_TONE: Record<string, string> = {
  LOP: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900',
  WFH: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900',
  HALF_DAY: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  SICK: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900',
  CASUAL: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  EARNED: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-900',
};
/** Bar colour per leave type, matching the tags. */
const LEAVE_BAR: Record<string, string> = {
  LOP: '#e11d48',
  HALF_DAY: '#f59e0b',
  WFH: '#38bdf8',
  SICK: '#8b5cf6',
  CASUAL: '#10b981',
  EARNED: '#14b8a6',
};
/** Bars stack in this order: time off first, WFH last. */
const LEAVE_ORDER = ['LOP', 'SICK', 'CASUAL', 'EARNED', 'HALF_DAY', 'WFH'];
const daysLabel = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
/** Time actually away: WFH is still a working day, and a half day is half a day off. */
const daysOff = (type: string, days: number) => (type === 'WFH' ? 0 : type === 'HALF_DAY' ? days * 0.5 : days);

/**
 * Who is on approved leave this month: one row per person with their days by type,
 * most days off first (WFH doesn't count as off; a half day counts as half). The totals by type sit in the subtitle.
 */
export function LeaveThisMonthCard({
  leaves,
  monthPrefix,
  action,
}: {
  leaves: LeaveRequest[];
  monthPrefix: string;
  action?: ReactNode;
}) {
  const inMonth = leaves.filter(
    (l) => l.status === 'APPROVED' && (day10(l.startDate).startsWith(monthPrefix) || day10(l.endDate).startsWith(monthPrefix)),
  );
  const people = new Map<string, { name: string; code: string; off: number; byType: Map<string, number> }>();
  const typeTotals = new Map<string, number>();
  inMonth.forEach((l) => {
    const days = Number(l.totalDays || 1);
    const key = l.user?.id ?? l.userId;
    const p = people.get(key) ?? { name: l.user?.name ?? 'Employee', code: l.user?.employeeId ?? '', off: 0, byType: new Map() };
    p.off += daysOff(l.leaveType, days);
    p.byType.set(l.leaveType, (p.byType.get(l.leaveType) ?? 0) + days);
    people.set(key, p);
    typeTotals.set(l.leaveType, (typeTotals.get(l.leaveType) ?? 0) + days);
  });
  const rows = [...people.entries()].sort((a, b) => b[1].off - a[1].off || a[1].name.localeCompare(b[1].name));
  // Bars share one scale: the person with the most leave days (WFH included) fills the width.
  const sumDays = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
  const maxDays = Math.max(1, ...rows.map(([, p]) => sumDays(p.byType)));
  const ordered = (m: Map<string, number>) =>
    [...m.entries()].sort((a, b) => (LEAVE_ORDER.indexOf(a[0]) + 99) % 99 - (LEAVE_ORDER.indexOf(b[0]) + 99) % 99);
  const subtitle = typeTotals.size
    ? `${people.size} ${people.size === 1 ? 'person' : 'people'} · ${[...typeTotals.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([t, n]) => `${n} ${LEAVE_SHORT[t] ?? t}`)
        .join(' · ')}`
    : 'Approved leave, by person';
  return (
    <ChartCard title="Leave this month" subtitle={subtitle} action={action}>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500 py-6 text-center w-full">No approved leave this month.</p>
      ) : (
        <ul className="dash-scroll-list flex-1 min-h-0 overflow-y-auto -mx-1 px-1 divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map(([key, p], i) => (
            <li key={key} className="punch-row-enter py-2" style={{ animationDelay: `${Math.min(i, 10) * 40}ms` }}>
              <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {p.name}
                  {p.code && <span className="ml-1.5 font-normal text-slate-400">{p.code}</span>}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {ordered(p.byType).map(([t, n]) => (
                    <span key={t} className={`px-1.5 py-px rounded border text-[10px] font-bold whitespace-nowrap ${LEAVE_TONE[t] ?? LEAVE_TONE.CASUAL}`}>
                      {LEAVE_SHORT[t] ?? t} {n}d
                    </span>
                  ))}
                </div>
              </div>
              <span className="shrink-0 text-right tabular-nums">
                {p.off > 0 ? (
                  <>
                    <span className="block text-xs font-bold text-slate-900 dark:text-white">{daysLabel(p.off)}</span>
                    <span className="block text-[10px] text-slate-400">off</span>
                  </>
                ) : (
                  <span className="text-[11px] font-semibold text-slate-400">Working</span>
                )}
              </span>
              </div>
              {/* The bar, split by leave type in the tags' colours. */}
              <div
                className="viz-grow-x mt-1.5 flex h-2.5 overflow-hidden rounded-r-[4px]"
                style={{ width: `${(sumDays(p.byType) / maxDays) * 100}%`, minWidth: 3, animationDelay: `${Math.min(i, 12) * 50}ms` }}
                title={ordered(p.byType).map(([t, n]) => `${LEAVE_SHORT[t] ?? t} ${n}d`).join(' · ')}
              >
                {ordered(p.byType).map(([t, n]) => (
                  <span key={t} className="h-full" style={{ flexGrow: n, background: LEAVE_BAR[t] ?? 'var(--viz-blue)', opacity: t === 'WFH' ? 0.55 : 1 }} />
                ))}
              </div>
            </li>
          ))}
          <ListEnd as="li" />
        </ul>
      )}
    </ChartCard>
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

/**
 * Work-from-home, half-day and full-day leave days in the current month, for
 * one person. Each day is classified exactly as on "My month", so a half day
 * from punch hours (attendance status HALF_DAY) counts as well as a half-day
 * leave request, and the card always agrees with the calendar. Upcoming days
 * of approved leave this month count too. Leave still awaiting approval is
 * shown beside the bar. Full-day leave is LOP, plus Casual/Sick/Earned from
 * before every full day was stored as LOP.
 */
export function leaveBalanceRows({
  rows: attendance,
  leaves,
  holidays,
  today,
  userId,
  department,
}: {
  rows: AttendanceMasterRecord[];
  leaves: LeaveRequest[];
  holidays: Array<{ date: string; title: string }>;
  today: string;
  userId: string;
  department?: string;
}): BarRow[] {
  const monthPrefix = today.slice(0, 7);
  const [y, m] = today.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mine = attendance.filter((r) => r.userId === userId);
  const recByDate = new Map(mine.map((r) => [day10(r.attendanceDate), r]));
  const holidayByDate = new Map(holidays.map((h) => [day10(h.date), h.title]));
  const who = mine[0]?.user;
  const weekOffDay = weekOffDayFor(department, who?.employee?.department?.name, who?.team?.name);
  const myLeaves = leaves.filter((l) => l.userId === userId);

  const taken: Record<'WFH' | 'HALF' | 'LEAVE', number> = { WFH: 0, HALF: 0, LEAVE: 0 };
  for (let i = 1; i <= daysInMonth; i++) {
    const date = `${monthPrefix}-${String(i).padStart(2, '0')}`;
    const leave = myLeaves.find((l) => leaveCovers(l, date));
    const holiday = holidayByDate.get(date);
    let kind: DayKind | null;
    if (date > today) {
      // Not happened yet: only approved leave on a working day counts.
      const off = holiday || new Date(`${date}T00:00:00Z`).getUTCDay() === weekOffDay;
      kind = !leave || off ? null : leave.leaveType === 'WFH' ? 'WFH' : leave.leaveType === 'HALF_DAY' ? 'HALF' : 'LEAVE';
    } else {
      kind = classifyMonthDay({ date, today, rec: recByDate.get(date), leave, holiday, weekOffDay }).kind;
    }
    if (kind === 'WFH' || kind === 'HALF' || kind === 'LEAVE') taken[kind] += 1;
  }

  const types = [
    { type: 'WFH', kind: 'WFH' as const, label: 'Work from home', matches: ['WFH'] },
    { type: 'HALF_DAY', kind: 'HALF' as const, label: 'Half day', matches: ['HALF_DAY'] },
    { type: 'LOP', kind: 'LEAVE' as const, label: 'Full day', matches: ['LOP', 'CASUAL', 'SICK', 'EARNED'] },
  ];
  const holidayKeys = new Set(holidayByDate.keys());
  const pendingDays = (matches: string[]) =>
    myLeaves
      .filter((l) => l.status === 'PENDING' && matches.includes(l.leaveType))
      // A pending half day counts as one day here, like the half days above.
      .reduce((sum, l) => sum + leaveDaysInMonth(l, monthPrefix, holidayKeys) * (l.leaveType === 'HALF_DAY' ? 2 : 1), 0);
  const plural = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const rows = types.map(({ type, kind, label, matches }) => {
    const value = taken[kind];
    const pending = pendingDays(matches);
    return {
      key: type,
      label,
      value,
      color: LEAVE_TYPE_COLOR[type],
      valueLabel: pending > 0 ? `${plural(value)} · ${pending} pending` : plural(value),
      tooltip: `${label}: ${plural(value)} this month${pending > 0 ? `, ${plural(pending)} awaiting approval` : ''}`,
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
  department,
  joiningDate,
  action,
}: {
  rows: AttendanceMasterRecord[];
  leaves: LeaveRequest[];
  holidays: Array<{ date: string; title: string }>;
  today: string;
  userId: string;
  /** The signed-in user's department; Sales has Monday off, everyone else Sunday. */
  department?: string;
  /** yyyy-MM-dd the signed-in user joined: days before it are not counted (never absent). */
  joiningDate?: string | null;
  action?: ReactNode;
}) {
  const [y, m] = today.split('-').map(Number);
  const monthPrefix = today.slice(0, 7);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const mine = rows.filter((r) => r.userId === userId);
  const recByDate = new Map(mine.map((r) => [day10(r.attendanceDate), r]));
  const holidayByDate = new Map(holidays.map((h) => [day10(h.date), h.title]));
  const who = mine[0]?.user;
  const weekOffDay = weekOffDayFor(department, who?.employee?.department?.name, who?.team?.name);
  const counts = Object.fromEntries(DAY_KIND_ORDER.map((k) => [k, 0])) as Record<DayKind, number>;

  const days: CalendarDay[] = Array.from({ length: daysInMonth }, (_, i) => {
    const date = `${monthPrefix}-${String(i + 1).padStart(2, '0')}`;
    const pretty = dayName(date, { weekday: 'long', day: 'numeric', month: 'short' });
    const rec = recByDate.get(date);
    const leave = leaves.find((l) => l.userId === userId && leaveCovers(l, date));
    const info = classifyMonthDay({ date, today, rec, leave, holiday: holidayByDate.get(date), weekOffDay, joiningDate });
    const hrs = rec ? hoursOf(rec) : 0;
    const tooltip = (
      <>
        <strong>{pretty}</strong> · {info.label}
        {rec?.firstPunchIn ? ` · in ${timeLabel(rec.firstPunchIn)} · out ${timeLabel(rec.lastPunchOut)}` : ''}
        {hrs > 0 ? ` · ${hoursMinutes(hrs)}` : ''}
      </>
    );
    const base = { date, day: i + 1, tooltip, marker: info.marker };
    if (!info.kind) return { ...base, color: null, outlined: true, muted: info.upcoming || info.beforeJoining };
    counts[info.kind] += 1;
    return { ...base, color: DAY_KIND[info.kind].color, darkText: DAY_KIND[info.kind].darkText };
  });

  const monthLabel = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { timeZone: 'UTC', month: 'long', year: 'numeric' });
  return (
    <ChartCard title="My month" subtitle={monthLabel} action={action}>
      <MonthCalendar days={days} firstWeekday={firstWeekday} />
      <Legend
        items={DAY_KIND_ORDER.map((k) => ({
          key: k,
          label: DAY_KIND[k].label,
          color: DAY_KIND[k].color,
          value: counts[k],
        }))}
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
    const hrs = rec ? hoursOf(rec) : 0;
    total += hrs;
    const pretty = dayName(date, { weekday: 'long', day: 'numeric', month: 'short' });
    return {
      key: date,
      label: dayName(date, { weekday: 'short' }),
      capLabel: hrs > 0 ? hoursMinutes(hrs, true) : undefined,
      segments: [{ key: 'h', value: hrs, color: hrs >= 9 ? 'var(--viz-green)' : 'var(--viz-blue)' }],
      tooltip: rec?.firstPunchIn ? (
        <>
          <strong>{pretty}</strong> · {hoursMinutes(hrs)} · in {timeLabel(rec.firstPunchIn)} · out {timeLabel(rec.lastPunchOut)}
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
    <ChartCard title="My hours, last 7 days" subtitle={`${hoursMinutes(total)} in total · target 9h a day`} action={action}>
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
            const s = day10(l.startDate);
            const e = day10(l.endDate);
            return (
              <div key={l.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-800 flex items-center gap-2.5 text-xs">
                <span className="w-1 self-stretch rounded-full" style={{ background: LEAVE_TYPE_COLOR[l.leaveType] ?? DAY_KIND.LEAVE.color }} />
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
          <ListEnd />
        </div>
      )}
    </ChartCard>
  );
}
