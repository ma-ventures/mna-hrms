import { exitDayLabel, exitWord } from './ExitAlert';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown, Coffee, ExternalLink, Fingerprint, Flag, MapPin, Maximize2, X } from 'lucide-react';
import { liveApi, type LiveDayDetail, type LiveRow } from '../live.api';
import { SourceBadge, hoursLabel, liveTime } from './LiveAttendanceBoard';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';
import { useBiometricPhotos, useIdCardPhotos } from './BiometricAvatar';
import { AttendanceSettingsForm } from './AttendanceSettingsModal';
import { DayTimeline, RecentDays, type TimelineSpan } from './DayHistory';
import { LazyImage } from '../../../components/ui/LazyImage';
import { OsmMap } from './OsmMap';
import { fromApp, punchInPlace, sentWrongPosition } from './LiveRowCard';
import { isWrongPosition } from '../offices';

const mapLink = (lat?: number | null, lng?: number | null) =>
  lat != null && lng != null ? `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}` : null;

const minutesBetween = (a: string, b: string | null) =>
  b ? Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60_000)) : null;

const PROMPT_LABEL: Record<string, string> = {
  confirmed: 'Confirmed',
  missed: 'Missed',
  off_site: 'Not at the site',
  pending: 'Waiting',
  expired: 'Missed',
};

/**
 * One person's day, opened from the Live tab. HRMS's own record first (status, first
 * in, last out, hours), then the sessions. For CRM-app people the CRM's details are
 * read live: where each check-in and check-out was, distance from the site, photos,
 * location checks and flags. Locations are never stored in HRMS.
 */
