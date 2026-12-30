import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Fingerprint, List, LogIn, LogOut, Map as MapIcon } from 'lucide-react';
import { attendanceApi, NEW_PUNCHES_EVENT } from '../../attendance/attendance.api';
import { PunchesMap } from './PunchesMap';
import type { AttendanceMasterRecord, BiometricAgentStatus } from '../../attendance/types';
import { MyPunchMap } from '../../attendance/components/MyPunchMap';
import { ExitAlert } from '../../attendance/components/ExitAlert';
import { PunchMethodBadge } from '../../attendance/components/PunchMethodBadge';
import { isListedStaff } from '../../attendance/staffFilter';
import { BiometricAvatar, biometricPhotoFor, punchTone, useBiometricPhotos, useIdCardPhotos } from '../../attendance/components/BiometricAvatar';

const REFRESH_MS = 5 * 60_000; // the node syncs every 15 min, so this is plenty
const TZ = 'Asia/Kolkata';
const TARGET_HOURS = 9; // a full day, as on the Work Schedule and My hours cards

type View = 'list' | 'map';
const VIEW_STORAGE = 'hrms_live_punches_view'; // cleared at each login (AuthContext)
/**
 * List or map, picked at random at each login. A map that came up by itself gives way to the list
 * after a while; one the viewer chose stays ('map-auto' and 'map').
 */
function openingView(): { view: View; auto: boolean } {
  try {
    const kept = sessionStorage.getItem(VIEW_STORAGE) ?? (Math.random() < 0.5 ? 'map-auto' : 'list');
    sessionStorage.setItem(VIEW_STORAGE, kept);
    return { view: kept.startsWith('map') ? 'map' : 'list', auto: kept === 'map-auto' };
  } catch {
    return { view: 'list', auto: false };
  }
}

/** Today's date in IST as yyyy-MM-dd (attendance dates are IST calendar days). */
function istToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
}

function timeLabel(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: true });
}

function hoursLabel(hours?: number): string {
  if (!hours || hours <= 0) return '';
  const totalMinutes = Math.round(hours * 60);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/**
 * Total time in office today. With a punch-out: first punch-in to last
 * punch-out (what payroll uses). Only a punch-in so far: time since then,
 * ticking, marked "so far".
 */
function useTotalToday(rec: AttendanceMasterRecord | undefined) {
  const [now, setNow] = useState(() => Date.now());
  const running = Boolean(rec?.firstPunchIn && !rec.lastPunchOut);
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [running]);
  if (!rec?.firstPunchIn) return null;
  if (rec.lastPunchOut) {
    const fromSpan = (new Date(rec.lastPunchOut).getTime() - new Date(rec.firstPunchIn).getTime()) / 3_600_000;
    return { label: hoursLabel(rec.totalWorkHours || fromSpan) || '0h 00m', hours: rec.totalWorkHours || fromSpan, running: false };
  }
  const since = (now - new Date(rec.firstPunchIn).getTime()) / 3_600_000;
  return { label: hoursLabel(since) || '0h 00m', hours: since, running: true };
}

const ROW_SECONDS = 2.5; // how long each row takes to glide past
const RESUME_MS = 3000; // after a hand scroll or a tap, wait this long before gliding again

/**
 * A normal scrollable list that also glides down on its own when the rows don't
 * fit. It moves the real scroll position, so the wheel, trackpad and touch all
 * still work. The rows are drawn twice and the position wraps by one copy's
 * height, so it loops without a jump. It holds still while the pointer is over
 * it, while something in it has focus, and for a few seconds after the user
 * scrolls or touches it. With reduced motion it never moves by itself.
 */
