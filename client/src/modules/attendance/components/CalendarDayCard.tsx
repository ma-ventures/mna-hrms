import { useEffect, useState, type ReactNode } from 'react';
import { ZoomablePhoto } from '../../../components/ui/ZoomablePhoto';
import { liveApi, type LiveDayDetail } from '../live.api';
import type { AttendanceMasterRecord, AttendanceUserSummary } from '../types';
import { useBiometricPhotos, useIdCardPhotos } from './BiometricAvatar';
import { DayTimeline, type TimelineSpan } from './DayHistory';
import { ExitAlert } from './ExitAlert';
import { MyPunchMap } from './MyPunchMap';
import { PunchMethodBadge } from './PunchMethodBadge';
import { NotReconciledNote, WorkedHours } from './WorkedHours';
import { DepartmentTag } from './attendanceUi';

const istDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
const clock = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : '—';

/**
 * One person's chosen day on the Attendance calendar: photo, status, first in / last out with
 * how they punched, hours, and the day as a timeline (the same parts as the Live attendance card).
 */
export function CalendarDayCard({
  user,
  date,
  record,
  status,
  cutoffLabel,
  withAppSessions,
  showMap,
}: {
  user: AttendanceUserSummary;
  date: string;
  record?: AttendanceMasterRecord;
  /** The status chip, styled like the records table. */
  status?: ReactNode;
  cutoffLabel?: string;
  /** Also read the CRM app's sessions and breaks for the timeline (people who may see Live attendance). */
  withAppSessions?: boolean;
  /** Show where they punched in; only for the signed-in person's own day. */
  showMap?: boolean;
}) {
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  const [detail, setDetail] = useState<LiveDayDetail | null>(null);

  useEffect(() => {
    if (!withAppSessions) return;
    let alive = true;
    setDetail(null);
    liveApi
      .getDay(user.id, date)
      .then((d) => alive && setDetail(d))
      .catch(() => alive && setDetail(null));
    return () => {
      alive = false;
    };
  }, [user.id, date, withAppSessions]);

  const isToday = date === istDay();
  const dayLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const department = user.employee?.department?.name ?? user.team?.name ?? null;
  // App sessions and breaks when the CRM sent any (and HR did not correct the day); otherwise first in to last out.
  const appDay = !!detail?.sessions.length && record?.source !== 'HR';
  const spans: TimelineSpan[] = appDay
    ? [
        ...detail!.sessions.map((x) => ({ from: x.inAt, to: x.outAt, kind: (x.kind === 'office' ? 'office' : 'site') as TimelineSpan['kind'] })),
        ...detail!.breaks.map((x) => ({ from: x.startAt, to: x.endAt, kind: 'break' as const })),
      ]
    : record?.firstPunchIn
      ? [{ from: record.firstPunchIn, to: record.lastPunchOut ?? null, kind: 'office' as const }]
      : [];

  return (
    <section
      key={`${user.id}-${date}`}
      aria-label={`${user.name}, ${dayLabel}`}
      className="animate-card-enter rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0f172a] p-4 xl:p-3"
    >
      {/* Phones, and beside the calendar (xl): a small photo by the name, and the times across the whole card below */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] sm:grid-rows-[auto_1fr] items-start gap-x-3 sm:gap-x-4">
        {/* Hover to enlarge, click to open full size. */}
        <ZoomablePhoto
          name={user.name}
          caption={user.employeeId}
          sources={[idPhotos.get(user.id), bioPhotos.get(user.id), user.biometricPhotoUrl]}
          className="w-14 h-14 sm:max-xl:w-24 sm:max-xl:h-24 sm:max-xl:row-span-2 rounded-2xl object-cover shrink-0 ring-1 ring-slate-200 shadow-sm dark:ring-slate-700 text-lg sm:max-xl:text-2xl"
          initialsClassName="bg-[#072b53] text-white font-bold"
        />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">{user.name}</h3>
            {status}
            {record?.isLate && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
                Late
              </span>
            )}
            {record?.afterExit && (record.firstPunchIn || record.lastPunchOut) && <ExitAlert exit={record.afterExit} />}
            <NotReconciledNote record={record} />
          </div>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-mono">{user.employeeId}</span>
            {department && <DepartmentTag name={department} />}
            <span>· {dayLabel}</span>
          </p>
        </div>
        <dl className="max-sm:col-span-2 xl:col-span-2 mt-3 grid grid-cols-3 gap-2 sm:max-xl:max-w-md">
          <Stat label="First in">
            {clock(record?.firstPunchIn)}
            {record?.firstPunchIn && (
              <PunchMethodBadge method={record.punchInMethod} source={appDay ? 'CRM' : record.source} className="ml-1 opacity-70" />
            )}
          </Stat>
          <Stat label="Last out">
            {clock(record?.lastPunchOut)}
            {record?.lastPunchOut && (
              <PunchMethodBadge method={record.punchOutMethod} source={appDay ? 'CRM' : record.source} className="ml-1 opacity-70" />
            )}
          </Stat>
          <Stat label="Hours"><WorkedHours record={record} /></Stat>
        </dl>
      </div>
      <div className="mt-4 xl:mt-3">
        {spans.length ? (
          <DayTimeline spans={spans} cutoffLabel={cutoffLabel} isToday={isToday} />
        ) : (
          <p className="rounded-lg border border-dashed border-slate-200 dark:border-slate-700 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
            No punches on this day.
          </p>
        )}
      </div>
      {showMap && record?.firstPunchIn && (
        <div className="mt-3 flex flex-col empty:hidden">
          <MyPunchMap record={record} date={date} className="min-h-[170px]" />
        </div>
      )}
    </section>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 px-2 sm:px-2.5 py-1.5">
      <dt className="text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</dt>
      <dd className="mt-0.5 flex items-center whitespace-nowrap max-[359px]:[&>*]:hidden text-xs font-semibold text-slate-900 dark:text-white tabular-nums">{children}</dd>
    </div>
  );
}
