import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { History, Search, UserRound } from 'lucide-react';
import { SelectDropdown } from '../../../components/ui/SelectDropdown';
import type { AttendanceMasterRecord } from '../types';
import { istToday } from './DailyPresenceBoard';

interface AttendanceHeatmapProps {
  records: AttendanceMasterRecord[];
  loading?: boolean;
  canSelectEmployee?: boolean;
  currentUserId?: string;
  selectedDate?: string | null;
  onSelectDate?: (isoDate: string | null, userId: string) => void;
  /** Called with the shown month's first and last day (yyyy-MM-dd) so the parent can load it. */
  onMonthChange?: (range: { startDate: string; endDate: string }) => void;
  /** Inside another panel: no card border or shadow of its own. */
  embedded?: boolean;
  /** Open already showing this person (e.g. clicked from the Day tab); the month follows selectedDate. */
  initialUserId?: string | null;
}

/** Calendar's recently picked employees (user ids, newest first). Cleared on logout. */
export const CAL_RECENT_KEY = 'mna_cal_recent';
const RECENT_MAX = 6;
function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(CAL_RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function pushRecent(id: string): string[] {
  const next = [id, ...readRecent().filter((x) => x !== id)].slice(0, RECENT_MAX);
  try {
    localStorage.setItem(CAL_RECENT_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: recents are a nice-to-have */
  }
  return next;
}

/** First and last day of a month (0-based month index) as yyyy-MM-dd. */
export function monthRange(year: number, monthIndex: number) {
  const last = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const mm = String(monthIndex + 1).padStart(2, '0');
  return { startDate: `${year}-${mm}-01`, endDate: `${year}-${mm}-${String(last).padStart(2, '0')}` };
}

const CURRENT_YEAR = new Date().getFullYear();
const CURRENT_MONTH = new Date().getMonth();

const MONTH_OPTIONS = Array.from({ length: 12 }, (_, monthIdx) => ({
  value: String(monthIdx),
  label: new Date(CURRENT_YEAR, monthIdx, 1).toLocaleString('en-US', { month: 'long' }),
}));

const YEAR_OPTIONS = [CURRENT_YEAR - 1, CURRENT_YEAR, CURRENT_YEAR + 1].map((y) => ({
  value: String(y),
  label: String(y),
}));

function buildMonthDays(year: number, monthIndex: number) {
  const days: Date[] = [];
  const d = new Date(Date.UTC(year, monthIndex, 1));
  while (d.getUTCMonth() === monthIndex) {
    days.push(new Date(d));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return days;
}

function getDayCell(date: Date, rec: AttendanceMasterRecord | undefined, weekOffDay: number) {
  if (date.getUTCDay() === weekOffDay) {
    return {
      cls: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/60',
      dot: 'bg-sky-500',
      label: weekOffDay === 1 ? 'Monday (Week Off)' : 'Sunday (Week Off)',
      kind: 'holiday' as const,
    };
  }
  if (!rec) {
    return {
      cls: 'bg-slate-50/70 text-slate-400 border-slate-200/60 dark:bg-slate-800/40 dark:text-slate-500 dark:border-slate-800',
      dot: 'bg-slate-300',
      label: 'No record',
      kind: 'none' as const,
    };
  }
  if (rec.status === 'ABSENT' || rec.status === 'LOP' || rec.status === 'ON_LEAVE') {
    return {
      cls: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60',
      dot: 'bg-rose-500',
      label: `${rec.status} · 0h`,
      kind: 'absent' as const,
    };
  }
  if (rec.status === 'HALF_DAY' || rec.isLate) {
    return {
      cls: 'bg-amber-50 text-amber-800 border-amber-200/80 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
      dot: 'bg-amber-500',
      label: `${rec.isLate ? 'Late' : 'Half Day'} · ${rec.totalWorkHours}h`,
      kind: 'late' as const,
    };
  }
  return {
    cls: 'bg-emerald-50 text-emerald-800 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
    dot: 'bg-emerald-500',
    label: `${rec.status === 'WFH' ? 'WFH' : 'Present'} · ${rec.totalWorkHours}h`,
    kind: 'present' as const,
  };
}

export function AttendanceHeatmap({
  records,
  loading = false,
  canSelectEmployee = true,
  currentUserId,
  selectedDate = null,
  onSelectDate,
  onMonthChange,
  embedded = false,
  initialUserId = null,
}: AttendanceHeatmapProps) {
  const employees = useMemo(() => {
    const map = new Map<
      string,
      { id: string; name: string; code: string; isSales: boolean }
    >();
    for (const r of records) {
      if (!map.has(r.userId)) {
        map.set(r.userId, {
          id: r.userId,
          name: r.user.name,
          code: r.user.employeeId,
          isSales: `${r.user.employee?.department?.name ?? ''} ${r.user.team?.name ?? ''}`
            .toLowerCase()
            .includes('sales'),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.code.localeCompare(b.code));
  }, [records]);

  const [selectedUserId, setSelectedUserId] = useState(() => {
    if (!initialUserId) return '';
    pushRecent(initialUserId);
    return initialUserId;
  });
  // Opened on a day (from the Day tab): start on that day's month.
  const [selectedMonth, setSelectedMonth] = useState(() =>
    initialUserId && selectedDate ? String(Number(selectedDate.slice(5, 7)) - 1) : String(CURRENT_MONTH),
  );
  const [selectedYear, setSelectedYear] = useState(() =>
    initialUserId && selectedDate ? selectedDate.slice(0, 4) : String(CURRENT_YEAR),
  );

  // A picked date belongs to one month; picking another month or year drops it, so the
  // table below never shows a day the calendar no longer shows.
  const clearSelectedDate = () => {
    if (selectedDate) onSelectDate?.(null, selectedUserId);
  };

  useEffect(() => {
    onMonthChange?.(monthRange(Number(selectedYear), Number(selectedMonth)));
  }, [selectedYear, selectedMonth, onMonthChange]);

  useEffect(() => {
    if (!canSelectEmployee && currentUserId) {
      setSelectedUserId(currentUserId);
      return;
    }
    // People who can pick someone start on everyone (no one picked).
  }, [canSelectEmployee, currentUserId]);

  // Open on today once someone is shown (yourself, or the person picked), so the panel below has a day.
  useEffect(() => {
    if (!selectedDate && selectedUserId) onSelectDate?.(istToday(), selectedUserId);
    // Only when the person is first set; later the user picks days themselves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUserId]);

  /** Nobody picked yet: an empty month with a big employee search over it. */
  const picking = canSelectEmployee && !selectedUserId;

  // Picking someone: the big search bar glides up into the dropdown's place (a view transition
  // between the two, both named cal-emp-search), and their month and today fill in.
  const [recentIds, setRecentIds] = useState<string[]>(readRecent);
  const pickEmployee = (id: string) => {
    setRecentIds(pushRecent(id));
    const apply = () =>
      flushSync(() => {
        setSelectedUserId(id);
        const today = istToday();
        setSelectedYear(today.slice(0, 4));
        setSelectedMonth(String(Number(today.slice(5, 7)) - 1));
        onSelectDate?.(today, id);
      });
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      doc.startViewTransition(apply);
    } else apply();
  };

  const byDate = useMemo(() => {
    const map = new Map<string, AttendanceMasterRecord>();
    for (const r of records) {
      if (r.userId === selectedUserId) {
        map.set(r.attendanceDate.slice(0, 10), r);
      }
    }
    return map;
  }, [records, selectedUserId]);

  const days = useMemo(
    () => buildMonthDays(Number(selectedYear), Number(selectedMonth)),
    [selectedYear, selectedMonth],
  );

  const selectedEmp = employees.find((e) => e.id === selectedUserId);
  const weekOffDay = selectedEmp?.isSales ? 1 : 0;

  const summary = useMemo(() => {
    let present = 0;
    let late = 0;
    let absent = 0;
    let hours = 0;
    for (const d of days) {
      if (d.getUTCDay() === weekOffDay) continue;
      const rec = byDate.get(d.toISOString().slice(0, 10));
      if (!rec) continue;
      hours += rec.totalWorkHours;
      if (rec.status === 'ABSENT' || rec.status === 'LOP' || rec.status === 'ON_LEAVE') {
        absent++;
      } else if (rec.status === 'HALF_DAY' || rec.isLate) {
        late++;
      } else {
        present++;
      }
    }
    return { present, late, absent, hours: Math.round(hours * 10) / 10 };
  }, [days, byDate, weekOffDay]);

  if (!loading && employees.length === 0)
    return embedded ? <p className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">No attendance this month yet.</p> : null;

  return (
    <div className={embedded ? 'p-3 sm:p-4 space-y-3 sm:space-y-4 xl:min-h-full xl:flex xl:flex-col' : 'animate-card-enter bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4'}>
      <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center lg:justify-between gap-3">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
            Attendance Overview
          </h3>
        </div>

        {/* Phones: employee search full width, month and year side by side below it. */}
        <div data-tour="cal-pick" className="grid grid-cols-2 gap-2 max-sm:[&_button[aria-haspopup]]:py-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
          {loading && employees.length === 0 ? (
            <>
              <div className="col-span-2 h-9 sm:w-56 rounded-lg skeleton-shimmer" />
              <div className="col-span-2 h-9 sm:w-40 rounded-lg skeleton-shimmer" />
            </>
          ) : (
            <>
              {canSelectEmployee && !picking && (
                <div
                  className="col-span-2 sm:w-80"
                  style={{ viewTransitionName: 'cal-emp-search' }}
                  title="Search for another person by name or employee ID"
                >
                  <SelectDropdown
                    searchable
                    searchPlaceholder="Search another person…"
                    ariaLabel="Employee: search for another person"
                    icon={<Search className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />}
                    hint="Change"
                    value={selectedUserId}
                    onChange={(id) => id && pickEmployee(id)}
                    className="w-full"
                    options={employees.map((e) => ({
                      value: e.id,
                      label: e.name,
                      badge: e.code,
                    }))}
                  />
                </div>
              )}
              <SelectDropdown
                value={selectedMonth}
                onChange={(m) => {
                  const now = new Date();
                  if (Number(selectedYear) === now.getFullYear() && Number(m) > now.getMonth()) {
                    setSelectedYear(String(now.getFullYear() - 1));
                  }
                  setSelectedMonth(m);
                  clearSelectedDate();
                }}
                className="sm:w-36"
                options={MONTH_OPTIONS}
              />
              <SelectDropdown
                value={selectedYear}
                onChange={(y) => {
                  const now = new Date();
                  if (Number(y) < now.getFullYear() && Number(selectedYear) === now.getFullYear()) {
                    setSelectedMonth('11');
                  } else if (Number(y) === now.getFullYear() && Number(selectedMonth) > now.getMonth()) {
                    setSelectedMonth(String(now.getMonth()));
                  }
                  setSelectedYear(y);
                  clearSelectedDate();
                }}
                className="sm:w-24"
                options={YEAR_OPTIONS}
              />
            </>
          )}
        </div>
      </div>

      {picking ? null : (
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-100 dark:border-slate-800 py-2.5 text-[11px]">
        <div data-tour="cal-totals" className="flex flex-wrap items-center gap-4 font-semibold text-slate-600 dark:text-slate-300">
          <span>
            Present:{' '}
            {loading && employees.length === 0 ? (
              <span className="inline-block h-3.5 w-8 align-middle rounded skeleton-shimmer" />
            ) : (
              <strong className="text-emerald-600">{summary.present}d</strong>
            )}
          </span>
          <span>
            Late / Half:{' '}
            {loading && employees.length === 0 ? (
              <span className="inline-block h-3.5 w-8 align-middle rounded skeleton-shimmer" />
            ) : (
              <strong className="text-amber-600">{summary.late}d</strong>
            )}
          </span>
          <span>
            Absent / LOP:{' '}
            {loading && employees.length === 0 ? (
              <span className="inline-block h-3.5 w-8 align-middle rounded skeleton-shimmer" />
            ) : (
              <strong className="text-rose-600">{summary.absent}d</strong>
            )}
          </span>
          <span>
            Total Logged:{' '}
            {loading && employees.length === 0 ? (
              <span className="inline-block h-3.5 w-10 align-middle rounded skeleton-shimmer" />
            ) : (
              <strong className="text-slate-900 dark:text-white">{summary.hours}h</strong>
            )}
          </span>
        </div>

        <div data-tour="cal-legend" className="flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:flex-nowrap max-sm:justify-between max-sm:gap-x-1.5 text-[10px] max-sm:text-[9.5px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
          {/* Phones: one line, with shorter names (the full ones are in each day's tooltip). */}
          {[
            { dot: 'bg-emerald-500', full: 'Present', short: 'Present' },
            { dot: 'bg-sky-500', full: 'Week Off / Holiday', short: 'Off / Holiday' },
            { dot: 'bg-amber-500', full: 'Late / Half Day', short: 'Late / Half' },
            { dot: 'bg-rose-500', full: 'Absent / LOP', short: 'Absent' },
            { dot: 'bg-slate-200 dark:bg-slate-700', full: 'No Data', short: 'No data' },
          ].map((l) => (
            <span key={l.full} className="inline-flex items-center gap-1 sm:gap-1.5" title={l.full}>
              <span className={`h-1.5 w-1.5 sm:h-2 sm:w-2 rounded-full shrink-0 ${l.dot}`} />
              <span className="sm:hidden">{l.short}</span>
              <span className="max-sm:hidden">{l.full}</span>
            </span>
          ))}
        </div>
      </div>
      )}

      {/* From xl up the weeks share the height that is left. */}
      {/* Tall enough while picking that the search results never get cut off by the card. */}
      <div className={`relative xl:flex-1 xl:flex xl:flex-col ${picking ? 'min-h-[25rem]' : ''}`}>
        {picking && !(loading && employees.length === 0) && (
          <EmployeeSearchHero employees={employees} recentIds={recentIds} onPick={pickEmployee} />
        )}
        <div className="grid grid-cols-7 gap-1.5 text-[10px] font-semibold text-slate-400 mb-1.5 text-center">
          <span>Sun</span>
          <span>Mon</span>
          <span>Tue</span>
          <span>Wed</span>
          <span>Thu</span>
          <span>Fri</span>
          <span>Sat</span>
        </div>
        <div data-tour="cal-grid" className="grid grid-cols-7 gap-1.5 xl:flex-1 xl:auto-rows-[minmax(2rem,1fr)]">
          {Array.from({ length: days[0].getUTCDay() }).map((_, i) => (
            <div key={`pad-${i}`} />
          ))}
          {loading && employees.length === 0
            ? days.map((d) => (
                <div
                  key={d.toISOString()}
                  className="h-8 xl:h-full rounded-md skeleton-shimmer"
                />
              ))
            : days.map((d) => {
                const iso = d.toISOString().slice(0, 10);
                const rec = byDate.get(iso);
                const cell = getDayCell(d, rec, weekOffDay);
                const isSelected = selectedDate === iso;
                if (picking) {
                  return (
                    <div
                      key={iso}
                      aria-hidden
                      className="h-8 xl:h-full rounded-md border border-slate-100 bg-slate-50/60 text-slate-300 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-600 flex items-center px-2.5 text-[11px] font-semibold"
                    >
                      {d.getUTCDate()}
                    </div>
                  );
                }
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => onSelectDate?.(iso, selectedUserId)}
                    aria-pressed={isSelected}
                    title={`${iso} · ${cell.label}`}
                    className={`h-8 xl:h-full rounded-md border flex items-center justify-between px-2.5 text-[11px] font-semibold transition-all cursor-pointer ${cell.cls} ${
                      isSelected ? 'ring-2 ring-[#072b53] dark:ring-amber-400 scale-[1.03]' : ''
                    }`}
                  >
                    <span>{d.getUTCDate()}</span>
                    <span className={`h-1.5 w-1.5 rounded-full ${cell.dot}`} />
                  </button>
                );
              })}
        </div>
      </div>
    </div>
  );
}

/** The empty calendar's big "pick an employee" search: type a name or ID, then click or Enter. */
function EmployeeSearchHero({
  employees,
  recentIds,
  onPick,
}: {
  employees: { id: string; name: string; code: string }[];
  /** Recently picked user ids, newest first (only those still in the list are shown). */
  recentIds: string[];
  onPick: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Ready to type on a computer; on phones wait for a tap so the keyboard doesn't jump up.
    if (window.matchMedia('(pointer: fine)').matches) input.current?.focus({ preventScroll: true });
  }, []);

  const q = query.trim().toLowerCase();
  const byId = new Map(employees.map((e) => [e.id, e]));
  const recent = recentIds.map((id) => byId.get(id)).filter((e): e is (typeof employees)[number] => !!e);
  const recentSet = new Set(recent.map((e) => e.id));
  // Empty box: recent picks first, then everyone else.
  const matches = (
    q
      ? employees.filter((e) => e.name.toLowerCase().includes(q) || e.code.toLowerCase().includes(q))
      : [...recent, ...employees.filter((e) => !recentSet.has(e.id))]
  ).slice(0, 50);
  const recentShown = q ? 0 : recent.length;
  useEffect(() => setActive(0), [q]);

  return (
    <div className="absolute inset-0 z-10 flex items-start justify-center pt-10 sm:pt-14 px-4 bg-white/55 dark:bg-[#0f172a]/55 backdrop-blur-[1.5px]">
      <div data-tour="cal-search" className="w-full max-w-md text-center">
        <p className="mb-3 text-sm font-bold text-slate-800 dark:text-slate-100">Pick an employee to see their month</p>
        <div className="relative" style={{ viewTransitionName: 'cal-emp-search' }}>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-400" aria-hidden />
          <input
            ref={input}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setOpen(true);
                setActive((a) => Math.min(a + 1, matches.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(a - 1, 0));
              } else if (e.key === 'Enter' && matches[active]) {
                e.preventDefault();
                onPick(matches[active].id);
              } else if (e.key === 'Escape') {
                setQuery('');
                setOpen(false);
              }
            }}
            role="combobox"
            aria-expanded={open}
            aria-controls="cal-emp-results"
            aria-activedescendant={open && matches[active] ? `cal-emp-${matches[active].id}` : undefined}
            aria-label="Search employee by name or ID"
            placeholder="Search by name or employee ID…"
            className="h-12 w-full rounded-xl border border-slate-200 bg-white pl-12 pr-4 text-sm font-medium text-slate-900 shadow-lg shadow-slate-200/60 outline-none transition focus:border-[#072b53] focus:ring-4 focus:ring-[#072b53]/10 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:shadow-black/30 dark:focus:border-amber-400 dark:focus:ring-amber-400/15"
          />
          {open && (
            <ul
              id="cal-emp-results"
              role="listbox"
              className="absolute left-0 right-0 top-full mt-2 max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 text-left shadow-xl dark:border-slate-700 dark:bg-slate-900 animate-card-enter"
            >
              {matches.length === 0 ? (
                <li className="px-3 py-3 text-xs text-slate-500 dark:text-slate-400">No one matches “{query.trim()}”.</li>
              ) : (
                matches.map((e, i) => (
                  <Fragment key={e.id}>
                  {recentShown > 0 && (i === 0 || i === recentShown) && (
                    <li role="presentation" className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {i === 0 ? 'Recent' : 'All employees'}
                    </li>
                  )}
                  <li
                    id={`cal-emp-${e.id}`}
                    role="option"
                    aria-selected={i === active}
                    // mousedown, not click: the input's blur would close the list first.
                    onMouseDown={(ev) => {
                      ev.preventDefault();
                      onPick(e.id);
                    }}
                    onMouseEnter={() => setActive(i)}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm ${
                      i === active ? 'bg-slate-100 dark:bg-slate-800' : ''
                    }`}
                  >
                    {i < recentShown ? (
                      <History className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                    ) : (
                      <UserRound className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1 truncate font-semibold text-slate-800 dark:text-slate-100">{e.name}</span>
                    <span className="shrink-0 font-mono text-[11px] text-slate-500 dark:text-slate-400">{e.code}</span>
                  </li>
                  </Fragment>
                ))
              )}
            </ul>
          )}
        </div>
        {!open && recent.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 animate-card-enter-soft">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              <History className="h-3.5 w-3.5" aria-hidden /> Recent
            </span>
            {recent.map((e) => (
              <button
                key={e.id}
                type="button"
                onClick={() => onPick(e.id)}
                className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-xs transition hover:border-[#072b53]/40 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                {e.name}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
