import { isListedStaff } from '../staffFilter';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { AlertTriangle, RefreshCw, Search, X } from 'lucide-react';
import { liveApi, type LiveBoard, type LiveMap, type LiveMapRow, type LivePerson } from '../live.api';
import { BIOMETRIC_OFFICE, inIndia, kmBetween } from '../offices';
import { groupPlaces, MAP_STATES, mapStateOf, placeLabel, STALE_MS } from '../mapPlaces';
import { biometricPhotoFor, useBiometricPhotos, useIdCardPhotos } from './BiometricAvatar';
import { MapPeoplePin, type PinPerson } from './MapPeoplePin';
import { devMockBoardRows, devMockMapRows } from '../devMockMap';
import { istToday } from './DailyPresenceBoard';
import { liveTime } from './LiveAttendanceBoard';
import { CONTROL, TOOLBAR } from './attendanceUi';
import { MapPunchList, PunchPersonRow, SiteButtons, type PunchPerson, type PunchSite } from './MapPunchList';
import { SlidingSwitch } from './SlidingSwitch';
import { OsmMap, type MapCircle, type MapFocus, type MapPin } from './OsmMap';
import { NEW_PUNCHES_EVENT } from '../attendance.api';
import { settingsApi } from '../../settings/settings.api';

const REFRESH_MS = 60_000;

const STATES = MAP_STATES;
const stateOf = mapStateOf;
const ORDER = ['on_site', 'punched_in', 'break', 'not_in'];
const OFFICE_COLOR = '#072b53';
const HOVER_SCROLL_MS = 120;
/** The most the list visibly scrolls to reach a person (about two rows). */
const GLIDE_PX = 110;
const ROW_MOTION = 'transition-[filter,opacity,scale,background-color] duration-200 motion-reduce:transition-none';
/** Same row in the spotlight: lifted and a little larger (the side margin leaves room to grow). */
const SPOTLIT = 'relative z-10 mx-2 w-[calc(100%-1rem)] scale-[1.05] rounded-lg shadow-lg ring-1 ring-[#072b53]/20 dark:ring-amber-400/30';
/** The picked person's row in the list. */
const PICKED = 'bg-sky-100 inset-shadow-[3px_0_0_#072b53] dark:bg-sky-950 dark:inset-shadow-[3px_0_0_#fbbf24]';

type Show = 'BOTH' | 'CRM' | 'MACHINE';
const SHOW_OPTIONS: Array<{ value: Show; label: string }> = [
  { value: 'BOTH', label: 'Both' },
  { value: 'CRM', label: 'CRM app' },
  { value: 'MACHINE', label: 'Biometric' },
];

/** Today's punches that came from the office biometrics machine (no GPS, so they sit at the office). */
/** Where people are who are at the office without a GPS position of their own. */
const OFFICE_SPOT = { lat: BIOMETRIC_OFFICE.lat, lng: BIOMETRIC_OFFICE.lng };

/** Further than this from the office, someone checked in as "office" isn't listed there (GPS indoors can be a few hundred metres off). */
const AWAY_KM = 1;
const AWAY = 'Away from the office';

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
 * Today's punches for the list: one entry per person, under the site they are at, numbered in the
 * order they came in there. Machine punches are at the office. App users are at the site the CRM
 * gives, or without the CRM at the site of their open check-in.
 */
