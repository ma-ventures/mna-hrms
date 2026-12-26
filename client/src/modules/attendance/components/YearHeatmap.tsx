import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { attendanceApi, type DailySummary } from '../attendance.api';
import type { AttendanceMasterRecord } from '../types';
import { istToday } from './DailyPresenceBoard';

/**
 * A year at a glance, like a GitHub contribution graph: one square per day, a column per
 * week (Sunday at the top), the last four months up to today. One green that gets darker for
 * "more" (hours worked for a person, share of staff in for the company).
 *
 * PersonYearHeatmap: one person (Attendance → Calendar); absent days rose, week offs outlined.
 * TeamYearHeatmap: everyone the viewer may see (the dashboard).
 */

type Level = 'off' | 'none' | 'absent' | 1 | 2 | 3 | 4;

const MIN_CELL = 5; // px: smallest square; the grid always fits its card, it never scrolls
const MAX_CELL = 15; // px: biggest square; on a wide card the grid sits centred instead of growing

const LABEL_W = 28; // px: the Mon / Wed / Fri column

const LEVEL_CLASS: Record<string, string> = {
  none: 'bg-(--viz-track)',
  off: 'bg-transparent ring-1 ring-inset ring-slate-200 dark:ring-slate-700',
  absent: 'bg-(--heat-absent)',
  1: 'bg-(--heat-1)',
  2: 'bg-(--heat-2)',
  3: 'bg-(--heat-3)',
  4: 'bg-(--heat-4)',
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayOfWeek = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** How far back the grid goes: about four months (17 whole weeks). */
const WEEKS = 17;

/** First and last day shown: from the Sunday WEEKS back (whole columns) to today. */
function useYearRange() {
  const today = istToday();
  const start = useMemo(() => {
    const first = addDays(today, -(WEEKS * 7 - 1));
    return addDays(first, -dayOfWeek(first));
  }, [today]);
  return { start, today };
}

interface Cell {
  level: Level;
  /** Read out by screen readers. */
  label: string;
  /** Shown in the hover box. */
  tip: ReactNode;
}

/** The grid, its labels, the hover box and the key. Both heatmaps draw through this. */
function YearGrid({
  title,
  stats,
  loading,
  failed,
  cellFor,
  legend,
  selectedDate,
  onSelectDate,
  className,
}: {
  title: ReactNode;
  /** Short facts: "36% average in", shown inline on narrow cards and stacked beside the grid on wide ones. */
  stats?: Array<{ value: ReactNode; label: string }> | null;
  loading: boolean;
  failed: boolean;
  cellFor: (iso: string) => Cell;
  legend: ReactNode;
  selectedDate?: string | null;
  onSelectDate?: (date: string) => void;
  className: string;
}) {
  const titleId = useId();
  const { start, today } = useYearRange();

  // Columns of 7 days, Sunday first; days after today are left out of the last column.
  const weeks = useMemo(() => {
    const out: string[][] = [];
    for (let d = start; d <= today; d = addDays(d, 1)) {
      if (dayOfWeek(d) === 0) out.push([]);
      out[out.length - 1].push(d);
    }
    return out;
  }, [start, today]);

  // A month name above the first week that starts in that month.
  const monthLabels = useMemo(
    () =>
      weeks.map((w, i) => {
        const m = w[0].slice(5, 7);
        const prev = i > 0 ? weeks[i - 1][0].slice(5, 7) : null;
        // Skip a month that only has a week or two showing (it would crowd the next name).
        const nextChange = weeks.findIndex((x, j) => j > i && x[0].slice(5, 7) !== m);
        const crowded = nextChange !== -1 && nextChange - i < 3;
        return m !== prev && i < weeks.length - 1 && !crowded
          ? new Date(`${w[0]}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' })
          : '';
      }),
    [weeks],
  );

  // Squares are sized so all the weeks fit the card's width (no sideways scrolling):
  // up to MAX_CELL on a wide card, smaller with tighter gaps on a phone.
  const scroller = useRef<HTMLDivElement>(null);
  const [CELL, setCell] = useState(10);
  const GAP = CELL >= 12 ? 3 : 2;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const fit = () => {
      const room = el.clientWidth - LABEL_W;
      let size = Math.floor((room - weeks.length * 3) / weeks.length);
      if (size < 12) size = Math.floor((room - weeks.length * 2) / weeks.length);
      setCell(Math.max(MIN_CELL, Math.min(MAX_CELL, size)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [weeks.length]);

  const [hover, setHover] = useState<{ iso: string; x: number; y: number } | null>(null);
  // The hover box is centred on its square but never runs past the card's edges.
  const tipRef = useRef<HTMLDivElement>(null);
  const [tipLeft, setTipLeft] = useState(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    const tip = tipRef.current;
    if (!hover || !el || !tip) return;
    const w = tip.offsetWidth;
    const min = 2;
    const max = el.clientWidth - w - 2;
    setTipLeft(Math.max(min, Math.min(max, hover.x - w / 2)));
  }, [hover]);

  return (
    <section aria-labelledby={titleId} className={className}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 mb-2">
        <h3 id={titleId} className="text-sm font-bold text-slate-900 dark:text-white">
          {title}
        </h3>
        {!loading && stats && (
          <p className="lg:hidden text-[11px] text-slate-500 dark:text-slate-400">
            {stats.map((f, i) => (
              <span key={f.label}>
                {i > 0 && ' · '}
                <strong className="text-slate-800 dark:text-slate-100">{f.value}</strong> {f.label}
              </span>
            ))}
          </p>
        )}
      </div>

      {/* Wide screens: the squares on the left, the summary and the key in a column beside them. */}
      <div className="lg:flex lg:items-stretch lg:gap-6">
      {failed ? (
        <p className="py-4 text-center text-xs text-slate-500">Could not load the year. Try refreshing.</p>
      ) : (
        <div
          ref={scroller}
          role="group"
          aria-label="Last 4 months, one square per day"
          className="relative flex justify-center items-center lg:flex-1 lg:min-w-0 pb-1 outline-none focus-visible:ring-2 focus-visible:ring-[#072b53] rounded"
        >
          <div className="inline-flex gap-1.5">
            {/* Weekday names on the left (every other one, like GitHub); they stay put while the weeks scroll. */}
            <div
              className="flex flex-col pt-[15px] pr-1.5 -mr-1.5 w-[28px] text-[9px] leading-none text-slate-400 shrink-0"
              style={{ gap: GAP }}
            >
              {['', 'Mon', '', 'Wed', '', 'Fri', ''].map((d, i) => (
                <span key={i} style={{ height: CELL }} className="flex items-center">
                  {d}
                </span>
              ))}
            </div>
            <div>
              <div className="flex text-[9px] leading-none text-slate-400 h-[15px]" style={{ gap: GAP }}>
                {monthLabels.map((m, i) => (
                  <span key={i} style={{ width: CELL }} className="whitespace-nowrap overflow-visible">
                    {m}
                  </span>
                ))}
              </div>
              <div className="flex" style={{ gap: GAP }} onMouseLeave={() => setHover(null)}>
                {weeks.map((w, wi) => (
                  <div key={wi} className="flex flex-col" style={{ gap: GAP }}>
                    {w.map((iso, di) => {
                      const cell = loading ? null : cellFor(iso);
                      const picked = selectedDate === iso;
                      return (
                        <button
                          key={iso}
                          type="button"
                          aria-label={cell?.label ?? longDate(iso)}
                          aria-pressed={onSelectDate ? picked : undefined}
                          onClick={onSelectDate ? () => onSelectDate(iso) : undefined}
                          onMouseEnter={(e) => {
                            const box = e.currentTarget.getBoundingClientRect();
                            const host = scroller.current!.getBoundingClientRect();
                            setHover({ iso, x: box.left - host.left + CELL / 2, y: box.top - host.top });
                          }}
                          onFocus={(e) => {
                            const box = e.currentTarget.getBoundingClientRect();
                            const host = scroller.current!.getBoundingClientRect();
                            setHover({ iso, x: box.left - host.left + CELL / 2, y: box.top - host.top });
                          }}
                          onBlur={() => setHover(null)}
                          // Pop-in order: week by week, top to bottom (about 6 ms apart).
                          style={{ width: CELL, height: CELL, '--pop-delay': `${(wi * 7 + di) * 6}ms` } as CSSProperties}
                          className={`${CELL > 15 ? 'rounded' : CELL >= 9 ? 'rounded-[3px]' : 'rounded-[2px]'} transition-transform hover:scale-125 focus-visible:outline-2 focus-visible:outline-[#072b53] dark:focus-visible:outline-amber-400 ${
                            onSelectDate ? 'cursor-pointer' : 'cursor-default'
                          } ${cell ? `heat-pop ${LEVEL_CLASS[cell.level]}` : 'skeleton-shimmer'} ${
                            picked ? 'outline-2 outline-offset-1 outline-[#072b53] dark:outline-amber-400' : ''
                          }`}
                        />
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
          {hover && !loading && (
            <div
              role="tooltip"
              ref={tipRef}
              className="pointer-events-none absolute z-10 -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white shadow-lg dark:bg-slate-100 dark:text-slate-900"
              style={{ left: tipLeft, top: hover.y - 6 }}
            >
              {cellFor(hover.iso).tip} · {longDate(hover.iso)}
            </div>
          )}
        </div>
      )}

      <div className="mt-2 lg:mt-0 lg:w-56 lg:shrink-0 lg:border-l lg:border-slate-200/80 lg:dark:border-slate-800 lg:pl-5 lg:flex lg:flex-col lg:justify-center lg:gap-3">
        {!loading && stats && (
          <dl className="max-lg:hidden flex flex-col gap-2.5">
            {stats.map((f) => (
              <div key={f.label} className="flex flex-col-reverse">
                <dt className="text-[11px] text-slate-500 dark:text-slate-400">{f.label}</dt>
                <dd className="text-lg font-bold leading-tight text-slate-900 dark:text-white tabular-nums">{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex flex-wrap items-center justify-end lg:justify-start gap-x-3 gap-y-1 text-[10px] text-slate-500 dark:text-slate-400">
          {legend}
        </div>
      </div>
      </div>
    </section>
  );
}

const Swatch = ({ level }: { level: Level }) => <span className={`inline-block w-2.5 h-2.5 rounded-[3px] ${LEVEL_CLASS[level]}`} />;

/* ------------------------------------------------------------------ */
/* One person: hours worked                                            */
/* ------------------------------------------------------------------ */

function personLevel(rec: AttendanceMasterRecord | undefined, weekOff: boolean): Level {
  if (!rec) return weekOff ? 'off' : 'none';
  if (rec.status === 'ABSENT' || rec.status === 'LOP' || rec.status === 'ON_LEAVE') return 'absent';
  const h = rec.totalWorkHours ?? 0;
  if (h >= 9) return 4;
  if (h >= 7) return 3;
  if (h >= 4) return 2;
  return 1;
}

function statusWord(rec: AttendanceMasterRecord | undefined, weekOff: boolean) {
  if (!rec) return weekOff ? 'Week off' : 'No record';
  if (rec.status === 'ON_LEAVE') return 'On leave';
  if (rec.status === 'LOP') return 'LOP';
  if (rec.status === 'ABSENT') return 'Absent';
  if (rec.status === 'HALF_DAY') return 'Half day';
  if (rec.status === 'WFH') return 'WFH';
  return rec.isLate ? 'Late' : 'Present';
}

export function PersonYearHeatmap({
  userId,
  scope,
  weekOffDay,
  selectedDate,
  onSelectDate,
  title = 'Last 4 months',
  className = 'mx-3 sm:mx-4 mb-3 sm:mb-4 rounded-lg border border-slate-200/80 dark:border-slate-800 p-3',
}: {
  userId: string;
  /** Same visibility flags as the rest of the page (mine / team). */
  scope: { mine?: boolean; team?: boolean };
  /** 0 = Sunday off, 1 = Monday off (Sales). */
  weekOffDay: number;
  selectedDate?: string | null;
  onSelectDate?: (date: string) => void;
  title?: ReactNode;
  className?: string;
}) {
  const { start, today } = useYearRange();
  const [records, setRecords] = useState<AttendanceMasterRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const scopeKey = JSON.stringify(scope);
  useEffect(() => {
    let alive = true;
    setRecords(null);
    setFailed(false);
    attendanceApi
      .getMaster({ startDate: start, endDate: today, userId, ...JSON.parse(scopeKey) })
      .then((rows) => alive && setRecords((rows || []).filter((r) => r.userId === userId)))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [userId, start, today, scopeKey]);

  const byDate = useMemo(() => {
    const m = new Map<string, AttendanceMasterRecord>();
    for (const r of records ?? []) m.set(r.attendanceDate.slice(0, 10), r);
    return m;
  }, [records]);

  const totals = useMemo(() => {
    let present = 0;
    let absent = 0;
    let hours = 0;
    for (const r of records ?? []) {
      if (r.status === 'ABSENT' || r.status === 'LOP' || r.status === 'ON_LEAVE') absent++;
      else {
        present++;
        hours += r.totalWorkHours ?? 0;
      }
    }
    return { present, absent, hours: Math.round(hours) };
  }, [records]);

  const cellFor = (iso: string): Cell => {
    const weekOff = dayOfWeek(iso) === weekOffDay;
    const rec = byDate.get(iso);
    const level = personLevel(rec, weekOff);
    const hours = rec && level !== 'absent' ? ` · ${rec.totalWorkHours}h` : '';
    return {
      level,
      label: `${longDate(iso)}: ${statusWord(rec, weekOff)}${hours}`,
      tip: (
        <>
          <strong>{statusWord(rec, weekOff)}</strong>
          {hours}
        </>
      ),
    };
  };

  return (
    <YearGrid
      title={title}
      className={className}
      loading={!records && !failed}
      failed={failed}
      cellFor={cellFor}
      selectedDate={selectedDate}
      onSelectDate={onSelectDate}
      stats={[
        { value: totals.present, label: 'days in' },
        { value: totals.absent, label: 'absent or on leave' },
        { value: `${totals.hours.toLocaleString('en-IN')}h`, label: 'logged' },
      ]}
      legend={
        <>
          <span className="inline-flex items-center gap-1">
            Fewer hours {[1, 2, 3, 4].map((l) => <Swatch key={l} level={l as Level} />)} More
          </span>
          <span className="inline-flex items-center gap-1">
            <Swatch level="absent" /> Absent / leave
          </span>
          <span className="inline-flex items-center gap-1">
            <Swatch level="off" /> Week off
          </span>
        </>
      }
    />
  );
}

/* ------------------------------------------------------------------ */
/* Everyone the viewer may see: share of staff who came in             */
/* ------------------------------------------------------------------ */

export function TeamYearHeatmap({
  scope,
  employeeIdPrefix,
  headcount,
  title = 'Attendance, last 4 months',
  onSelectDate,
  className,
}: {
  scope: { team?: boolean };
  /** Only count staff with this ID prefix (MNA on the live site). */
  employeeIdPrefix?: string;
  /** Today has no absent rows until the night run, so today's share is out of the headcount. */
  headcount: number;
  title?: ReactNode;
  onSelectDate?: (date: string) => void;
  className: string;
}) {
  const { start, today } = useYearRange();
  const [days, setDays] = useState<DailySummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const scopeKey = JSON.stringify(scope);
  useEffect(() => {
    let alive = true;
    setDays(null);
    setFailed(false);
    attendanceApi
      .getDailySummary({ startDate: start, endDate: today, employeeIdPrefix, ...JSON.parse(scopeKey) })
      .then((rows) => alive && setDays(rows || []))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [start, today, employeeIdPrefix, scopeKey]);

  const byDate = useMemo(() => new Map((days ?? []).map((d) => [d.date, d])), [days]);

  const share = (d: DailySummary) => {
    // Out of all staff (like the Attendance trend card): before the night run, and for
    // people with no row at all, there is no absent record to count.
    const out = Math.max(headcount, d.present + d.absent + d.onLeave);
    return out ? d.present / out : 0;
  };

  const stats = useMemo(() => {
    const worked = (days ?? []).filter((d) => d.present > 0);
    if (!worked.length) return null;
    const avg = Math.round((worked.reduce((n, d) => n + share(d), 0) / worked.length) * 100);
    const best = worked.reduce((a, b) => (share(b) > share(a) ? b : a));
    return { avg, best, hours: Math.round(worked.reduce((n, d) => n + d.hours, 0)) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days, headcount, today]);

  const cellFor = (iso: string): Cell => {
    const d = byDate.get(iso);
    if (!d || d.present === 0) {
      const word = d ? `Nobody in (${d.absent + d.onLeave} absent or on leave)` : 'No attendance';
      return { level: 'none', label: `${longDate(iso)}: ${word}`, tip: word };
    }
    const s = share(d);
    const level: Level = s >= 0.75 ? 4 : s >= 0.5 ? 3 : s >= 0.25 ? 2 : 1;
    const pct = Math.round(s * 100);
    return {
      level,
      label: `${longDate(iso)}: ${d.present} in (${pct}%), ${d.late} late, ${d.absent} absent, ${d.onLeave} on leave`,
      tip: (
        <>
          <strong>
            {d.present} in · {pct}%
          </strong>
          {d.late ? ` · ${d.late} late` : ''}
          {d.absent ? ` · ${d.absent} absent` : ''}
          {d.onLeave ? ` · ${d.onLeave} on leave` : ''}
        </>
      ),
    };
  };

  return (
    <YearGrid
      title={title}
      className={className}
      loading={!days && !failed}
      failed={failed}
      cellFor={cellFor}
      onSelectDate={onSelectDate}
      stats={
        stats && [
          { value: `${stats.avg}%`, label: 'in on an average day' },
          {
            value: new Date(`${stats.best.date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }),
            label: `best day (${Math.round(share(stats.best) * 100)}% in)`,
          },
          { value: `${stats.hours.toLocaleString('en-IN')}h`, label: 'logged' },
        ]
      }
      legend={
        <span className="inline-flex items-center gap-1">
          Fewer in {[1, 2, 3, 4].map((l) => <Swatch key={l} level={l as Level} />)} More in
        </span>
      }
    />
  );
}
