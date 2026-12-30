import { useEffect, useState, type ReactNode } from 'react';
import { liveApi, type LiveDayDetail, type LiveRow } from '../live.api';
import { BIOMETRIC_OFFICE, isWrongPosition } from '../offices';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';
import { ExitAlert } from './ExitAlert';
import { OsmMap, type MapCircle, type MapPin } from './OsmMap';

/**
 * What the hover card shows besides the photo: the row's warnings straight away, the CRM's
 * flag reasons, and a small map of where the person punched in (the app's check-in spot,
 * or the office for the biometric machine). The CRM part is read once per person and day,
 * after a short pause, so sweeping the pointer down the table doesn't call the CRM per row.
 */
const DETAIL_DELAY_MS = 300;
const DETAIL_TTL_MS = 60_000;
const cache = new Map<string, { at: number; detail: LiveDayDetail | null }>();

/** A CRM-app row with app punches today (a machine fallback day is shown at the office). */
export const fromApp = (r: LiveRow) => r.source === 'CRM' && r.recordSource !== 'MACHINE';

function useDayDetail(row: LiveRow, date: string): { detail: LiveDayDetail | null; loading: boolean } {
  const want = fromApp(row) || row.flags.total > 0;
  const key = `${row.user.id}|${date}`;
  const hit = cache.get(key);
  const fresh = hit && Date.now() - hit.at < DETAIL_TTL_MS ? hit : null;
  const [state, setState] = useState<{ key: string; detail: LiveDayDetail | null } | null>(
    fresh ? { key, detail: fresh.detail } : null,
  );
  useEffect(() => {
    if (!want) return;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < DETAIL_TTL_MS) {
      setState({ key, detail: cached.detail });
      return;
    }
    let live = true;
    const t = window.setTimeout(() => {
      liveApi
        .getDay(row.user.id, date)
        .then((d) => {
          cache.set(key, { at: Date.now(), detail: d });
          if (live) setState({ key, detail: d });
        })
        .catch(() => {
          cache.set(key, { at: Date.now(), detail: null });
          if (live) setState({ key, detail: null });
        });
    }, DETAIL_DELAY_MS);
    return () => {
      live = false;
      window.clearTimeout(t);
    };
  }, [key, want, row.user.id, date]);
  // A cached answer shows at once, even before the effect runs for a newly hovered row.
  const current = state?.key === key ? state.detail : (fresh?.detail ?? null);
  return { detail: current, loading: want && state?.key !== key && !fresh };
}

/** The CRM sent a check-in position that can't be right. */
export const sentWrongPosition = (detail: LiveDayDetail | null) => !!detail?.crm?.visits.some((v) => isWrongPosition(v, v.in));

export interface PunchPlace {
  pin: MapPin;
  circle?: MapCircle;
  label: string;
  /** No usable position: the office is shown only because the person checked in as "office". */
  assumed?: boolean;
  /** The CRM says the check-in was away from the site. */
  outside?: boolean;
}

/** Where they punched in: first app check-in with a position, else the office for machine punches. */
export function punchInPlace(row: LiveRow, detail: LiveDayDetail | null): PunchPlace | null {
  if (fromApp(row)) return appPunchInPlace(detail, row.openSession);
  if (!row.firstIn) return null;
  return officePlace();
}

/** Where an app check-in was: the CRM's position, else the office when HRMS knows it was an office check-in. */
export function appPunchInPlace(detail: LiveDayDetail | null, openSession?: LiveRow['openSession']): PunchPlace | null {
  const visit = detail?.crm?.visits.find((v) => v.in?.lat != null && v.in?.lng != null && !isWrongPosition(v, v.in));
  if (!visit?.in) {
    // No usable GPS from the CRM (not reachable, no position sent, or a wrong one): HRMS still knows the check-in
    // was at the office, so show the office. A site visit without a position has no place to show.
    const first = detail?.sessions[0] ?? openSession;
    return first?.kind === 'office' ? { ...officePlace(), assumed: true } : null;
  }
  const label = visit.siteName ?? (visit.siteType === 'office' ? 'Office' : 'Check-in spot');
  return {
    label,
    outside: visit.in.withinFence === false,
    pin: { id: 'in', lat: visit.in.lat!, lng: visit.in.lng!, color: visit.in.withinFence === false ? '#e11d48' : '#2e7d32', label, initials: 'IN' },
  };
}

/** The office, where the biometric machine is. */
export function officePlace(): PunchPlace {
  return {
    label: BIOMETRIC_OFFICE.label,
    pin: { id: 'in', lat: BIOMETRIC_OFFICE.lat, lng: BIOMETRIC_OFFICE.lng, color: '#0288d1', label: 'Office', initials: 'IN', ring: '#fbbf24' },
    circle: { id: 'fence', lat: BIOMETRIC_OFFICE.lat, lng: BIOMETRIC_OFFICE.lng, radiusM: BIOMETRIC_OFFICE.radiusM, color: '#0288d1' },
  };
}

