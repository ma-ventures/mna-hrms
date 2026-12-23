import { useEffect, useMemo, useState } from 'react';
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

  const [selectedUserId, setSelectedUserId] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(String(CURRENT_MONTH));
  const [selectedYear, setSelectedYear] = useState(String(CURRENT_YEAR));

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
    if (!selectedUserId && employees.length > 0) {
      const self = currentUserId ? employees.find((e) => e.id === currentUserId) : null;
      setSelectedUserId(self ? self.id : employees[0].id);
    }
  }, [employees, selectedUserId, canSelectEmployee, currentUserId]);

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
    <div className={embedded ? 'p-4 space-y-4' : 'animate-card-enter bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 p-5 shadow-xs space-y-4'}>
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white tracking-tight">
            Attendance Overview
          </h3>
          <p className="text-[11px] text-slate-500">
            Daily presence &amp; holiday calendar per employee
          </p>
        </div>

        {/* Phones: employee search full width, month and year side by side below it. */}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
          {loading && employees.length === 0 ? (
            <>
              <div className="col-span-2 h-9 sm:w-56 rounded-lg skeleton-shimmer" />
              <div className="col-span-2 h-9 sm:w-40 rounded-lg skeleton-shimmer" />
            </>
          ) : (
            <>
              {canSelectEmployee && (
                <SelectDropdown
                  searchable
                  searchPlaceholder="Search employee..."
                  value={selectedUserId}
                  onChange={(id) => {
                    setSelectedUserId(id);
                    // Picking a person opens their day today: back to this month, with
                    // today selected, so the table below shows that person's today.
                    const today = istToday();
                    setSelectedYear(today.slice(0, 4));
                    setSelectedMonth(String(Number(today.slice(5, 7)) - 1));
                    onSelectDate?.(today, id);
                  }}
                  className="col-span-2 sm:w-56"
                  options={employees.map((e) => ({
                    value: e.id,
                    label: e.name,
                    badge: e.code,
                  }))}
                />
              )}
              <SelectDropdown
                value={selectedMonth}
                onChange={(m) => {
                  setSelectedMonth(m);
                  clearSelectedDate();
                }}
                className="sm:w-36"
                options={MONTH_OPTIONS}
              />
              <SelectDropdown
                value={selectedYear}
                onChange={(y) => {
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

      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-slate-100 dark:border-slate-800 py-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-4 font-semibold text-slate-600 dark:text-slate-300">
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

        <div className="flex flex-wrap items-center gap-3 text-[10px] font-medium text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-500" /> Present
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-sky-500" /> Week Off / Holiday
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-amber-500" /> Late / Half Day
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-rose-500" /> Absent / LOP
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-slate-200 dark:bg-slate-700" /> No Data
          </span>
        </div>
      </div>

      <div>
        <div className="grid grid-cols-7 gap-1.5 text-[10px] font-semibold text-slate-400 mb-1.5 text-center">
          <span>Sun</span>
          <span>Mon</span>
          <span>Tue</span>
          <span>Wed</span>
          <span>Thu</span>
          <span>Fri</span>
          <span>Sat</span>
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: days[0].getUTCDay() }).map((_, i) => (
            <div key={`pad-${i}`} />
          ))}
          {loading && employees.length === 0
            ? days.map((d) => (
                <div
                  key={d.toISOString()}
                  className="h-8 rounded-md skeleton-shimmer"
                />
              ))
            : days.map((d) => {
                const iso = d.toISOString().slice(0, 10);
                const rec = byDate.get(iso);
                const cell = getDayCell(d, rec, weekOffDay);
                const isSelected = selectedDate === iso;
                return (
                  <button
                    key={iso}
                    type="button"
                    onClick={() => onSelectDate?.(isSelected ? null : iso, selectedUserId)}
                    title={`${iso} · ${cell.label} (click to filter table)`}
                    className={`h-8 rounded-md border flex items-center justify-between px-2.5 text-[11px] font-semibold transition-all cursor-pointer ${cell.cls} ${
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