function punchSites({
  board,
  rows,
  show,
  query,
  officeOpen,
  officeEnd,
  now,
  sourcesOf,
}: {
  board: LiveBoard | null;
  rows: LiveMapRow[];
  show: Show;
  query: string;
  officeOpen: boolean;
  officeEnd: number;
  now: number;
  sourcesOf: (user: LivePerson) => PunchPerson['sources'];
}): PunchSite[] {
  const q = query.trim().toLowerCase();
  const matches = (p: PunchPerson) => !q || p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q);
  const active = (m?: LiveMapRow) => !!m && m.state in STATES && m.state !== 'not_in';
  const punched = new Map(
    (board?.rows ?? []).filter((r) => (r.firstIn || r.lastOut) && isListedStaff(r.user.employeeId)).map((r) => [r.user.id, r]),
  );
  const onApp = new Map(rows.map((m) => [m.user.id, m]));
  const groups = new Map<string, PunchSite>();
  const add = (label: string, person: PunchPerson) => {
    const id = label.trim().toLowerCase();
    const office = id === BIOMETRIC_OFFICE.label.toLowerCase();
    const site = groups.get(id) ?? { id, label: label.trim(), office, people: [] };
    site.people.push(person);
    groups.set(id, site);
    return site;
  };

  for (const id of new Set([...punched.keys(), ...onApp.keys()])) {
    const b = punched.get(id);
    const m = onApp.get(id);
    const user = (b ?? m)!.user;
    const base = { id, name: user.name, code: user.employeeId, sources: sourcesOf(user), order: null };
    // Older machine rows have no source recorded.
    const machine = !!b && (b.recordSource === 'MACHINE' || b.recordSource === null);
    const lastOut = b?.lastOut && b.lastOut !== b.firstIn ? b.lastOut : null;

    if (machine && show !== 'CRM') {
      const site = add(BIOMETRIC_OFFICE.label, {
        ...base,
        color: STATES.punched_in.color,
        inAt: b.firstIn,
        inMethod: b.punchInMethod,
        // Before closing time a machine "out" doesn't mean they left.
        last: lastOut ? { label: officeOpen ? 'Last' : 'Out', at: lastOut, method: b.punchOutMethod } : null,
        // After closing time, someone whose last punch was a punch-out has gone home: listed, not on the map.
        at: officeOpen || !lastOut ? OFFICE_SPOT : null,
      });
      site.sub = officeOpen ? `Machine punches count as in till ${minutesLabel(officeEnd)}` : 'After office hours';
      continue;
    }
    // Times HR corrected belong to neither the app nor the machine, so they show under Both only.
    const fromApp = active(m) || b?.recordSource === 'CRM';
    const notIn = !b && !active(m);
    if (show === 'MACHINE' || (!fromApp && !notIn && show !== 'BOTH')) continue;
    // People who haven't punched in are only listed when someone searches for them.
    if (notIn && !q) continue;

    const usable = !!m?.last && inIndia(m.last.latitude, m.last.longitude);
    const open = b?.openSession;
    // Where the CRM says they are now; without it, their check-in saved in HRMS.
    const live = active(m) ? m : undefined;
    const state = live ? stateOf(live.state) : b?.openBreak ? STATES.break : open ? (open.kind === 'office' ? STATES.punched_in : STATES.on_site) : null;
    const breakType = live ? live.breakType : b?.openBreak?.type;
    // App users who have punched out are no longer at any site, so they leave the list.
    if (b && !active(m) && !open && lastOut) continue;
    const atOffice = m?.state === 'punched_in' || open?.kind === 'office';
    const checkedInAt = notIn
      ? 'Not punched in'
      : (live?.siteName ||
        open?.siteName ||
        (atOffice ? (b?.office === 'PUNE' ? 'Pune office' : BIOMETRIC_OFFICE.label) : 'Site not known'));
    // The phone's position decides, not what the check-in was called.
    const checkedInAtOffice = checkedInAt.trim().toLowerCase() === BIOMETRIC_OFFICE.label.toLowerCase();
    const km = usable && checkedInAtOffice ? kmBetween(m!.last!.latitude, m!.last!.longitude, BIOMETRIC_OFFICE.lat, BIOMETRIC_OFFICE.lng) : 0;
    const away = km > AWAY_KM;
    const site = away ? AWAY : checkedInAt;
    const atTheOffice = site.trim().toLowerCase() === BIOMETRIC_OFFICE.label.toLowerCase();
    add(site, {
      ...base,
      color: (state ?? STATES.not_in).color,
      inAt: b?.firstIn ?? null,
      inMethod: b?.punchInMethod,
      last: lastOut && !open ? { label: 'Out', at: lastOut, method: b?.punchOutMethod } : null,
      detail: [
        // "In office" would contradict the position.
        state && !(away && state === STATES.punched_in) && (breakType ? `${state.label} (${breakType})` : state.label),
        usable && `seen ${ago(m!.last!.at, now)}`,
        usable && m!.last!.battery != null && `battery ${Math.round(m!.last!.battery)}%`,
      ]
        .filter(Boolean)
        .join(' · '),
      problem: away ? `Checked in as office, ${km < 10 ? km.toFixed(1) : Math.round(km)} km away` : !m ? undefined : !m.inCrm ? 'Code not found in the CRM' : m.last && !usable ? 'Wrong position from the CRM' : !m.last && !notIn && !atTheOffice ? 'No location yet' : undefined,
      at: usable ? { lat: m!.last!.latitude, lng: m!.last!.longitude } : atTheOffice ? OFFICE_SPOT : null,
      faded: usable && now - new Date(m!.last!.at).getTime() > STALE_MS,
    });
  }

  const arrived = (p: PunchPerson) => (p.inAt ? new Date(p.inAt).getTime() : Infinity);
  const rank = (x: PunchSite) => (x.office ? 0 : ['not punched in', 'site not known', AWAY.toLowerCase()].includes(x.id) ? 2 : 1);
  return [...groups.values()]
    .map((x) => {
      const sorted = x.people.sort((a, b) => (arrived(a) === arrived(b) ? a.name.localeCompare(b.name) : arrived(a) - arrived(b)));
      // Numbered before searching, so a search result keeps the person's real place in the order.
      return { ...x, people: sorted.map((p, i) => ({ ...p, order: p.inAt ? i + 1 : null })).filter(matches) };
    })
    .filter((x) => x.people.length)
    .sort((a, b) => rank(a) - rank(b) || b.people.length - a.people.length || a.label.localeCompare(b.label));
}