function Chip({ tone, children }: { tone: 'rose' | 'amber' | 'slate'; children: ReactNode }) {
  const tones = {
    rose: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900',
    amber: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
    slate: 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-700',
  };
  return <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold leading-tight ${tones[tone]}`}>{children}</span>;
}

export function LiveRowCard({
  row,
  date,
  photoSources,
  timeLabel,
}: {
  row: LiveRow;
  date: string;
  photoSources: Array<string | null | undefined>;
  /** "In 09:34 am · Out 04:43 pm", formatted by the board. */
  timeLabel: string;
}) {
  const { detail, loading } = useDayDetail(row, date);
  const place = punchInPlace(row, detail);
  const crmFlags = detail?.crm?.flags ?? [];
  const reasons: ReactNode[] = [];
  if (row.afterExit && (row.firstIn || row.lastOut)) reasons.push(<ExitAlert key="exit" exit={row.afterExit} compact />);
  if (row.isLate) reasons.push(<Chip key="late" tone="amber">Late · after {row.cutoffLabel}</Chip>);
  if (row.outsideFence) reasons.push(<Chip key="fence" tone="rose">Punched away from site</Chip>);
  if (sentWrongPosition(detail)) reasons.push(<Chip key="position" tone="amber">Wrong position from the CRM</Chip>);
  if (row.autoClosed) reasons.push(<Chip key="auto" tone="amber">Forgot to check out</Chip>);
  if (row.breaksOverCap > 0) reasons.push(<Chip key="break" tone="amber">Long break</Chip>);
  // The CRM's own reasons when we have them, else just the count.
  if (crmFlags.length) {
    crmFlags.slice(0, 4).forEach((f) =>
      reasons.push(
        <Chip key={`f-${f.id}`} tone={f.reviewedAt ? 'slate' : 'rose'}>
          {f.label ?? f.kind.replace(/_/g, ' ')}
          {f.reviewedAt ? ' · reviewed' : ''}
        </Chip>,
      ),
    );
    if (crmFlags.length > 4) reasons.push(<Chip key="more" tone="slate">+{crmFlags.length - 4} more</Chip>);
  } else if (row.flags.open > 0) {
    reasons.push(<Chip key="flags" tone="rose">{row.flags.open} open flag{row.flags.open > 1 ? 's' : ''}</Chip>);
  }

  return (
    <>
      <PersonPhoto
        name={row.user.name}
        sources={photoSources}
        className="h-[176px] w-full rounded-xl object-cover object-[50%_22%] text-3xl"
        initialsClassName="bg-[#072b53] text-white font-bold"
      />
      <div className="px-1 pt-2 pb-0.5 space-y-0.5">
        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{row.user.name}</p>
        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
          {row.user.employeeId}
          {row.user.department ? ` · ${row.user.department}` : ''}
        </p>
        <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">{timeLabel}</p>
      </div>
      {reasons.length > 0 && <div className="px-1 pt-1.5 flex flex-wrap gap-1">{reasons}</div>}
      {(place || (loading && fromApp(row))) && (
        <div className="mt-2">
          <div className="h-[104px] overflow-hidden rounded-lg ring-1 ring-slate-200 dark:ring-slate-700">
            {place ? (
              <OsmMap key={`${row.user.id}-${place.pin.lat}-${place.pin.lng}`} pins={[place.pin]} circles={place.circle ? [place.circle] : []} height={104} controls={false} />
            ) : (
              <div className="h-full w-full skeleton-shimmer" aria-label="Loading where they punched in" />
            )}
          </div>
          {place && (
            <p className="px-1 pt-1 text-[10px] text-slate-500 dark:text-slate-400 truncate">
              {place.assumed ? 'Checked in as “office” · no GPS position' : `Punched in at ${place.label}${fromApp(row) ? ' · CRM app' : ' · biometric machine'}`}
            </p>
          )}
        </div>
      )}
      {/* An app check-in with no position to show (the CRM didn't answer, or sent none). */}
      {!place && !loading && fromApp(row) && (row.openSession?.siteName || detail?.sessions[0]?.siteName) && (
        <p className="mt-2 px-1 text-[10px] leading-snug text-slate-500 dark:text-slate-400">
          At {row.openSession?.siteName ?? detail?.sessions[0]?.siteName} · no map: {detail?.crmError ? 'the CRM could not be reached' : sentWrongPosition(detail) ? 'the CRM sent a wrong position' : 'the CRM sent no position'}
        </p>
      )}
    </>
  );
}
