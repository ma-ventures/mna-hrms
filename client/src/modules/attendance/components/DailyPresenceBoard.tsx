import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Search, UserCheck, UserX } from 'lucide-react';
import type { AttendanceMasterRecord, AttendanceStatus } from '../types';
import { PunchMethodBadge } from './PunchMethodBadge';
import { BiometricAvatar, biometricPhotoFor, punchTone, useBiometricPhotos, useIdCardPhotos } from './BiometricAvatar';

const TZ = 'Asia/Kolkata';
const PRESENT_STATUSES: AttendanceStatus[] = ['PRESENT', 'HALF_DAY', 'WFH'];

/** Today in IST as yyyy-MM-dd. */
export function istToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
}

function shiftDay(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function time(iso?: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true });
}

/** Present = punched in, or a present-type status (incl. WFH / half day). */
export function isPresent(r: AttendanceMasterRecord): boolean {
  return !!r.firstPunchIn || PRESENT_STATUSES.includes(r.status);
}

/**
 * Weekly off, same rule as the server and the heatmap: Monday for Sales
 * (department or team name contains "sales"), Sunday for everyone else.
 */
function isWeekOff(r: AttendanceMasterRecord, ymd: string): boolean {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  const isSales = `${r.user?.employee?.department?.name ?? ''} ${r.user?.team?.name ?? ''}`.toLowerCase().includes('sales');
  return dow === (isSales ? 1 : 0);
}

const ABSENT_BADGE: Partial<Record<AttendanceStatus, string>> = {
  ABSENT: 'bg-rose-50 text-rose-700 border-rose-200',
  LOP: 'bg-rose-50 text-rose-700 border-rose-200',
  ON_LEAVE: 'bg-indigo-50 text-indigo-700 border-indigo-200',
};

/**
 * One day of attendance, split into Present and Absent side by side, so HR
 * sees both at a glance instead of a single list sorted by employee id.
 */