export function LiveDayDrawer({
  row,
  date,
  onClose: done,
  onSettingsSaved,
}: {
  row: LiveRow;
  date: string;
  onClose: () => void;
  /** Given only to people who may change attendance settings: shows the settings form in the drawer. */
  onSettingsSaved?: () => void;
}) {
  // Slide out first, then unmount.
  const [closing, setClosing] = useState(false);
  const onClose = useCallback(() => {
    setClosing(true);
    window.setTimeout(done, 200);
  }, [done]);
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  const photoSources = [row.user.photoUrl, idPhotos.get(row.user.id), bioPhotos.get(row.user.id)];
  const [detail, setDetail] = useState<LiveDayDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setDetail(null);
    setError(null);
    liveApi
      .getDay(row.user.id, date)
      .then((d) => alive && setDetail(d))
      .catch((err) => alive && setError(err instanceof Error ? err.message : 'Could not load the day'));
    return () => {
      alive = false;
    };
  }, [row.user.id, date]);

  // A small down arrow at the bottom says "there is more below" until the end is reached.
  const panel = useRef<HTMLElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const checkMore = useCallback(() => {
    const el = panel.current;
    if (el) setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 24);
  }, []);
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    checkMore();
    // Content grows as the day's details load, so re-check when it changes size.
    const ro = new ResizeObserver(checkMore);
    ro.observe(el);
    Array.from(el.children).forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [checkMore, detail]);

  // Tapping the photo opens it large; Escape (or a tap) closes the preview first, then the card.
  const [photoOpen, setPhotoOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (photoOpen) setPhotoOpen(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, photoOpen]);

  const dayLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const m = detail?.master;
  const isToday = date === new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  // App sessions and breaks when there are any; otherwise the machine's first in to last out.
  const spans: TimelineSpan[] = detail
    ? detail.sessions.length
      ? [
          ...detail.sessions.map((x) => ({ from: x.inAt, to: x.outAt, kind: (x.kind === 'office' ? 'office' : 'site') as TimelineSpan['kind'] })),
          ...detail.breaks.map((x) => ({ from: x.startAt, to: x.endAt, kind: 'break' as const })),
        ]
      : (m?.firstPunchIn ?? row.firstIn)
        ? [{ from: (m?.firstPunchIn ?? row.firstIn)!, to: m?.lastPunchOut ?? null, kind: 'office' as const }]
        : []
    : [];
  const crm = detail?.crm;
  const prompts = crm?.prompts ?? [];
  const promptCount = (s: string) => prompts.filter((p) => p.status === s).length;
  const place = detail ? punchInPlace(row, detail) : null;
  const reasons: Array<{ key: string; tone: keyof typeof CHIP_TONES; text: string }> = [];
  if (m?.isLate ?? row.isLate) reasons.push({ key: 'late', tone: 'amber', text: `Late · after ${row.cutoffLabel}` });
  if (row.outsideFence) reasons.push({ key: 'fence', tone: 'rose', text: 'Punched away from site' });
  if (row.autoClosed) reasons.push({ key: 'auto', tone: 'amber', text: 'Forgot to check out' });
  if (row.breaksOverCap > 0) reasons.push({ key: 'break', tone: 'amber', text: 'Long break' });

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-0 sm:items-stretch sm:justify-end bg-slate-900/50 ${closing ? 'drawer-fade-out' : 'drawer-fade-in'}`}
      onClick={onClose}
    >
      <aside
        ref={panel}
        onScroll={checkMore}
        className={`${closing ? 'drawer-out' : 'drawer-in'} live-day-panel w-full max-w-lg max-h-[85dvh] rounded-2xl sm:max-h-none sm:h-full sm:rounded-none overflow-y-auto overscroll-contain bg-white dark:bg-[#0f172a] border border-slate-200 sm:border-0 sm:border-l dark:border-slate-800 shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="sticky top-0 z-10 px-4 py-3 sm:px-5 sm:py-4 bg-white/95 dark:bg-[#0f172a]/95 backdrop-blur border-b border-slate-200/80 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          {photoSources.some(Boolean) ? (
            <button
              type="button"
              onClick={() => setPhotoOpen(true)}
              aria-label={`View ${row.user.name}'s photo larger`}
              title="View larger"
              className="group relative shrink-0 rounded-2xl cursor-zoom-in outline-none focus-visible:ring-2 focus-visible:ring-[#072b53]/40"
            >
              <PersonPhoto
                name={row.user.name}
                sources={photoSources}
                className="w-20 h-20 sm:w-40 sm:h-40 rounded-2xl object-cover shrink-0 ring-1 ring-slate-200 shadow-md dark:ring-slate-700 text-2xl sm:text-4xl transition-transform duration-200 group-hover:scale-[1.02]"
                initialsClassName="bg-[#072b53] text-white font-bold"
              />
              <span aria-hidden className="absolute bottom-2 right-2 rounded-full bg-black/55 p-1.5 text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                <Maximize2 className="w-3.5 h-3.5" />
              </span>
            </button>
          ) : (
            <PersonPhoto
              name={row.user.name}
              sources={photoSources}
              className="w-20 h-20 sm:w-40 sm:h-40 rounded-2xl object-cover shrink-0 ring-1 ring-slate-200 shadow-md dark:ring-slate-700 text-2xl sm:text-4xl"
              initialsClassName="bg-[#072b53] text-white font-bold"
            />
          )}
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate">{row.user.name}</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {row.user.employeeId}
              {row.user.department ? ` · ${row.user.department}` : ''} · {dayLabel}
            </p>
            <div className="mt-1.5">
              <SourceBadge row={row} />
            </div>
          </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </header>
        {(detail?.afterExit ?? row.afterExit) && (
          <div role="alert" className="mx-4 sm:mx-5 mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-px" aria-hidden />
            <span>
              <b className="font-bold">{exitWord((detail?.afterExit ?? row.afterExit)!)}</b>, last working day{' '}
              {exitDayLabel((detail?.afterExit ?? row.afterExit)!.lastWorkingDay)}, but still has punches on this day. Check with HR.
            </span>
          </div>
        )}

        <div className="p-4 sm:p-5 space-y-5 text-xs">
          {onSettingsSaved && (
            <section className="rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              {/* Folded to one line; opened only when someone wants to change it. */}
              <button
                type="button"
                onClick={() => setSettingsOpen((o) => !o)}
                aria-expanded={settingsOpen}
                className="w-full flex items-center justify-between gap-3 px-4 py-2.5 bg-slate-50 dark:bg-slate-900/60 text-left cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/60"
              >
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-slate-700 dark:text-slate-200">Attendance settings</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {row.office === 'PUNE' ? 'Pune' : row.office === 'BENGALURU' ? 'Bengaluru' : 'Bengaluru (not set)'} ·{' '}
                    {row.sourceSetting === 'CRM' ? 'CRM app' : row.sourceSetting === 'MACHINE' ? 'Biometric machine' : 'Automatic'}
                  </span>
                </span>
                <span className="shrink-0 inline-flex items-center gap-1 text-[11px] font-semibold text-[#072b53] dark:text-sky-300">
                  {settingsOpen ? 'Close' : 'Change'}
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${settingsOpen ? 'rotate-180' : ''}`} aria-hidden />
                </span>
              </button>
              {settingsOpen && (
                <AttendanceSettingsForm row={row} onSaved={onSettingsSaved} className="p-4 border-t border-slate-200/80 dark:border-slate-800 drawer-fade-in" />
              )}
            </section>
          )}
          {error && <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">{error}</div>}
          {!detail && !error && (
            <div className="space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-10 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
              ))}
            </div>
          )}

          {detail && (
            <>
              {/* The day as HRMS counts it */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <Stat label="Status" value={m?.status ? m.status.replace('_', ' ').toLowerCase() : 'No record'} />
                <Stat label="First in" value={liveTime(m?.firstPunchIn ?? row.firstIn)} hint={m?.isLate ? 'Late' : undefined} />
                <Stat label="Last out" value={liveTime(m?.lastPunchOut ?? null)} />
                <Stat label="Hours" value={hoursLabel(row.workedMinutes)} />
              </div>
              {m?.remarks && <p className="text-[11px] text-slate-500 dark:text-slate-400">{m.remarks}</p>}
              {reasons.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {reasons.map((r) => (
                    <Chip key={r.key} tone={r.tone}>
                      {r.text}
                    </Chip>
                  ))}
                </div>
              )}

              {/* Where they punched in: the app's check-in spot, or the office for the machine */}
              {place && (
                <Section title="Punched in from" icon={<MapPin className="w-3.5 h-3.5" />}>
                  <div className="relative isolate overflow-hidden rounded-lg ring-1 ring-slate-200 dark:ring-slate-700">
                    <OsmMap key={`${row.user.id}-${place.pin.lat}-${place.pin.lng}`} pins={[place.pin]} circles={place.circle ? [place.circle] : []} height={200} />
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {place.assumed
                      ? 'Checked in as “office” in the CRM app, but there is no usable GPS position for it. The map only shows where the office is.'
                      : `${place.label} · ${fromApp(row) ? 'CRM app check-in' : 'biometric machine'}`}
                  </p>
                </Section>
              )}

              {sentWrongPosition(detail) && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>The CRM sent a wrong position for this check-in{place ? `, so the map shows ${place.label} instead` : ', so there is no map'}.</span>
                </div>
              )}

              {detail.source === 'MACHINE' && detail.sessions.length === 0 && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300">
                  <Fingerprint className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Punches come from the office biometric machine
                    {m?.punchInMethod ? ` (in by ${m.punchInMethod.toLowerCase()}${m.punchOutMethod ? `, out by ${m.punchOutMethod.toLowerCase()}` : ''})` : ''}.
                    The machine only gives the first and last punch of the day.
                  </span>
                </div>
              )}

              {detail.crmError && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Locations and flags could not be read from the CRM: {detail.crmError} The times below are from HRMS.</span>
                </div>
              )}

              {/* Sessions: the CRM's view (with locations) when it answered, else HRMS's copy */}
              {(crm?.visits.length || detail.sessions.length) > 0 && (
                <Section title="Sessions" icon={<MapPin className="w-3.5 h-3.5" />}>
                  {crm
                    ? crm.visits.map((v) => {
                        const inLink = mapLink(v.in?.lat, v.in?.lng);
                        const outLink = mapLink(v.out?.lat, v.out?.lng);
                        const photos = [...(v.in?.photos ?? []), ...(v.out?.photos ?? [])];
                        return (
                          <div key={v.id} className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800 space-y-1.5">
                            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                              <p className="font-semibold text-slate-900 dark:text-white truncate max-w-full">
                                {v.siteName ?? (v.siteType === 'office' ? 'Office' : 'Site')}
                              </p>
                              <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {liveTime(v.inAt)} – {v.outAt ? liveTime(v.outAt) : 'now'}
                                {v.minutes != null ? ` · ${hoursLabel(v.minutes)}` : ''}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              <Fence label="In" point={v.in} />
                              {v.out && <Fence label="Out" point={v.out} />}
                              {(isWrongPosition(v, v.in) || isWrongPosition(v, v.out)) && <Chip tone="amber">Wrong position from the CRM</Chip>}
                              {v.status === 'auto_closed' && <Chip tone="amber">Forgot to check out</Chip>}
                            </div>
                            <div className="flex flex-wrap gap-3 text-[11px]">
                              {inLink && <MapA href={inLink}>Check-in on map</MapA>}
                              {outLink && <MapA href={outLink}>Check-out on map</MapA>}
                            </div>
                            {photos.length > 0 && (
                              <div className="flex gap-1.5 overflow-x-auto pt-1">
                                {photos.map((src) => (
                                  <a key={src} href={src} target="_blank" rel="noreferrer" className="shrink-0">
                                    <LazyImage src={src} alt="Check-in photo" className="w-14 h-14 rounded-md border border-slate-200 dark:border-slate-700" />
                                  </a>
                                ))}
                              </div>
                            )}
                            {v.photosDeleted && <p className="text-[11px] text-slate-400">The CRM has deleted these photos (it keeps them for a limited time).</p>}
                          </div>
                        );
                      })
                    : detail.sessions.map((s) => (
                        <div key={s.id} className="p-3 rounded-lg border border-slate-200/80 dark:border-slate-800">
                          <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2">
                            <p className="font-semibold text-slate-900 dark:text-white truncate max-w-full">
                              {s.siteName ?? (s.kind === 'office' ? 'Office' : 'Site')}
                            </p>
                            <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {liveTime(s.inAt)} – {s.outAt ? liveTime(s.outAt) : 'now'}
                              {!s.autoClosed && s.outAt ? ` · ${hoursLabel(minutesBetween(s.inAt, s.outAt) ?? 0)}` : ''}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {s.withinFenceIn === false && <Chip tone="rose">Checked in outside the site</Chip>}
                            {s.withinFenceOut === false && <Chip tone="rose">Checked out outside the site</Chip>}
                            {s.autoClosed && <Chip tone="amber">Forgot to check out (not counted)</Chip>}
                            {s.flagged && <Chip tone="rose">Flagged</Chip>}
                          </div>
                        </div>
                      ))}
                </Section>
              )}

              {(crm?.breaks.length || detail.breaks.length) > 0 && (
                <Section title="Breaks" icon={<Coffee className="w-3.5 h-3.5" />}>
                  {(crm?.breaks ?? detail.breaks).map((b) => (
                    <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                      <span className="font-semibold text-slate-700 dark:text-slate-200 capitalize">{b.type}</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        {liveTime(b.startAt)} – {b.endAt ? liveTime(b.endAt) : 'now'}
                        {b.endAt ? ` · ${hoursLabel(minutesBetween(b.startAt, b.endAt) ?? 0)}` : ''}
                        {b.capMinutes ? ` (limit ${b.capMinutes}m)` : ''}
                      </span>
                      {b.overCap && <Chip tone="amber">Over limit</Chip>}
                    </div>
                  ))}
                </Section>
              )}

              {prompts.length > 0 && (
                <Section title="Location checks" icon={<MapPin className="w-3.5 h-3.5" />}>
                  <p className="text-slate-600 dark:text-slate-300">
                    {prompts.length} sent: {promptCount('confirmed')} confirmed, {promptCount('missed') + promptCount('expired')} missed,{' '}
                    {promptCount('off_site')} not at the site.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {prompts.map((p) => (
                      <Chip key={p.id} tone={p.status === 'confirmed' ? 'green' : p.status === 'pending' ? 'slate' : 'rose'}>
                        {liveTime(p.sentAt ?? null)} {PROMPT_LABEL[p.status] ?? p.status}
                      </Chip>
                    ))}
                  </div>
                </Section>
              )}

              {(crm?.flags.length || detail.flags.total) > 0 && (
                <Section title="Flags" icon={<Flag className="w-3.5 h-3.5" />}>
                  {crm
                    ? crm.flags.map((f) => (
                        <div key={f.id} className="flex items-center justify-between gap-2 py-1.5 border-b border-slate-100 dark:border-slate-800 last:border-0">
                          <span className="text-slate-700 dark:text-slate-200">{f.label ?? f.kind}</span>
                          {f.reviewedAt ? (
                            <Chip tone={f.resolution === 'accepted' ? 'green' : 'slate'}>
                              {f.resolution === 'accepted' ? 'Accepted' : 'Rejected'}
                            </Chip>
                          ) : (
                            <Chip tone="rose">Open</Chip>
                          )}
                        </div>
                      ))
                    : (
                      <p className="text-slate-600 dark:text-slate-300">
                        {detail.flags.total} flag{detail.flags.total === 1 ? '' : 's'}, {detail.flags.open} still open. Review them in the CRM.
                      </p>
                    )}
                </Section>
              )}

              <DayTimeline spans={spans} cutoffLabel={row.cutoffLabel} isToday={isToday} />
            </>
          )}

          <RecentDays userId={row.user.id} date={date} />
        </div>
        {moreBelow && (
          <div className="pointer-events-none sticky bottom-3 z-20 -mt-10 flex justify-center">
            <button
              type="button"
              onClick={() => panel.current?.scrollBy({ top: panel.current.clientHeight * 0.6, behavior: 'smooth' })}
              aria-label="Scroll down for more"
              title="More below"
              className="scroll-hint pointer-events-auto inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#072b53] text-white shadow-lg ring-2 ring-white dark:ring-[#0f172a] cursor-pointer"
            >
              <ChevronDown className="w-4 h-4" aria-hidden />
            </button>
          </div>
        )}
      </aside>
      {photoOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${row.user.name}'s photo`}
          className="photo-lightbox fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-slate-950/80 p-4 backdrop-blur-sm cursor-zoom-out"
          onClick={(e) => {
            e.stopPropagation();
            setPhotoOpen(false);
          }}
        >
          <PersonPhoto
            name={row.user.name}
            sources={photoSources}
            className="photo-lightbox-img w-[min(88vw,30rem)] aspect-square rounded-3xl object-cover shadow-2xl ring-1 ring-white/20 text-7xl"
            initialsClassName="bg-[#072b53] text-white font-bold"
          />
          <div className="text-center text-white">
            <div className="text-sm font-bold">{row.user.name}</div>
            <div className="text-[11px] text-white/70">{row.user.employeeId} · tap anywhere to close</div>
          </div>
          <button
            type="button"
            onClick={() => setPhotoOpen(false)}
            aria-label="Close photo"
            className="absolute top-4 right-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="p-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800">
      <p className="text-[10px] font-semibold uppercase text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-0.5 font-bold text-slate-900 dark:text-white capitalize">
        {value}
        {hint && <span className="ml-1 text-[10px] font-bold text-amber-600 dark:text-amber-400 normal-case">{hint}</span>}
      </p>
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase text-slate-500 dark:text-slate-400">
        {icon}
        {title}
      </h3>
      {children}
    </section>
  );
}

const CHIP_TONES = {
  rose: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900',
  amber: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  slate: 'bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-700',
};

function Chip({ tone, children }: { tone: keyof typeof CHIP_TONES; children: ReactNode }) {
  return <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold whitespace-nowrap ${CHIP_TONES[tone]}`}>{children}</span>;
}

function Fence({ label, point }: { label: string; point?: { distanceM?: number | null; withinFence?: boolean | null; mock?: boolean | null } | null }) {
  if (!point) return null;
  const dist = point.distanceM != null ? `${Math.round(point.distanceM)} m from the site` : 'distance unknown';
  return (
    <>
      <Chip tone={point.withinFence === false ? 'rose' : point.withinFence ? 'green' : 'slate'}>
        {label}: {point.withinFence === false ? 'outside the site' : point.withinFence ? 'at the site' : 'no fence'} · {dist}
      </Chip>
      {point.mock && <Chip tone="rose">Fake GPS app</Chip>}
    </>
  );
}

function MapA({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-[#072b53] dark:text-sky-300 hover:underline">
      {children}
      <ExternalLink className="w-3 h-3" />
    </a>
  );
}
