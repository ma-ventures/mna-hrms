import { isListedStaff } from '../staffFilter';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BatteryMedium, Building2, MapPinOff, RefreshCw, Search } from 'lucide-react';
import { liveApi, type LiveBoard, type LiveMap, type LiveMapRow, type LiveRow } from '../live.api';
import { BIOMETRIC_OFFICE, inIndia } from '../offices';
import { PunchMethodBadge } from './PunchMethodBadge';
import { istToday } from './DailyPresenceBoard';
import { initials, liveTime } from './LiveAttendanceBoard';
import { CONTROL, TOOLBAR } from './attendanceUi';
import { OsmMap, type MapPin } from './OsmMap';
import { settingsApi } from '../../settings/settings.api';

const REFRESH_MS = 60_000;
const STALE_MS = 30 * 60_000;

const STATES: Record<string, { label: string; color: string }> = {
  on_site: { label: 'On site', color: '#2e7d32' },
  punched_in: { label: 'In office', color: '#0288d1' },
  break: { label: 'On break', color: '#ed6c02' },
  not_in: { label: 'Not punched in', color: '#9e9e9e' },
};
const stateOf = (s: string) => STATES[s] ?? STATES.not_in;
const ORDER = ['on_site', 'punched_in', 'break', 'not_in'];
const OFFICE_ID = '__office__';
const OFFICE_COLOR = '#072b53';

type Show = 'BOTH' | 'CRM' | 'MACHINE';
const SHOW_OPTIONS: Array<{ value: Show; label: string }> = [
  { value: 'BOTH', label: 'Both' },
  { value: 'CRM', label: 'CRM app' },
  { value: 'MACHINE', label: 'Biometric' },
];

/** Today's punches that came from the office biometrics machine (no GPS, so they sit at the office). */
const machinePunches = (board: LiveBoard | null): LiveRow[] =>
  (board?.rows ?? [])
    // Older machine rows have no source recorded; CRM and HR-corrected times are left out.
    .filter(
      (r) =>
        (r.recordSource === 'MACHINE' || r.recordSource === null) &&
        !!(r.firstIn || r.lastOut) &&
        isListedStaff(r.user.employeeId),
    )
    .sort((a, b) => (b.lastOut ?? b.firstIn ?? '').localeCompare(a.lastOut ?? a.firstIn ?? ''));

/** Office closing time when Settings has no default shift: 6:30 PM. */
const DEFAULT_OFFICE_END = 18 * 60 + 30;

