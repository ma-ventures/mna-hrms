import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Building2,
  CalendarOff,
  Clock3,
  Coffee,
  Fingerprint,
  Home,
  LogOut,
  MapPin,
  Palmtree,
  RefreshCw,
  Settings2,
  PencilLine,
  Smartphone,
  UserCheck,
  UserX,
} from 'lucide-react';
import { DataTable, FROM_MEDIUM, FROM_WIDE } from '../../../components/ui/DataTable';
import { CardId, ListCard } from '../../../components/ui/ListCard';
import { notifyError } from '../../../services/toast';
import { liveApi, type LiveBoard, type LiveRow, type LiveState } from '../live.api';
import { istToday } from './DailyPresenceBoard';
import { LiveDayDrawer } from './LiveDayDrawer';
import { ExitAlert } from './ExitAlert';
import { isListedStaff } from '../staffFilter';

import { CONTROL, DateNav, DepartmentTag, FootNote, SearchBox, SelectBox, TabStrip, TOOLBAR, type StripTab } from './attendanceUi';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';
import { Tooltip } from '../../../components/ui/Tooltip';
import { useBiometricPhotos, useIdCardPhotos } from './BiometricAvatar';
import { LiveRowCard } from './LiveRowCard';
import { shiftDay } from './attendanceUi';
import { useSwipeDays } from '../../../hooks/useSwipeDays';
import { exitedButPunching, hasIssue, hasPunched } from '../liveIssues';

const TZ = 'Asia/Kolkata';
const REFRESH_MS = 60_000;

export function liveTime(iso?: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true });
}

export function hoursLabel(minutes: number): string {
  if (!minutes) return '—';
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export function initials(name = ''): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || '?'
  );
}

type Meta = { label: string; pastLabel?: string; tone: string; dot: string; icon: typeof UserCheck };

