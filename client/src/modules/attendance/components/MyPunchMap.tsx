import { useEffect, useRef, useState } from 'react';
import { MapPin } from 'lucide-react';
import type { AttendanceMasterRecord } from '../types';
import { liveApi, type LiveDayDetail } from '../live.api';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';
import { biometricPhotoFor, useMyPhotos } from './BiometricAvatar';
import { OsmMap } from './OsmMap';
import { appPunchInPlace, officePlace, sentWrongPosition } from './LiveRowCard';

/**
 * A small map of where the signed-in person punched in on a day (dashboard and attendance calendar): the office for a biometric
 * punch, the check-in position for a CRM-app one (read live from the CRM, never stored in
 * HRMS). A time HR typed in has no place, so it shows nothing.
 */
export function MyPunchMap({
  record,
  date,
  className = 'min-h-[110px]',
}: {
  record: AttendanceMasterRecord;
  date: string;
  /** Height of the map; it also grows to fill a flex column. */
  className?: string;
}) {
  const { userId, source, firstPunchIn } = record;
  const app = source === 'CRM';
  const photos = useMyPhotos();
  const punchKey = `${userId}|${firstPunchIn}`;
  const [answer, setAnswer] = useState<{ key: string; detail: LiveDayDetail | null } | null>(null);
  const foundFor = useRef<string | null>(null);

  // `record` is a new object on each dashboard refresh, so a position the CRM didn't have
  // yet is asked for again then; once it is known, the CRM isn't called again.
  useEffect(() => {
    if (!app || foundFor.current === punchKey) return;
    let live = true;
    liveApi
      .getDay(userId, date)
      .then((detail) => {
        if (!live) return;
        if (detail.crm?.visits.some((v) => v.in?.lat != null && v.in.lng != null)) foundFor.current = punchKey;
        setAnswer({ key: punchKey, detail });
      })
      .catch(() => {
        if (live) setAnswer((a) => (a?.key === punchKey ? a : { key: punchKey, detail: null }));
      });
    return () => {
      live = false;
    };
  }, [app, punchKey, userId, date, record]);

  if (source === 'HR') return null;
  const loading = app && answer?.key !== punchKey;
  const detail = answer?.key === punchKey ? answer.detail : null;
  const place = app ? appPunchInPlace(detail) : officePlace();

  if (!loading && !place) {
    return (
      <p className="flex min-h-12 flex-1 items-center justify-center rounded-lg bg-slate-50 p-2 text-center text-[11px] text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
        No map: {!detail || detail.crmError ? 'the CRM could not be reached' : sentWrongPosition(detail) ? 'the CRM sent a wrong position' : 'the CRM sent no position'}
      </p>
    );
  }
  const how = app ? 'CRM app' : 'biometric machine';
  return (
    <div className={`punch-row-enter relative flex-1 overflow-hidden rounded-lg ${className}`} style={{ animationDelay: '160ms' }}>
      {place ? (
        <>
          {/* Only a picture: it must not catch the wheel or a swipe meant for the page. */}
          <div className="punch-map-settle pointer-events-none absolute inset-0" inert>
            <OsmMap
              key={`${place.pin.lat}-${place.pin.lng}`}
              pins={[
                {
                  ...place.pin,
                  marker: (
                    <FaceMarker
                      name={record.user?.name}
                      sources={[photos.idPhotoUrl, photos.biometricPhotoUrl ?? biometricPhotoFor(record.user)]}
                      outside={place.outside}
                    />
                  ),
                },
              ]}
              circles={place.circle ? [place.circle] : []}
              height="100%"
              controls={false}
            />
          </div>
          <span className="pointer-events-none absolute left-2 top-2 z-30 inline-flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-md bg-white/95 px-2 py-1 text-[11px] font-semibold text-slate-800 shadow-sm dark:bg-slate-900/95 dark:text-slate-100">
            <MapPin className="h-4 w-4 shrink-0 fill-[#072b53] text-white dark:fill-amber-400 dark:text-slate-900" />
            <span className="truncate">{place.label}{place.assumed && ' (no GPS)'}</span>
          </span>
          <a
            href={`https://www.openstreetmap.org/?mlat=${place.pin.lat}&mlon=${place.pin.lng}#map=17/${place.pin.lat}/${place.pin.lng}`}
            target="_blank"
            rel="noreferrer"
            title={`Punched in at ${place.label} · ${how}. Open in OpenStreetMap.`}
            aria-label={`Map: punched in at ${place.label}, ${how}. Opens in OpenStreetMap.`}
            className="absolute inset-0 z-40 rounded-lg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#072b53]"
          />
        </>
      ) : (
        <div className="absolute inset-0 skeleton-shimmer" role="status" aria-label="Loading where you punched in" />
      )}
    </div>
  );
}

/** A solid map pin with the person's face in it; red when they checked in away from the site. */
function FaceMarker({ name, sources, outside }: { name?: string | null; sources: (string | null | undefined)[]; outside?: boolean }) {
  const color = outside ? '#e11d48' : '#072b53';
  return (
    <span className="relative block">
      <span
        aria-hidden
        className="face-pin-ripple absolute -bottom-7 left-1/2 -ml-7 h-14 w-14 rounded-full"
        style={{ background: color }}
      />
      <span className="face-pin-drop relative flex flex-col items-center [filter:drop-shadow(0_0_1px_white)_drop-shadow(0_2px_3px_rgb(0_0_0/0.45))]">
        <span className="relative z-10 block rounded-full p-1" style={{ background: color }}>
          <PersonPhoto
            name={name}
            sources={sources}
            className="h-10 w-10 rounded-full object-cover text-xs"
            initialsClassName="bg-white text-[#072b53]"
          />
        </span>
        <span
          aria-hidden
          className="-mt-1.5 h-3.5 w-5 [clip-path:polygon(0_0,100%_0,50%_100%)]"
          style={{ background: color }}
        />
      </span>
    </span>
  );
}
