import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../auth';
import { liveApi, type LiveMap, type LiveMapRow } from '../../attendance/live.api';
import type { AttendanceMasterRecord } from '../../attendance/types';
import { groupPlaces, MAP_STATES, mapStateOf, OFFICE_ID, placeLabel, STALE_MS } from '../../attendance/mapPlaces';
import { BIOMETRIC_OFFICE, inIndia } from '../../attendance/offices';
import { biometricPhotoFor } from '../../attendance/components/BiometricAvatar';
import { MapPeoplePin, type PinPerson } from '../../attendance/components/MapPeoplePin';
import { useWatched } from './useWatched';
import { OsmMap, type MapFocus, type MapPin } from '../../attendance/components/OsmMap';

/** What to call a place away from the office; "office" there only says how the person checked in. */
function placeName(at: LiveMapRow): string {
  const site = at.siteName?.trim();
  if (site && site.toLowerCase() !== BIOMETRIC_OFFICE.label.toLowerCase()) return site;
  return at.state === 'punched_in' || site ? 'Away from the office' : 'Another place';
}

/** The least time the map stays, and the least at each place (the trip there included). */
const SHOWN_MS = 10_000;
const STOP_MS = 4_500;
/** More places than this and the visit would drag on; the full map has them all. */
const MAX_STOPS = 6;

/**
 * The Live punches card as a map: today's punches where they happened. Machine punches sit at
 * the office; CRM-app ones at their last position, which only Super Admin and HR Admin may read
 * (the server enforces it). Whoever can't be placed is counted under the map.
 *
 * With people at several places it visits them one after another. Then it calls `onDone`, so the card
 * can go back to the livelier list (with one place, after ten seconds); without `onDone` it goes round again.
 */