/** How each state looks: a soft tint in both themes, never a solid block. */
export const STATE_META: Record<LiveState, Meta> = {
  IN_OFFICE: { label: 'In office', tone: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-900', dot: 'bg-sky-500', icon: Building2 },
  ON_SITE: { label: 'On site', tone: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900', dot: 'bg-emerald-500', icon: MapPin },
  ON_BREAK: { label: 'On break', tone: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900', dot: 'bg-amber-500', icon: Coffee },
  DAY_ENDED: { label: 'Checked out', pastLabel: 'Worked', tone: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-700', dot: 'bg-slate-400', icon: LogOut },
  PRESENT: { label: 'Punched in', pastLabel: 'Present', tone: 'bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-900', dot: 'bg-teal-500', icon: UserCheck },
  NOT_IN_YET: { label: 'Not in yet', tone: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-900', dot: 'bg-violet-400', icon: Clock3 },
  ON_LEAVE: { label: 'On leave', tone: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-900', dot: 'bg-indigo-400', icon: Palmtree },
  WFH: { label: 'WFH', tone: 'bg-cyan-50 text-cyan-700 border-cyan-200 dark:bg-cyan-950/40 dark:text-cyan-300 dark:border-cyan-900', dot: 'bg-cyan-500', icon: Home },
  WEEK_OFF: { label: 'Week off', tone: 'bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-800', dot: 'bg-slate-300', icon: CalendarOff },
  ABSENT: { label: 'Absent', tone: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900', dot: 'bg-rose-500', icon: UserX },
};

const CARD_ORDER: LiveState[] = ['IN_OFFICE', 'ON_SITE', 'ON_BREAK', 'PRESENT', 'DAY_ENDED', 'NOT_IN_YET', 'ON_LEAVE', 'WFH', 'ABSENT', 'WEEK_OFF'];
const NO_DEPT = 'No department';

/** "App" or "Machine", with a note when an app person's day came from the machine instead. */
/**
 * Where today's punches actually came from, for the source filter: a CRM-app person with no
 * app punch today is on machine punches (fingerprint icon), so they count as machine. With no
 * punch yet, or an HR correction, it's the person's setting.
 */
export function punchSource(row: Pick<LiveRow, 'source' | 'recordSource'>): 'CRM' | 'MACHINE' {
  if (row.recordSource === 'MACHINE' || row.recordSource === 'CRM') return row.recordSource;
  return row.source === 'CRM' ? 'CRM' : 'MACHINE';
}

export function SourceBadge({ row }: { row: Pick<LiveRow, 'source' | 'recordSource'> }) {
  const app = row.source === 'CRM';
  const fallback = app && row.recordSource === 'MACHINE';
  return (
    <Tooltip
      content={
        row.recordSource === 'HR'
          ? 'Times for this day were corrected by HR.'
          : fallback
          ? 'Normally punches in the CRM app. There was no app punch today, so the office biometrics machine punches are used.'
          : app
            ? 'Attendance comes from the CRM app.'
            : 'Attendance comes from the office biometrics machine.'
      }
    >
      <span
        tabIndex={0}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-[#072b53]/30 ${
          fallback
            ? 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900'
            : app
              ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900'
              : 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-700'
        }`}
      >
        {/* The icon and words say where today's punches actually came from. */}
        {app && !fallback ? <Smartphone className="w-3 h-3" /> : <Fingerprint className="w-3 h-3" />}
        {fallback ? 'Biometric machine' : app ? 'CRM app' : 'Biometric machine'}
        {fallback && <span className="font-semibold opacity-80">· no CRM app punch today</span>}
      </span>
    </Tooltip>
  );
}

type StatusTab = 'ALL' | LiveState | 'LATE' | 'ISSUES';

type SortBy = 'LATEST' | 'NAME' | 'STATUS';

/** Size of the person card shown when resting on a row, px. */
const ROW_CARD_W = 208;

/** Time of someone's most recent punch (in, out, app check-in or break), 0 when none. */
function lastPunchMs(r: LiveRow): number {
  const times = [r.firstIn, r.lastOut, r.openSession?.inAt, r.openBreak?.startAt]
    .filter((t): t is string => !!t)
    .map((t) => new Date(t).getTime());
  return times.length ? Math.max(...times) : 0;
}


/** Soft tints for the count pills of the status tabs. */
const PILL: Partial<Record<StatusTab, string>> = {
  IN_OFFICE: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
  ON_SITE: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
  ON_BREAK: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  PRESENT: 'bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
  NOT_IN_YET: 'bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300',
  ABSENT: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
  LATE: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
  ISSUES: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
};

/**
 * Live attendance: everyone the viewer may see, with where they are right now
 * (CRM app: in office / on site / on break; machine: punched in) and the day so far.
 * Laid out like the CRM's Attendance page: status tabs, one toolbar, then the list.
 * Today refreshes itself every minute; any earlier date can be opened.
 */
export function LiveAttendanceBoard({
  viewSwitch,
  teamOnly,
  canEditSettings,
  canSeeUnmapped,
}: {
  /** The page's People / Map switch, shown at the end of the status tabs. */
  viewSwitch?: ReactNode;
  /** A Team Lead's view: their team, not themselves. */
  teamOnly?: boolean;
  /** HR Admin / Super Admin can change someone's office and attendance source. */
  canEditSettings?: boolean;
  /** HR roles see CRM codes that match nobody in HRMS. */
  canSeeUnmapped?: boolean;
}) {
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  const [date, setDate] = useState(istToday);
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [dept, setDept] = useState<string>('ALL');
  const [sort, setSort] = useState<SortBy>('LATEST');
  // Resting the mouse anywhere on a row shows that person's card beside the Employee column.
  const [card, setCard] = useState<{ row: LiveRow } | null>(null);
  const cardTimer = useRef<number | undefined>(undefined);
  // The card sits in the bottom-right corner, out of the table's way. It opens after a
  // short pause (so sweeping the pointer across rows doesn't flash it) and, once open,
  // follows the pointer from row to row at once.
  const cardOpen = useRef(false);
  cardOpen.current = !!card;
  const hoverRow = (_tr: HTMLTableRowElement, row: LiveRow) => {
    window.clearTimeout(cardTimer.current);
    if (cardOpen.current) setCard({ row });
    else cardTimer.current = window.setTimeout(() => setCard({ row }), 80);
  };
  /** Leaving a row: wait a moment, so moving straight onto the next row keeps the card up. */
  const leaveRow = useCallback(() => {
    window.clearTimeout(cardTimer.current);
    cardTimer.current = window.setTimeout(() => setCard(null), 120);
  }, []);
  /** Clicking or scrolling: close at once. */
  const closeCard = useCallback(() => {
    window.clearTimeout(cardTimer.current);
    setCard(null);
  }, []);
  useEffect(() => {
    if (!card) return;
    window.addEventListener('scroll', closeCard, true);
    return () => window.removeEventListener('scroll', closeCard, true);
  }, [card, closeCard]);
  useEffect(() => () => window.clearTimeout(cardTimer.current), []);
  // The card's home is the bottom-right corner. While the pointer is over that spot (e.g. to
  // reach a button beneath it) the card slides just to its left, and slides back home as soon
  // as the pointer leaves.
  const cardEl = useRef<HTMLDivElement>(null);
  const [cardAside, setCardAside] = useState(false);
  useEffect(() => {
    if (!card) return;
    const onMove = (e: PointerEvent) => {
      const el = cardEl.current;
      if (!el) return;
      const pad = 12;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const home = { left: window.innerWidth - 24 - w, top: window.innerHeight - 24 - h };
      const overHome =
        e.clientX >= home.left - pad && e.clientX <= home.left + w + pad && e.clientY >= home.top - pad && e.clientY <= home.top + h + pad;
      setCardAside(overHome);
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, [card]);
  const [tab, setTab] = useState<StatusTab>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'CRM' | 'MACHINE'>('ALL');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<LiveRow | null>(null);
  const [unmapped, setUnmapped] = useState<Array<{ code: string; events: number }>>([]);
  const today = istToday();
  // Phones: swipe sideways to step through the days.
  const swipeRef = useRef<HTMLDivElement>(null);
  useSwipeDays(swipeRef, () => setDate(shiftDay(date, -1)), () => setDate(shiftDay(date, 1)), date < today);
  const isToday = date === today;

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        setBoard(await liveApi.getLive({ startDate: date, ...(teamOnly ? { team: true } : {}) }));
        setUpdatedAt(new Date());
      } catch (err) {
        if (!quiet) notifyError(err instanceof Error ? err.message : 'Could not load live attendance');
      } finally {
        setLoading(false);
      }
    },
    [date, teamOnly],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Today keeps itself fresh; a past day doesn't change.
  useEffect(() => {
    if (!isToday) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [isToday, load]);

  useEffect(() => {
    if (!canSeeUnmapped) return;
    liveApi
      .getUnmappedCrm()
      .then((r) => setUnmapped(r ?? []))
      .catch(() => setUnmapped([]));
  }, [canSeeUnmapped, board?.crmLastData]);

  // Only people who have punched this day: no absent, on leave or not-in-yet rows.
  const rows = useMemo(
    () => (board?.rows ?? []).filter((r) => isListedStaff(r.user.employeeId) && hasPunched(r)),
    [board],
  );
  const departments = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.user.department ?? NO_DEPT, (m.get(r.user.department ?? NO_DEPT) ?? 0) + 1);
    return [...m].sort((a, b) => (a[0] === NO_DEPT ? 1 : b[0] === NO_DEPT ? -1 : a[0].localeCompare(b[0])));
  }, [rows]);

  // Department, source and search narrow the list; the tab counts follow them.
  const narrowed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (dept === 'ALL' || (r.user.department ?? NO_DEPT) === dept) &&
        (sourceFilter === 'ALL' || punchSource(r) === sourceFilter) &&
        (!q || r.user.name.toLowerCase().includes(q) || r.user.employeeId.toLowerCase().includes(q)),
    );
  }, [rows, dept, sourceFilter, query]);

  const counts = useMemo(() => {
    const m = new Map<StatusTab, number>([['ALL', narrowed.length]]);
    for (const r of narrowed) {
      m.set(r.state, (m.get(r.state) ?? 0) + 1);
      if (r.isLate) m.set('LATE', (m.get('LATE') ?? 0) + 1);
      if (hasIssue(r)) m.set('ISSUES', (m.get('ISSUES') ?? 0) + 1);
    }
    return m;
  }, [narrowed]);

  const visible = useMemo(() => {
    const order = new Map(CARD_ORDER.map((s, i) => [s, i]));
    return narrowed
      .filter((r) => tab === 'ALL' || (tab === 'LATE' ? r.isLate : tab === 'ISSUES' ? hasIssue(r) : r.state === tab))
      .sort((a, b) => {
        const byName = a.user.name.localeCompare(b.user.name);
        if (sort === 'NAME') return byName;
        if (sort === 'LATEST') return lastPunchMs(b) - lastPunchMs(a) || byName;
        return order.get(a.state)! - order.get(b.state)! || byName;
      });
  }, [narrowed, tab, sort]);

  const label = (s: LiveState) => (!isToday && STATE_META[s].pastLabel) || STATE_META[s].label;
  const machineCount = rows.filter((r) => r.source === 'MACHINE').length;

  // Tabs with nobody in them are hidden (Everyone, and the one in use, always stay).
  const tabs: Array<StripTab<StatusTab>> = [
    { key: 'ALL' as StatusTab, label: 'All punches' },
    ...CARD_ORDER.map((s) => ({ key: s as StatusTab, label: label(s) })),
    { key: 'LATE' as StatusTab, label: 'Late', title: `First punch after ${board?.rows[0]?.cutoffLabel ?? 'the cut-off'}` },
    { key: 'ISSUES' as StatusTab, label: 'Needs a look', title: 'Left but still punching, open flags, outside the site, forgot to check out, long breaks' },
  ]
    .map((t) => ({ ...t, count: counts.get(t.key) ?? 0, tone: PILL[t.key] }))
    .filter((t) => t.key === 'ALL' || t.key === tab || t.count > 0);

  /** One line under the state: where they are, on break since when, and so on. */
  const detailOf = (r: LiveRow) =>
    r.openBreak
      ? `${r.openBreak.type} since ${liveTime(r.openBreak.startAt)}`
      : r.openSession
        ? `${r.openSession.siteName ?? (r.openSession.kind === 'office' ? 'Office' : 'Site')} since ${liveTime(r.openSession.inAt)}`
        : r.state === 'NOT_IN_YET'
          ? `Late after ${r.cutoffLabel}`
          : r.sessions > 1
            ? `${r.sessions} visits`
            : null;

  const renderFirstIn = (r: LiveRow) => (
    <>
      {liveTime(r.firstIn)}
      {r.isLate && (
        <Tooltip content={`First punch after the ${r.cutoffLabel} cutoff.`} className="ml-1.5">
          <span tabIndex={0} className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 text-[10px] font-bold outline-none focus-visible:ring-2 focus-visible:ring-amber-400/40">
            Late
          </span>
        </Tooltip>
      )}
    </>
  );

  const renderAlerts = (r: LiveRow) =>
    hasIssue(r) && (
      <div className="flex flex-wrap gap-1">
        {exitedButPunching(r) && <ExitAlert exit={r.afterExit!} compact />}
        {r.flags.open > 0 && <Alert tone="rose">{r.flags.open} open flag{r.flags.open > 1 ? 's' : ''}</Alert>}
        {r.outsideFence && <Alert tone="rose">Punched away from site</Alert>}
        {r.autoClosed && <Alert tone="amber">Forgot to check out</Alert>}
        {r.breaksOverCap > 0 && <Alert tone="amber">Long break</Alert>}
      </div>
    );

  const renderState = (r: LiveRow) => {
    const M = STATE_META[r.state];
    return isToday && punchOf(r).key === 'out' && r.state === 'PRESENT' ? (
      <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-bold ${PUNCHED_OUT_TONE}`}>
        <span className="w-1.5 h-1.5 rounded-full bg-blue-500" />
        Punched out
      </span>
    ) : (
      <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-bold ${M.tone}`}>
        <span className={`w-1.5 h-1.5 rounded-full ${M.dot} ${isToday && ['IN_OFFICE', 'ON_SITE', 'ON_BREAK'].includes(r.state) ? 'animate-pulse' : ''}`} />
        {label(r.state)}
      </span>
    );
  };

  /** Phones: who, where they are now, then the day's times. */
  const renderCard = (r: LiveRow) => {
    const detail = detailOf(r);
    return (
      <ListCard
        photo={
          <PersonPhoto
            name={r.user.name}
            sources={[r.user.photoUrl, idPhotos.get(r.user.id), bioPhotos.get(r.user.id)]}
            className="w-10 h-10 rounded-full object-cover shrink-0 ring-1 ring-slate-200 dark:ring-slate-700 text-xs"
            initialsClassName="bg-[#072b53] text-white font-bold"
          />
        }
        title={r.user.name}
        onOpen={() => {
          closeCard();
          setOpen(r);
        }}
        tags={
          <>
            <SourceIcon row={r} />
            <CardId>{r.user.employeeId}</CardId>
            {r.office === 'PUNE' && <span>Pune</span>}
            {r.user.department && (
              <span className="flex min-w-0">
                <DepartmentTag name={r.user.department} />
              </span>
            )}
          </>
        }
        aside={renderState(r)}
        fields={[
          { label: 'First in', value: renderFirstIn(r) },
          { label: 'Last out', value: liveTime(r.lastOut) },
          { label: 'Hours', value: hoursLabel(r.workedMinutes) },
        ]}
      >
        {(detail || hasIssue(r)) && (
          <div className="space-y-1.5 [&_span]:shrink [&_span]:whitespace-normal">
            {detail && <p className="text-[11px] text-slate-500 dark:text-slate-400 first-letter:uppercase">{detail}</p>}
            {renderAlerts(r)}
          </div>
        )}
      </ListCard>
    );
  };

  return (
    <div ref={swipeRef} className="flex-1 min-h-0 flex flex-col [&>*]:shrink-0 [&>*:not(:first-child)]:animate-view-in">
      {/* Status tabs (the Map view's header row matches this height, so the switch stays put) */}
      <div className="live-view-bar flex items-center gap-2 px-2 max-sm:px-3 border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex-1 min-w-0">
          <TabStrip tabs={tabs} active={tab} onSelect={setTab} size="sm" phoneMenu />
        </div>
        {viewSwitch}
      </div>

      {/* Toolbar */}
      {/* Phones: two equal columns, the same as the row above. */}
      <div className={TOOLBAR}>
        <DateNav value={date} max={today} onChange={setDate} />
        {/* Phones: day and refresh, then the search with the sort order, then both filters. */}
        <div className="max-sm:order-1 max-sm:w-full max-sm:grid max-sm:grid-cols-2 gap-2 sm:contents max-sm:[&>*]:w-full! max-sm:[&>*]:min-w-0! max-sm:[&>*:first-child]:-order-1 max-sm:[&>*:last-child]:-order-1">
        <SearchBox value={query} onChange={setQuery} placeholder="Search name or ID" />
        <SelectBox
          label="Department"
          value={dept}
          onChange={setDept}
          options={[
            { value: 'ALL', label: `All departments (${rows.length})` },
            ...departments.map(([name, n]) => ({ value: name, label: `${name} (${n})` })),
          ]}
        />
        <SelectBox
          label="Punches from"
          value={sourceFilter}
          onChange={setSourceFilter}
          width="w-36"
          options={[
            { value: 'ALL', label: 'App and machine' },
            { value: 'CRM', label: 'CRM app' },
            { value: 'MACHINE', label: 'Biometric machine' },
          ]}
        />
        <SelectBox
          label="Sort by"
          value={sort}
          onChange={setSort}
          width="w-40"
          options={[
            { value: 'LATEST', label: 'Latest punch first' },
            { value: 'NAME', label: 'Name (A–Z)' },
            { value: 'STATUS', label: 'Status' },
          ]}
        />
        </div>
        <div className="ml-auto flex items-center gap-2">
          {updatedAt && (
            <span className="hidden 2xl:inline text-[11px] text-slate-500 dark:text-slate-400">
              {isToday && <span className="inline-block w-1.5 h-1.5 mr-1.5 rounded-full bg-emerald-500 animate-pulse align-middle" />}
              Updated {liveTime(updatedAt.toISOString())}
            </span>
          )}
          <Tooltip content={updatedAt ? `Refresh now (updated ${liveTime(updatedAt.toISOString())})` : 'Refresh now'}>
          <button
            type="button"
            aria-label="Refresh"
            onClick={() => void load()}
            disabled={loading}
            className={`${CONTROL} w-9 inline-flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          </Tooltip>
        </div>
      </div>

      {(unmapped.length > 0 || board?.holiday) && (
        <div data-tour="live-notices" className="px-3 py-2 space-y-1.5 border-b border-slate-200/80 dark:border-slate-800">
          {board?.holiday && (
            <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">Company holiday: {board.holiday}</p>
          )}
          {unmapped.length > 0 && (
            <p className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                App punches came in for employee IDs that nobody in HRMS has:{' '}
                <span className="font-bold">{unmapped.map((u) => u.code).join(', ')}</span>. They are kept and will count
                once the ID matches an employee here.
              </span>
            </p>
          )}
        </div>
      )}

      {/* People */}
      <DataTable
        label="People"
        rows={visible}
        rowKey={(r) => r.user.id}
        loading={loading && !board}
        skeletonRows={12}
        renderCard={renderCard}
        onRowClick={(r) => {
          closeCard();
          setOpen(r);
        }}
        onRowEnter={hoverRow}
        onRowLeave={leaveRow}
        empty={rows.length ? 'Nobody matches these filters.' : 'Nobody has punched in for this day yet.'}
        columns={[
          {
            key: 'employee',
            header: 'Employee',
            className: 'pl-3 pr-2',
            cell: (r) => (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="shrink-0">
                  <PersonPhoto
                    name={r.user.name}
                    sources={[r.user.photoUrl, idPhotos.get(r.user.id), bioPhotos.get(r.user.id)]}
                    className="w-8 h-8 rounded-full object-cover shrink-0 ring-1 ring-slate-200 dark:ring-slate-700 text-[11px]"
                    initialsClassName="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-bold"
                  />
                </span>
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      closeCard();
                      setOpen(r);
                    }}
                    className="block max-w-full truncate text-left font-semibold text-slate-900 dark:text-white cursor-pointer"
                  >
                    {r.user.name}
                  </button>
                  <div className="flex items-center gap-x-1.5 text-[11px] text-slate-500 dark:text-slate-400 min-w-0">
                    <SourceIcon row={r} />
                    <span className="w-[4.25rem] shrink-0 tabular-nums">{r.user.employeeId}</span>
                    {r.user.department && (
                      <span className="flex min-w-0">
                        <DepartmentTag name={r.user.department} />
                      </span>
                    )}
                    {r.office === 'PUNE' && <span className="shrink-0">Pune</span>}
                  </div>
                  <div className="@5xl:hidden mt-0.5 empty:hidden">{renderAlerts(r)}</div>
                </div>
              </div>
            ),
          },
          {
            key: 'state',
            header: isToday ? 'Right now' : 'Day',
            className: 'px-3 w-[24%] @5xl:w-[20%]',
            cell: (r) => {
              const detail = detailOf(r);
              return (
                <div className="min-w-0">
                  {renderState(r)}
                  {detail && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 first-letter:uppercase truncate" title={detail}>
                      {detail}
                    </p>
                  )}
                </div>
              );
            },
          },
          {
            key: 'firstIn',
            header: 'First in',
            className: `${FROM_MEDIUM} px-2 w-32 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap`,
            cell: renderFirstIn,
          },
          {
            key: 'lastOut',
            header: 'Last out',
            className: `${FROM_MEDIUM} px-2 w-24 text-slate-700 dark:text-slate-200 whitespace-nowrap`,
            cell: (r) => liveTime(r.lastOut),
          },
          {
            key: 'hours',
            header: 'Hours',
            className: `${FROM_MEDIUM} px-2 w-20 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap tabular-nums`,
            cell: (r) => hoursLabel(r.workedMinutes),
          },
          {
            key: 'issues',
            header: 'Needs a look',
            className: `${FROM_WIDE} px-2 w-[20%]`,
            cell: renderAlerts,
          },
          ...(canEditSettings
            ? [
                {
                  key: 'settings',
                  header: <span className="sr-only">Settings</span>,
                  className: 'pl-0 pr-2 w-10 text-right',
                  cell: (r: LiveRow) => (
                    <Tooltip content="Open the day and attendance settings">
                      <button
                        type="button"
                        aria-label={`Attendance settings for ${r.user.name}`}
                        onClick={() => {
                          closeCard();
                          setOpen(r);
                        }}
                        className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Settings2 className="w-3.5 h-3.5" />
                      </button>
                    </Tooltip>
                  ),
                },
              ]
            : []),
        ]}
      />

      <div className="hidden sm:block">
      <FootNote>
        <Smartphone className="inline w-3 h-3 -mt-0.5" /> CRM app (arrives within a minute) ·{' '}
        <Fingerprint className="inline w-3 h-3 -mt-0.5" /> office biometrics machine (every 15 minutes
        {machineCount > 0 && board?.machineLastData ? `, last at ${liveTime(board.machineLastData)}` : ''}). Click a row for
        the full day. Final status and hours are settled overnight.
      </FootNote>
      </div>

      {open && (
        <LiveDayDrawer
          row={open}
          date={date}
          onClose={() => setOpen(null)}
          onSettingsSaved={canEditSettings ? () => void load(true) : undefined}
        />
      )}
      {card &&
        createPortal(
          <div
            ref={cardEl}
            role="presentation"
            style={{
              right: cardAside ? 24 + ROW_CARD_W + 16 : 24,
              bottom: 24,
              width: ROW_CARD_W,
              transition: 'right 0.25s cubic-bezier(0.2, 0.8, 0.2, 1)',
            }}
            className="photo-preview-in pointer-events-none fixed z-[9999] rounded-2xl border border-white/80 bg-white p-2 ring-1 ring-slate-900/5 shadow-[0_2px_4px_rgba(15,23,42,0.06),0_12px_24px_-6px_rgba(15,23,42,0.18),0_32px_56px_-16px_rgba(7,43,83,0.35)] dark:border-slate-700 dark:bg-slate-900 dark:ring-white/5 dark:shadow-[0_2px_4px_rgba(0,0,0,0.3),0_16px_40px_-8px_rgba(0,0,0,0.6)]"
          >
            <LiveRowCard
              row={card.row}
              date={date}
              photoSources={[card.row.user.photoUrl, idPhotos.get(card.row.user.id), bioPhotos.get(card.row.user.id)]}
              timeLabel={`In ${liveTime(card.row.firstIn)} · Out ${liveTime(card.row.lastOut)}`}
            />
          </div>,
          document.body,
        )}

    </div>
  );
}

const PUNCHED_OUT_TONE = 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900';

type PunchKey = 'late' | 'out' | 'in' | 'none';

/**
 * Where someone's punches stand, one rule for the icon colour and the status pill:
 * out when the last punch is an out and they aren't in an open app session or break,
 * in once they have punched, late wins for the icon colour.
 */
function punchOf(row: Pick<LiveRow, 'firstIn' | 'lastOut' | 'isLate' | 'state'>): { key: PunchKey; text: string } {
  const inSession = row.state === 'IN_OFFICE' || row.state === 'ON_SITE' || row.state === 'ON_BREAK';
  if (row.lastOut && !inSession) return { key: 'out', text: 'Punched out' };
  if (row.firstIn) return { key: 'in', text: 'Punched in' };
  return { key: 'none', text: 'No punch yet' };
}

const PUNCH_ICON_TONE: Record<PunchKey, string> = {
  late: 'text-orange-500 dark:text-orange-400',
  out: 'text-blue-600 dark:text-blue-400',
  in: 'text-emerald-600 dark:text-emerald-400',
  none: 'text-slate-400 dark:text-slate-500',
};

/**
 * Small phone or fingerprint icon for where someone's punches come from, coloured by
 * their punch today: green punched in, blue punched out, orange late, grey no punch yet.
 */
function SourceIcon({ row }: { row: Pick<LiveRow, 'source' | 'recordSource' | 'firstIn' | 'lastOut' | 'isLate' | 'state' | 'cutoffLabel'> }) {
  const app = row.source === 'CRM';
  const byHr = row.recordSource === 'HR';
  const fallback = app && row.recordSource === 'MACHINE';
  const Icon = byHr ? PencilLine : app && !fallback ? Smartphone : Fingerprint;
  const punch = punchOf(row);
  const tone = PUNCH_ICON_TONE[row.isLate && punch.key !== 'none' ? 'late' : punch.key];
  const where = byHr
    ? 'Times corrected by HR.'
    : fallback
    ? 'Set to the CRM app, but no app punches today, so the office biometrics machine punches are used.'
    : app
      ? 'Punches come from the CRM app.'
      : 'Punches come from the office biometrics machine.';
  return (
    <Tooltip
      className="shrink-0"
      content={
        <>
          <p className="font-semibold">
            {punch.text}
            {row.isLate && punch.key !== 'none' ? ` · late (after ${row.cutoffLabel})` : ''}
          </p>
          <p className="text-white/75">{where}</p>
        </>
      }
    >
      <span tabIndex={0} className={`outline-none rounded focus-visible:ring-2 focus-visible:ring-[#072b53]/30 ${tone}`}>
        <Icon className="w-3 h-3" aria-hidden />
        <span className="sr-only">{punch.text}</span>
      </span>
    </Tooltip>
  );
}

/** Department as a small tag: grey for Digital, indigo for Sales, neutral for the rest. */
function Alert({ tone, children }: { tone: 'rose' | 'amber'; children: ReactNode }) {
  return (
    <span
      className={`px-1.5 py-0.5 rounded border text-[10px] font-bold @min-[44rem]:whitespace-nowrap ${
        tone === 'rose'
          ? 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900'
          : 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900'
      }`}
    >
      {children}
    </span>
  );
}