function AutoScrollList({ children, count }: { children: ReactNode; count: number }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    const box = boxRef.current;
    const list = listRef.current;
    if (!box || !list) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const check = () => setMoving(!reduce.matches && list.offsetHeight > box.clientHeight + 4);
    const ro = new ResizeObserver(check);
    ro.observe(box);
    ro.observe(list);
    reduce.addEventListener('change', check);
    return () => {
      ro.disconnect();
      reduce.removeEventListener('change', check);
    };
  }, []);

  useEffect(() => {
    const box = boxRef.current;
    const list = listRef.current;
    const track = trackRef.current;
    if (!moving || !box || !list || !track) return;
    let pos = box.scrollTop;
    let last = performance.now();
    let hovering = false;
    let heldUntil = 0;
    let frame = 0;

    const copyHeight = () => list.offsetHeight;
    // scrollTop only moves in whole pixels, which stutters at this slow speed;
    // the leftover fraction goes on a transform so the rows move every frame.
    const setFraction = (px: number) => {
      track.style.transform = px ? `translate3d(0, ${-px}px, 0)` : '';
    };
    const settle = () => {
      setFraction(0);
      pos = box.scrollTop;
    };
    const hold = () => {
      heldUntil = performance.now() + RESUME_MS;
      settle();
    };
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100);
      last = now;
      const paused = hovering || box.contains(document.activeElement) || now < heldUntil || document.hidden;
      const h = copyHeight();
      if (!paused && h > 0) {
        pos += (h / Math.max(count, 1) / ROW_SECONDS) * (dt / 1000);
        if (pos >= h) pos -= h;
        box.scrollTop = Math.floor(pos);
        setFraction(Math.max(0, Math.min(1, pos - box.scrollTop)));
      } else if (track.style.transform) {
        settle();
      }
      frame = requestAnimationFrame(tick);
    };
    const onScroll = () => {
      // Our own glide leaves scrollTop within a pixel of pos; anything further is a hand scroll.
      if (Math.abs(box.scrollTop - pos) < 2) return;
      setFraction(0);
      // A hand scroll: carry on from where the user left it, wrapping past the first copy.
      const h = copyHeight();
      if (h > 0 && box.scrollTop >= h) box.scrollTop -= h;
      pos = box.scrollTop;
    };
    const enter = () => (hovering = true);
    const leave = () => {
      hovering = false;
      settle();
    };

    box.addEventListener('scroll', onScroll, { passive: true });
    box.addEventListener('wheel', hold, { passive: true });
    box.addEventListener('touchstart', hold, { passive: true });
    box.addEventListener('touchmove', hold, { passive: true });
    box.addEventListener('pointerenter', enter);
    box.addEventListener('pointerleave', leave);
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      setFraction(0);
      box.removeEventListener('scroll', onScroll);
      box.removeEventListener('wheel', hold);
      box.removeEventListener('touchstart', hold);
      box.removeEventListener('touchmove', hold);
      box.removeEventListener('pointerenter', enter);
      box.removeEventListener('pointerleave', leave);
    };
  }, [moving, count]);

  // One column on a narrow card, two or three when the card is wide (container query),
  // so a wide card shows more people at once.
  const copyClass = 'grid grid-cols-1 @[26rem]:grid-cols-2 @[42rem]:grid-cols-3 gap-x-5';
  // Only shown while it loops: a slim rule where the list ends and starts over, so the
  // endless glide doesn't read as an endless stream of people.
  const loopMark = (
    <div className="col-span-full flex items-center gap-2 py-1.5 max-sm:py-1 select-none" aria-hidden>
      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
      <span className="shrink-0 rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.08em] text-slate-400 dark:text-slate-500 max-sm:px-1.5 max-sm:py-px max-sm:text-[8px] max-sm:tracking-[0.05em]">
        End · back to start
      </span>
      <span className="h-px flex-1 bg-slate-200 dark:bg-slate-700" />
    </div>
  );
  return (
    <div
      ref={boxRef}
      className={`dash-scroll-list @container flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-x-none -mx-2 px-2 ${moving ? 'punch-ticker' : ''}`}
    >
      <div ref={trackRef} className={moving ? 'will-change-transform' : undefined}>
        <div ref={listRef} className={copyClass}>
          {children}
          {moving && loopMark}
        </div>
        {moving && (
          <div aria-hidden inert className={copyClass}>
            {children}
            {loopMark}
          </div>
        )}
      </div>
    </div>
  );
}

/** Latest punch of a record, for "most recent first" ordering. */
function latestPunch(r: AttendanceMasterRecord): number {
  const t = r.lastPunchOut ?? r.firstPunchIn;
  return t ? new Date(t).getTime() : 0;
}

/**
 * "Today's punches" on the overview dashboard.
 *  - personal: the signed-in employee's punch-in / last punch-out today.
 *  - otherwise: everyone the viewer may see (the API scopes by role: team
 *    leads get their team, HR everyone), most recent punch first.
 * Data comes from attendance_master, which the biometric sync fills every
 * 15 minutes, so times can lag the device by up to a quarter hour.
 */
