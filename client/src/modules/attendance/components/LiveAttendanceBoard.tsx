import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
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
  Smartphone,
  UserCheck,
  UserX,
} from 'lucide-react';
import { DataTable, FROM_MEDIUM, FROM_WIDE } from '../../../components/ui/DataTable';
import { notifyError } from '../../../services/toast';
import { liveApi, type LiveBoard, type LiveRow, type LiveState } from '../live.api';
import { istToday } from './DailyPresenceBoard';
import { LiveDayDrawer } from './LiveDayDrawer';
import { AttendanceSettingsModal } from './AttendanceSettingsModal';
import { CONTROL, DateNav, FootNote, SearchBox, SelectBox, TabStrip, TOOLBAR, type StripTab } from './attendanceUi';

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
export function SourceBadge({ row }: { row: Pick<LiveRow, 'source' | 'recordSource'> }) {
  const app = row.source === 'CRM';
  const fallback = app && row.recordSource === 'MACHINE';
  return (
    <span
      title={
        fallback
          ? 'Attendance comes from the CRM app, but there was no app punch today, so the machine punches are used'
          : app
            ? 'Attendance comes from the CRM app'
            : 'Attendance comes from the office machine'
      }
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap ${
        app
          ? 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900'
          : 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-700'
      }`}
    >
      {app ? <Smartphone className="w-3 h-3" /> : <Fingerprint className="w-3 h-3" />}
      {app ? 'App' : 'Machine'}
      {fallback && <span className="font-semibold opacity-80">· machine today</span>}
    </span>
  );
}

type StatusTab = 'ALL' | LiveState | 'LATE' | 'ISSUES';

const hasIssue = (r: LiveRow) => r.flags.open > 0 || r.outsideFence || r.autoClosed || r.breaksOverCap > 0;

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
  teamOnly,
  canEditSettings,
  canSeeUnmapped,
}: {
  /** A Team Lead's view: their team, not themselves. */
  teamOnly?: boolean;
  /** HR Admin / Super Admin can change someone's office and attendance source. */
  canEditSettings?: boolean;
  /** HR roles see CRM codes that match nobody in HRMS. */
  canSeeUnmapped?: boolean;
}) {
  const [date, setDate] = useState(istToday);
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [dept, setDept] = useState<string>('ALL');
  const [tab, setTab] = useState<StatusTab>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'CRM' | 'MACHINE'>('ALL');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<LiveRow | null>(null);
  const [editing, setEditing] = useState<LiveRow | null>(null);
  const [unmapped, setUnmapped] = useState<Array<{ code: string; events: number }>>([]);
  const today = istToday();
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

  const rows = useMemo(() => board?.rows ?? [], [board]);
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
        (sourceFilter === 'ALL' || r.source === sourceFilter) &&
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
      .sort((a, b) => order.get(a.state)! - order.get(b.state)! || a.user.name.localeCompare(b.user.name));
  }, [narrowed, tab]);

  const label = (s: LiveState) => (!isToday && STATE_META[s].pastLabel) || STATE_META[s].label;
  const machineCount = rows.filter((r) => r.source === 'MACHINE').length;

  // Tabs with nobody in them are hidden (Everyone, and the one in use, always stay).
  const tabs: Array<StripTab<StatusTab>> = [
    { key: 'ALL' as StatusTab, label: 'Everyone' },
    ...CARD_ORDER.map((s) => ({ key: s as StatusTab, label: label(s) })),
    { key: 'LATE' as StatusTab, label: 'Late', title: `First punch after ${board?.rows[0]?.cutoffLabel ?? 'the cut-off'}` },
    { key: 'ISSUES' as StatusTab, label: 'Needs a look', title: 'Open flags, outside the site, forgot to check out, long breaks' },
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
        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300 text-[10px] font-bold">
          Late
        </span>
      )}
    </>
  );

  const renderAlerts = (r: LiveRow) =>
    hasIssue(r) && (
      <div className="flex flex-wrap gap-1">
        {r.flags.open > 0 && <Alert tone="rose">{r.flags.open} open flag{r.flags.open > 1 ? 's' : ''}</Alert>}
        {r.outsideFence && <Alert tone="rose">Punched away from site</Alert>}
        {r.autoClosed && <Alert tone="amber">Forgot to check out</Alert>}
        {r.breaksOverCap > 0 && <Alert tone="amber">Long break</Alert>}
      </div>
    );

  return (
    <div className="flex-1 min-h-0 flex flex-col [&>*]:shrink-0">
      {/* Status tabs */}
      <div className="flex items-end gap-2 px-2 border-b border-slate-200/80 dark:border-slate-800">
        <div className="flex-1 min-w-0">
          <TabStrip tabs={tabs} active={tab} onSelect={setTab} size="sm" />
        </div>
      </div>

      {/* Toolbar */}
      <div className={TOOLBAR}>
        <DateNav value={date} max={today} onChange={setDate} />
        {/* Phones: day and refresh, then the search, then both dropdowns side by side. */}
        <div className="max-sm:order-1 max-sm:w-full flex flex-wrap gap-2 sm:contents max-sm:[&>div]:basis-full max-sm:[&>select]:w-0 max-sm:[&>select]:flex-1">
        <SearchBox value={query} onChange={setQuery} placeholder="Search name or employee ID" />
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
            { value: 'MACHINE', label: 'Machine' },
          ]}
        />
        </div>
        <div className="ml-auto flex items-center gap-2">
          {updatedAt && (
            <span className="hidden md:inline text-[11px] text-slate-500 dark:text-slate-400">
              {isToday && <span className="inline-block w-1.5 h-1.5 mr-1.5 rounded-full bg-emerald-500 animate-pulse align-middle" />}
              Updated {liveTime(updatedAt.toISOString())}
            </span>
          )}
          <button
            type="button"
            title="Refresh"
            aria-label="Refresh"
            onClick={() => void load()}
            disabled={loading}
            className={`${CONTROL} w-9 inline-flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {(unmapped.length > 0 || board?.holiday) && (
        <div className="px-3 py-2 space-y-1.5 border-b border-slate-200/80 dark:border-slate-800">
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
        onRowClick={setOpen}
        empty={rows.length ? 'Nobody matches these filters.' : 'No employees to show for this day.'}
        columns={[
          {
            key: 'employee',
            header: 'Employee',
            className: 'pl-3 pr-2',
            cell: (r) => (
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-bold hidden @xs:flex items-center justify-center shrink-0">
                  {initials(r.user.name)}
                </span>
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setOpen(r)}
                    title={r.user.name}
                    className="block max-w-full truncate text-left font-semibold text-slate-900 dark:text-white cursor-pointer"
                  >
                    {r.user.name}
                  </button>
                  <p className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 min-w-0">
                    <SourceIcon row={r} />
                    <span className="truncate">
                      {r.user.employeeId}
                      {r.user.department ? ` · ${r.user.department}` : ''}
                      {r.office === 'PUNE' ? ' · Pune' : ''}
                    </span>
                  </p>
                  <div className="@5xl:hidden mt-0.5 empty:hidden">{renderAlerts(r)}</div>
                </div>
              </div>
            ),
          },
          {
            key: 'state',
            header: isToday ? 'Right now' : 'Day',
            className: 'px-1.5 w-[9.5rem] @min-[44rem]:px-3 @min-[44rem]:w-[24%] @5xl:w-[20%]',
            cell: (r) => {
              const M = STATE_META[r.state];
              const detail = detailOf(r);
              return (
                <div className="min-w-0">
                  <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-bold ${M.tone}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${M.dot} ${isToday && ['IN_OFFICE', 'ON_SITE', 'ON_BREAK'].includes(r.state) ? 'animate-pulse' : ''}`} />
                    {label(r.state)}
                  </span>
                  {detail && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 first-letter:uppercase truncate" title={detail}>
                      {detail}
                    </p>
                  )}
                  {r.firstIn && (
                    <p className="@min-[44rem]:hidden mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      In {renderFirstIn(r)} · {hoursLabel(r.workedMinutes)}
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
                    <button
                      type="button"
                      title="Office and where punches come from"
                      aria-label={`Attendance settings for ${r.user.name}`}
                      onClick={() => setEditing(r)}
                      className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                    </button>
                  ),
                },
              ]
            : []),
        ]}
      />

      <div className="hidden sm:block">
      <FootNote>
        <Smartphone className="inline w-3 h-3 -mt-0.5" /> CRM app (arrives within a minute) ·{' '}
        <Fingerprint className="inline w-3 h-3 -mt-0.5" /> office machine (every 15 minutes
        {machineCount > 0 && board?.machineLastData ? `, last at ${liveTime(board.machineLastData)}` : ''}). Click a row for
        the full day. Final status and hours are settled overnight.
      </FootNote>
      </div>

      {open && <LiveDayDrawer row={open} date={date} onClose={() => setOpen(null)} />}
      {editing && (
        <AttendanceSettingsModal
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load(true);
          }}
        />
      )}
    </div>
  );
}

/** Small phone or fingerprint icon for where someone's punches come from. */
function SourceIcon({ row }: { row: Pick<LiveRow, 'source' | 'recordSource'> }) {
  const app = row.source === 'CRM';
  const fallback = app && row.recordSource === 'MACHINE';
  const Icon = app && !fallback ? Smartphone : Fingerprint;
  return (
    <span
      title={
        fallback
          ? 'Punches from the CRM app, but none today, so the machine punches are used'
          : app
            ? 'Punches from the CRM app'
            : 'Punches from the office machine'
      }
      className={fallback ? 'text-amber-600 dark:text-amber-400' : app ? 'text-blue-600 dark:text-blue-400' : ''}
    >
      <Icon className="w-3 h-3" />
    </span>
  );
}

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