export function PunchesMap({
  rows,
  idPhotos,
  bioPhotos,
  timeLabel,
  onDone,
  onOpenMap,
}: {
  /** Today's records; a new array on each refresh, which also refreshes the positions. */
  rows: AttendanceMasterRecord[];
  idPhotos: Map<string, string>;
  bioPhotos: Map<string, string>;
  timeLabel: (iso?: string | null) => string;
  /** The map has been watched long enough. The time stops while someone points at it. */
  onDone?: () => void;
  /** "+N" goes to the full live map; this card shows only the first faces. */
  onOpenMap: () => void;
}) {
  const role = useAuth().user?.role;
  const mayLocate = role === 'SUPER_ADMIN' || role === 'HR_ADMIN';
  const [live, setLive] = useState<{ at: number; map: LiveMap } | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const hasApp = rows.some((r) => r.source === 'CRM');

  useEffect(() => {
    if (!mayLocate || !hasApp) return;
    let alive = true;
    liveApi
      .getLiveMap()
      .then((map) => alive && setLive({ at: Date.now(), map }))
      .catch(() => undefined); // keep the last positions
    return () => {
      alive = false;
    };
  }, [mayLocate, hasApp, rows]);

  const places = useMemo(() => {
    const person = (r: AttendanceMasterRecord, color: string, faded = false): PinPerson => ({
      id: r.userId,
      name: r.user?.name ?? 'Employee',
      sources: [idPhotos.get(r.userId), bioPhotos.get(r.userId), biometricPhotoFor(r.user)],
      color,
      faded,
    });
    const where = new Map((live?.map.rows ?? []).map((l) => [l.user.id, l]));
    return groupPlaces(
      // Older machine rows have no source; a time HR typed in has no place.
      rows.filter((r) => r.source !== 'CRM' && r.source !== 'HR').map((r) => person(r, MAP_STATES.punched_in.color)),
      rows.flatMap((r) => {
        const at = r.source === 'CRM' ? where.get(r.userId) : undefined;
        if (!at?.last || !inIndia(at.last.latitude, at.last.longitude)) return [];
        const stale = live!.at - new Date(at.last.at).getTime() > STALE_MS;
        return [{ person: person(r, mapStateOf(at.state).color, stale), lat: at.last.latitude, lng: at.last.longitude, siteName: placeName(at) }];
      }),
    );
  }, [rows, live, idPhotos, bioPhotos]);

  // The office first (groupPlaces puts it there), then the places with the most people.
  const stops = useMemo(() => {
    const [office, others] = [places.filter((p) => p.id === OFFICE_ID), places.filter((p) => p.id !== OFFICE_ID)];
    return [...office, ...others.sort((a, b) => b.people.length - a.people.length)].slice(0, MAX_STOPS);
  }, [places]);
  const [step, setStep] = useState(0);
  const at = Math.min(step, Math.max(0, stops.length - 1));
  const stop = stops.length > 1 ? stops[at] : undefined;
  const { ref, watched } = useWatched<HTMLDivElement>();
  const leaves = !!onDone;
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const n = Math.max(1, stops.length);
    if (!watched || (n === 1 && !leaves)) return;
    const t = window.setTimeout(() => {
      setPicked(null);
      if (at < n - 1) setStep(at + 1);
      else if (done.current) done.current();
      else setStep(0);
    }, Math.max(n > 1 ? STOP_MS : 0, SHOWN_MS / n));
    return () => window.clearTimeout(t);
  }, [watched, at, stops.length, leaves]);
  const [stopId, stopLat, stopLng] = [stop?.id, stop?.lat, stop?.lng];
  const focus = useMemo<MapFocus | null>(
    () => (stopId && stopLat !== undefined && stopLng !== undefined ? { key: stopId, lat: stopLat, lng: stopLng, hop: true } : null),
    [stopId, stopLat, stopLng],
  );

  const openMap = useRef(onOpenMap);
  openMap.current = onOpenMap;
  const pins: MapPin[] = useMemo(
    () =>
      places.map((p) => ({
        id: p.id,
        lat: p.lat,
        lng: p.lng,
        color: MAP_STATES.punched_in.color,
        label: placeLabel(p),
        initials: '',
        marker: <MapPeoplePin people={p.people} label={placeLabel(p)} selectedId={picked} onPick={setPicked} onHover={setHovered} onMore={() => openMap.current()} />,
      })),
    [places, picked],
  );

  const shown = rows.find((r) => r.userId === (hovered ?? picked));
  const missing = rows.length - places.reduce((n, p) => n + p.people.length, 0);

  return (
    <div ref={ref} className="animate-view-in flex flex-1 min-h-0 flex-col gap-1.5">
      <div className="relative min-h-[150px] max-lg:min-h-[230px] flex-1">
        <div className="absolute inset-0">
          <OsmMap
            pins={pins}
            focus={focus}
            selectedId={places.find((p) => p.people.some((x) => x.id === picked))?.id ?? null}
            height="100%"
            controls={false} // small card: the full map is one click away
            movable={false}
            circles={[
              { id: 'office-fence', lat: BIOMETRIC_OFFICE.lat, lng: BIOMETRIC_OFFICE.lng, radiusM: BIOMETRIC_OFFICE.radiusM, color: '#072b53' },
            ]}
          />
        </div>
      </div>
      {/* One line, always there, so the map doesn't change size: the person, or who isn't on the map. */}
      <p className="flex h-5 shrink-0 items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400" aria-live={stop && !shown ? 'off' : 'polite'}>
        {shown ? (
          <>
            <span className="truncate font-semibold text-slate-900 dark:text-white">{shown.user?.name}</span>
            <span className="ml-auto shrink-0 tabular-nums">
              In {timeLabel(shown.firstPunchIn)} · Out {timeLabel(shown.lastPunchOut)}
            </span>
          </>
        ) : stop ? (
          <>
            <span key={stop.id} className="animate-view-in truncate">
              <span className="font-semibold text-slate-900 dark:text-white">{stop.id === OFFICE_ID ? BIOMETRIC_OFFICE.label : stop.label}</span>
              {' · '}
              {stop.people.length === 1 ? stop.people[0].name : `${stop.people.length} people`}
            </span>
            {/* Which place out of how many. */}
            <span aria-hidden className="ml-auto flex shrink-0 gap-1">
              {stops.map((p, i) => (
                <span key={p.id} className={`h-1.5 rounded-full transition-all duration-300 motion-reduce:transition-none ${i === at ? 'w-4 bg-[#072b53] dark:bg-amber-400' : 'w-1.5 bg-slate-300 dark:bg-slate-600'}`} />
              ))}
            </span>
          </>
        ) : (
          <span className="truncate">{missing > 0 ? `${missing} not on the map (no location)` : 'Hover or press a face to see the times'}</span>
        )}
      </p>
    </div>
  );
}