export function TodayPunchesCard({
  personal,
  userId,
  excludeSelf = false,
  showSyncStatus,
}: {
  personal: boolean;
  userId: string;
  /** Team view: leave the viewer's own punches out of the list. */
  excludeSelf?: boolean;
  showSyncStatus: boolean;
}) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<AttendanceMasterRecord[] | null>(null);
  const [sync, setSync] = useState<BiometricAgentStatus | null>(null);
  const [{ view, auto }, setView] = useState(openingView);
  const pickView = (next: View) => {
    setView({ view: next, auto: false });
    try {
      sessionStorage.setItem(VIEW_STORAGE, next);
    } catch {
      // private window: the choice lasts until the page closes
    }
  };
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();

  const load = useCallback(async () => {
    const today = istToday();
    try {
      const data = await attendanceApi.getMaster({ startDate: today, endDate: today, ...(personal ? { mine: true } : {}) });
      setRows((data || []).filter((r) => r.firstPunchIn && isListedStaff(r.user?.employeeId) && !(excludeSelf && r.userId === userId)));
    } catch {
      setRows([]);
    }
    if (showSyncStatus) {
      attendanceApi.getBiometricStatus().then(setSync).catch(() => setSync(null));
    }
  }, [personal, showSyncStatus, excludeSelf, userId]);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const id = window.setInterval(refresh, REFRESH_MS);
    window.addEventListener(NEW_PUNCHES_EVENT, refresh); // a new punch shows at once
    return () => {
      window.clearInterval(id);
      window.removeEventListener(NEW_PUNCHES_EVENT, refresh);
    };
  }, [load]);

  const sorted = useMemo(() => [...(rows ?? [])].sort((a, b) => latestPunch(b) - latestPunch(a)), [rows]);

  // The person who punched in most recently gets a highlight and a "Latest" tag.
  const latestInId = useMemo(() => {
    let best: AttendanceMasterRecord | null = null;
    for (const r of sorted) {
      if (r.firstPunchIn && (!best || new Date(r.firstPunchIn) > new Date(best.firstPunchIn!))) best = r;
    }
    return best?.id ?? null;
  }, [sorted]);
  // And the person who punched out most recently.
  const latestOutId = useMemo(() => {
    let best: AttendanceMasterRecord | null = null;
    for (const r of sorted) {
      if (r.lastPunchOut && (!best || new Date(r.lastPunchOut) > new Date(best.lastPunchOut!))) best = r;
    }
    return best?.id ?? null;
  }, [sorted]);
  const latestIn = sorted.find((r) => r.id === latestInId);
  const latestOut = sorted.find((r) => r.id === latestOutId);
  // The API scopes by the real role (an HR user in Employee View gets
  // everyone), so pick the viewer's own row explicitly.
  const mine = personal ? sorted.find((r) => r.userId === userId) : undefined;
  const total = useTotalToday(mine);

  return (
    <div className="@container flex-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 shadow-xs flex flex-col gap-2 min-h-0">
      <div className="flex items-center justify-between gap-2">
        <h2
          title="App punches arrive within a minute, machine ones every 15 minutes."
          className="min-w-0 text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Fingerprint className="w-4 h-4 shrink-0 text-[#072b53] dark:text-amber-400" />
          <span className="truncate">{personal ? 'My Punches Today' : `Live punches${rows ? ` (${rows.length})` : ''}`}</span>
        </h2>
        {!personal && (
          <div role="radiogroup" aria-label="Show live punches as" className="-my-1 ml-auto inline-flex shrink-0 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            {([['list', 'List', List], ['map', 'Map', MapIcon]] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={view === key}
                aria-label={label}
                title={label}
                onClick={() => pickView(key)}
                className={`grid h-8 w-10 cursor-pointer place-items-center rounded-md sm:h-7 sm:w-8 @max-[272px]:w-6 ${
                  view === key
                    ? 'bg-white text-[#072b53] shadow-xs dark:bg-slate-600 dark:text-white'
                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-5 w-5 sm:h-[18px] sm:w-[18px]" />
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          // Everyone's punches open the Live attendance page; your own, your attendance.
          onClick={() => navigate(personal ? '/attendance' : view === 'map' ? '/live-attendance/map' : '/live-attendance')}
          title={personal ? undefined : 'Open Live attendance'}
          aria-label={personal ? undefined : 'Open Live attendance'}
          className="text-xs font-semibold text-[#072b53] dark:text-amber-400 shrink-0 inline-flex items-center gap-1 hover:underline"
        >
          {personal && 'Attendance'} <ArrowRight className={personal ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        </button>
      </div>

      {rows === null ? (
        <p className="text-xs text-slate-500 py-4 text-center">Loading…</p>
      ) : personal ? (
        mine ? (
          // Kept short on purpose: on a one-screen dashboard this card is under 300 px tall, and
          // the map takes whatever height the hours and times leave.
          <div className="flex flex-1 min-h-0 flex-col gap-2.5 overflow-y-auto [scrollbar-width:none]">
            {total && (
              <div className="punch-row-enter shrink-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl leading-7 font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">{total.label}</span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{total.running ? 'so far' : 'in total'}</span>
                  <span className="ml-auto text-[11px] text-slate-500 dark:text-slate-400">{TARGET_HOURS}h target</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800" aria-hidden>
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-[width] duration-500 dark:bg-emerald-500"
                    style={{ width: `${Math.min(100, (total.hours / TARGET_HOURS) * 100)}%` }}
                  />
                </div>
              </div>
            )}
            <div style={{ animationDelay: '80ms' }} className="punch-row-enter grid shrink-0 grid-cols-2 divide-x divide-slate-200 dark:divide-slate-700">
              <div className="min-w-0 pr-3">
                <div className="flex items-center gap-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                  <LogIn className="w-3 h-3 shrink-0 text-emerald-600 dark:text-emerald-400" /> Punch in
                  {mine.isLate && <span className="ml-auto font-semibold text-rose-600 dark:text-rose-400">Late</span>}
                </div>
                <div className="flex items-center gap-1.5 text-sm leading-5 font-semibold whitespace-nowrap tabular-nums text-slate-900 dark:text-white">
                  {timeLabel(mine.firstPunchIn)}
                  <PunchMethodBadge method={mine.punchInMethod} source={mine.source} className="text-slate-400" />
                </div>
              </div>
              <div className="min-w-0 pl-3">
                <div className="flex items-center gap-1 text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                  <LogOut className="w-3 h-3 shrink-0 text-sky-600 dark:text-sky-400" /> Last punch out
                </div>
                <div className="flex items-center gap-1.5 text-sm leading-5 font-semibold whitespace-nowrap tabular-nums text-slate-900 dark:text-white">
                  {mine.lastPunchOut ? (
                    <>
                      {timeLabel(mine.lastPunchOut)}
                      <PunchMethodBadge method={mine.punchOutMethod} source={mine.source} className="text-slate-400" />
                    </>
                  ) : (
                    <span className="font-normal text-slate-400">Not yet</span>
                  )}
                </div>
              </div>
            </div>
            <MyPunchMap record={mine} date={istToday()} />
          </div>
        ) : (
          <p className="text-xs text-slate-500 py-4 text-center">No punch recorded today yet.</p>
        )
      ) : sorted.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">No punches recorded today yet.</p>
      ) : view === 'map' ? (
        <PunchesMap rows={sorted} idPhotos={idPhotos} bioPhotos={bioPhotos} timeLabel={timeLabel} onDone={auto ? () => pickView('list') : undefined} onOpenMap={() => navigate('/live-attendance/map')} />
      ) : (
        <div className="animate-view-in flex min-h-0 flex-1 flex-col gap-2">
          {/* The newest punch-in and punch-out at a glance: one slim line, so the list keeps the room. */}
          <div className="grid grid-cols-1 @[22rem]:grid-cols-2 gap-1.5 shrink-0 text-[11px] leading-5">
            {([
              ['in', latestIn, latestIn?.firstPunchIn],
              ['out', latestOut, latestOut?.lastPunchOut],
            ] as const).map(([kind, r, at]) => (
              <div
                key={kind}
                title={r ? `Latest punch ${kind}: ${r.user?.name ?? 'Employee'} at ${timeLabel(at)}` : undefined}
                className={`min-w-0 flex items-center gap-1.5 rounded-full px-2 ring-1 ring-inset ${
                  kind === 'in'
                    ? 'bg-emerald-50 ring-emerald-200/80 dark:bg-emerald-950/40 dark:ring-emerald-800/60'
                    : 'bg-sky-50 ring-sky-200/80 dark:bg-sky-950/40 dark:ring-sky-800/60'
                }`}
              >
                <span className={`shrink-0 text-[9px] font-bold uppercase tracking-wide ${kind === 'in' ? 'text-emerald-700 dark:text-emerald-300' : 'text-sky-700 dark:text-sky-300'}`}>
                  Last {kind}
                </span>
                {r ? (
                  <>
                    <span className="truncate font-semibold text-slate-900 dark:text-white">{r.user?.name ?? 'Employee'}</span>
                    <span className="shrink-0 ml-auto tabular-nums text-slate-600 dark:text-slate-300">{timeLabel(at)}</span>
                  </>
                ) : (
                  <span className="truncate text-slate-400">None yet</span>
                )}
              </div>
            ))}
          </div>

          {/* Glides down on its own when the list is longer than the card, so everyone who punched comes past. */}
          <AutoScrollList count={sorted.length}>
            {sorted.map((r, i) => {
              const isLatestIn = r.id === latestInId;
              const isLatestOut = r.id === latestOutId;
              const dept = r.user?.employee?.department?.name ?? r.user?.team?.name;
              return (
                <div
                  key={r.id}
                  className={`punch-row-enter flex items-center gap-2.5 py-1 text-xs border-b border-slate-100 dark:border-slate-800 ${
                    isLatestIn
                      ? '-mx-1.5 px-1.5 rounded-md border-transparent bg-emerald-50 dark:bg-emerald-950/40'
                      : isLatestOut
                        ? '-mx-1.5 px-1.5 rounded-md border-transparent bg-sky-50 dark:bg-sky-950/40'
                        : ''
                  }`}
                  // Rows slide in after their card has appeared (--reveal-delay comes from the Reveal wrapper).
                  style={{ animationDelay: `calc(var(--reveal-delay, 0ms) + ${Math.min(i, 15) * 35}ms)` }}
                >
                  <BiometricAvatar
                    size="sm"
                    name={r.user?.name}
                    idPhotoUrl={idPhotos.get(r.userId)}
                    photoUrl={bioPhotos.get(r.userId) ?? biometricPhotoFor(r.user)}
                    tone={punchTone(r)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white truncate" title={dept ?? undefined}>
                        {r.user?.name ?? 'Employee'}
                      </span>
                      {r.afterExit && (r.firstPunchIn || r.lastPunchOut) && <ExitAlert exit={r.afterExit} compact />}
                    </div>
                    {/* Second line: the Latest tag (if any), then the ID and team. */}
                    <div className="flex items-center gap-1.5 min-w-0 text-[10px] text-slate-500">
                      {isLatestIn && (
                        <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-600 px-1.5 text-[9px] leading-[14px] font-bold uppercase tracking-wide text-white dark:bg-emerald-500">
                          <span className="latest-dot size-1.5 rounded-full bg-white" />
                          Latest in
                        </span>
                      )}
                      {isLatestOut && (
                        <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-sky-600 px-1.5 text-[9px] leading-[14px] font-bold uppercase tracking-wide text-white dark:bg-sky-500">
                          <span className="latest-dot size-1.5 rounded-full bg-white" />
                          Latest out
                        </span>
                      )}
                      {r.isLate && (
                        <span className="shrink-0 rounded bg-rose-50 px-1 text-[9px] font-bold uppercase leading-[14px] tracking-wide text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
                          Late
                        </span>
                      )}
                      <span className="truncate">
                        {r.user?.employeeId}
                        {dept ? ` · ${dept}` : ''}
                      </span>
                    </div>
                  </div>
                  {/* In over Out, beside the name's two lines (no extra height); fixed width so
                      times line up from row to row. */}
                  <div className="shrink-0 flex items-center gap-1.5 text-[11px] leading-4 tabular-nums">
                    <div className="flex flex-col">
                    <span className="inline-flex w-[5.25rem] items-center gap-1 whitespace-nowrap" title="Punch in">
                      <span className="text-emerald-600 dark:text-emerald-400 grid place-items-center w-3.5">
                        <PunchMethodBadge method={r.punchInMethod} source={r.source} />
                      </span>
                      <span className="font-semibold text-slate-800 dark:text-slate-100">{timeLabel(r.firstPunchIn)}</span>
                    </span>
                    <span className="inline-flex w-[5.25rem] items-center gap-1 whitespace-nowrap" title="Punch out">
                      <span className="text-sky-600 dark:text-sky-400 grid place-items-center w-3.5">
                        {r.lastPunchOut && <PunchMethodBadge method={r.punchOutMethod} source={r.source} />}
                      </span>
                      <span className={r.lastPunchOut ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-300 dark:text-slate-600'}>
                        {timeLabel(r.lastPunchOut)}
                      </span>
                    </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </AutoScrollList>
        </div>
      )}

      {/* Machine sync status for HR; the general "how fresh" note is the title's tooltip. */}
      {showSyncStatus && sync?.lastSync?.finishedAt && (
        <p className="text-[10px] text-slate-400 shrink-0 mt-auto">
          Biometric last synced {timeLabel(sync.lastSync.finishedAt)}
          {sync.online ? '' : ' · node offline'}.
        </p>
      )}
    </div>
  );
}