export function DailyPresenceBoard({
  date,
  onDateChange,
  records,
  loading,
  canEdit,
  onEdit,
}: {
  date: string;
  onDateChange: (date: string) => void;
  records: AttendanceMasterRecord[];
  loading: boolean;
  /** Whether HR may edit this row (e.g. not their own). Edit buttons show only when onEdit is set. */
  canEdit?: (r: AttendanceMasterRecord) => boolean;
  onEdit?: (r: AttendanceMasterRecord) => void;
}) {
  const editFor = (r: AttendanceMasterRecord) =>
    onEdit && (!canEdit || canEdit(r)) ? () => onEdit(r) : undefined;
  const [query, setQuery] = useState('');
  const today = istToday();

  const { present, absent, weekOff } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = (r: AttendanceMasterRecord) =>
      !q || r.user?.name?.toLowerCase().includes(q) || r.user?.employeeId?.toLowerCase().includes(q);
    const rows = records.filter(match);
    const present = rows
      .filter(isPresent)
      .sort((a, b) => (a.firstPunchIn ?? '').localeCompare(b.firstPunchIn ?? '') || a.user.name.localeCompare(b.user.name));
    const notPresent = rows.filter((r) => !isPresent(r)).sort((a, b) => a.user.name.localeCompare(b.user.name));
    // No punch on their weekly off is not an absence (approved leave/LOP stays listed as such).
    const offDay = (r: AttendanceMasterRecord) => r.status === 'ABSENT' && isWeekOff(r, date);
    return {
      present,
      absent: notPresent.filter((r) => !offDay(r)),
      weekOff: notPresent.filter(offDay),
    };
  }, [records, query, date]);

  const lateCount = present.filter((r) => r.isLate).length;

  return (
    <div className="p-3 sm:p-4 space-y-3 sm:space-y-4">
      {/* Phones: date stepper full width, search full width under it. */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex items-center gap-2">
        <div className="flex flex-1 sm:flex-none h-9 items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
          <button
            type="button"
            onClick={() => onDateChange(shiftDay(date, -1))}
            className="h-full px-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Previous day"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="date"
            value={date}
            max={today}
            onChange={(e) => e.target.value && onDateChange(e.target.value)}
            className="h-full flex-1 sm:flex-none min-w-0 px-2 text-xs font-semibold text-center bg-transparent border-x border-slate-200 dark:border-slate-700 outline-none"
          />
          <button
            type="button"
            onClick={() => onDateChange(shiftDay(date, 1))}
            disabled={date >= today}
            className="h-full px-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            aria-label="Next day"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
        {date !== today && (
          <button
            type="button"
            onClick={() => onDateChange(today)}
            className="text-xs font-semibold text-[#072b53] dark:text-amber-400 hover:underline cursor-pointer"
          >
            Today
          </button>
        )}
        </div>
        <div className="relative sm:ml-auto">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name or ID"
            className="h-9 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent outline-none w-full sm:w-48"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Panel
          title="Present"
          count={present.length}
          extra={lateCount ? `${lateCount} late` : undefined}
          icon={<UserCheck className="w-4 h-4" />}
          tone="emerald"
          loading={loading}
          empty="Nobody has punched in for this day yet."
        >
          {present.map((r) => (
            <Row key={r.id} r={r} onEdit={editFor(r)}>
              <div className="text-right font-mono text-[11px] text-slate-600 dark:text-slate-300">
                <PunchMethodBadge method={r.punchInMethod} className="mr-1" />
                {time(r.firstPunchIn)} &rarr; {time(r.lastPunchOut)}
                {r.lastPunchOut && <PunchMethodBadge method={r.punchOutMethod} className="ml-1" />}
                <div className="font-sans">
                  {r.totalWorkHours > 0 && <span className="text-slate-400">{r.totalWorkHours}h</span>}
                  {r.status !== 'PRESENT' && (
                    <span className="ml-1.5 text-[10px] font-bold text-sky-700">{r.status.replace('_', ' ')}</span>
                  )}
                  {r.isLate && (
                    <span className="ml-1.5 text-[10px] font-bold px-1.5 rounded-full bg-amber-100 text-amber-800">LATE</span>
                  )}
                </div>
              </div>
            </Row>
          ))}
        </Panel>

        <Panel
          title="Absent"
          count={absent.length}
          hasContent={absent.length + weekOff.length > 0}
          icon={<UserX className="w-4 h-4" />}
          tone="rose"
          loading={loading}
          empty="No absentees recorded for this day."
        >
          {absent.length === 0 && weekOff.length > 0 && (
            <p className="py-4 text-center text-xs text-slate-500">No absentees for this day.</p>
          )}
          {absent.map((r) => (
            <Row key={r.id} r={r} onEdit={editFor(r)}>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${ABSENT_BADGE[r.status] ?? 'bg-slate-50 text-slate-600 border-slate-200'}`}
              >
                {r.status.replace('_', ' ')}
              </span>
            </Row>
          ))}
          {weekOff.length > 0 && (
            <details className="group">
              <summary className="px-4 py-2 text-[11px] font-bold text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-950/30 cursor-pointer select-none">
                Week off ({weekOff.length}), not counted as absent
              </summary>
              {weekOff.map((r) => (
                <Row key={r.id} r={r}>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-sky-50 text-sky-700 border-sky-200">
                    WEEK OFF
                  </span>
                </Row>
              ))}
            </details>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Panel({
  title,
  count,
  extra,
  icon,
  tone,
  loading,
  empty,
  hasContent,
  children,
}: {
  title: string;
  count: number;
  extra?: string;
  icon: React.ReactNode;
  tone: 'emerald' | 'rose';
  loading: boolean;
  empty: string;
  /** Show children even when count is 0 (e.g. only week-off rows). */
  hasContent?: boolean;
  children: React.ReactNode;
}) {
  const head =
    tone === 'emerald'
      ? 'bg-emerald-50/80 text-emerald-800 border-emerald-200/70 dark:bg-emerald-950/30 dark:text-emerald-200 dark:border-emerald-900/50'
      : 'bg-rose-50/80 text-rose-800 border-rose-200/70 dark:bg-rose-950/30 dark:text-rose-200 dark:border-rose-900/50';
  return (
    <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-hidden flex flex-col">
      <div className={`px-4 py-2.5 border-b flex items-center justify-between text-xs font-bold ${head}`}>
        <span className="inline-flex items-center gap-1.5">
          {icon} {title} ({count})
        </span>
        {extra && <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">{extra}</span>}
      </div>
      <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[480px] overflow-y-auto">
        {loading && count === 0 ? (
          <p className="py-8 text-center text-xs text-slate-500">Loading…</p>
        ) : count === 0 && !hasContent ? (
          <p className="py-8 text-center text-xs text-slate-500">{empty}</p>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

/** Department name (or team, if no department is set) shown in front of the name. */
function departmentOf(r: AttendanceMasterRecord): string {
  return r.user?.employee?.department?.name ?? r.user?.team?.name ?? '';
}

function Row({
  r,
  children,
  onEdit,
}: {
  r: AttendanceMasterRecord;
  children: React.ReactNode;
  onEdit?: () => void;
}) {
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  return (
    <div className="px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2 sm:gap-3 text-xs hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
      <div className="min-w-0 flex items-center gap-2">
        <BiometricAvatar
          name={r.user?.name}
          idPhotoUrl={idPhotos.get(r.userId)}
          photoUrl={bioPhotos.get(r.userId) ?? biometricPhotoFor(r.user)}
          tone={punchTone(r)}
        />
        <div className="min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          {/* Wider screens: department in front of the name. Phones: under it, so the name has room. */}
          {departmentOf(r) && (
            <span className="hidden sm:inline shrink-0 px-1.5 py-px rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
              {departmentOf(r)}
            </span>
          )}
          <span className="font-semibold text-slate-900 dark:text-white line-clamp-2 break-words sm:line-clamp-none sm:truncate">{r.user?.name}</span>
        </div>
        <div className="flex items-center gap-1.5 min-w-0 text-[10px] text-slate-500">
          {departmentOf(r) && (
            <span className="sm:hidden shrink-0 px-1.5 py-px rounded bg-slate-100 dark:bg-slate-800 font-semibold text-slate-600 dark:text-slate-300">
              {departmentOf(r)}
            </span>
          )}
          <span className="font-mono truncate">
            {r.user?.employeeId}
            {r.user?.team?.name ? ` · ${r.user.team.name}` : ''}
          </span>
        </div>
        </div>
      </div>
      <div className="shrink-0 flex items-center gap-2">
        {children}
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            title="Edit in/out time"
            aria-label={`Edit attendance for ${r.user?.name}`}
            className="p-1 rounded text-slate-400 hover:text-[#072b53] hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-800"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