/** How many are in each status: information, not buttons. */
function StateCounts({ counts, className = '' }: { counts: Map<string, number>; className?: string }) {
  return (
    <ul data-tour="map-states" className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 max-sm:gap-x-2 ${className}`}>
      {ORDER.map((s) => (
        <li key={s} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: STATES[s].color }} />
          {s === 'not_in' ? 'Not in' : STATES[s].label}
          <span className="font-bold tabular-nums text-slate-800 dark:text-slate-100">{counts.get(s) ?? 0}</span>
        </li>
      ))}
    </ul>
  );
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
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<MapFocus | null>(null);
  /** The same for the large map, which opens showing everyone. */
  const [largeFocus, setLargeFocus] = useState<MapFocus | null>(null);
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
    const refresh = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    const t = window.setInterval(refresh, REFRESH_MS);
    // A new punch shows at once instead of at the next minute; so does coming back to the tab.
    window.addEventListener(NEW_PUNCHES_EVENT, refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(t);
      window.removeEventListener(NEW_PUNCHES_EVENT, refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  const rows = useMemo(() => (data?.rows ?? []).filter((r) => isListedStaff(r.user.employeeId)), [data]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.state in STATES ? r.state : 'not_in', (m.get(r.state in STATES ? r.state : 'not_in') ?? 0) + 1);
    return m;
  }, [rows]);

  const showCrm = show !== 'MACHINE';
  const showOffice = show !== 'CRM';

  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  const list = useRef<HTMLDivElement>(null);
  // After a pick on the map the list blurs around that person, until the next click elsewhere,
  // Esc, or a scroll of the list. Off if a filter or refresh takes their row away.
  const [spotlight, setSpotlight] = useState(false);
  useEffect(() => {
    if (!spotlight) return;
    const off = () => setSpotlight(false);
    const press = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('[data-pin]')) off();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && off();
    const box = list.current;
    document.addEventListener('pointerdown', press);
    document.addEventListener('keydown', esc);
    box?.addEventListener('wheel', off, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', press);
      document.removeEventListener('keydown', esc);
      box?.removeEventListener('wheel', off);
    };
  }, [spotlight]);
  const sourcesOf = useCallback(
    (user: LivePerson) => [idPhotos.get(user.id), bioPhotos.get(user.id), user.photoUrl, biometricPhotoFor(user)],
    [idPhotos, bioPhotos],
  );
  /** Everyone who punched today, by site and in the order they came in. */
  const effectiveBoard = useMemo(
    () => (import.meta.env.DEV && board ? { ...board, rows: [...board.rows, ...devMockBoardRows(new Date(now).toISOString())] } : board),
    [board, now],
  );
  const effectiveRows = useMemo(
    () => (import.meta.env.DEV ? [...rows, ...devMockMapRows(new Date(now).toISOString())] : rows),
    [rows, now],
  );
  const sites = useMemo(
    () => punchSites({ board: effectiveBoard, rows: effectiveRows, show, query, officeOpen, officeEnd, now, sourcesOf }),
    [effectiveBoard, effectiveRows, show, query, officeOpen, officeEnd, now, sourcesOf],
  );
  const [pickedSite, setPickedSite] = useState<string | null>(null);
  const siteId = sites.some((x) => x.id === pickedSite) ? pickedSite : null;
  const picked = sites.flatMap((x) => x.people).find((p) => p.id === selected);
  const focused = spotlight && !!picked;
  /** The face under the pointer on the map: its row comes into focus; a click selects it. */
  const [hovered, setHovered] = useState<string | null>(null);
  /** The one row in focus, the rest blurred: the hovered face's, else the picked person's. */
  const lead = hovered ?? (focused ? selected : null);
  /** Look of a list row: only a click gives the picked colour, hovering just brings the row forward. */
  const rowLook = (id: string) => {
    const colour = selected === id ? PICKED : id === hovered ? 'bg-sky-50 dark:bg-slate-800' : '';
    if (id === lead) return `${colour} ${SPOTLIT}`;
    if (lead) return `w-full ${colour} blur-[2px] opacity-50`;
    return `w-full ${colour || 'hover:bg-slate-50 dark:hover:bg-slate-800/40'}`;
  };

  // The pins are the same people as the list, so the two always agree.
  const places = useMemo(() => {
    const atOffice: PinPerson[] = [];
    const elsewhere: Parameters<typeof groupPlaces>[1] = [];
    for (const site of sites) {
      for (const p of site.people) {
        if (!p.at) continue;
        if (p.at === OFFICE_SPOT) atOffice.push(p);
        else elsewhere.push({ person: p, ...p.at, siteName: site.label });
      }
    }
    return groupPlaces(atOffice, elsewhere);
  }, [sites]);

  /** Bring a person's row to the middle of the list. */
  const scrollToRow = useCallback((id: string) => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>(`[data-person="${CSS.escape(id)}"]`);
    if (!box || !row) return;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    const offset = row.getBoundingClientRect().top - box.getBoundingClientRect().top;
    const wantedTop = box.scrollTop + offset - (box.clientHeight - row.offsetHeight) / 2;
    const top = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, wantedTop));
    // Far away: jump next to it and glide only the last bit, instead of running past everyone.
    const far = top - box.scrollTop;
    if (Math.abs(far) > GLIDE_PX) box.scrollTo({ top: top - Math.sign(far) * GLIDE_PX, behavior: 'instant' });
    box.scrollTo({ top, behavior });
  }, []);
  // Hovering a face shows its row, after a beat so sweeping across faces doesn't spin the list.
  // Afterwards the list goes back to the picked person, if there is one.
  const wanted = hovered ?? (spotlight ? selected : null);
  useEffect(() => {
    if (!wanted) return;
    const t = window.setTimeout(() => scrollToRow(wanted), HOVER_SCROLL_MS);
    return () => window.clearTimeout(t);
  }, [wanted, scrollToRow]);

  /** A face clicked on the map: select the person and put the list's spotlight on them. */
  const pickOnMap = useCallback(
    (id: string) => {
      setSelected(id);
      // Their row may be under another place than the one picked.
      setPickedSite((site) => (sites.find((x) => x.id === site)?.people.some((p) => p.id === id) ? site : null));
      setSpotlight(true);
      scrollToRow(id);
    },
    [scrollToRow, sites],
  );

  const pins: MapPin[] = useMemo(
    () =>
      places.map((p) => {
        const label = placeLabel(p);
        // With a place picked, its people come first and everyone else steps back.
        const here = sites.find((x) => x.id === siteId)?.people;
        const inSite = (person: PinPerson) => !here || here.some((x) => x.id === person.id);
        const people = here ? [...p.people.filter(inSite), ...p.people.filter((x) => !inSite(x)).map((x) => ({ ...x, faded: true }))] : p.people;
        return {
          id: p.id,
          lat: p.lat,
          lng: p.lng,
          color: OFFICE_COLOR,
          label,
          initials: '',
          faded: !p.people.some(inSite),
          marker: <MapPeoplePin people={people} label={label} selectedId={selected} onPick={pickOnMap} onHover={setHovered} />,
        };
      }),
    [places, selected, pickOnMap, sites, siteId],
  );
  const selectedPlace = places.find((p) => p.id === selected || p.people.some((x) => x.id === selected))?.id ?? null;

  const goTo = (at: PunchPerson['at'], id: string) => {
    if (at) setFocus({ ...at, key: `${id}-${Date.now()}` });
  };
  const openPerson = (p: PunchPerson) => {
    setSelected(p.id);
    goTo(p.at, p.id);
  };
  /** Move the map to hold everyone at one place, or everyone. */
  const openSite = (site: PunchSite | null) => {
    const points = (site ? [site] : sites).flatMap((x) => x.people).flatMap((p) => (p.at ? [p.at] : []));
    if (!points.length) return;
    const next = { points, key: `${site?.id ?? 'all'}-${Date.now()}` };
    setFocus(next);
    setLargeFocus(next);
  };
  const pickSite = (id: string | null) => {
    setPickedSite(id);
    setSelected(null);
    openSite(sites.find((x) => x.id === id) ?? null);
  };

  // The map opened large over the page. The list is behind it, so the picked person's details show under the map.
  const [large, setLarge] = useState(false);
  const largeDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = largeDialog.current;
    if (large && d && !d.open) d.showModal();
    if (!large && d?.open) d.close();
  }, [large]);
  // A click outside closes it where closedby="any" isn't supported (Safari).
  const onLargeClick = (e: MouseEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype || e.target !== e.currentTarget) return;
    const b = e.currentTarget.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) setLarge(false);
  };

  const circles: MapCircle[] = showOffice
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
    : [];

  const note = (
    <>
      Positions come live from the CRM app and are not stored in HRMS; a faded photo is more than 30 minutes old.
      Biometric punches have no GPS, so they show at the office: everyone who punched counts as in the office until{' '}
      {minutesLabel(officeEnd)} (office hours in Settings), even after a punch-out. Updates as punches come in, and every minute.
    </>
  );
  const crmMissing = !!data && !data.configured;

  return (
    <div className="flex flex-col max-lg:min-h-0 max-lg:flex-1">
      <div className={`${TOOLBAR} shrink-0 max-lg:hidden`}>
        <SlidingSwitch label="Show" options={SHOW_OPTIONS} value={show} onChange={setShow} />
        {/* They come from the live CRM, so without it they would all read 0. */}
        {showCrm && !crmMissing && <StateCounts counts={counts} />}
        <div className="ml-auto flex items-center gap-2">
        <div className="relative w-56">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className={`${CONTROL} w-full pl-8 pr-3 outline-none`}
          />
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap" aria-live="polite">
          <span className={`w-1.5 h-1.5 rounded-full ${error ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`} />
          Updated {liveTime(new Date(now).toISOString())}
        </span>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          aria-label="Refresh"
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
        </div>
      </div>

      {crmMissing && showCrm && (
        <div className="max-lg:hidden mx-3 mt-3 flex items-start gap-2 p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            CRM app positions need the link to the CRM, which isn't set up yet (ask the HRMS admin to add the CRM
            address and read key on the server). Until then people show where they punched in, if that was the office.
          </span>
        </div>
      )}

      {(error || data?.error) && (
        <div className="mx-3 mt-3 flex items-start gap-2 p-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error ?? data?.error}</span>
        </div>
      )}

      <div data-tour="map-area" className="max-lg:flex max-lg:min-h-0 max-lg:flex-1 max-lg:flex-col lg:grid lg:grid-cols-[1fr_300px] lg:gap-3 lg:p-3">
        {/* Below lg the punches are a sheet under the map, with a little more of the height; its round top lies over the map's last 20px. */}
        <div className="lg:h-[520px] max-lg:min-h-[180px] max-lg:flex-[2] max-lg:[--map-covered:1.25rem] max-lg:[&>*]:rounded-none max-lg:[&>*]:border-0">
        <OsmMap
          height="100%"
          pins={pins}
          selectedId={selectedPlace}
          focus={focus}
          circles={circles}
          onExpand={() => {
            setLargeFocus(null);
            setLarge(true);
          }}
        />
        </div>
        <MapPunchList
          sites={sites}
          siteId={siteId}
          onSite={pickSite}
          onSiteOpen={openSite}
          onPick={openPerson}
          selectedId={selected}
          rowClass={(id) => `${ROW_MOTION} ${rowLook(id)}`}
          dimmed={!!lead}
          listRef={list}
          tabs={SHOW_OPTIONS}
          tab={show}
          onTab={setShow}
          query={query}
          onQuery={setQuery}
          loading={loading}
          info={
            !showCrm ? null : crmMissing ? (
              <p className="text-[11px] text-amber-700 dark:text-amber-300">The CRM isn't linked: places are from the punch-in.</p>
            ) : (
              <StateCounts counts={counts} className="justify-between" />
            )
          }
        />
      </div>
      <SiteButtons sites={sites} siteId={siteId} onSite={pickSite} className="flex-wrap px-3 pb-3 max-lg:hidden" />
      <p data-tour="map-note" className="max-lg:hidden px-3 pb-2.5 text-[11px] text-slate-500 dark:text-slate-400">
        {note}
      </p>

      <dialog
        ref={largeDialog}
        {...({ closedby: 'any' } as Record<string, string>)}
        aria-label="Map of where people punched in today"
        onClose={() => setLarge(false)}
        onClick={onLargeClick}
        // Clear of a phone's notch and home bar.
        className="photo-zoom-dialog mx-auto mb-0 mt-[calc(env(safe-area-inset-top)+0.75rem)] h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1.5rem)] max-h-none w-[min(100vw-1.5rem,80rem)] max-w-none overflow-hidden rounded-2xl bg-white p-0 shadow-2xl dark:bg-[#0f172a]"
      >
        {large && (
          <div className="flex h-full flex-col">
            <div className="flex shrink-0 items-center gap-2 py-1.5 pl-4 pr-2">
              <p className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900 dark:text-white">Punches today</p>
              <button
                type="button"
                onClick={() => setLarge(false)}
                aria-label="Close the large map"
                className="grid h-10 w-10 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 px-2">
              <OsmMap height="100%" pins={pins} selectedId={selectedPlace} focus={largeFocus} circles={circles} />
            </div>
            <SiteButtons sites={sites} siteId={siteId} onSite={pickSite} className="shrink-0 overflow-x-auto px-3 pt-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" />
            <div aria-live="polite" className="flex min-h-14 shrink-0 flex-col justify-center px-3 py-2">
              {picked ? (
                <PunchPersonRow person={picked} />
              ) : (
                <p className="text-center text-xs text-slate-500 dark:text-slate-400">Pick a face to see their punch.</p>
              )}
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
