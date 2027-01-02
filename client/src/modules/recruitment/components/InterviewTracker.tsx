import type { CSSProperties } from 'react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useRefresh } from '../../../components/ui/useRefresh';
import { createPortal } from 'react-dom';
import {
  CalendarClock,
  Calendar as CalendarIcon,
  Grid3x3,
  Clock,
  List as ListIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Plus,
  RefreshCw,
  Search,
  X,
  Ban,
  Check,
  CheckCircle2,
  UserX,
  Users,
  Copy,
  UserCheck,
  Info,
} from 'lucide-react';
import { SelectDropdown } from '../../../components/ui/SelectDropdown';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { notifyError, notifyInfo, notifySuccess } from '../../../services/toast';
import { recruitmentApi } from '../recruitment.api';
import { SUNDAY_MESSAGE, SlotPicker, isSunday, isUsableTime } from './SlotPicker';
import type {
  Candidate,
  CandidateStatus,
  Interview,
  InterviewRoundType,
  InterviewStatus,
  RecruitmentDepartment,
  ScheduleInterviewPayload,
} from '../types';
import { LimitedTextarea } from '../../../components/ui/LimitedTextarea';

type CalView = 'month' | 'week' | 'day' | 'list';

const STATUS_META: Record<
  InterviewStatus,
  { label: string; chip: string; bar: string; dot: string; fg: string }
