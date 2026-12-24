import { isListedStaff } from '../staffFilter';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BatteryMedium, MapPinOff, RefreshCw, Search } from 'lucide-react';
import { liveApi, type LiveMap, type LiveMapRow } from '../live.api';
import { initials, liveTime } from './LiveAttendanceBoard';
import { CONTROL, TOOLBAR } from './attendanceUi';
import { OsmMap, type MapPin } from './OsmMap';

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
 * HRMS). Refreshes every minute. Super Admin and HR Admin only.
 */
export function LiveMapPanel() {
  const [data, setData] = useState<LiveMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set(['not_in']));
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ lat: number; lng: number; key: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      setData(await liveApi.getLiveMap());
      setError(null);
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

  const pins: MapPin[] = useMemo(
    () =>
      shown
        .filter((r): r is LiveMapRow & { last: NonNullable<LiveMapRow['last']> } => !!r.last)
        .map((r) => ({
          id: r.user.id,
          lat: r.last.latitude,
          lng: r.last.longitude,
          color: stateOf(r.state).color,
          label: r.user.name.split(' ')[0],
          initials: initials(r.user.name),
          faded: now - new Date(r.last.at).getTime() > STALE_MS,
        })),
    [shown, now],
  );

  const toggle = (s: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(s)) n.delete(s);
      else n.add(s);
      return n;
    });

  if (data && !data.configured) {
    return (
      <div className="m-4 flex items-start gap-2 p-4 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          The map needs the link to the CRM, which isn't set up yet. Ask the HRMS admin to add the CRM address and
          read key on the server.
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <div className={TOOLBAR}>
        <div className="flex flex-wrap gap-1.5">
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
        <div className="relative ml-auto w-full sm:w-56">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className={`${CONTROL} w-full pl-8 pr-3 outline-none`}
          />
        </div>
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

      {(error || data?.error) && (
        <div className="mx-3 mt-3 flex items-start gap-2 p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error ?? data?.error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_300px] gap-3 p-3">
        <OsmMap
          pins={pins}
          selectedId={selected}
          onSelect={setSelected}
          focus={focus}
        />
        <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-y-auto max-h-[520px]">
          {shown.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">{loading ? 'Loading…' : 'Nobody to show.'}</p>
          ) : (
            shown.map((r) => {
              const st = stateOf(r.state);
              return (
                <button
                  key={r.user.id}
                  type="button"
                  onClick={() => {
                    setSelected(r.user.id);
                    if (r.last) setFocus({ lat: r.last.latitude, lng: r.last.longitude, key: `${r.user.id}-${Date.now()}` });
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
      <p className="px-3 pb-2.5 text-[11px] text-slate-500 dark:text-slate-400">
        Positions come live from the CRM app and are not stored in HRMS. A faded pin is more than 30 minutes old. Updates
        every minute.
      </p>
    </div>
  );
}
