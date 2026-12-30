import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../auth';
import { liveApi, type LiveMap } from '../../attendance/live.api';
import type { AttendanceMasterRecord } from '../../attendance/types';
import { groupPlaces, MAP_STATES, mapStateOf, placeLabel, STALE_MS } from '../../attendance/mapPlaces';
import { BIOMETRIC_OFFICE, inIndia } from '../../attendance/offices';
import { biometricPhotoFor } from '../../attendance/components/BiometricAvatar';
import { MapPeoplePin, type PinPerson } from '../../attendance/components/MapPeoplePin';
import { OsmMap, type MapPin } from '../../attendance/components/OsmMap';

/**
 * The Live punches card as a map: today's punches where they happened. Machine punches sit at
 * the office; CRM-app ones at their last position, which only Super Admin and HR Admin may read
 * (the server enforces it). Whoever can't be placed is counted under the map.
 */
export function PunchesMap({
  rows,
  idPhotos,
  bioPhotos,
  timeLabel,
  onOpenMap,
}: {
  /** Today's records; a new array on each refresh, which also refreshes the positions. */
  rows: AttendanceMasterRecord[];
  idPhotos: Map<string, string>;
  bioPhotos: Map<string, string>;
  timeLabel: (iso?: string | null) => string;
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
        return [{ person: person(r, mapStateOf(at.state).color, stale), lat: at.last.latitude, lng: at.last.longitude, siteName: at.siteName }];
      }),
    );
  }, [rows, live, idPhotos, bioPhotos]);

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
    <div className="flex flex-1 min-h-0 flex-col gap-1.5">
      <div className="relative min-h-[150px] max-lg:min-h-[230px] flex-1">
        <div className="absolute inset-0">
          <OsmMap
            pins={pins}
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
      <p className="flex h-5 shrink-0 items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400" aria-live="polite">
        {shown ? (
          <>
            <span className="truncate font-semibold text-slate-900 dark:text-white">{shown.user?.name}</span>
            <span className="ml-auto shrink-0 tabular-nums">
              In {timeLabel(shown.firstPunchIn)} · Out {timeLabel(shown.lastPunchOut)}
            </span>
          </>
        ) : (
          <span className="truncate">{missing > 0 ? `${missing} not on the map (no location)` : 'Hover or press a face to see the times'}</span>
        )}
      </p>
    </div>
  );
}