> = {
  SCHEDULED: { label: 'Scheduled', chip: 'bg-sky-100 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300', bar: 'border border-l-[3px] border-sky-200 border-l-sky-500 bg-sky-50 dark:border-sky-800 dark:border-l-sky-400 dark:bg-sky-500/15', dot: 'bg-sky-500', fg: 'text-sky-800 dark:text-sky-200' },
  ARRIVED: { label: 'Arrived', chip: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300', bar: 'border border-l-[3px] border-emerald-200 border-l-emerald-500 bg-emerald-50 dark:border-emerald-800 dark:border-l-emerald-400 dark:bg-emerald-500/15', dot: 'bg-emerald-500', fg: 'text-emerald-800 dark:text-emerald-200' },
  NO_SHOW: { label: 'No show', chip: 'bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300', bar: 'border border-l-[3px] border-orange-200 border-l-orange-400 bg-orange-50 dark:border-orange-800 dark:border-l-orange-400 dark:bg-orange-500/15', dot: 'bg-orange-500', fg: 'text-orange-800 dark:text-orange-200' },
  DONE: { label: 'Interview taken', chip: 'bg-violet-100 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300', bar: 'border border-l-[3px] border-violet-200 border-l-violet-500 bg-violet-50 dark:border-violet-800 dark:border-l-violet-400 dark:bg-violet-500/15', dot: 'bg-violet-500', fg: 'text-violet-800 dark:text-violet-200' },
  CANCELLED: { label: 'Cancelled', chip: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400', bar: 'border border-l-[3px] border-slate-200 border-l-slate-300 bg-slate-50 dark:border-slate-700 dark:border-l-slate-600 dark:bg-slate-800/50', dot: 'bg-slate-300 dark:bg-slate-600', fg: 'text-slate-400 dark:text-slate-500' },
};
type ChipMeta = { label: string; chip: string; bar: string; dot: string; fg: string };
/** Final outcomes override the interview's own status once the candidate has been decided. */
const OUTCOME_META: Record<'REJECTED' | 'SELECTED', ChipMeta> = {
  REJECTED: { label: 'Rejected', chip: 'bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300', bar: 'border border-l-[3px] border-rose-200 border-l-rose-500 bg-rose-100/70 dark:border-rose-800 dark:border-l-rose-400 dark:bg-rose-500/15', dot: 'bg-rose-600', fg: 'text-rose-500/90 dark:text-rose-300/80' },
  SELECTED: { label: 'Selected', chip: 'bg-[#072b53]/10 text-[#072b53] dark:bg-amber-400/15 dark:text-amber-300', bar: 'border border-l-[3px] border-[#072b53]/20 border-l-[#072b53] bg-[#072b53]/10 dark:border-amber-400/30 dark:border-l-amber-400 dark:bg-amber-400/15', dot: 'bg-[#072b53] dark:bg-amber-400', fg: 'text-[#072b53] dark:text-amber-200' },
};
/**
 * Colour for an interview on the calendar, by what actually happened:
 * scheduled (sky), here now (green), interview taken (violet), selected (navy),
 * rejected (solid red), no-show (orange), cancelled (grey, struck through).
 */
function displayKey(i: { status: InterviewStatus; candidate?: { status?: CandidateStatus } | null }): DisplayKey {
  const c = i.candidate?.status;
  if (i.status === 'ARRIVED' || i.status === 'DONE') {
    if (c === 'REJECTED_HR' || c === 'REJECTED_MR') return 'REJECTED';
    if (c === 'SELECTED') return 'SELECTED';
  }
  return i.status;
}
function metaFor(key: DisplayKey): ChipMeta {
  return key === 'SELECTED' || key === 'REJECTED' ? OUTCOME_META[key] : STATUS_META[key];
}
function displayMeta(i: { status: InterviewStatus; candidate?: { status?: CandidateStatus } | null }): ChipMeta {
  return metaFor(displayKey(i));
}
/** What a chip's colour stands for: the interview status, or the decision once there is one. */
type DisplayKey = InterviewStatus | 'SELECTED' | 'REJECTED';
const ALL_STATUSES: DisplayKey[] = ['SCHEDULED', 'ARRIVED', 'DONE', 'SELECTED', 'REJECTED', 'NO_SHOW', 'CANCELLED'];

const MODE_OPTIONS = [
  { value: 'WALK_IN', label: 'Walk-in' },
  { value: 'ONLINE_PORTAL', label: 'Online portal' },
  { value: 'PHONE', label: 'Phone call' },
  { value: 'OTHER', label: 'Other' },
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Only interviews that haven't happened yet can be moved. Once someone has
 * arrived, the interview is done, or it was cancelled, the slot is history.
 * A no-show can be moved to rebook them (the server sets it back to Scheduled).
 */
/** The Team Lead HR allotted to take this candidate's interview, if any. */
function allottedTl(i: Pick<Interview, 'candidate'>) {
  return i.candidate?.teamLeader?.name || i.candidate?.teamLeaderName?.trim() || null;
}

/** Has this interview's round got a recorded result (i.e. it was actually held)? */
function roundHeld(i: Pick<Interview, 'round' | 'candidate'>) {
  return Boolean(i.round === 'MR_ROUND' ? i.candidate?.mrEvaluatedAt : i.candidate?.hrEvaluatedAt);
}

/**
 * Upcoming and no-show interviews can move. So can an arrived candidate whose
 * round was never held (e.g. the interviewer was busy): they come back later.
 */
function canReschedule(i: Pick<Interview, 'status' | 'round' | 'candidate'>) {
  if (i.status === 'SCHEDULED' || i.status === 'NO_SHOW') return true;
  const decided = ['SELECTED', 'REJECTED_HR', 'REJECTED_MR'].includes(i.candidate?.status ?? '');
  return i.status === 'ARRIVED' && !roundHeld(i) && !decided;
}

// Office hours: interviews start between 9:00 am and 7:00 pm.
const OFFICE_HOURS_ERROR = 'Pick a time between 9:00 am and 7:00 pm.';
function inOfficeHours(h: number, m: number) {
  const mins = h * 60 + m;
  return mins >= 9 * 60 && mins < 19 * 60;
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function timeLabel(d: Date) {
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
}

export function InterviewTracker({ canManage }: { canManage: boolean }) {
  const [view, setView] = useState<CalView>('month');
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [interviews, setInterviews] = useState<Interview[]>([]);
  const [loading, setLoading] = useState(false);
  const { refreshing, refresh } = useRefresh(() => load());
  // Only show the loading animation if a fetch takes a moment, so quick
  // background refreshes don't make the calendar flicker.
  const [showLoader, setShowLoader] = useState(false);
  useEffect(() => {
    if (!loading) {
      setShowLoader(false);
      return;
    }
    const t = window.setTimeout(() => setShowLoader(true), 180);
    return () => window.clearTimeout(t);
  }, [loading]);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleDefault, setScheduleDefault] = useState<{ day: string; hour?: number } | null>(null);
  const [detail, setDetail] = useState<Interview | null>(null);
  const [dayAgenda, setDayAgenda] = useState<Date | null>(null);
  const [dragged, setDragged] = useState<Interview | null>(null);

  // Promise-based confirm dialog (replaces the native window.confirm).
  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null);
  const confirmResolve = useRef<((ok: boolean) => void) | undefined>(undefined);
  // Time picked in the confirm dialog ('' = keep the current time).
  const confirmTime = useRef('');
  const confirm = useCallback((opts: ConfirmOptions) => {
    setConfirmState(opts);
    return new Promise<boolean>((resolve) => {
      confirmResolve.current = resolve;
    });
  }, []);
  const settleConfirm = (ok: boolean, time = '') => {
    confirmTime.current = time;
    confirmResolve.current?.(ok);
    confirmResolve.current = undefined;
    setConfirmState(null);
  };

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<DisplayKey[]>([]);
  const [deptFilter, setDeptFilter] = useState<'ALL' | RecruitmentDepartment>('ALL');

  // Fetch window: generous around the current view so cells have data.
  const range = useMemo(() => {
    let from: Date;
    let to: Date;
    if (view === 'day') {
      from = startOfDay(currentDate);
      to = addDays(from, 1);
    } else if (view === 'week') {
      from = startOfDay(addDays(currentDate, -currentDate.getDay()));
      to = addDays(from, 7);
    } else if (view === 'month') {
      const first = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
      from = addDays(first, -7 - first.getDay());
      to = addDays(from, 49);
    } else {
      from = addDays(startOfDay(currentDate), -30);
      to = addDays(startOfDay(currentDate), 90);
    }
    return { from: from.toISOString(), to: to.toISOString() };
  }, [view, currentDate]);

  // The calendar is drawn only once the dates on screen have their data, so the
  // day boxes and their interviews appear together; until then a skeleton shows.
  const rangeKey = `${range.from}|${range.to}`;
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const ready = loadedKey === rangeKey;
  // Keep the skeleton over the freshly drawn calendar briefly while it fades out.
  const [fadingSkeleton, setFadingSkeleton] = useState(false);
  const wasReady = useRef(ready);
  useEffect(() => {
    if (ready && !wasReady.current) {
      setFadingSkeleton(true);
      const t = window.setTimeout(() => setFadingSkeleton(false), 320);
      wasReady.current = ready;
      return () => window.clearTimeout(t);
    }
    wasReady.current = ready;
  }, [ready]);

  const load = useCallback(async () => {
    const key = `${range.from}|${range.to}`;
    setLoading(true);
    try {
      const data = await recruitmentApi.getInterviews({ from: range.from, to: range.to });
      setInterviews(data);
    } catch (err: any) {
      notifyError(err?.message || 'Failed to load interviews.');
      setInterviews([]);
    } finally {
      setLoadedKey(key);
      setLoading(false);
    }
  }, [range.from, range.to]);

  useEffect(() => {
    void load();
  }, [load]);

  // Auto-refresh when a candidate/interview is created elsewhere (e.g. a walk-in
  // registration that adds a same-day slot), on tab focus, and on return to view.
  useEffect(() => {
    const refresh = () => void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('hrms:new-notification', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('hrms:new-notification', refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load]);

  const events = useMemo(
    () =>
      interviews
        .filter((i) => {
          if (statusFilter.length && !statusFilter.includes(displayKey(i))) return false;
          if (deptFilter !== 'ALL' && i.candidate?.department !== deptFilter) return false;
          if (search) {
            const q = search.toLowerCase();
            const hay = `${i.candidate?.fullName ?? ''} ${i.candidate?.candidateCode ?? ''} ${i.candidate?.appliedRole ?? ''} ${i.candidate?.phone ?? ''} ${i.notes ?? ''}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .map((i) => ({ ...i, start: new Date(i.scheduledAt) })),
    [interviews, statusFilter, deptFilter, search],
  );

  const navigate = (dir: 'prev' | 'next') => {
    setCurrentDate((prev) => {
      const d = new Date(prev);
      if (view === 'month') d.setMonth(prev.getMonth() + (dir === 'next' ? 1 : -1));
      else if (view === 'week') d.setDate(prev.getDate() + (dir === 'next' ? 7 : -7));
      else d.setDate(prev.getDate() + (dir === 'next' ? 1 : -1));
      return d;
    });
  };

  async function act(fn: () => Promise<unknown>, okMsg: string) {
    try {
      await fn();
      notifySuccess(okMsg);
      setDetail(null);
      await load();
      // Interview actions change candidate stages (arrived -> HR/MR round), so
      // tell the Candidates pipeline and dashboard to refresh immediately.
      window.dispatchEvent(new Event('hrms:new-notification'));
    } catch (err: any) {
      notifyError(err?.message || 'Action failed.');
    }
  }

  // Drag to reschedule. Month drop keeps the original time-of-day; week/day drop sets the hour.
  const handleDrop = useCallback(
    async (day: Date, hour?: number) => {
      if (!dragged || !canManage) return;
      // Interviews that already happened or were cancelled stay where they are.
      if (!canReschedule(dragged)) {
        setDragged(null);
        return;
      }
      const orig = new Date(dragged.scheduledAt);
      const moved = dragged;
      setDragged(null);
      if (isSunday(day)) {
        notifyInfo(SUNDAY_MESSAGE);
        return;
      }
      // Confirm before moving, with an optional new time. Left empty, only the
      // day changes and the original time stays. Dropping on an hour row (week /
      // day view) pre-fills that hour. Round and pipeline stage never change.
      const who = moved.candidate?.fullName ?? 'this interview';
      const dayLabel = day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
      const ok = await confirm({
        title: 'Reschedule interview?',
        message: `Move ${who} to ${dayLabel}. Their round and pipeline stage stay the same.`,
        confirmLabel: 'Reschedule',
        tone: 'primary',
        timeField: {
          day,
          // Week/day drop → the hour row it landed on; month drop → keep the
          // current time. Either is cleared by the picker if that slot is taken.
          initial:
            hour !== undefined
              ? `${String(hour).padStart(2, '0')}:00`
              : inOfficeHours(orig.getHours(), orig.getMinutes())
                ? `${String(orig.getHours()).padStart(2, '0')}:${String(orig.getMinutes()).padStart(2, '0')}`
                : '',
          currentLabel: timeLabel(orig),
          excludeCandidateId: moved.candidateId,
        },
      });
      if (!ok) return;
      const next = new Date(day);
      const picked = confirmTime.current;
      if (!isUsableTime(picked)) {
        notifyError(OFFICE_HOURS_ERROR);
        return;
      }
      const [h, m] = picked.split(':').map(Number);
      next.setHours(h, m, 0, 0);
      if (next.getTime() === orig.getTime()) return;
      void act(
        () => recruitmentApi.updateInterview(moved.id, { scheduledAt: next.toISOString() }),
        'Interview rescheduled.',
      );
    },
    [dragged, canManage, confirm], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const title =
    view === 'month'
      ? currentDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
      : view === 'week'
        ? `Week of ${startOfDay(addDays(currentDate, -currentDate.getDay())).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })}`
        : view === 'day'
          ? currentDate.toLocaleDateString('en-IN', { weekday: 'long', month: 'long', day: 'numeric' })
          : 'All interviews';

  const viewBtn = (v: CalView, Icon: typeof CalendarIcon, label: string) => (
    <button
      type="button"
      onClick={() => setView(v)}
      className={`h-full sm:h-8 px-1.5 sm:px-3 shrink-0 rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
        view === v ? 'bg-white dark:bg-slate-950 text-[#072b53] dark:text-amber-300 shadow-sm' : 'text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
      }`}
    >
      <Icon className="hidden sm:block w-3.5 h-3.5" /> <span>{label}</span>
    </button>
  );

  const openSchedule = (day?: Date, hour?: number) => {
    if (!canManage) return;
    // Clicking an empty Sunday slot: it's a holiday, so explain instead of opening the form.
    if (day && isSunday(day)) {
      notifyInfo(SUNDAY_MESSAGE);
      return;
    }
    const d = day ?? currentDate;
    setScheduleDefault({ day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, hour });
    setScheduleOpen(true);
  };

  return (
    <div className="space-y-4 lg:space-y-0 lg:h-full lg:flex lg:flex-col lg:gap-4">
      {/* Search + filters — same h-9 baseline as the toolbar */}
      <div className="lg:shrink-0 flex flex-wrap xl:flex-nowrap items-center gap-2">
        <div className="relative flex-1 min-w-0 xl:min-w-[14rem]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, role, phone…"
            className="w-full h-9 pl-9 pr-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]/30"
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <CalendarGuide />
        <div data-tour="int-status" className="hidden sm:flex min-w-0 sm:order-last sm:basis-full xl:order-none xl:basis-auto xl:flex-initial items-center gap-1.5 flex-wrap">
          {ALL_STATUSES.map((s) => {
            const on = statusFilter.includes(s);
            return (
              // Drawn exactly like an interview on the calendar (same colours, left edge and size),
              // so the chip doubles as the key. Picked: tick and ring; the rest fade back.
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => setStatusFilter((prev) => (on ? prev.filter((x) => x !== s) : [...prev, s]))}
                className={`h-7 shrink-0 whitespace-nowrap inline-flex items-center gap-1 rounded px-2 text-[11px] font-semibold transition cursor-pointer ${metaFor(s).bar} ${metaFor(s).fg} ${
                  on ? 'ring-2 ring-offset-1 ring-[#072b53]/50 dark:ring-amber-400/60 dark:ring-offset-slate-950' : ''
                } ${statusFilter.length > 0 && !on ? 'opacity-40 hover:opacity-75' : 'hover:brightness-95 dark:hover:brightness-125'}`}
              >
                {on && <CheckCircle2 className="w-3 h-3 shrink-0" />}
                {metaFor(s).label}
              </button>
            );
          })}
        </div>
        {/* Phones: status and department side by side */}
        <div data-tour="int-department" className="w-full sm:w-36 shrink-0 max-sm:grid max-sm:grid-cols-2 max-sm:gap-2 [&>div>button]:h-9 [&>div>button]:py-0">
          <SelectDropdown
            ariaLabel="Status"
            className="sm:hidden min-w-0"
            value={statusFilter.length === 0 ? 'ALL' : statusFilter.length === 1 ? statusFilter[0] : 'SEVERAL'}
            onChange={(v) => {
              if (v !== 'SEVERAL') setStatusFilter(v === 'ALL' ? [] : [v as DisplayKey]);
            }}
            highlighted={statusFilter.length > 0}
            options={[
              { value: 'ALL', label: 'All statuses' },
              // Several can be picked on a wider screen (e.g. before turning the phone).
              ...(statusFilter.length > 1 ? [{ value: 'SEVERAL', label: `${statusFilter.length} statuses` }] : []),
              ...ALL_STATUSES.map((s) => ({ value: s, label: metaFor(s).label })),
            ]}
          />
          <SelectDropdown
            value={deptFilter}
            onChange={(v) => setDeptFilter(v as 'ALL' | RecruitmentDepartment)}
            options={[{ value: 'ALL', label: 'All depts' }, { value: 'SALES', label: 'Sales' }, { value: 'DIGITAL', label: 'Digital' }]}
          />
        </div>
      </div>

      {/* One card: the toolbar on top, the calendar below. The views drop their own card frame. */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden lg:flex-1 lg:min-h-0 lg:flex lg:flex-col">
        {/* Toolbar inside the card: period on the left, view + actions on the right. Every control is h-9. */}
        <div className="lg:shrink-0 flex flex-wrap items-center justify-between gap-2 px-2 sm:px-3 py-2.5 border-b border-slate-200/80 dark:border-slate-800">
          <div data-tour="int-period" className="max-sm:w-full flex items-center gap-2 min-w-0 sm:shrink-0">
            <div className="inline-flex h-9 min-w-0 items-stretch rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden divide-x divide-slate-200 dark:divide-slate-700">
              <button type="button" onClick={() => navigate('prev')} aria-label="Previous" className="w-9 grid place-items-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h2 className="min-w-0 sm:min-w-[160px] px-3 flex items-center justify-center text-sm sm:text-base font-black tracking-tight text-slate-900 dark:text-white truncate">{title}</h2>
              <button type="button" onClick={() => navigate('next')} aria-label="Next" className="w-9 grid place-items-center text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
            <button type="button" onClick={() => setCurrentDate(new Date())} className="h-9 px-3 shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap">
              {view === 'month' ? 'This Month' : view === 'week' ? 'This Week' : 'Today'}
            </button>
            <input
              type="date"
              aria-label="Jump to date"
              title="Jump to a date"
              value={`${currentDate.getFullYear()}-${String(currentDate.getMonth() + 1).padStart(2, '0')}-${String(currentDate.getDate()).padStart(2, '0')}`}
              onChange={(e) => {
                if (!e.target.value) return;
                const [y, m, d] = e.target.value.split('-').map(Number);
                setCurrentDate(new Date(y, m - 1, d));
              }}
              className="hidden sm:block h-9 shrink-0 px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
            />
          </div>

          <div className="max-sm:w-full sm:ml-auto flex items-center gap-2">
            <div data-tour="int-views" className="grid grid-cols-4 sm:inline-flex h-9 min-w-0 flex-1 sm:flex-none items-center gap-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-0.5">
              {viewBtn('month', CalendarIcon, 'Month')}
              {viewBtn('week', Grid3x3, 'Week')}
              {viewBtn('day', Clock, 'Day')}
              {viewBtn('list', ListIcon, 'List')}
            </div>
            <button type="button" disabled={refreshing || loading} onClick={() => void refresh()} className="h-9 w-9 shrink-0 grid place-items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60" title="Refresh">
              <RefreshCw className={`w-4 h-4 ${refreshing || loading ? 'animate-spin' : ''}`} />
            </button>
            {canManage && (
              <button type="button" onClick={() => openSchedule()} className="h-9 px-3 sm:px-4 shrink-0 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] shadow-sm inline-flex items-center gap-1.5" title="Schedule interview">
                <Plus className="w-4 h-4 text-amber-400" /> <span className="hidden sm:inline">Schedule</span>
              </button>
            )}
          </div>
        </div>
      {/* Views — re-keyed on view/date so the data gently fades in */}
      <div data-tour="int-calendar" className="relative lg:flex-1 lg:min-h-0 [&_.cal-frame]:rounded-none! [&_.cal-frame]:border-0! [&_.cal-frame]:shadow-none!" aria-busy={!ready || showLoader}>
      {!ready ? (
        <CalendarSkeleton view={view} currentDate={currentDate} />
      ) : (
      <>
      {/* Crossfade: the skeleton stays on top for a moment and fades away. */}
      {fadingSkeleton && (
        <div className="cal-skeleton-out pointer-events-none absolute inset-0 z-10">
          <CalendarSkeleton view={view} currentDate={currentDate} />
        </div>
      )}
      {showLoader && (
        <>
          <div className="pointer-events-none absolute top-0 inset-x-3 z-20 h-0.5 overflow-hidden rounded-full bg-[#072b53]/10 dark:bg-amber-400/10">
            <div className="cal-loading-bar h-full w-1/4 rounded-full bg-[#072b53] dark:bg-amber-400" />
          </div>
          <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden rounded-2xl">
            <div className="cal-sweep absolute inset-0" />
          </div>
        </>
      )}
      <div
        key={`${view}-${currentDate.getFullYear()}-${currentDate.getMonth()}-${currentDate.getDate()}`}
        className={`cal-content-in transition-opacity duration-300 lg:h-full ${view === 'list' ? 'lg:overflow-auto' : 'lg:overflow-hidden'} ${showLoader ? 'opacity-60' : ''}`}
      >
      {view === 'month' && (
        <MonthView
          currentDate={currentDate}
          events={events}
          canManage={canManage}
          onEventClick={setDetail}
          onDragStart={setDragged}
          onDragEnd={() => setDragged(null)}
          onDrop={handleDrop}
          dragging={!!dragged}
          onDayClick={(day) => setDayAgenda(day)}
        />
      )}
      {view === 'week' && (
        <WeekView currentDate={currentDate} events={events} canManage={canManage} onEventClick={setDetail} onDragStart={setDragged} onDragEnd={() => setDragged(null)} onDrop={handleDrop} dragging={!!dragged} onEmptyClick={openSchedule} />
      )}
      {view === 'day' && (
        <DayView currentDate={currentDate} events={events} canManage={canManage} onEventClick={setDetail} onDragStart={setDragged} onDragEnd={() => setDragged(null)} onDrop={handleDrop} dragging={!!dragged} onEmptyClick={openSchedule} />
      )}
      {view === 'list' && <ListView events={events} onEventClick={setDetail} />}
      </div>
      </>
      )}
      </div>
      </div>

      {scheduleOpen && scheduleDefault && (
        <ScheduleModal
          defaultDay={scheduleDefault.day}
          defaultHour={scheduleDefault.hour}
          onClose={() => setScheduleOpen(false)}
          onScheduled={() => {
            setScheduleOpen(false);
            void load();
            window.dispatchEvent(new Event('hrms:new-notification'));
          }}
        />
      )}

      {dayAgenda && (
        <DayAgendaModal
          day={dayAgenda}
          events={events.filter((e) => sameDay(e.start, dayAgenda)).sort((a, b) => a.start.getTime() - b.start.getTime())}
          canManage={canManage}
          onClose={() => setDayAgenda(null)}
          onSelect={setDetail}
          onSchedule={() => {
            const d = dayAgenda;
            setDayAgenda(null);
            openSchedule(d);
          }}
        />
      )}

      {detail && <DetailModal interview={detail} canManage={canManage} onClose={() => setDetail(null)} act={act} confirm={confirm} />}

      {confirmState && (
        <ConfirmDialog
          {...confirmState}
          onCancel={() => settleConfirm(false)}
          onConfirm={(time) => settleConfirm(true, time)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Confirm dialog (styled replacement for window.confirm)
// ---------------------------------------------------------------------------

type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  /** Slot picker for a reschedule: the day, a pre-selected time and the current time. */
  timeField?: { day: Date; initial: string; currentLabel: string; excludeCandidateId?: string };
};

function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  timeField,
  onCancel,
  onConfirm,
}: ConfirmOptions & { onCancel: () => void; onConfirm: (time: string) => void }) {
  const [time, setTime] = useState(timeField?.initial ?? '');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
      if (e.key === 'Enter' && !(timeField && !isUsableTime(time))) onConfirm(time);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel, onConfirm, time, timeField]);

  const confirmClasses =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-700'
      : 'bg-[#072b53] hover:bg-[#0a3869] dark:bg-amber-400 dark:text-slate-900 dark:hover:bg-amber-300';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-900/70 backdrop-blur-sm animate-overlay-in" onClick={onCancel}>
      <div
        className={`w-full ${timeField ? 'max-w-md' : 'max-w-sm'} rounded-2xl bg-white dark:bg-[#0f172a] ring-1 ring-black/5 dark:ring-white/10 shadow-2xl overflow-hidden animate-modal-in`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5">
          <div className="flex items-start gap-3">
            <div className={`mt-0.5 h-10 w-10 shrink-0 grid place-items-center rounded-full ${tone === 'danger' ? 'bg-rose-100 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400' : 'bg-[#072b53]/10 text-[#072b53] dark:bg-amber-400/10 dark:text-amber-300'}`}>
              <CalendarClock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black text-slate-900 dark:text-white">{title}</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">{message}</p>
            </div>
          </div>
          {timeField && (
            <div className="mt-4">
              <div className="flex items-baseline justify-between mb-1.5">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Time</span>
                <span className="text-[11px] text-slate-400">Currently {timeField.currentLabel}</span>
              </div>
              <SlotPicker
                day={timeField.day}
                value={time}
                onChange={setTime}
                excludeCandidateId={timeField.excludeCandidateId}
              />
            </div>
          )}
        </div>
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-900/60 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            autoFocus
            disabled={!!timeField && !isUsableTime(time)}
            onClick={() => onConfirm(time)}
            className={`px-4 py-2 rounded-lg text-xs font-bold text-white shadow-sm disabled:opacity-40 disabled:cursor-not-allowed ${confirmClasses}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Event card (draggable)
// ---------------------------------------------------------------------------

type Ev = Interview & { start: Date };

// ---------------------------------------------------------------------------
// Round progress: a small ✓ / ✕ / ○ per round (HR, MR) next to the candidate
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Stage tag: one short word for where the candidate stands
// ---------------------------------------------------------------------------
type StageTagKey = 'AT_HR' | 'AT_MR' | 'SELECTED' | 'OUT_HR' | 'OUT_MR' | 'CANCELLED';
/** `icon` / `short`: the small month-view tag (✓, ✕ HR, MR…), which leaves room for the name. */
const STAGE_TAG: Record<StageTagKey, { label: string; cls: string; icon?: typeof Check; short?: string }> = {
  AT_HR: { label: 'At HR', short: 'HR', cls: 'bg-white/90 border-slate-300 text-slate-600 dark:bg-slate-900 dark:border-slate-600 dark:text-slate-300' },
  AT_MR: { label: 'At MR', short: 'MR', cls: 'bg-white/90 border-slate-300 text-slate-600 dark:bg-slate-900 dark:border-slate-600 dark:text-slate-300' },
  SELECTED: { label: 'Selected', icon: Check, cls: 'bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-400/20 dark:border-amber-500 dark:text-amber-200' },
  OUT_HR: { label: 'Out at HR', icon: X, short: 'HR', cls: 'bg-white/90 border-rose-300 text-rose-600 dark:bg-slate-900 dark:border-rose-500 dark:text-rose-300' },
  OUT_MR: { label: 'Out at MR', icon: X, short: 'MR', cls: 'bg-white/90 border-rose-300 text-rose-600 dark:bg-slate-900 dark:border-rose-500 dark:text-rose-300' },
  CANCELLED: { label: 'Cancelled', icon: Ban, cls: 'bg-white/90 border-slate-200 text-slate-400 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-500' },
};

function stageTagKey(status?: CandidateStatus): StageTagKey | null {
  switch (status) {
    case 'HR_ROUND':
      return 'AT_HR';
    case 'MR_ROUND':
      return 'AT_MR';
    case 'SELECTED':
      return 'SELECTED';
    case 'REJECTED_HR':
      return 'OUT_HR';
    case 'REJECTED_MR':
      return 'OUT_MR';
    default: // walk-in, no round yet
      return null;
  }
}

function roundSummary(status?: CandidateStatus): string {
  switch (status) {
    case 'HR_ROUND':
      return 'In HR round';
    case 'MR_ROUND':
      return 'Cleared HR · in MR round';
    case 'SELECTED':
      return 'Cleared HR and MR · Selected';
    case 'REJECTED_HR':
      return 'Rejected in HR round';
    case 'REJECTED_MR':
      return 'Cleared HR · rejected in MR round';
    default:
      return 'Walk-in · no round yet';
  }
}

/**
 * Month view: the stage as a small symbol, so the candidate's name gets the width.
 * Very narrow day boxes leave it out; the line's colour still shows the outcome.
 */
function BriefStageTag({ stage }: { stage: StageTagKey }) {
  const { label, icon: Icon, short, cls } = STAGE_TAG[stage];
  return (
    <span className={`inline-flex @max-[6.5rem]:hidden h-4 min-w-4 shrink-0 items-center justify-center gap-px rounded border px-0.5 text-[9px] font-bold leading-none ${cls}`}>
      {Icon && <Icon className="w-2.5 h-2.5" strokeWidth={3} aria-hidden />}
      {short && <span aria-hidden>{short}</span>}
      <span className="sr-only">{label}</span>
    </span>
  );
}

/**
 * A cancelled interview says "Cancelled", unless the candidate was already
 * selected or rejected (that decision is the reason, so it's shown instead).
 */
function StageTag({ status, cancelled, size = 'sm', brief }: { status?: CandidateStatus; cancelled?: boolean; size?: 'sm' | 'md'; brief?: boolean }) {
  const stage = stageTagKey(status);
  const decided = stage === 'SELECTED' || stage === 'OUT_HR' || stage === 'OUT_MR';
  const key: StageTagKey | null = cancelled && !decided ? 'CANCELLED' : stage;
  if (!key) return null;
  const t = STAGE_TAG[key];
  if (brief) return <BriefStageTag stage={key} />;
  const text = size === 'sm' ? 'text-[10px] px-1 leading-[14px]' : 'text-[11px] px-1.5 leading-4';
  return (
    <span title={key === 'CANCELLED' ? `Interview cancelled · ${roundSummary(status)}` : roundSummary(status)} className={`${text} shrink-0 whitespace-nowrap rounded border font-bold ${t.cls}`}>
      {t.label}
    </span>
  );
}

/**
 * Everything the calendar's colours and tags mean, in one place: an ⓘ button in the toolbar
 * that opens a small panel. A native popover: it sits above everything, and a click outside
 * or Escape closes it.
 */
function CalendarGuide() {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const slot = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    // Place it under the button (kept inside the screen) each time it opens.
    const place = (e: Event) => {
      if ((e as ToggleEvent).newState !== 'open' || !slot.current) return;
      const r = slot.current.getBoundingClientRect();
      const w = Math.min(340, window.innerWidth - 16);
      el.style.width = `${w}px`;
      el.style.top = `${r.bottom + 6}px`;
      el.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    };
    el.addEventListener('beforetoggle', place);
    return () => el.removeEventListener('beforetoggle', place);
  }, []);
  const heading = 'text-[10px] font-bold uppercase tracking-wide text-slate-400 dark:text-slate-500';
  return (
    <>
      {/* "Need help?" slides out of the button when the page opens, then tucks back in (and on hover). */}
      {/* A fixed slot: the label grows leftwards over the search bar's empty end, so nothing shifts. */}
      <span ref={slot} className="relative h-9 w-9 shrink-0">
      <button
        ref={btn}
        type="button"
        popoverTarget={id}
        title="How to read the calendar"
        aria-label="Need help? How to read the calendar"
        className="guide-btn group absolute right-0 top-0 z-10 h-9 inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
      >
        <Info className="w-4 h-4 shrink-0" />
        <span aria-hidden className="guide-label overflow-hidden whitespace-nowrap">
          <span className="pl-1.5">Need help?</span>
        </span>
      </button>
      </span>
      <div
        ref={panel}
        id={id}
        popover="auto"
        className="guide-panel fixed m-0 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] text-slate-600 dark:text-slate-300 space-y-3"
      >
        <div className="space-y-1">
          <p className={heading}>How to use</p>
          <p>Click a day to open it; &ldquo;+ more&rdquo; shows the rest of a busy day. Click a name for the details. Drag an interview to another day or time to move it.</p>
        </div>
        <div className="space-y-1.5">
          <p className={heading}>Day dot</p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />Past</span>
            <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-[#072b53]" />Today</span>
            <span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-sky-400" />Upcoming</span>
            <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm bg-[repeating-linear-gradient(135deg,#cbd5e1_0_2px,transparent_2px_5px)]" />Sunday (closed)</span>
          </div>
        </div>
        <div className="space-y-1.5">
          <p className={heading}>Stage tag</p>
          <p>The month shows the short sign, the other views the full tag.</p>
          <div className="grid grid-cols-[auto_auto_1fr] items-center gap-x-2 gap-y-1">
            {([
              ['AT_HR', 'In the HR round'],
              ['AT_MR', 'Cleared HR, in the MR round'],
              ['SELECTED', 'Cleared HR and MR'],
              ['OUT_HR', 'Rejected in the HR round'],
              ['OUT_MR', 'Rejected in the MR round'],
              ['CANCELLED', 'Interview cancelled'],
            ] as Array<[StageTagKey, string]>).map(([k, text]) => (
              <span key={k} className="contents">
                <BriefStageTag stage={k} />
                <span className={`justify-self-start text-[10px] px-1 leading-[14px] rounded border font-bold whitespace-nowrap ${STAGE_TAG[k].cls}`}>{STAGE_TAG[k].label}</span>
                <span>{text}</span>
              </span>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

/** Hover card for an interview: who, when, where they stand, and what you can do. */
/**
 * Name styling on a chip: rejected ("Out at …") candidates in a soft red, and
 * cancelled interviews struck through with a line dark enough to see.
 */
function nameClass(ev: { status: InterviewStatus; candidate?: { status?: CandidateStatus } | null }) {
  const out = ev.candidate?.status === 'REJECTED_HR' || ev.candidate?.status === 'REJECTED_MR';
  return [
    out ? 'text-rose-500/80 dark:text-rose-300/80' : '',
    ev.status === 'CANCELLED' ? 'line-through decoration-[1.5px] decoration-slate-500/70 dark:decoration-slate-400/70' : '',
  ].join(' ');
}

function InterviewHoverCard({ ev, canManage }: { ev: Ev; canManage: boolean }) {
  const m = displayMeta(ev);
  const early = /^arrived early/i.test(ev.notes ?? '');
  const movable = canManage && canReschedule(ev);
  const role = ev.candidate?.appliedRole || ev.candidate?.department;
  return (
    <div className="min-w-[200px] max-w-[260px] whitespace-normal">
      <div className="font-bold text-[12px] leading-snug">{ev.candidate?.fullName ?? 'Candidate'}</div>
      <div className="opacity-70">
        {timeLabel(ev.start)}
        {role ? ` · ${role}` : ''}
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <span className={`h-2 w-2 rounded-full shrink-0 ${m.dot}`} />
        <span className="font-semibold">{m.label}</span>
        {early && <span className="opacity-70">· arrived early</span>}
      </div>
      <div className="opacity-80">{roundSummary(ev.candidate?.status)}</div>
      {canManage && (
        <div className="mt-1 flex items-center gap-1.5">
          <UserCheck className="w-3 h-3 shrink-0 opacity-70" />
          {allottedTl(ev) ? (
            <span>
              TL: <span className="font-semibold">{allottedTl(ev)}</span>
            </span>
          ) : (
            <span className="opacity-70">No TL allotted yet</span>
          )}
        </div>
      )}
      <div className="mt-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-slate-500 dark:text-slate-400">
        <span>Click for details</span>
        {canManage && <span>{movable ? 'Drag to move' : "Can't be moved"}</span>}
      </div>
    </div>
  );
}

function EventChip({
  ev,
  canManage,
  onClick,
  onDragStart,
  onDragEnd,
  compact,
  tight,
}: {
  ev: Ev;
  canManage: boolean;
  onClick: (i: Interview) => void;
  onDragStart: (i: Interview) => void;
  onDragEnd: () => void;
  /** Month view: a shorter line with a small stage sign, so the name gets the room. */
  tight?: boolean;

  compact?: boolean;
}) {
  const m = displayMeta(ev);
  const early = /^arrived early/i.test(ev.notes ?? '');
  const canDrag = canManage && canReschedule(ev);
  const tip = useSideCard();
  const showTip = (e: React.MouseEvent<HTMLElement>) => tip.show(e.currentTarget, <InterviewHoverCard ev={ev} canManage={canManage} />);
  return (
    <>
    {tip.card}
    <div
      draggable={canDrag} data-tour="int-chip"
      onMouseEnter={showTip}
      onMouseLeave={tip.hide}
      onDragStart={() => {
        tip.hide();
        onDragStart(ev);
      }}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        e.stopPropagation();
        tip.hide();
        onClick(ev);
      }}
      // Empty title keeps the day box's own tooltip from showing over the card.
      title=""
      className={`group/chip ${canDrag ? 'cursor-grab active:cursor-grabbing active:opacity-70' : 'cursor-pointer'} flex items-center gap-1 rounded px-1.5 py-0.5 ${tight ? 'lg:py-0 lg:leading-[18px]' : ''} text-[11px] font-semibold ${m.bar} ${m.fg} hover:brightness-95 dark:hover:brightness-125 transition`}
    >
      <span className="truncate min-w-0 flex-1">
        {early && <span title="Arrived early">⏱ </span>}
        {!compact && <span className="opacity-90">{timeLabel(ev.start)} · </span>}
        <span className={nameClass(ev)}>{ev.candidate?.fullName ?? 'Candidate'}</span>
      </span>
      <StageTag status={ev.candidate?.status} cancelled={ev.status === 'CANCELLED'} brief={tight} />
      {/* Hints that the name opens the interview's details. */}
      {!tight && <ChevronRight className="w-4 h-4 shrink-0 -mr-1 opacity-50 group-hover/chip:opacity-100 group-hover/chip:translate-x-0.5 transition" aria-hidden />}
    </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Month view
// ---------------------------------------------------------------------------

/**
 * Interview details card that opens beside the hovered chip, never on top of
 * it or the chips above and below. It waits a moment so moving the mouse
 * across a busy day doesn't flash cards, and stays put while the mouse rests.
 */
const SIDE_CARD_DELAY_MS = 450;
const SIDE_CARD_WIDTH = 280;
function useSideCard() {
  const [card, setCard] = useState<{ rect: DOMRect; content: React.ReactNode } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const hide = () => {
    window.clearTimeout(timer.current);
    setCard(null);
  };
  const show = (el: HTMLElement, content: React.ReactNode) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCard({ rect: el.getBoundingClientRect(), content }), SIDE_CARD_DELAY_MS);
  };
  let node: React.ReactNode = null;
  if (card && typeof document !== 'undefined') {
    const gap = 10;
    const { rect } = card;
    // Right of the chip; on the left when there isn't room on the right.
    const onRight = rect.right + gap + SIDE_CARD_WIDTH <= window.innerWidth - 8;
    // Anchored by its near edge, so a narrow card still sits right next to the chip.
    const side = onRight ? { left: rect.right + gap } : { right: Math.max(8, window.innerWidth - rect.left + gap) };
    // Level with the chip, kept inside the window.
    const top = Math.min(Math.max(8, rect.top - 4), window.innerHeight - 220);
    node = createPortal(
      <div
        className="viz-tooltip viz-tooltip-light animate-fade-in"
        style={{ position: 'fixed', ...side, top, maxWidth: SIDE_CARD_WIDTH, whiteSpace: 'normal', zIndex: 60 }}
        role="tooltip"
      >
        {card.content}
      </div>,
      document.body,
    );
  }
  return { show, hide, card: node };
}

/**
 * Placeholder in the calendar's shape while the dates on screen load, so the
 * real day boxes and interviews can appear together.
 */
function CalendarSkeleton({ view, currentDate }: { view: CalView; currentDate: Date }) {
  const bar = 'rounded bg-slate-200/80 dark:bg-slate-800 animate-pulse';
  if (view === 'month') {
    const first = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
    const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
    const weeks = Math.ceil((first.getDay() + daysInMonth) / 7);
    return (
      <div className="cal-frame rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm p-2 lg:h-full lg:overflow-y-auto lg:flex lg:flex-col" aria-label="Loading interviews">
        <div className="lg:shrink-0 lg:sticky lg:-top-2 lg:z-20 bg-white dark:bg-slate-900 grid grid-cols-7 gap-1 sm:gap-1.5 mb-1.5">
          {WEEKDAYS.map((d) => (
            <div key={d} className="py-1.5 text-center text-[11px] font-bold text-slate-300 dark:text-slate-600">{d}</div>
          ))}
        </div>
        <div style={monthRows(weeks)} className="grid grid-cols-7 gap-1 sm:gap-1.5 lg:flex-1 lg:min-h-(--month-min) lg:grid-rows-(--month-rows)">
          {Array.from({ length: weeks * 7 }, (_, i) => (
            <div key={i} className="min-h-[56px] sm:min-h-[104px] lg:min-h-0 rounded-lg sm:rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 space-y-1.5">
              <div className={`h-5 w-5 rounded-full ${bar}`} />
              {i % 3 !== 2 && <div className={`hidden sm:block h-3.5 w-11/12 ${bar}`} />}
              {i % 4 === 0 && <div className={`hidden sm:block h-3.5 w-3/4 ${bar}`} />}
            </div>
          ))}
        </div>
      </div>
    );
  }
  // Week / day / list: rows of placeholder lines.
  return (
    <div className="cal-frame rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs p-3 space-y-3 lg:h-full lg:overflow-hidden" aria-label="Loading interviews">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className={`h-3 w-12 shrink-0 ${bar}`} />
          <div className={`h-8 flex-1 rounded-lg ${bar}`} style={{ maxWidth: `${60 + ((i * 17) % 35)}%` }} />
        </div>
      ))}
    </div>
  );
}

/**
 * Desktop: a day opened with "+N more". It sits over that day's box (and grows
 * past it if needed) as one card with the date, every interview and a close
 * button, so the calendar rows keep their size.
 */
function ExpandedDayCard({
  day,
  events,
  opensUp,
  onClose,
  renderChip,
}: {
  day: Date;
  events: Ev[];
  opensUp: boolean;
  onClose: () => void;
  renderChip: (ev: Ev, n: number) => React.ReactNode;
}) {
  return (
    <div
      data-expanded-day
      onClick={(e) => e.stopPropagation()}
      className={`hidden lg:flex flex-col absolute inset-x-0 ${opensUp ? 'bottom-0' : 'top-0'} z-30 min-h-full max-h-[22rem] rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 shadow-2xl ring-1 ring-black/5 animate-fade-in`}
    >
      <div className="flex items-center justify-between gap-2 px-2.5 pt-2 pb-1.5 border-b border-slate-100 dark:border-slate-800">
        <div className="min-w-0">
          <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
            {day.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
          </div>
          <div className="text-[10px] text-slate-400">{events.length} interviews</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close this day"
          className="shrink-0 grid place-items-center h-6 w-6 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-1">{events.map((ev, n) => renderChip(ev, n))}</div>
    </div>
  );
}

/** Diagonal lines that mark Sunday (the weekly holiday) on the calendar. */
const SUNDAY_HATCH =
  'bg-[repeating-linear-gradient(135deg,transparent_0_7px,rgb(148_163_184/0.18)_7px_8px)] dark:bg-[repeating-linear-gradient(135deg,transparent_0_7px,rgb(148_163_184/0.10)_7px_8px)]';

/** A Sunday while an interview is dragged: greyed out, red-tinted, drop refused. */
const CLOSED_CELL =
  'bg-slate-50 dark:bg-slate-900/60 bg-[repeating-linear-gradient(135deg,transparent_0_7px,rgb(148_163_184/0.14)_7px_8px)] border-slate-200 dark:border-slate-700 cursor-not-allowed hover:shadow-none motion-safe:hover:translate-y-0 motion-safe:hover:scale-100 [&>*:not(.closed-label)]:opacity-35';

function ClosedLabel() {
  return (
    <span className="closed-label pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-1">
      <span className="rounded-full border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400 shadow-xs">
        Holiday
      </span>
    </span>
  );
}

/** Desktop month view: a week is at least this tall (date + two lines); shorter screens scroll. */
const MIN_WEEK_PX = 88;
const monthRows = (weeks: number) =>
  ({
    '--month-rows': `repeat(${weeks}, minmax(0, 1fr))`,
    // The gaps between weeks are gap-1.5 (0.375rem).
    '--month-min': `calc(${weeks * MIN_WEEK_PX}px + ${(weeks - 1) * 0.375}rem)`,
  }) as CSSProperties;
/** Day box: borders, padding and the date line; then each line, and the gap between lines. */
const DAY_TOP_PX = 42;
const DAY_LINE_PX = 20;
const DAY_GAP_PX = 4;

/**
 * How many whole lines a day box has room for. On desktop the weeks share the screen's
 * height, so it's worked out from the box; below that, boxes grow with their content.
 */
function useLinesPerDay() {
  const gridRef = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState(4);
  useLayoutEffect(() => {
    const cell = gridRef.current?.firstElementChild;
    if (!cell) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const measure = () => {
      const room = (cell as HTMLElement).offsetHeight - DAY_TOP_PX + DAY_GAP_PX;
      setLines(desktop.matches ? Math.max(2, Math.floor(room / (DAY_LINE_PX + DAY_GAP_PX))) : 4);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(cell);
    desktop.addEventListener('change', measure);
    return () => {
      observer.disconnect();
      desktop.removeEventListener('change', measure);
    };
  }, []);
  return { gridRef, lines };
}

function MonthView({
  currentDate,
  events,
  canManage,
  onEventClick,
  onDragStart,
  onDragEnd,
  onDrop,
  dragging,
  onDayClick,
}: {
  currentDate: Date;
  events: Ev[];
  canManage: boolean;
  onEventClick: (i: Interview) => void;
  onDragStart: (i: Interview) => void;
  onDragEnd: () => void;
  onDrop: (day: Date) => void;
  /** An interview is being dragged: Sundays are shown as closed. */
  dragging: boolean;
  onDayClick: (day: Date) => void;
}) {
  const first = new Date(currentDate.getFullYear(), currentDate.getMonth(), 1);
  const start = addDays(first, -first.getDay());
  // Only the weeks this month touches (usually 5), so each row gets more height.
  const daysInMonth = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const weeks = Math.ceil((first.getDay() + daysInMonth) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const today = new Date();
  // Day whose box is opened to show every interview (so the 4th, 5th… can be dragged).
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  // Only whole lines show: a day with more interviews than fit ends in a "+N more" line.
  const { gridRef, lines } = useLinesPerDay();
  // An opened day closes on Escape or a click anywhere outside its card.
  useEffect(() => {
    if (!expandedDay) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setExpandedDay(null);
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.('[data-expanded-day]')) setExpandedDay(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [expandedDay]);

  return (
    <div className="cal-frame rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm p-2 lg:h-full lg:overflow-y-auto lg:flex lg:flex-col">
      <div className="lg:shrink-0 lg:sticky lg:-top-2 lg:z-20 bg-white dark:bg-slate-900 grid grid-cols-7 gap-1 sm:gap-1.5 mb-1.5">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-1.5 text-center text-[11px] font-bold text-slate-500 dark:text-slate-400">{d}</div>
        ))}
      </div>
      {/* rounded day tiles separated by a small gap */}
      <div ref={gridRef} style={monthRows(weeks)} className="grid grid-cols-7 gap-1 sm:gap-1.5 lg:flex-1 lg:min-h-(--month-min) lg:grid-rows-(--month-rows)">
        {days.map((day, i) => {
          const dayEvents = events.filter((e) => sameDay(e.start, day));
          const inMonth = day.getMonth() === currentDate.getMonth();
          const isToday = sameDay(day, today);
          const isPast = !isToday && day < startOfDay(today);
          const dayKey = day.toDateString();
          const isExpanded = expandedDay === dayKey;
          const shown = dayEvents.length > lines ? lines - 1 : dayEvents.length;
          const extra = dayEvents.length - shown;
          const visible = isExpanded ? dayEvents : dayEvents.slice(0, shown);
          // Bottom two weeks open their expanded list upwards so it stays on screen.
          const opensUp = i >= days.length - 14;
          const closed = dragging && isSunday(day);
          return (
            <div
              key={i}
              // Not calling preventDefault refuses the drop (no-entry cursor).
              onDragOver={(e) => !closed && e.preventDefault()}
              onDrop={() => onDrop(day)}
              onClick={() => onDayClick(day)}
              className={`group relative min-h-[56px] sm:min-h-[104px] lg:min-h-0 lg:flex lg:flex-col ${isExpanded ? 'z-30 lg:overflow-visible' : `lg:overflow-hidden hover:z-10 hover:shadow-lg motion-safe:hover:-translate-y-0.5 motion-safe:hover:scale-[1.03]`} p-0.5 sm:p-1.5 rounded-lg sm:rounded-xl border cursor-pointer transition-[transform,box-shadow,background-color,border-color,opacity] duration-200 ease-out ${isSunday(day) && !closed && inMonth && !isToday ? SUNDAY_HATCH : ''} ${
                closed
                  ? `${CLOSED_CELL}`
                  : isToday
                  ? 'bg-amber-50 dark:bg-amber-400/10 border-[#072b53] dark:border-amber-400 ring-1 ring-inset ring-[#072b53] dark:ring-amber-400 shadow-xs'
                  : inMonth
                    ? 'bg-white dark:bg-slate-900 shadow-xs border-slate-300 dark:border-slate-600 hover:bg-[#f4f7fb] dark:hover:bg-slate-800 hover:border-[#072b53]/60 dark:hover:border-amber-400/60'
                    : // Days from the previous / next month: a grey tile so they clearly sit
                      // behind this month's days, while the tile itself stays visible.
                      'bg-slate-100 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 hover:border-[#072b53]/40 dark:hover:border-amber-400/40'
              }`}
            >
              {closed && <ClosedLabel />}
              {isExpanded && (
                <ExpandedDayCard
                  day={day}
                  events={dayEvents}
                  opensUp={opensUp}
                  onClose={() => setExpandedDay(null)}
                  renderChip={(ev) => (
                    <EventChip key={ev.id} ev={ev} canManage={canManage} onClick={onEventClick} onDragStart={onDragStart} onDragEnd={onDragEnd} compact tight />
                  )}
                />
              )}
              {/* Month break: a short line before the 1st of each month. */}
              {day.getDate() === 1 && (
                <span
                  aria-hidden
                  className="hidden sm:block pointer-events-none absolute -left-[5px] top-2 bottom-2 w-0.5 rounded-full bg-[#072b53]/45 dark:bg-amber-400/50"
                />
              )}
              <div className="mb-1 flex items-center justify-center sm:justify-start gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDayClick(day);
                }}
                title="Open this day"
                className={`h-6 w-6 shrink-0 grid place-items-center rounded-full text-xs transition-transform group-hover:scale-110 ${
                  isToday
                    ? 'bg-[#072b53] text-white font-bold shadow-sm'
                    : inMonth
                      ? 'text-slate-700 dark:text-slate-300 group-hover:bg-[#072b53]/10 dark:group-hover:bg-amber-400/10 group-hover:text-[#072b53] dark:group-hover:text-amber-300'
                      : 'text-slate-400'
                }`}
              >
                {day.getDate()}
              </button>
              {/* Small dot (this month only): grey = already passed, blue = upcoming. */}
              {!isToday && inMonth && (
                <span
                  aria-hidden
                  className={`hidden sm:inline-block h-1.5 w-1.5 shrink-0 rounded-full ${isPast ? 'bg-slate-300 dark:bg-slate-600' : 'bg-sky-400 dark:bg-sky-500'}`}
                />
              )}
              {/* Days from the previous / next month say which month they're in. */}
              {day.getDate() === 1 ? (
                <span className="hidden sm:inline rounded px-1 py-px text-[9px] font-bold text-[#072b53] bg-[#072b53]/10 dark:text-amber-300 dark:bg-amber-400/10">
                  {day.toLocaleDateString('en-IN', { month: 'short' })}
                </span>
              ) : (
                !inMonth && (
                  <span className="hidden sm:inline text-[9px] font-medium text-slate-400 dark:text-slate-500">
                    {day.toLocaleDateString('en-IN', { month: 'short' })}
                  </span>
                )
              )}
              </div>
              {isToday && (
                <span className="absolute top-1 right-1 hidden sm:inline-flex items-center rounded-full bg-[#072b53] dark:bg-amber-400 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-white dark:text-slate-900 shadow-sm">
                  Today
                </span>
              )}
              {/* Full text chips on sm+ screens */}
              <div
                className={`@container hidden sm:block space-y-1.5 lg:space-y-1 ${
                  // Expanded on desktop: the day card below shows everything instead.
                  isExpanded ? 'lg:hidden' : 'lg:min-h-0 lg:overflow-hidden'
                } ${inMonth ? '' : 'opacity-50 group-hover:opacity-100 transition-opacity'}`}
              >
                {visible.map((ev) => (
                  <EventChip key={ev.id} ev={ev} canManage={canManage} onClick={onEventClick} onDragStart={onDragStart} onDragEnd={onDragEnd} compact tight />
                ))}
                {extra > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setExpandedDay(isExpanded ? null : dayKey);
                    }}
                    title={isExpanded ? 'Collapse this day' : `Click to expand and see all ${dayEvents.length} interviews`}
                    className={`${isExpanded ? '' : 'more-hint relative'} w-full inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-0.5 lg:py-0 lg:leading-[18px] text-[10px] font-bold shadow-sm transition-colors ${
                      isExpanded
                        ? 'bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'
                        : 'bg-[#072b53] dark:bg-amber-400 text-white dark:text-slate-900 hover:bg-[#0a3869] dark:hover:bg-amber-300'
                    }`}
                  >
                    {isExpanded ? (
                      <>
                        Show less <ChevronUp className="w-3 h-3" />
                      </>
                    ) : (
                      <>
                        +{extra} more <ChevronDown className="more-hint-arrow w-3 h-3" />
                      </>
                    )}
                  </button>
                )}
              </div>
              {/* Compact status dots on mobile — tap the day to see the agenda */}
              {dayEvents.length > 0 && (
                <div className={`sm:hidden flex flex-wrap justify-center gap-0.5 mt-0.5 ${inMonth ? '' : 'opacity-50'}`}>
                  {dayEvents.slice(0, 4).map((ev) => (
                    <span key={ev.id} className={`w-1.5 h-1.5 rounded-full ${displayMeta(ev).dot}`} />
                  ))}
                  {dayEvents.length > 4 && (
                    <span className="text-[8px] font-bold leading-none text-slate-400">+{dayEvents.length - 4}</span>
                  )}
                </div>
              )}
              {dayEvents.length > 0 && !isToday && (
                <span className="hidden sm:inline absolute top-1.5 right-1.5 text-[9px] font-bold text-slate-400 group-hover:text-[#072b53] dark:group-hover:text-amber-300">{dayEvents.length}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Week view
// ---------------------------------------------------------------------------

const HOURS = Array.from({ length: 10 }, (_, i) => i + 9); // 9 am – 6 pm rows (office hours)

function WeekView({
  currentDate,
  events,
  canManage,
  onEventClick,
  onDragStart,
  onDragEnd,
  onDrop,
  dragging,
  onEmptyClick,
}: {
  currentDate: Date;
  events: Ev[];
  canManage: boolean;
  onEventClick: (i: Interview) => void;
  onDragStart: (i: Interview) => void;
  onDragEnd: () => void;
  onDrop: (day: Date, hour: number) => void;
  dragging: boolean;
  onEmptyClick: (day: Date, hour: number) => void;
}) {
  const start = startOfDay(addDays(currentDate, -currentDate.getDay()));
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const today = new Date();
  return (
    <div className="cal-frame rounded-2xl overflow-auto border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs max-h-[640px] lg:max-h-full">
      <div className="min-w-[640px] sm:min-w-0">
      <div className="grid grid-cols-8 border-b border-slate-200/80 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
        <div className="p-2 text-center text-[11px] font-bold text-slate-400">Time</div>
        {weekDays.map((d) => (
          <div key={d.toISOString()} className={`p-2 text-center ${isSunday(d) ? (dragging ? 'bg-slate-50 dark:bg-slate-900/60' : SUNDAY_HATCH) : ''}`}>

            <div className={`text-xs font-bold ${sameDay(d, today) ? 'text-[#072b53] dark:text-amber-300' : 'text-slate-700 dark:text-slate-300'}`}>{d.toLocaleDateString('en-IN', { weekday: 'short' })}</div>
            <div className="text-[10px] text-slate-400">{d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
            {dragging && isSunday(d) && <div className="closed-label mt-0.5 text-[10px] font-semibold text-slate-400 dark:text-slate-500">Holiday</div>}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-8">
        {HOURS.map((hour) => (
          <div className="contents" key={hour}>
            <div className="border-b border-r border-slate-100 dark:border-slate-800 p-1 text-[10px] text-slate-400 text-right pr-2">{String(hour).padStart(2, '0')}:00</div>
            {weekDays.map((day) => {
              const cellEvents = events.filter((e) => sameDay(e.start, day) && e.start.getHours() === hour);
              const closed = dragging && isSunday(day);
              return (
                <div
                  key={`${day.toISOString()}-${hour}`}
                  onDragOver={(e) => !closed && e.preventDefault()}
                  onDrop={() => onDrop(day, hour)}
                  onClick={() => canManage && onEmptyClick(day, hour)}
                  className={`min-h-[44px] border-b border-r border-slate-100 dark:border-slate-800 p-0.5 space-y-0.5 transition-[background-color,opacity] ${closed ? CLOSED_CELL : `${isSunday(day) ? SUNDAY_HATCH : ''} ${canManage ? 'hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer' : ''}`}`}
                >
                  {cellEvents.map((ev) => (
                    <EventChip key={ev.id} ev={ev} canManage={canManage} onClick={onEventClick} onDragStart={onDragStart} onDragEnd={onDragEnd} compact />
                  ))}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Day view
// ---------------------------------------------------------------------------

function DayView({
  currentDate,
  events,
  canManage,
  onEventClick,
  onDragStart,
  onDragEnd,
  onDrop,
  dragging,
  onEmptyClick,
}: {
  currentDate: Date;
  events: Ev[];
  canManage: boolean;
  onEventClick: (i: Interview) => void;
  onDragStart: (i: Interview) => void;
  onDragEnd: () => void;
  onDrop: (day: Date, hour: number) => void;
  dragging: boolean;
  onEmptyClick: (day: Date, hour: number) => void;
}) {
  const closed = dragging && isSunday(currentDate);
  return (
    <div className="cal-frame relative rounded-2xl overflow-auto border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xs max-h-[640px] lg:max-h-full">
      {closed && (
        <div className="closed-label sticky top-0 z-10 bg-slate-50/95 dark:bg-slate-900/95 border-b border-slate-200 dark:border-slate-700 px-3 py-1.5 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          {SUNDAY_MESSAGE}
        </div>
      )}
      {HOURS.map((hour) => {
        const hourEvents = events.filter((e) => sameDay(e.start, currentDate) && e.start.getHours() === hour);
        return (
          <div
            key={hour}
            className={`flex border-b border-slate-100 dark:border-slate-800 last:border-b-0 transition-[background-color,opacity] ${closed ? CLOSED_CELL : isSunday(currentDate) ? SUNDAY_HATCH : ''}`}
            onDragOver={(e) => !closed && e.preventDefault()}
            onDrop={() => onDrop(currentDate, hour)}
            onClick={() => canManage && onEmptyClick(currentDate, hour)}
          >
            <div className="w-12 sm:w-16 shrink-0 border-r border-slate-100 dark:border-slate-800 p-2 text-xs text-slate-400">{String(hour).padStart(2, '0')}:00</div>
            <div className={`flex-1 p-1.5 space-y-1.5 min-h-[52px] ${canManage ? 'hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer' : ''}`}>
              {hourEvents.map((ev) => (
                <div
                  key={ev.id}
                  draggable={canManage && canReschedule(ev)}
                  onDragStart={() => onDragStart(ev)}
                  onDragEnd={onDragEnd}
                  onClick={(e) => {
                    e.stopPropagation();
                    onEventClick(ev);
                  }}
                  className={`group/chip cursor-pointer rounded-lg p-2.5 ${displayMeta(ev).bar} ${displayMeta(ev).fg} hover:brightness-95 dark:hover:brightness-125 transition`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className={`font-semibold text-sm truncate ${nameClass(ev)}`}>{ev.candidate?.fullName ?? 'Candidate'}</span>
                    <span className="shrink-0 inline-flex items-center gap-1">
                      <StageTag status={ev.candidate?.status} cancelled={ev.status === 'CANCELLED'} size="md" />
                      <ChevronRight className="w-[18px] h-[18px] opacity-50 group-hover/chip:opacity-100 group-hover/chip:translate-x-0.5 transition" aria-hidden />
                    </span>
                  </div>
                  <div className="text-xs opacity-90">{ev.candidate?.appliedRole || ev.candidate?.department} · {ev.round === 'MR_ROUND' ? 'MR round' : 'HR round'}</div>
                  <div className="text-xs opacity-80 inline-flex items-center gap-1 mt-0.5"><Clock className="w-3 h-3" /> {timeLabel(ev.start)}</div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// List view
// ---------------------------------------------------------------------------

function ListView({ events, onEventClick }: { events: Ev[]; onEventClick: (i: Interview) => void }) {
  const sorted = [...events].sort((a, b) => a.start.getTime() - b.start.getTime());
  const groups = sorted.reduce<Record<string, Ev[]>>((acc, e) => {
    const key = e.start.toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    (acc[key] ||= []).push(e);
    return acc;
  }, {});

  if (sorted.length === 0) {
    return <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500">No interviews found.</div>;
  }

  return (
    <div className="cal-frame rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 sm:p-4 shadow-xs space-y-6">
      {Object.entries(groups).map(([date, items]) => (
        <div key={date} className="space-y-2">
          <h3 className="text-xs font-bold text-slate-400">{date}</h3>
          {items.map((ev) => {
            const m = displayMeta(ev);
            return (
              <div key={ev.id} onClick={() => onEventClick(ev)} className="group cursor-pointer rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 hover:shadow-md transition flex items-start gap-3">
                <div className={`mt-1 w-2.5 h-2.5 rounded-full ${m.dot}`} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900 dark:text-white truncate group-hover:text-[#072b53] dark:group-hover:text-amber-300">{ev.candidate?.fullName ?? 'Candidate'}</span>
                    <span className="shrink-0 inline-flex items-center gap-1.5">
                      <StageTag status={ev.candidate?.status} cancelled={ev.status === 'CANCELLED'} size="md" />
                      <span className={`px-1.5 py-px rounded text-[10px] font-semibold ${m.chip}`}>{m.label}</span>
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{ev.candidate?.appliedRole || ev.candidate?.department} · {ev.round === 'MR_ROUND' ? 'MR round' : 'HR round'} · {MODE_OPTIONS.find((o) => o.value === ev.mode)?.label ?? ev.mode}</div>
                  <div className="text-[11px] text-slate-500 inline-flex items-center gap-1 mt-0.5"><Clock className="w-3 h-3" /> {timeLabel(ev.start)}{ev.candidate?.phone ? ` · ${ev.candidate.phone}` : ''}</div>
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Day agenda modal — all interviews for one day, click a row for full detail
// ---------------------------------------------------------------------------

function DayAgendaModal({
  day,
  events,
  canManage,
  onClose,
  onSelect,
  onSchedule,
}: {
  day: Date;
  events: Ev[];
  canManage: boolean;
  onClose: () => void;
  onSelect: (i: Interview) => void;
  onSchedule: () => void;
}) {
  const title = day.toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
  // Sunday is the weekly holiday: nothing can be booked, so no Schedule button.
  const holiday = isSunday(day);
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/70 backdrop-blur-sm animate-overlay-in" onClick={onClose}>
      <div className="bg-white dark:bg-[#0f172a] rounded-t-2xl sm:rounded-2xl ring-1 ring-black/5 dark:ring-white/10 shadow-2xl w-full max-w-lg overflow-hidden max-h-[90dvh] sm:max-h-[85vh] flex flex-col animate-modal-in" onClick={(e) => e.stopPropagation()}>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0 bg-gradient-to-r from-[#072b53] to-[#0a3869]">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white inline-flex items-center gap-2">
              <CalendarIcon className="w-4 h-4 text-amber-400" /> {title}
            </h3>
            <p className="text-[11px] text-white/70 mt-0.5">
              {holiday && <span className="mr-1.5 rounded-full bg-white/15 px-1.5 py-px text-[10px] font-semibold text-white">Holiday</span>}
              {events.length} interview{events.length === 1 ? '' : 's'}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 p-1.5 rounded-lg text-white/70 hover:bg-white/10"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-3 space-y-2 overflow-y-auto">
          {events.length === 0 ? (
            holiday ? (
              <div className={`rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 ${SUNDAY_HATCH} py-8 px-4 text-center`}>
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">Sunday is a holiday</p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Interviews can't be scheduled on Sundays. Pick another day.</p>
              </div>
            ) : (
              <p className="text-sm text-slate-500 py-8 text-center">No interviews on this day.</p>
            )
          ) : (
            events.map((ev) => {
              const m = displayMeta(ev);
              return (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onSelect(ev)}
                  className="w-full text-left rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 hover:border-[#072b53]/40 dark:hover:border-amber-400/40 hover:shadow-md transition flex items-start gap-3"
                >
                  <div className="flex flex-col items-center shrink-0 w-14">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{timeLabel(ev.start)}</span>
                    <span className={`mt-1 w-2.5 h-2.5 rounded-full ${m.dot}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-slate-900 dark:text-white truncate">{ev.candidate?.fullName ?? 'Candidate'}</span>
                      <span className="shrink-0 inline-flex items-center gap-1.5">
                        <StageTag status={ev.candidate?.status} cancelled={ev.status === 'CANCELLED'} size="md" />
                        <span className={`px-1.5 py-px rounded text-[10px] font-semibold ${m.chip}`}>{m.label}</span>
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {ev.candidate?.appliedRole || ev.candidate?.department} · {ev.round === 'MR_ROUND' ? 'MR round' : 'HR round'} · {MODE_OPTIONS.find((o) => o.value === ev.mode)?.label ?? ev.mode}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-2">
                      {ev.candidate?.candidateCode && <span className="font-mono font-bold text-[#072b53] dark:text-amber-300">{ev.candidate.candidateCode}</span>}
                      {ev.candidate?.phone && <span>{ev.candidate.phone}</span>}
                    </div>
                    {ev.notes && <p className="text-[11px] text-slate-500 italic mt-1 line-clamp-2">“{ev.notes}”</p>}
                  </div>
                </button>
              );
            })
          )}
        </div>
        {canManage && !holiday && (
          <div className="px-4 sm:px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-slate-100 dark:border-slate-800 flex justify-end shrink-0">
            <button type="button" onClick={onSchedule} className="w-full sm:w-auto justify-center inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869]">
              <Plus className="w-4 h-4 text-amber-400" /> Schedule on this day
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Detail modal (view + actions)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Candidate journey: which round this interview was for vs. where they are now
// ---------------------------------------------------------------------------
const JOURNEY_STEPS: { key: 'REGISTERED' | 'HR_ROUND' | 'MR_ROUND' | 'SELECTED'; label: string }[] = [
  { key: 'REGISTERED', label: 'Walk-In' },
  { key: 'HR_ROUND', label: 'HR Round' },
  { key: 'MR_ROUND', label: 'MR Round' },
  { key: 'SELECTED', label: 'Selected' },
];

function CandidateJourney({ status, calledFor }: { status: CandidateStatus; calledFor: InterviewRoundType }) {
  // Rejections sit on the step where they happened.
  const rejectedAt = status === 'REJECTED_HR' ? 1 : status === 'REJECTED_MR' ? 2 : -1;
  const currentIdx =
    rejectedAt >= 0 ? rejectedAt : JOURNEY_STEPS.findIndex((s) => s.key === status);
  const calledIdx = calledFor === 'MR_ROUND' ? 2 : 1;
  const nowLabel =
    rejectedAt >= 0
      ? `Rejected at ${JOURNEY_STEPS[rejectedAt].label}`
      : JOURNEY_STEPS[currentIdx]?.label ?? status;

  return (
    <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wide">Journey</span>
        <span
          className={`text-[11px] font-bold ${
            rejectedAt >= 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[#072b53] dark:text-amber-300'
          }`}
        >
          Now: {nowLabel}
        </span>
      </div>
      <ol className="flex items-start">
        {JOURNEY_STEPS.map((step, i) => {
          const done = i < currentIdx;
          const isCurrent = i === currentIdx;
          const isRejected = isCurrent && rejectedAt >= 0;
          const isCalled = i === calledIdx;
          return (
            <li key={step.key} className="flex-1 flex flex-col items-center relative">
              {i > 0 && (
                <span
                  className={`absolute top-2.5 right-1/2 w-full h-0.5 ${
                    i <= currentIdx ? 'bg-[#072b53] dark:bg-amber-400' : 'bg-slate-200 dark:bg-slate-700'
                  }`}
                />
              )}
              <span
                className={`relative z-10 h-5 w-5 grid place-items-center rounded-full text-[10px] font-bold border-2 ${
                  isRejected
                    ? 'bg-rose-500 border-rose-500 text-white'
                    : isCurrent
                      ? 'bg-[#072b53] border-[#072b53] text-white dark:bg-amber-400 dark:border-amber-400 dark:text-slate-900 ring-4 ring-[#072b53]/15 dark:ring-amber-400/20'
                      : done
                        ? 'bg-[#072b53] border-[#072b53] text-white dark:bg-amber-400 dark:border-amber-400 dark:text-slate-900'
                        : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600 text-slate-400'
                }`}
              >
                {isRejected ? '✕' : done ? '✓' : i + 1}
              </span>
              <span
                className={`mt-1 text-[10px] text-center leading-tight ${
                  isCurrent ? 'font-bold text-slate-800 dark:text-white' : 'text-slate-500'
                }`}
              >
                {step.label}
              </span>
              {isCalled && (
                <span className="mt-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300">called for</span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function DetailModal({
  interview,
  canManage,
  onClose,
  act,
  confirm,
}: {
  interview: Interview;
  canManage: boolean;
  onClose: () => void;
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
  act: (fn: () => Promise<unknown>, okMsg: string) => Promise<void>;
}) {
  const m = displayMeta(interview);
  const start = new Date(interview.scheduledAt);
  const scheduled = interview.status === 'SCHEDULED';

  // Is this interview booked for a day later than today?
  const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const todayDay = (() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); })();
  const isFuture = startDay.getTime() > todayDay.getTime();
  const arrivedEarly = /^arrived early/i.test(interview.notes ?? '');

  // Marking arrived always records today; for a future booking confirm the move.
  const confirmArrival = () => {
    if (!isFuture) return Promise.resolve(true);
    const when = start.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
    return confirm({
      title: 'Mark as arrived today?',
      message: `This interview is booked for ${when}. Marking arrived means they came today, so it will be moved to today's date.`,
      confirmLabel: 'Yes, arrived today',
      tone: 'primary',
    });
  };

  // Reschedule from the detail view — works on phones (no drag there) and
  // across months, where dragging can't reach.
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const [rescheduling, setRescheduling] = useState(false);
  const [newDate, setNewDate] = useState(
    () => `${start.getFullYear()}-${pad2(start.getMonth() + 1)}-${pad2(start.getDate())}`,
  );
  const [newTime, setNewTime] = useState(() =>
    inOfficeHours(start.getHours(), start.getMinutes()) ? `${pad2(start.getHours())}:${pad2(start.getMinutes())}` : '',
  );
  const newDay = useMemo(() => {
    const [y, mo, d] = newDate.split('-').map(Number);
    return y && mo && d ? new Date(y, mo - 1, d) : null;
  }, [newDate]);
  const saveReschedule = async () => {
    if (!newDay || !isUsableTime(newTime)) {
      notifyError(OFFICE_HOURS_ERROR);
      return;
    }
    const [h, mi] = newTime.split(':').map(Number);
    const next = new Date(newDay);
    next.setHours(h, mi, 0, 0);
    if (next.getTime() === start.getTime()) {
      setRescheduling(false);
      return;
    }
    const who = interview.candidate?.fullName ?? 'this interview';
    const when = next.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const ok = await confirm({
      title: 'Reschedule interview?',
      message: `Move ${who} to ${when}. Their round and pipeline stage stay the same.`,
      confirmLabel: 'Reschedule',
      tone: 'primary',
    });
    if (!ok) return;
    await act(
      () => recruitmentApi.updateInterview(interview.id, { scheduledAt: next.toISOString() }),
      interview.status === 'NO_SHOW' ? 'Interview rebooked.' : 'Interview rescheduled.',
    );
  };

  const [linking, setLinking] = useState(false);
  const [linkCandidates, setLinkCandidates] = useState<Candidate[]>([]);
  const [linkId, setLinkId] = useState('');

  useEffect(() => {
    if (!linking || linkCandidates.length) return;
    recruitmentApi
      .getCandidates()
      .then((list) => setLinkCandidates(list.filter((c) => c.id !== interview.candidateId)))
      .catch(() => setLinkCandidates([]));
  }, [linking, linkCandidates.length, interview.candidateId]);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/70 backdrop-blur-sm animate-overlay-in" onClick={onClose}>
      <div className="relative bg-white dark:bg-[#0f172a] rounded-t-2xl sm:rounded-2xl ring-1 ring-black/5 dark:ring-white/10 shadow-2xl w-full max-w-md max-h-[92dvh] sm:max-h-[90vh] overflow-y-auto pb-[env(safe-area-inset-bottom)] animate-modal-in" onClick={(e) => e.stopPropagation()}>
        <span className={`absolute inset-x-0 top-0 h-1 ${m.bar}`} />
        <button type="button" onClick={onClose} aria-label="Close" className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 z-10"><X className="w-4 h-4" /></button>
        <div className="px-4 sm:px-5 pt-6 pb-4 pr-12 sm:pr-12 flex items-center gap-3 border-b border-slate-100 dark:border-slate-800">
          <div className={`h-11 w-11 shrink-0 grid place-items-center rounded-full font-bold ${m.bar} ${m.fg.replace(/line-through\S*|decoration-\S+/g, '')}`}>
            {(interview.candidate?.fullName ?? 'C').trim().charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="font-bold text-slate-900 dark:text-white truncate">{interview.candidate?.fullName ?? 'Candidate'}</div>
            <div className="text-xs text-slate-500 truncate">{interview.candidate?.appliedRole || interview.candidate?.department}</div>
            {interview.candidate?.candidateCode && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(interview.candidate!.candidateCode!);
                  notifySuccess('Candidate code copied');
                }}
                title="Copy candidate code"
                className="mt-1 inline-flex items-center gap-1 rounded bg-[#072b53]/10 dark:bg-amber-400/10 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#072b53] dark:text-amber-300 hover:bg-[#072b53]/15 dark:hover:bg-amber-400/20 transition-colors"
              >
                {interview.candidate.candidateCode}
                <Copy className="w-3 h-3" />
              </button>
            )}
          </div>
          <div className="ml-auto flex flex-col items-end gap-1 shrink-0">
            <span className={`px-2 py-1 rounded-md text-[11px] font-semibold ${m.chip}`}>{m.label}</span>
            {arrivedEarly && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
                <Clock className="w-3 h-3" /> Early
              </span>
            )}
          </div>
        </div>
        <div className="p-5 space-y-3">
          <dl className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
            <div className="flex justify-between gap-3"><dt className="shrink-0 text-slate-400">When</dt><dd>{start.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short' })} · {timeLabel(start)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="shrink-0 text-slate-400">Called for</dt><dd>{interview.round === 'MR_ROUND' ? 'MR round' : 'HR round'}</dd></div>
            <div className="flex justify-between gap-3"><dt className="shrink-0 text-slate-400">Arranged via</dt><dd>{MODE_OPTIONS.find((o) => o.value === interview.mode)?.label ?? interview.mode}</dd></div>
            <div className="flex justify-between gap-3"><dt className="shrink-0 text-slate-400">Team lead</dt><dd className={allottedTl(interview) ? 'font-semibold' : 'text-slate-400'}>{allottedTl(interview) ?? 'Not allotted yet'}</dd></div>
            {interview.interviewer && <div className="flex justify-between gap-3"><dt className="shrink-0 text-slate-400">Interviewer</dt><dd>{interview.interviewer}</dd></div>}
            {interview.candidate?.phone && <div className="flex justify-between gap-3"><dt className="shrink-0 text-slate-400">Phone</dt><dd>{interview.candidate.phone}</dd></div>}
          </dl>
          {interview.candidate?.status && (
            <CandidateJourney status={interview.candidate.status} calledFor={interview.round} />
          )}
          {interview.notes && <p className="text-xs text-slate-500 italic border-t border-slate-100 dark:border-slate-800 pt-2">“{interview.notes}”</p>}
        </div>
        {canManage && scheduled && linking && (
          <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 space-y-3 bg-slate-50/60 dark:bg-slate-950/40">
            <div>
              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Match the person who walked in / registered online
              </div>
              <p className="text-[11px] text-slate-500 mb-2">
                Pick the candidate record created from the walk-in form or online portal. The interview will be re-linked to them and marked arrived.
              </p>
              <SelectDropdown
                value={linkId}
                onChange={setLinkId}
                searchable
                placeholder={linkCandidates.length ? 'Search candidate…' : 'Loading candidates…'}
                options={linkCandidates.map((c) => ({
                  value: c.id,
                  label: c.fullName,
                  sublabel: `${c.phone} · ${c.appliedRole || c.department}`,
                }))}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setLinking(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
                Back
              </button>
              <button
                type="button"
                disabled={!linkId}
                onClick={() => {
                  void (async () => {
                    if (!(await confirmArrival())) return;
                    await act(async () => {
                      await recruitmentApi.updateInterview(interview.id, { candidateId: linkId });
                      await recruitmentApi.markInterviewArrived(interview.id);
                    }, 'Linked walk-in and marked arrived — verify & allot a TL to start HR round.');
                  })();
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Link & mark arrived
              </button>
            </div>
          </div>
        )}
        {canManage && rescheduling && (
          <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 space-y-2 bg-slate-50/60 dark:bg-slate-950/40">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">New date</label>
            <input
              type="date"
              min={`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}`}
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="w-full h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-700 dark:text-slate-200"
            />
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 pt-1">Time</label>
            <SlotPicker day={newDay} value={newTime} onChange={setNewTime} excludeCandidateId={interview.candidateId} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRescheduling(false)} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">
                Back
              </button>
              <button type="button" disabled={!isUsableTime(newTime)} onClick={() => void saveReschedule()} className="disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#072b53] text-white text-xs font-bold hover:bg-[#0a3869]">
                <CalendarClock className="w-3.5 h-3.5" /> Save new time
              </button>
            </div>
          </div>
        )}
        {canManage && interview.status === 'NO_SHOW' && !rescheduling && (
          <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
            <button type="button" onClick={() => setRescheduling(true)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#072b53] text-white text-xs font-bold hover:bg-[#0a3869]">
              <CalendarClock className="w-3.5 h-3.5" /> Rebook
            </button>
          </div>
        )}
        {canManage && (interview.status === 'SCHEDULED' || interview.status === 'ARRIVED') && !linking && !rescheduling && (
          <div className="px-5 py-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
            {scheduled && (
              <>
                <button type="button" onClick={() => { void (async () => { if (await confirmArrival()) await act(() => recruitmentApi.markInterviewArrived(interview.id), 'Marked arrived — verify & allot a TL to start HR round.'); })(); }} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Arrived
                </button>
                <button type="button" onClick={() => setRescheduling(true)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#072b53]/30 dark:border-amber-400/40 text-[#072b53] dark:text-amber-300 text-xs font-semibold hover:bg-[#072b53]/5 dark:hover:bg-amber-400/10">
                  <CalendarClock className="w-3.5 h-3.5" /> Reschedule
                </button>
                <button type="button" onClick={() => setLinking(true)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#072b53]/30 dark:border-amber-400/40 text-[#072b53] dark:text-amber-300 text-xs font-semibold hover:bg-[#072b53]/5 dark:hover:bg-amber-400/10">
                  Link walk-in
                </button>
                <button type="button" onClick={() => void act(() => recruitmentApi.updateInterview(interview.id, { status: 'NO_SHOW' }), 'Marked as no-show.')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40">
                  <UserX className="w-3.5 h-3.5" /> No show
                </button>
                <button type="button" onClick={() => void act(() => recruitmentApi.updateInterview(interview.id, { status: 'CANCELLED' }), 'Interview cancelled.')} className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800">
                  Cancel
                </button>
              </>
            )}
            {interview.status === 'ARRIVED' && canReschedule(interview) && (
              <button type="button" onClick={() => setRescheduling(true)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#072b53]/30 dark:border-amber-400/40 text-[#072b53] dark:text-amber-300 text-xs font-semibold hover:bg-[#072b53]/5 dark:hover:bg-amber-400/10">
                <CalendarClock className="w-3.5 h-3.5" /> Reschedule
              </button>
            )}
            {interview.status === 'ARRIVED' && (
              <span className="self-center text-[11px] text-slate-500 dark:text-slate-400">
                Marked as taken automatically once the candidate is selected or rejected.
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Schedule modal
// ---------------------------------------------------------------------------

function ScheduleModal({
  onClose,
  onScheduled,
  defaultDay,
  defaultHour,
}: {
  onClose: () => void;
  onScheduled: () => void;
  defaultDay: string;
  defaultHour?: number;
}) {
  const [mode, setMode] = useState<'NEW' | 'EXISTING'>('NEW');
  const [submitting, setSubmitting] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState<RecruitmentDepartment>('SALES');
  const [appliedRole, setAppliedRole] = useState('');

  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [candidateId, setCandidateId] = useState('');

  // Duplicate-name guard: look up existing candidates by name as HR types.
  const [nameMatches, setNameMatches] = useState<Candidate[]>([]);
  const debouncedName = useDebouncedValue(fullName);
  useEffect(() => {
    const q = debouncedName.trim();
    if (mode !== 'NEW' || q.length < 3) {
      setNameMatches([]);
      return;
    }
    let active = true;
    recruitmentApi
      .getCandidates({ search: q })
      .then((list) => {
        if (!active) return;
        const nq = q.toLowerCase();
        setNameMatches(list.filter((c) => c.fullName.toLowerCase().includes(nq)).slice(0, 5));
      })
      .catch(() => active && setNameMatches([]));
    return () => {
      active = false;
    };
  }, [debouncedName, mode]);

  const todayIso = useMemo(() => {
    const n = new Date();
    return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  }, []);
  const [date, setDate] = useState(() => (defaultDay && defaultDay >= todayIso ? defaultDay : todayIso));
  const scheduleDay = useMemo(() => {
    const [y, mo, d] = date.split('-').map(Number);
    return y && mo && d ? new Date(y, mo - 1, d) : null;
  }, [date]);
  const [time, setTime] = useState(defaultHour !== undefined ? `${String(defaultHour).padStart(2, '0')}:00` : '10:00');
  const [arrangedMode, setArrangedMode] = useState('PHONE');
  const [interviewer, setInterviewer] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (mode !== 'EXISTING' || candidates.length) return;
    recruitmentApi.getCandidates().then(setCandidates).catch(() => setCandidates([]));
  }, [mode, candidates.length]);

  async function submit() {
    if (!date || !isUsableTime(time)) {
      notifyError('Pick a date and a free time slot.');
      return;
    }
    if (date < todayIso) {
      notifyError('Cannot schedule an interview on a past date.');
      return;
    }
    const scheduledAt = new Date(`${date}T${time}`);
    if (Number.isNaN(scheduledAt.getTime())) {
      notifyError('Invalid date/time.');
      return;
    }
    if (!inOfficeHours(scheduledAt.getHours(), scheduledAt.getMinutes())) {
      notifyError(OFFICE_HOURS_ERROR);
      return;
    }
    const payload: ScheduleInterviewPayload = {
      scheduledAt: scheduledAt.toISOString(),
      mode: arrangedMode,
      interviewer: interviewer.trim() || undefined,
      notes: notes.trim() || undefined,
    };
    if (mode === 'EXISTING') {
      if (!candidateId) {
        notifyError('Select a candidate.');
        return;
      }
      payload.candidateId = candidateId;
    } else {
      if (!fullName.trim() || !phone.trim()) {
        notifyError('Name and phone are required.');
        return;
      }
      if (phone.trim().length !== 10) {
        notifyError('Phone number must be 10 digits.');
        return;
      }
      payload.fullName = fullName.trim();
      payload.phone = `+91 ${phone.trim()}`;
      payload.email = email.trim() || undefined;
      payload.department = department;
      payload.appliedRole = appliedRole.trim() || undefined;
    }
    setSubmitting(true);
    try {
      await recruitmentApi.scheduleInterview(payload);
      notifySuccess('Interview scheduled.');
      onScheduled();
    } catch (err: any) {
      notifyError(err?.message || 'Could not schedule the interview.');
    } finally {
      setSubmitting(false);
    }
  }

  const field = 'w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#072b53]/30';
  const label = 'block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/70 backdrop-blur-sm animate-overlay-in">
      <div className="bg-white dark:bg-[#0f172a] rounded-t-2xl sm:rounded-2xl ring-1 ring-black/5 dark:ring-white/10 shadow-2xl w-full max-w-lg overflow-hidden max-h-[94dvh] sm:max-h-[90vh] flex flex-col animate-modal-in">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 shrink-0 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-gradient-to-r from-[#072b53] to-[#0a3869]">
          <h3 className="text-sm font-bold text-white inline-flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-amber-400" /> Schedule Interview
          </h3>
          <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 p-1.5 rounded-lg text-white/70 hover:bg-white/10"><X className="w-4 h-4" /></button>
        </div>
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-semibold">
            <button type="button" onClick={() => setMode('NEW')} className={`px-3 py-1.5 rounded-lg ${mode === 'NEW' ? 'bg-white dark:bg-slate-950 text-[#072b53] dark:text-amber-300 shadow-sm' : 'text-slate-500'}`}>New candidate</button>
            <button type="button" onClick={() => setMode('EXISTING')} className={`px-3 py-1.5 rounded-lg ${mode === 'EXISTING' ? 'bg-white dark:bg-slate-950 text-[#072b53] dark:text-amber-300 shadow-sm' : 'text-slate-500'}`}>Existing candidate</button>
          </div>
          {mode === 'NEW' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className={label}>Full name *</label>
                <input className={field} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="e.g. Rohan Deshmukh" />
                {nameMatches.length > 0 && (
                  <div className="mt-2 rounded-lg border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 p-2.5">
                    <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                      {nameMatches.length} candidate{nameMatches.length === 1 ? '' : 's'} with a similar name already exist. Same person?
                    </p>
                    <div className="mt-1.5 space-y-1">
                      {nameMatches.map((c) => (
                        <div key={c.id} className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">{c.fullName}</span>
                            <span className="text-slate-500"> · {c.phone} · {c.appliedRole || c.department}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setMode('EXISTING');
                              setCandidateId(c.id);
                              setNameMatches([]);
                            }}
                            className="shrink-0 px-2 py-0.5 rounded-md bg-amber-600 text-white font-semibold hover:bg-amber-700"
                          >
                            Use this
                          </button>
                        </div>
                      ))}
                    </div>
                    <p className="text-[10px] text-amber-700/80 dark:text-amber-400/70 mt-1.5">Different person? Just keep filling the form to add a new candidate.</p>
                  </div>
                )}
              </div>
              <div>
                <label className={label}>Phone *</label>
                <div className="flex items-center w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus-within:ring-2 focus-within:ring-[#072b53]/30 overflow-hidden">
                  <span className="pl-3 pr-2 py-2 text-sm font-semibold text-slate-500 dark:text-slate-400 border-r border-slate-200 dark:border-slate-700 select-none">+91</span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="98765 43210"
                    className="flex-1 min-w-0 px-3 py-2 bg-transparent border-0 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-0"
                  />
                </div>
              </div>
              <div><label className={label}>Email</label><input className={field} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="optional" /></div>
              <div><label className={label}>Department</label><SelectDropdown value={department} onChange={(v) => setDepartment(v as RecruitmentDepartment)} options={[{ value: 'SALES', label: 'Sales' }, { value: 'DIGITAL', label: 'Digital' }]} /></div>
              <div><label className={label}>Applied role</label><input className={field} value={appliedRole} onChange={(e) => setAppliedRole(e.target.value)} placeholder="optional" /></div>
            </div>
          ) : (
            <div><label className={label}>Candidate *</label><SelectDropdown value={candidateId} onChange={setCandidateId} placeholder={candidates.length ? 'Select a candidate' : 'Loading candidates…'} options={candidates.map((c) => ({ value: c.id, label: `${c.fullName} · ${c.phone}` }))} /></div>
          )}
          <div className="h-px bg-slate-100 dark:bg-slate-800" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className={label}>Date *</label><input type="date" min={todayIso} className={field} value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div><label className={label}>Arranged via</label><SelectDropdown value={arrangedMode} onChange={setArrangedMode} options={MODE_OPTIONS} /></div>
            <div className="sm:col-span-2">
              <label className={label}>Time *</label>
              <SlotPicker
                day={scheduleDay}
                value={time}
                onChange={setTime}
                excludeCandidateId={mode === 'EXISTING' ? candidateId || undefined : undefined}
              />
            </div>
            <div className="sm:col-span-2 flex items-center gap-1.5 rounded-lg bg-[#072b53]/5 dark:bg-amber-400/5 border border-[#072b53]/15 dark:border-amber-400/20 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
              <Users className="w-3.5 h-3.5 text-[#072b53] dark:text-amber-400 shrink-0" />
              Candidate is added to <span className="font-bold">Walk-In Registered</span> on this date. Their round is set when they arrive and a TL is allotted.
            </div>
            <div className="sm:col-span-2"><label className={label}>Interviewer</label><input className={field} value={interviewer} onChange={(e) => setInterviewer(e.target.value)} placeholder="optional" /></div>
            <div className="sm:col-span-2"><label className={label}>Notes</label><LimitedTextarea className={`${field} min-h-[64px]`} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Called in, coming tomorrow morning." /></div>
          </div>
        </div>
        <div className="px-4 sm:px-5 py-3 sm:py-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2.5">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800">Cancel</button>
          <button type="button" disabled={submitting || !date || date < todayIso} onClick={() => void submit()} className="px-4 py-2 rounded-lg text-xs font-bold text-white bg-[#072b53] hover:bg-[#0a3869] disabled:opacity-60 inline-flex items-center gap-2">
            {submitting && <RefreshCw className="w-3.5 h-3.5 animate-spin" />} Schedule
          </button>
        </div>
      </div>
    </div>
  );
}