/** "18:30" -> minutes after midnight, or null. */
function hhmmToMinutes(v: string | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((v ?? '').trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Minutes after midnight right now in India (the office's clock), whatever the viewer's time zone. */
function istMinutes(now: number): number {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(now)
    .split(':')
    .map(Number);
  return h * 60 + m;
}

function minutesLabel(total: number): string {
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

function ago(iso: string, now: number): string {
  const min = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}

/**
 * Live map: the last known position of everyone whose attendance comes from the CRM
 * app, read live from the CRM through the HRMS server (positions are not stored in
 * HRMS), plus today's biometric punches shown at the office. Refreshes every minute.
 * Super Admin and HR Admin only.
 */
export function LiveMapPanel() {
  const [data, setData] = useState<LiveMap | null>(null);
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [show, setShow] = useState<Show>('BOTH');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set(['not_in']));
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; key: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Office closing time from Settings > default shift. Until then everyone who punched on the
  // machine counts as in the office (a machine "out" is often just a step out); the CRM app
  // already says where its people are, so this is for the office only.
  const [officeEnd, setOfficeEnd] = useState(DEFAULT_OFFICE_END);
  useEffect(() => {
    let live = true;
    settingsApi
      .listShifts()
      .then((shifts) => {
        const shift = shifts.find((x) => x.isDefault) ?? shifts[0];
        const end = hhmmToMinutes(shift?.endTime);
        if (live && end !== null) setOfficeEnd(end);
      })
      .catch(() => undefined); // keep 6:30 PM
    return () => {
      live = false;
    };
  }, []);
  const officeOpen = istMinutes(now) < officeEnd;

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      // The CRM positions and today's machine punches load side by side; either can fail alone.
      const [map, live] = await Promise.allSettled([liveApi.getLiveMap(), liveApi.getLive({ startDate: istToday() })]);
      if (map.status === 'fulfilled') setData(map.value);
      if (live.status === 'fulfilled') setBoard(live.value);
      const failed = map.status === 'rejected' ? map.reason : live.status === 'rejected' ? live.reason : null;
      setError(failed ? (failed instanceof Error ? failed.message : 'Could not load the live map') : null);
      setNow(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the live map');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const rows = useMemo(() => (data?.rows ?? []).filter((r) => isListedStaff(r.user.employeeId)), [data]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.state in STATES ? r.state : 'not_in', (m.get(r.state in STATES ? r.state : 'not_in') ?? 0) + 1);
    return m;
  }, [rows]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => !hidden.has(r.state in STATES ? r.state : 'not_in'))
      .filter((r) => !q || r.user.name.toLowerCase().includes(q) || r.user.employeeId.toLowerCase().includes(q))
      .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.user.name.localeCompare(b.user.name));
  }, [rows, hidden, query]);

  const office = useMemo(() => {
    const q = query.trim().toLowerCase();
    return machinePunches(board)
      // After closing time, someone whose last punch was a punch-out has gone home.
      .filter((r) => officeOpen || !r.lastOut || r.lastOut === r.firstIn)
      .filter((r) => !q || r.user.name.toLowerCase().includes(q) || r.user.employeeId.toLowerCase().includes(q));
  }, [board, query, officeOpen]);
  const showCrm = show !== 'MACHINE';
  const showOffice = show !== 'CRM';
  const crmShown = showCrm ? shown : [];

  const pins: MapPin[] = useMemo(
    () => [
      ...(showOffice && office.length
        ? [
            {
              id: OFFICE_ID,
              lat: BIOMETRIC_OFFICE.lat,
              lng: BIOMETRIC_OFFICE.lng,
              color: OFFICE_COLOR,
              label: `Office · ${office.length} biometric`,
              initials: String(office.length),
              ring: '#fbbf24',
              pulse: true,
            },
          ]
        : []),
      ...crmShown
        .filter((r): r is LiveMapRow & { last: NonNullable<LiveMapRow['last']> } => !!r.last && inIndia(r.last.latitude, r.last.longitude))
        .map((r) => ({
          id: r.user.id,
          lat: r.last.latitude,
          lng: r.last.longitude,
          color: stateOf(r.state).color,
          label: r.user.name.split(' ')[0],
          initials: initials(r.user.name),
          faded: now - new Date(r.last.at).getTime() > STALE_MS,
        })),
    ],
    [crmShown, now, office, showOffice],
  );

  const focusOffice = () => {
    setSelected(OFFICE_ID);
    setFocus({ lat: BIOMETRIC_OFFICE.lat, lng: BIOMETRIC_OFFICE.lng, key: `office-${Date.now()}` });
  };

  const toggle = (s: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(s)) n.delete(s);
      else n.add(s);
      return n;
    });

  const crmMissing = !!data && !data.configured;

  return (
    <div className="flex flex-col">
      <div className={TOOLBAR}>
        <div role="radiogroup" aria-label="Show" className="inline-flex h-9 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700">
          {SHOW_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={show === o.value}
              onClick={() => setShow(o.value)}
              className={`px-3 rounded-md text-xs font-semibold cursor-pointer ${
                show === o.value
                  ? 'bg-[#072b53] text-white'
                  : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
        {showCrm && (
        <div data-tour="map-states" className="flex flex-wrap gap-1.5">
          {ORDER.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => toggle(s)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-bold cursor-pointer transition-opacity ${
                hidden.has(s) ? 'opacity-45 border-slate-200 dark:border-slate-700' : 'border-slate-300 dark:border-slate-600'
              } text-slate-700 dark:text-slate-200`}
            >
              <span className="w-2 h-2 rounded-full" style={{ background: STATES[s].color }} />
              {STATES[s].label} <span className="opacity-70">{counts.get(s) ?? 0}</span>
            </button>
          ))}
        </div>
        )}
        <div className="relative ml-auto w-full sm:w-56">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className={`${CONTROL} w-full pl-8 pr-3 outline-none`}
          />
        </div>
        <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap" aria-live="polite">
          <span className={`w-1.5 h-1.5 rounded-full ${error ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`} />
          Updated {liveTime(new Date(now).toISOString())}
        </span>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex h-9 items-center justify-center gap-1.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {crmMissing && showCrm && (
        <div className="mx-3 mt-3 flex items-start gap-2 p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            CRM app positions need the link to the CRM, which isn't set up yet (ask the HRMS admin to add the CRM
            address and read key on the server). Biometric punches still show at the office.
          </span>
        </div>
      )}

      {(error || data?.error) && (
        <div className="mx-3 mt-3 flex items-start gap-2 p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error ?? data?.error}</span>
        </div>
      )}

      <div data-tour="map-area" className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-3 p-3">
        <OsmMap
          pins={pins}
          selectedId={selected}
          onSelect={(id) => (id === OFFICE_ID ? focusOffice() : setSelected(id))}
          focus={focus}
          circles={
            showOffice
              ? [
                  {
                    id: 'office-fence',
                    lat: BIOMETRIC_OFFICE.lat,
                    lng: BIOMETRIC_OFFICE.lng,
                    radiusM: BIOMETRIC_OFFICE.radiusM,
                    color: OFFICE_COLOR,
                    label: `${BIOMETRIC_OFFICE.label} · ${BIOMETRIC_OFFICE.radiusM} m`,
                  },
                ]
              : []
          }
        />
        <div data-tour="map-list" className="rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-y-auto max-h-[520px]">
          {showOffice && office.length > 0 && (
            <div className="border-b border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={focusOffice}
                className={`w-full flex items-center gap-2 px-3 py-2 text-left text-[11px] font-bold cursor-pointer ${
                  selected === OFFICE_ID
                    ? 'bg-slate-100 text-slate-900 dark:bg-slate-800/70 dark:text-white'
                    : 'bg-slate-50 text-slate-700 hover:bg-slate-100 dark:bg-slate-900/60 dark:text-slate-200'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 shrink-0" />
                <span className="min-w-0">
                  <span className="block truncate">{BIOMETRIC_OFFICE.label}</span>
                  <span className="block truncate text-[10px] font-medium opacity-60">
                    Biometric machine · {officeOpen ? `in till ${minutesLabel(officeEnd)}` : 'after hours'}
                  </span>
                </span>
                <span className="ml-auto shrink-0 rounded-full bg-[#072b53]/10 px-2 py-0.5 text-[10px] font-bold text-[#072b53] dark:bg-slate-700 dark:text-slate-100">
                  {office.length}
                </span>
              </button>
              {office.map((r) => (
                <button
                  key={`m-${r.user.id}`}
                  type="button"
                  onClick={focusOffice}
                  className="w-full text-left px-3 py-2 border-t border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full shrink-0 ml-0.5 mr-0.5" style={{ background: OFFICE_COLOR }} />
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">{r.user.name}</span>
                    <span className="ml-auto text-[10px] text-slate-500 dark:text-slate-400 shrink-0">{r.user.employeeId}</span>
                  </div>
                  {/* Label, time and method in fixed columns, so they line up down the list. */}
                  <div className="mt-0.5 pl-5 grid grid-cols-[3.75rem_4rem_auto] items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>In</span>
                    <span className="tabular-nums text-slate-700 dark:text-slate-300">{liveTime(r.firstIn)}</span>
                    <PunchMethodBadge method={r.punchInMethod} variant="label" short className="font-medium text-emerald-700 dark:text-emerald-400" />
                    {r.lastOut && r.lastOut !== r.firstIn && (
                      <>
                        {/* Before closing time a machine "out" doesn't mean they left. */}
                        <span>{officeOpen ? 'Last punch' : 'Out'}</span>
                        <span className="tabular-nums text-slate-700 dark:text-slate-300">{liveTime(r.lastOut)}</span>
                        <PunchMethodBadge method={r.punchOutMethod} variant="label" short className="font-medium text-sky-700 dark:text-sky-400" />
                      </>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
          {crmShown.length === 0 && !(showOffice && office.length) ? (
            <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">{loading ? 'Loading…' : 'Nobody to show.'}</p>
          ) : (
            crmShown.map((r) => {
              const st = stateOf(r.state);
              return (
                <button
                  key={r.user.id}
                  type="button"
                  onClick={() => {
                    setSelected(r.user.id);
                    if (r.last && inIndia(r.last.latitude, r.last.longitude)) setFocus({ lat: r.last.latitude, lng: r.last.longitude, key: `${r.user.id}-${Date.now()}` });
                  }}
                  className={`w-full text-left px-3 py-2.5 border-b border-slate-100 dark:border-slate-800 last:border-0 cursor-pointer ${
                    selected === r.user.id ? 'bg-slate-100 dark:bg-slate-800/70' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full shrink-0" style={{ background: st.color }} />
                    <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">{r.user.name}</span>
                    <span className="ml-auto text-[10px] text-slate-500 dark:text-slate-400 shrink-0">{r.user.employeeId}</span>
                  </div>
                  <p className="mt-0.5 pl-4 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {st.label}
                    {r.siteName ? ` · ${r.siteName}` : ''}
                    {r.breakType ? ` · ${r.breakType}` : ''}
                  </p>
                  <p className="mt-0.5 pl-4 flex items-center gap-2 text-[10px] text-slate-400">
                    {!r.inCrm ? (
                      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                        <MapPinOff className="w-3 h-3" /> Not found in the CRM (check the employee code there)
                      </span>
                    ) : r.last && !inIndia(r.last.latitude, r.last.longitude) ? (
                      <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                        <MapPinOff className="w-3 h-3" /> Wrong position from the CRM
                      </span>
                    ) : r.last ? (
                      <>
                        <span>
                          Seen {ago(r.last.at, now)} ({liveTime(r.last.at)})
                        </span>
                        {r.last.battery != null && (
                          <span className="inline-flex items-center gap-0.5">
                            <BatteryMedium className="w-3 h-3" />
                            {Math.round(r.last.battery)}%
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <MapPinOff className="w-3 h-3" /> No location yet
                      </span>
                    )}
                  </p>
                </button>
              );
            })
          )}
        </div>
      </div>
      <p data-tour="map-note" className="px-3 pb-2.5 text-[11px] text-slate-500 dark:text-slate-400">
        Positions come live from the CRM app and are not stored in HRMS; a faded pin is more than 30 minutes old.
        Biometric punches have no GPS, so they show at the office: everyone who punched counts as in the office until{' '}
        {minutesLabel(officeEnd)} (office hours in Settings), even after a punch-out. Updates every minute.
      </p>
    </div>
  );
}
