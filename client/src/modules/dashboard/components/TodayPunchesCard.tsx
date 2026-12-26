import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Fingerprint, LogIn, LogOut, Timer } from 'lucide-react';
import { attendanceApi } from '../../attendance/attendance.api';
import type { AttendanceMasterRecord, BiometricAgentStatus } from '../../attendance/types';
import { ExitAlert } from '../../attendance/components/ExitAlert';
import { PunchMethodBadge } from '../../attendance/components/PunchMethodBadge';
import { isListedStaff } from '../../attendance/staffFilter';
import { BiometricAvatar, biometricPhotoFor, punchTone, useBiometricPhotos, useIdCardPhotos, useMyPhotos } from '../../attendance/components/BiometricAvatar';

const REFRESH_MS = 5 * 60_000; // the node syncs every 15 min, so this is plenty
const TZ = 'Asia/Kolkata';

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
    return { label: hoursLabel(rec.totalWorkHours || fromSpan) || '0h 00m', running: false };
  }
  const since = (now - new Date(rec.firstPunchIn).getTime()) / 3_600_000;
  return { label: hoursLabel(since) || '0h 00m', running: true };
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

  const copyClass = 'divide-y divide-slate-100 dark:divide-slate-800 border-b border-slate-100 dark:border-slate-800';
  return (
    <div
      ref={boxRef}
      className={`dash-scroll-list flex-1 min-h-0 overflow-y-auto -mx-2 px-2 ${moving ? 'punch-ticker' : ''}`}
    >
      <div ref={trackRef} className={moving ? 'will-change-transform' : undefined}>
        <div ref={listRef} className={moving ? copyClass : 'divide-y divide-slate-100 dark:divide-slate-800'}>
          {children}
        </div>
        {moving && (
          <div aria-hidden inert className={copyClass}>
            {children}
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
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, REFRESH_MS);
    return () => window.clearInterval(id);
  }, [load]);

  const sorted = useMemo(() => [...(rows ?? [])].sort((a, b) => latestPunch(b) - latestPunch(a)), [rows]);

  // Keep a Late column only when someone on the list is late, so names get the room otherwise.
  const anyLate = sorted.some((r) => r.isLate);
  // The person who punched in most recently gets a highlight and a "Latest" tag.
  const latestInId = useMemo(() => {
    let best: AttendanceMasterRecord | null = null;
    for (const r of sorted) {
      if (r.firstPunchIn && (!best || new Date(r.firstPunchIn) > new Date(best.firstPunchIn!))) best = r;
    }
    return best?.id ?? null;
  }, [sorted]);
  // The API scopes by the real role (an HR user in Employee View gets
  // everyone), so pick the viewer's own row explicitly.
  const mine = personal ? sorted.find((r) => r.userId === userId) : undefined;
  const total = useTotalToday(mine);
  const myPhotos = useMyPhotos();

  return (
    <div className="flex-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 shadow-xs flex flex-col gap-2 min-h-0">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5">
          <Fingerprint className="w-4 h-4 text-[#072b53] dark:text-amber-400" />
          {personal ? 'My Punches Today' : `Today's Punches${rows ? ` (${rows.length})` : ''}`}
        </h2>
        <button
          type="button"
          onClick={() => navigate('/attendance')}
          className="text-xs font-semibold text-[#072b53] dark:text-amber-400 inline-flex items-center gap-1 hover:underline"
        >
          Attendance <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {rows === null ? (
        <p className="text-xs text-slate-500 py-4 text-center">Loading…</p>
      ) : personal ? (
        mine ? (
          <div className="flex flex-col gap-2.5">
          <div className="punch-row-enter flex items-center gap-1">
            <BiometricAvatar
              name={mine.user?.name}
              idPhotoUrl={myPhotos.idPhotoUrl}
              photoUrl={myPhotos.biometricPhotoUrl ?? biometricPhotoFor(mine.user)}
              tone={punchTone(mine)}
            />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900 dark:text-white truncate">{mine.user?.name}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">{mine.user?.employeeId}</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="punch-row-enter p-3 rounded-lg bg-emerald-50/80 border border-emerald-200/70 dark:bg-emerald-950/30 dark:border-emerald-900/50">
              <div className="text-[11px] text-emerald-700 dark:text-emerald-300 font-semibold inline-flex items-center gap-1">
                <LogIn className="w-3 h-3" /> Punch In
              </div>
              <div className="text-lg font-bold text-emerald-900 dark:text-emerald-100">{timeLabel(mine.firstPunchIn)}</div>
              <div className="flex items-center gap-2 mt-0.5">
                <PunchMethodBadge method={mine.punchInMethod} source={mine.source} variant="label" className="text-emerald-700 dark:text-emerald-300" />
                {mine.isLate && <span className="text-[10px] font-bold text-rose-600">Late</span>}
              </div>
            </div>
            <div style={{ animationDelay: '80ms' }} className="punch-row-enter p-3 rounded-lg bg-sky-50/80 border border-sky-200/70 dark:bg-sky-950/30 dark:border-sky-900/50">
              <div className="text-[11px] text-sky-700 dark:text-sky-300 font-semibold inline-flex items-center gap-1">
                <LogOut className="w-3 h-3" /> Last Punch Out
              </div>
              <div className="text-lg font-bold text-sky-900 dark:text-sky-100">{timeLabel(mine.lastPunchOut)}</div>
              {mine.lastPunchOut && (
                <PunchMethodBadge method={mine.punchOutMethod} source={mine.source} variant="label" className="mt-0.5 text-sky-700 dark:text-sky-300" />
              )}
            </div>
            {total && (
              <div style={{ animationDelay: '160ms' }} className="punch-row-enter col-span-2 p-3 rounded-lg bg-indigo-50/80 border border-indigo-200/70 dark:bg-indigo-950/30 dark:border-indigo-900/50 flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] text-indigo-700 dark:text-indigo-300 font-semibold inline-flex items-center gap-1">
                    <Timer className="w-3 h-3" /> Total time today
                  </div>
                  <div className="text-[10px] text-indigo-600/80 dark:text-indigo-300/70">
                    {total.running ? 'Since punch-in (no punch-out yet)' : 'Punch in to last punch out'}
                  </div>
                </div>
                <div className="text-lg font-bold text-indigo-900 dark:text-indigo-100 whitespace-nowrap">
                  {total.label}
                  {total.running && <span className="ml-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-300">so far</span>}
                </div>
              </div>
            )}
          </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500 py-4 text-center">No punch recorded today yet.</p>
        )
      ) : sorted.length === 0 ? (
        <p className="text-xs text-slate-500 py-4 text-center">No punches recorded today yet.</p>
      ) : (
        // Glides down on its own when the list is longer than the card, so everyone who punched comes past.
        <AutoScrollList count={sorted.length}>
          {sorted.map((r, i) => (
            <div
              key={r.id}
              className={`punch-row-enter py-1.5 flex items-center justify-between gap-3 text-xs ${
                r.id === latestInId
                  ? '-mx-2 px-2 rounded-md bg-emerald-50 ring-1 ring-inset ring-emerald-200/80 dark:bg-emerald-950/40 dark:ring-emerald-800/60'
                  : ''
              }`}
              style={{ animationDelay: `${Math.min(i, 15) * 35}ms` }}
            >
              <BiometricAvatar
                name={r.user?.name}
                idPhotoUrl={idPhotos.get(r.userId)}
                photoUrl={bioPhotos.get(r.userId) ?? biometricPhotoFor(r.user)}
                tone={punchTone(r)}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  {(r.user?.employee?.department?.name ?? r.user?.team?.name) && (
                    <span className="shrink-0 px-1.5 py-px rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                      {r.user?.employee?.department?.name ?? r.user?.team?.name}
                    </span>
                  )}
                  <span className="font-semibold text-slate-900 dark:text-white truncate">{r.user?.name ?? 'Employee'}</span>
                  {r.id === latestInId && (
                    <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-600 px-1.5 py-px text-[9px] font-bold uppercase tracking-wide text-white dark:bg-emerald-500">
                      <span className="latest-dot size-1.5 rounded-full bg-white" />
                      Latest
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-slate-500">
                  <span className="truncate">{r.user?.employeeId}</span>
                  {r.afterExit && (r.firstPunchIn || r.lastPunchOut) && <ExitAlert exit={r.afterExit} compact />}
                </div>
              </div>
              {/* Fixed slots (icon, In/Out, time, Late) so icons and times line up from row to row. */}
              <div className={`shrink-0 text-[11px] tabular-nums grid ${anyLate ? 'grid-cols-[0.875rem_auto_4.25rem_2.1rem]' : 'grid-cols-[0.875rem_auto_4.25rem]'} items-center gap-x-1.5 gap-y-1`}>
                <span className="text-emerald-600 dark:text-emerald-400 grid place-items-center">
                  <PunchMethodBadge method={r.punchInMethod} source={r.source} />
                </span>
                <span className="text-[10px] font-medium text-slate-400">In</span>
                <span className="font-semibold text-slate-800 dark:text-slate-100 text-right">{timeLabel(r.firstPunchIn)}</span>
                {anyLate && (
                  <span className="justify-self-end">
                    {r.isLate && (
                      <span className="block rounded bg-rose-50 px-1 py-px text-[9px] font-bold uppercase leading-[14px] tracking-wide text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
                        Late
                      </span>
                    )}
                  </span>
                )}
                <span className="text-sky-600 dark:text-sky-400 grid place-items-center">
                  {r.lastPunchOut && <PunchMethodBadge method={r.punchOutMethod} source={r.source} />}
                </span>
                <span className="text-[10px] font-medium text-slate-400">Out</span>
                <span className={`text-right ${r.lastPunchOut ? 'font-semibold text-slate-800 dark:text-slate-100' : 'text-slate-300 dark:text-slate-600'}`}>
                  {timeLabel(r.lastPunchOut)}
                </span>
                {anyLate && <span />}
              </div>
            </div>
          ))}
        </AutoScrollList>
      )}

      <p className="text-[10px] text-slate-400 shrink-0 mt-auto">
        {showSyncStatus && sync?.lastSync?.finishedAt
          ? `Biometric last synced ${timeLabel(sync.lastSync.finishedAt)}${sync.online ? '' : ' · node offline'}. `
          : ''}
        App punches arrive within a minute, biometric ones every 15 min.
      </p>
    </div>
  );
}
