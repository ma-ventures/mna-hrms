import { DepartmentTag } from "./attendanceUi";
import { ExitAlert } from "./ExitAlert";
import { isListedStaff } from "../staffFilter";
import { createContext, useContext, useMemo, useRef, useState } from "react";
import { CountUp } from "../../../components/ui/CountUp";
import { useSwipeDays } from "../../../hooks/useSwipeDays";
import {
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Home,
  Info,
  Palmtree,
  Pencil,
  CalendarDays,
  Search,
  UserCheck,
  UserX,
} from "lucide-react";
import type {
  AttendanceMasterRecord,
  AttendanceStatus,
  DayMissing,
  MissingPerson,
} from "../types";
import { PunchMethodBadge, PunchSourceTag } from "./PunchMethodBadge";
import {
  BiometricAvatar,
  biometricPhotoFor,
  punchTone,
  useBiometricPhotos,
  useIdCardPhotos,
} from "./BiometricAvatar";

const TZ = "Asia/Kolkata";
const PRESENT_STATUSES: AttendanceStatus[] = ["PRESENT", "HALF_DAY", "WFH"];

/** Today in IST as yyyy-MM-dd. */
export function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

function shiftDay(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function time(iso?: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

/** Present = punched in, or a present-type status (incl. WFH / half day). */
export function isPresent(r: AttendanceMasterRecord): boolean {
  return !!r.firstPunchIn || PRESENT_STATUSES.includes(r.status);
}

/**
 * Weekly off, same rule as the server and the heatmap: Monday for Sales
 * (department or team name contains "sales"), Sunday for everyone else.
 */
function isWeekOff(r: AttendanceMasterRecord, ymd: string): boolean {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  const isSales =
    `${r.user?.employee?.department?.name ?? ""} ${r.user?.team?.name ?? ""}`
      .toLowerCase()
      .includes("sales");
  return dow === (isSales ? 1 : 0);
}

/** A live "missing" person as a day record, so the same rows (and HR's edit) work for them. */
function missingAsRecord(
  p: MissingPerson,
  date: string,
): AttendanceMasterRecord {
  return {
    id: `missing-${p.user.id}`,
    userId: p.user.id,
    user: p.user,
    attendanceDate: `${date}T00:00:00.000Z`,
    officeHours: 0,
    siteVisitHours: 0,
    totalWorkHours: 0,
    status:
      p.state === "ON_LEAVE"
        ? "ON_LEAVE"
        : p.state === "WFH"
          ? "WFH"
          : "ABSENT",
    isLate: false,
    remarks: p.leaveType,
  };
}

const LEAVE_LABEL: Record<string, string> = {
  CASUAL: "Casual leave",
  SICK: "Sick leave",
  EARNED: "Earned leave",
  LOP: "LOP",
  HALF_DAY: "Half day",
  WFH: "WFH",
};

const ABSENT_BADGE: Partial<Record<AttendanceStatus, string>> = {
  ABSENT: "bg-rose-50 text-rose-700 border-rose-200",
  LOP: "bg-rose-50 text-rose-700 border-rose-200",
  ON_LEAVE: "bg-indigo-50 text-indigo-700 border-indigo-200",
};

/**
 * One day of attendance, split into Present and Absent side by side, so HR
 * sees both at a glance instead of a single list sorted by employee id.
 */
/** Splits a day into present / WFH / on leave / absent / week off / not in yet. */
function groupDay(
  records: AttendanceMasterRecord[],
  missing: DayMissing | null | undefined,
  date: string,
  query: string,
) {
    const q = query.trim().toLowerCase();
    const match = (u?: { name?: string | null; employeeId?: string | null }) =>
      !q ||
      u?.name?.toLowerCase().includes(q) ||
      u?.employeeId?.toLowerCase().includes(q);
    const byName = (a: AttendanceMasterRecord, b: AttendanceMasterRecord) =>
      a.user.name.localeCompare(b.user.name);
    const rows = records.filter(
      (r) => isListedStaff(r.user?.employeeId) && match(r.user),
    );
    const live = (missing?.date === date ? missing.people : []).filter(
      (p) => isListedStaff(p.user?.employeeId) && match(p.user),
    );
    const liveAs = (state: MissingPerson["state"]) =>
      live
        .filter((p) => p.state === state)
        .map((p) => missingAsRecord(p, date));

    const present = rows
      .filter((r) => isPresent(r) && r.status !== "WFH")
      .sort(
        (a, b) =>
          (a.firstPunchIn ?? "").localeCompare(b.firstPunchIn ?? "") ||
          byName(a, b),
      );
    const wfh = [
      ...rows.filter((r) => r.status === "WFH"),
      ...liveAs("WFH"),
    ].sort(byName);
    const onLeave = [
      ...rows.filter((r) => r.status === "ON_LEAVE" || r.status === "LOP"),
      ...liveAs("ON_LEAVE"),
    ].sort(byName);
    // No punch on their weekly off is not an absence.
    const recordedAbsent = rows.filter(
      (r) => !isPresent(r) && r.status === "ABSENT",
    );
    const offDay = (r: AttendanceMasterRecord) => isWeekOff(r, date);
    const absent = [
      ...recordedAbsent.filter((r) => !offDay(r)),
      ...liveAs("ABSENT"),
    ].sort(byName);
    const weekOff = [
      ...recordedAbsent.filter(offDay),
      ...liveAs("WEEK_OFF"),
    ].sort(byName);
    const notInYet = liveAs("NOT_IN_YET").sort(byName);
    const cutoffs = [
      ...new Set(
        live.filter((p) => p.state === "NOT_IN_YET").map((p) => p.cutoffLabel),
      ),
    ];
    return { present, wfh, onLeave, absent, weekOff, notInYet, cutoffs };
}

/** Opens a person's calendar for the day shown (set by the page; rows read it). */
const OpenPersonContext = createContext<((userId: string) => void) | null>(null);

export function DailyPresenceBoard({
  date,
  onDateChange,
  records,
  missing,
  loading,
  canEdit,
  onEdit,
  onOpenPerson,
  onMarkFullDay,
  policyLine,
}: {
  date: string;
  onDateChange: (date: string) => void;
  records: AttendanceMasterRecord[];
  /** People with no record yet, worked out live by the server (on leave, WFH, week off, not in yet, absent). */
  missing?: DayMissing | null;
  loading: boolean;
  /** Whether HR may edit this row (e.g. not their own). Edit buttons show only when onEdit is set. */
  canEdit?: (r: AttendanceMasterRecord) => boolean;
  onEdit?: (r: AttendanceMasterRecord) => void;
  /** Clicking a person opens their calendar on this day. */
  onOpenPerson?: (userId: string, date: string) => void;
  /** HR: count this day as a full day for everyone who came in (e.g. the office closed early). */
  onMarkFullDay?: () => void;
  /** When a first punch counts as late; shown under the lists. */
  policyLine?: string;
}) {
  const openPerson = useMemo(
    () => (onOpenPerson ? (userId: string) => onOpenPerson(userId, date) : null),
    [onOpenPerson, date],
  );
  const editFor = (r: AttendanceMasterRecord) =>
    onEdit && (!canEdit || canEdit(r)) ? () => onEdit(r) : undefined;
  const [query, setQuery] = useState("");
  const today = istToday();
  // Phones: swipe sideways to step through the days.
  const swipeRef = useRef<HTMLDivElement>(null);
  useSwipeDays(swipeRef, () => onDateChange(shiftDay(date, -1)), () => onDateChange(shiftDay(date, 1)), date < today);

  const groups = useMemo(() => groupDay(records, missing, date, query), [records, missing, query, date]);
  // The count cards ignore the search box, so they always show the whole day.
  const totals = useMemo(() => groupDay(records, missing, date, ""), [records, missing, date]);
  const { present, wfh, onLeave, absent, weekOff, notInYet, cutoffs } = groups;
  const holiday = missing?.date === date ? missing.holiday : null;

  // Today only: someone who has already punched out short of a full day. Their real status
  // (full day / half day / absent) is set by the overnight job, so this is just a preview.
  const rules = missing?.rules ?? { fullDayHours: 8.5, halfDayHours: 4 };
  const isToday = date === today;
  const leftEarly = (r: AttendanceMasterRecord): "half" | "short" | null =>
    isToday &&
    r.status === "PRESENT" &&
    r.lastPunchOut &&
    r.totalWorkHours < rules.fullDayHours
      ? r.totalWorkHours >= rules.halfDayHours
        ? "half"
        : "short"
      : null;
  const leftEarlyCount = present.filter((r) => leftEarly(r)).length;

  const lateCount = present.filter((r) => r.isLate).length;
  const noAbsentees = !!missing && absent.length === 0 && notInYet.length === 0;
  const firstLoad =
    loading &&
    (records.length === 0 || records[0]!.attendanceDate.slice(0, 10) !== date);
  const sideEmpty =
    !firstLoad &&
    absent.length +
      notInYet.length +
      onLeave.length +
      wfh.length +
      weekOff.length ===
      0;

  return (
    <OpenPersonContext.Provider value={openPerson}>
    {/* From md up the board fills the screen and only the lists scroll; on phones the page scrolls. */}
    <div ref={swipeRef} className="p-2.5 sm:p-4 md:pb-3 flex flex-col gap-2.5 sm:gap-3 md:flex-1 md:min-h-0">
      {/* Date, counts and search share one row, so the lists start near the top. Too narrow: they wrap. */}
      <div data-tour="day-toolbar" className="shrink-0 flex flex-col gap-2 max-sm:[&_.h-9]:h-8 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex items-center gap-2">
          <div className="flex flex-1 sm:flex-none h-9 items-center rounded-lg border border-slate-200 dark:border-slate-700 overflow-hidden">
            <button
              type="button"
              onClick={() => onDateChange(shiftDay(date, -1))}
              className="h-full px-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Previous day"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <input
              type="date"
              value={date}
              max={today}
              onChange={(e) => e.target.value && onDateChange(e.target.value)}
              className="h-full flex-1 sm:flex-none min-w-0 px-1.5 text-[13px] sm:text-xs font-semibold text-center tabular-nums bg-transparent border-x border-slate-200 dark:border-slate-700 outline-none"
            />
            <button
              type="button"
              onClick={() => onDateChange(shiftDay(date, 1))}
              disabled={date >= today}
              className="h-full px-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Next day"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          {date === today && (
            <span
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
              title="Today's attendance is live and not final yet. Full day, half day and absent are settled overnight."
            >
              <Clock3 className="w-3 h-3" aria-hidden />
              {/* Shorter on phones so the date beside it isn't cut off. */}
              <span className="sm:hidden">Not reconciled</span>
              <span className="max-sm:hidden">Yet to be reconciled</span>
            </span>
          )}
          {date !== today && (
            <button
              type="button"
              onClick={() => onDateChange(today)}
              className="text-xs font-semibold text-[#072b53] dark:text-amber-400 hover:underline cursor-pointer"
            >
              Today
            </button>
          )}
        </div>
        <DayStatCards
          isToday={isToday}
          loading={firstLoad}
          present={totals.present.length}
          late={totals.present.filter((r) => r.isLate).length}
          absent={totals.absent.length}
          notInYet={totals.notInYet.length}
          onLeave={totals.onLeave.length}
          wfh={totals.wfh.length}
        />
        <div className="relative sm:ml-auto sm:flex-1 sm:basis-28 sm:max-w-48">
          <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label={openPerson ? 'Search employee; tap a person to open their calendar' : 'Search name or ID'}
            aria-describedby={openPerson && query ? 'day-search-hint' : undefined}
            placeholder={openPerson ? 'Search employee' : 'Search name or ID'}
            enterKeyHint="search"
            className="h-9 max-sm:h-8 pl-8 pr-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent outline-none w-full text-ellipsis"
          />
          </div>
          {/* One search for both: it filters the lists, and tapping a person opens their calendar. */}
          {openPerson && query.trim() && (
            <p id="day-search-hint" className="mt-1 flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <CalendarDays className="w-3 h-3 shrink-0" aria-hidden />
              Tap a person to open their calendar
            </p>
          )}
        </div>
      </div>

      {holiday && (
        <div className="flex items-center gap-2 rounded-lg border border-violet-200 dark:border-violet-900/60 bg-violet-50 dark:bg-violet-950/30 px-3 py-2 text-xs font-semibold text-violet-800 dark:text-violet-200">
          <CalendarOff className="w-4 h-4" /> Company holiday: {holiday}. Nobody
          is expected in.
        </div>
      )}

      {/* With nobody missing, Present takes the full width (no half-empty side column). */}
      {/* Side by side, both columns are as tall as the screen allows and end on the same line. */}
      <div
        className={`grid grid-cols-1 gap-4 md:flex-1 md:min-h-0 md:grid-rows-[minmax(0,1fr)] ${sideEmpty || (present.length === 0 && !firstLoad) ? "" : "md:grid-cols-2"}`}
      >
        <div className={`min-w-0 md:min-h-0 ${present.length === 0 && !sideEmpty && !firstLoad ? 'hidden' : ''}`}>
          <div className="md:h-full">
            <Panel
              fill
              title="Present"
              count={present.length}
              extra={
                lateCount || leftEarlyCount || (noAbsentees && !firstLoad) || onMarkFullDay ? (
                  <span className="inline-flex items-center gap-2">
                    {lateCount > 0 && (
                      <span className="text-amber-700 dark:text-amber-300">
                        {lateCount} late
                      </span>
                    )}
                    {leftEarlyCount > 0 && (
                      <span className="text-sky-700 dark:text-sky-300">
                        {leftEarlyCount} left early
                      </span>
                    )}
                    {noAbsentees && !firstLoad && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/70 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                        <UserX className="w-3 h-3" /> Nobody absent
                      </span>
                    )}
                    {onMarkFullDay && present.length > 0 && !firstLoad && (
                      <button
                        type="button"
                        data-tour="day-full-all"
                        onClick={onMarkFullDay}
                        title="Mark this day as a full day for everyone who came in, for example when the office closed early"
                        className="rounded-md border border-emerald-300 bg-white px-2 py-0.5 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200 dark:hover:bg-emerald-900/60 whitespace-nowrap cursor-pointer"
                      >
                        Full day for all
                      </button>
                    )}
                  </span>
                ) : undefined
              }
              icon={<UserCheck className="w-4 h-4" />}
              tone="emerald"
              loading={firstLoad}
              empty="Nobody has punched in for this day yet."
            >
              {present.map((r) => (
                <Row key={r.id} r={r} onEdit={editFor(r)}>
                  <div className="flex flex-col items-end gap-1">
                    {/* Phones: In above Out, so the name keeps its room. */}
                    <div className="flex flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-1.5">
                      <TimeChip
                        label="In"
                        value={r.firstPunchIn}
                        method={r.punchInMethod}
                        source={r.source}
                        tone={r.isLate ? "late" : "in"}
                      />
                      <TimeChip
                        label="Out"
                        value={r.lastPunchOut}
                        method={r.punchOutMethod}
                        source={r.source}
                        tone="out"
                      />
                    </div>
                    {(r.totalWorkHours > 0 ||
                      r.status !== "PRESENT" ||
                      r.isLate ||
                      leftEarly(r)) && (
                      // Same two columns as the chips above: Late / status under In, hours under Out,
                      // so they line up from row to row. Phones (chips stacked): one right-aligned line.
                      <div className="flex items-center justify-end gap-1.5 text-[10px] sm:grid sm:grid-cols-[104px_104px] sm:gap-1.5">
                        <span className="inline-flex items-center gap-1.5 sm:justify-end sm:pr-1.5">
                          {r.isLate && (
                            <span className="font-bold text-amber-700 dark:text-amber-400">
                              Late
                            </span>
                          )}
                          {r.status !== "PRESENT" && (
                            <span className="font-bold text-sky-700 dark:text-sky-300">
                              {r.status.replace("_", " ")}
                            </span>
                          )}
                          {leftEarly(r) && (
                            <span
                              className="font-bold text-sky-700 dark:text-sky-300"
                              title={`Punched out before ${rules.fullDayHours}h. Final status is set overnight.`}
                            >
                              {leftEarly(r) === "half"
                                ? "Half day?"
                                : `Under ${rules.halfDayHours}h`}
                            </span>
                          )}
                        </span>
                        <span className="text-slate-400 tabular-nums sm:text-right sm:pr-1.5">
                          {r.totalWorkHours > 0
                            ? formatHours(r.totalWorkHours)
                            : ""}
                        </span>
                      </div>
                    )}
                  </div>
                </Row>
              ))}
            </Panel>
          </div>
        </div>

        {firstLoad && (
          <div className="min-w-0 flex flex-col gap-4 md:min-h-0 md:overflow-y-auto">
            <Panel
              title="Absent"
              count={0}
              icon={<UserX className="w-4 h-4" />}
              tone="rose"
              loading
              empty=""
            >
              {null}
            </Panel>
          </div>
        )}

        {!sideEmpty && !firstLoad && (
          <div className="min-w-0 flex flex-col gap-4 md:min-h-0 md:overflow-y-auto">
            {notInYet.length > 0 && (
              <Panel
                title="Not in yet"
                count={notInYet.length}
                extra={
                  cutoffs.length ? (
                    <span className="text-slate-500 dark:text-slate-400">
                      Late after {cutoffs.join(" / ")}
                    </span>
                  ) : undefined
                }
                icon={<Clock3 className="w-4 h-4" />}
                tone="slate"
                loading={firstLoad}
                empty=""
              >
                {notInYet.map((r) => (
                  <Row key={r.id} r={r} onEdit={editFor(r)}>
                    <StateBadge className="bg-slate-50 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                      Not in yet
                    </StateBadge>
                  </Row>
                ))}
              </Panel>
            )}

            {absent.length > 0 && (
              <Panel
                title="Absent"
                count={absent.length}
                icon={<UserX className="w-4 h-4" />}
                tone="rose"
                loading={firstLoad}
                empty=""
              >
                {absent.map((r) => (
                  <Row key={r.id} r={r} onEdit={editFor(r)}>
                    <StateBadge className={ABSENT_BADGE.ABSENT!}>
                      Absent
                    </StateBadge>
                  </Row>
                ))}
              </Panel>
            )}

            {onLeave.length > 0 && (
              <Panel
                title="On leave"
                count={onLeave.length}
                icon={<Palmtree className="w-4 h-4" />}
                tone="indigo"
                loading={firstLoad}
                empty=""
              >
                {onLeave.map((r) => (
                  <Row key={r.id} r={r} onEdit={editFor(r)}>
                    <StateBadge
                      className={
                        ABSENT_BADGE[r.status] ?? ABSENT_BADGE.ON_LEAVE!
                      }
                    >
                      {r.status === "LOP"
                        ? "LOP"
                        : (r.remarks && LEAVE_LABEL[r.remarks]) || "On leave"}
                    </StateBadge>
                  </Row>
                ))}
              </Panel>
            )}

            {wfh.length > 0 && (
              <Panel
                title="Working from home"
                count={wfh.length}
                icon={<Home className="w-4 h-4" />}
                tone="sky"
                loading={firstLoad}
                empty=""
              >
                {wfh.map((r) => (
                  <Row key={r.id} r={r} onEdit={editFor(r)}>
                    <StateBadge className="bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30">
                      WFH
                    </StateBadge>
                  </Row>
                ))}
              </Panel>
            )}

            {weekOff.length > 0 && (
              <details className="group shrink-0 rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                <summary className="px-4 py-2.5 text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-900/60 cursor-pointer select-none">
                  Week off ({weekOff.length}), not counted as absent
                </summary>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[320px] md:max-h-[200px] overflow-y-auto">
                  {weekOff.map((r) => (
                    <Row key={r.id} r={r}>
                      <StateBadge className="bg-slate-50 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
                        Week off
                      </StateBadge>
                    </Row>
                  ))}
                </div>
              </details>
            )}
          </div>
        )}
      </div>

      {/* Explanations go under the lists, so the people come first. One line when it fits. */}
      <div className="shrink-0 flex flex-wrap gap-x-5 gap-y-1 empty:hidden">
      {leftEarlyCount > 0 && (
        <p data-tour="day-early" className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <Info className="w-3.5 h-3.5 shrink-0 mt-px text-sky-600 dark:text-sky-400" />
          <span>
            Early punch-outs show as{" "}
            <b className="font-semibold text-slate-700 dark:text-slate-200">
              Half day?
            </b>{" "}
            or{" "}
            <b className="font-semibold text-slate-700 dark:text-slate-200">
              Under {rules.halfDayHours}h
            </b>{" "}
            for now. Their final status (full day, half day or absent) is set
            overnight and shows here tomorrow.
          </span>
        </p>
      )}
      {policyLine && (
        <p data-tour="att-policy" className="flex items-start gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          <Clock3 className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden />
          <span>{policyLine}</span>
        </p>
      )}
      </div>
    </div>
    </OpenPersonContext.Provider>
  );
}

function Panel({
  title,
  count,
  extra,
  icon,
  tone,
  loading,
  empty,
  hasContent,
  fill,
  children,
}: {
  title: string;
  count: number;
  extra?: React.ReactNode;
  icon: React.ReactNode;
  tone: "emerald" | "rose" | "slate" | "indigo" | "sky";
  loading: boolean;
  empty: string;
  /** Show children even when count is 0 (e.g. only week-off rows). */
  hasContent?: boolean;
  /** From md up, take the parent's full height (otherwise as tall as its rows, shrinking to fit). */
  fill?: boolean;
  children: React.ReactNode;
}) {
  const head = {
    emerald:
      "bg-emerald-50/80 text-emerald-800 border-emerald-200/70 dark:bg-emerald-950/30 dark:text-emerald-200 dark:border-emerald-900/50",
    rose: "bg-rose-50/80 text-rose-800 border-rose-200/70 dark:bg-rose-950/30 dark:text-rose-200 dark:border-rose-900/50",
    slate:
      "bg-slate-50 text-slate-700 border-slate-200/70 dark:bg-slate-900/60 dark:text-slate-200 dark:border-slate-800",
    indigo:
      "bg-indigo-50/80 text-indigo-800 border-indigo-200/70 dark:bg-indigo-950/30 dark:text-indigo-200 dark:border-indigo-900/50",
    sky: "bg-sky-50/80 text-sky-800 border-sky-200/70 dark:bg-sky-950/30 dark:text-sky-200 dark:border-sky-900/50",
  }[tone];
  return (
    // When the column is short of room, long lists shrink first: each keeps its header and up to two rows.
    <div data-tour={`day-${title}`}
      style={{ "--panel-min": `${40 + Math.min(count, 2) * 57}px` } as React.CSSProperties}
      className={`animate-card-enter rounded-lg border border-slate-200/80 dark:border-slate-800 overflow-hidden flex flex-col ${fill ? "md:h-full" : "max-md:shrink-0 md:min-h-(--panel-min)"}`}
    >
      <div
        className={`shrink-0 px-4 py-2.5 border-b flex items-center justify-between text-xs font-bold ${head}`}
      >
        <span className="inline-flex items-center gap-1.5">
          {icon} {title} ({count})
        </span>
        {extra && <span className="text-[11px] font-semibold">{extra}</span>}
      </div>
      <div
        className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-[480px] overflow-y-auto md:max-h-none md:flex-auto md:min-h-0"
      >
        {loading ? (
          <PanelSkeleton />
        ) : count === 0 && !hasContent ? (
          <p className="py-8 text-center text-xs text-slate-500">{empty}</p>
        ) : (
          <div className="presence-rows divide-y divide-slate-100 dark:divide-slate-800/70">
            {children}
          </div>
        )}
      </div>
    </div>
  );
}

/** Placeholder rows in the same shape as a person row while the day loads. */
function PanelSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading"
      className="divide-y divide-slate-100 dark:divide-slate-800/70"
    >
      {Array.from({ length: 6 }, (_, i) => (
        <div
          key={i}
          className="px-3 sm:px-4 py-2.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-full skeleton-shimmer shrink-0" />
            <div className="space-y-1.5">
              <div
                className="h-3 rounded skeleton-shimmer"
                style={{ width: `${110 + ((i * 37) % 60)}px` }}
              />
              <div className="h-2.5 w-20 rounded skeleton-shimmer" />
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <div className="h-6 w-[104px] rounded-md skeleton-shimmer hidden sm:block" />
            <div className="h-6 w-[104px] rounded-md skeleton-shimmer" />
          </div>
        </div>
      ))}
    </div>
  );
}

function StateBadge({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${className}`}
    >
      {children}
    </span>
  );
}

/** 2.65 → "2h 39m". */
function formatHours(h: number): string {
  const mins = Math.round(h * 60);
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  return hh ? `${hh}h${mm ? ` ${mm}m` : ""}` : `${mm}m`;
}

/** A punch time as a small chip: "In 07:40 am" (amber when late), "Out —" when not out yet. */
function TimeChip({
  label,
  value,
  method,
  source,
  tone,
}: {
  label: string;
  value?: string | null;
  method?: AttendanceMasterRecord["punchInMethod"];
  source?: AttendanceMasterRecord["source"];
  tone: "in" | "late" | "out";
}) {
  const colours = !value
    ? "bg-slate-50 text-slate-400 border-slate-200 dark:bg-slate-800/50 dark:text-slate-500 dark:border-slate-700"
    : tone === "late"
      ? "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30"
      : tone === "in"
        ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30"
        : "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30";
  return (
    // Fixed width (label left, time right) so the chips line up in columns row after row,
    // whether or not there's a time or a method icon.
    <span
      className={`inline-flex items-center justify-between gap-1 w-[104px] h-6 px-1.5 rounded-md border text-[11px] tabular-nums whitespace-nowrap ${colours}`}
    >
      <span className="text-[9.5px] font-bold uppercase opacity-70">
        {label}
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="font-semibold">{value ? time(value) : "—"}</span>
        {value && (
          <PunchMethodBadge
            method={method}
            source={source}
            className="opacity-70"
          />
        )}
      </span>
    </span>
  );
}

/** Department name (or team, if no department is set), shown under the name. */
function departmentOf(r: AttendanceMasterRecord): string {
  return r.user?.employee?.department?.name ?? r.user?.team?.name ?? "";
}

function Row({
  r,
  children,
  onEdit,
}: {
  r: AttendanceMasterRecord;
  children: React.ReactNode;
  onEdit?: () => void;
}) {
  const idPhotos = useIdCardPhotos();
  const bioPhotos = useBiometricPhotos();
  const openPerson = useContext(OpenPersonContext);
  const open = openPerson && r.userId ? () => openPerson(r.userId) : undefined;
  return (
    <div data-tour="day-row"
      onClick={open}
      title={open ? `Open ${r.user?.name ?? "this person"}'s calendar` : undefined}
      className={`px-2.5 sm:px-4 py-2 sm:py-2.5 flex items-center justify-between gap-2 sm:gap-3 text-xs hover:bg-slate-50/80 dark:hover:bg-slate-800/40 ${open ? "cursor-pointer group" : ""}`}
    >
      {/* The name is the keyboard way in; the whole row takes the click for mouse and touch. */}
      <div className="min-w-0 flex items-center gap-2.5">
        <BiometricAvatar
          name={r.user?.name}
          idPhotoUrl={idPhotos.get(r.userId)}
          photoUrl={bioPhotos.get(r.userId) ?? biometricPhotoFor(r.user)}
          tone={punchTone(r)}
        />
        <div className="min-w-0">
          {/* Name first so the names line up; department and ID underneath. */}
          <div className="font-semibold text-[12.5px] text-slate-900 dark:text-white line-clamp-2 break-words sm:line-clamp-none sm:truncate">
            {open ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  open();
                }}
                className="text-left cursor-pointer group-hover:text-[#0f3d75] group-hover:underline underline-offset-2 dark:group-hover:text-sky-300"
              >
                {r.user?.name}
              </button>
            ) : (
              r.user?.name
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0 text-[10px] text-slate-500 dark:text-slate-400">
            {/* Fixed-width ID so the department tags line up row after row. */}
            <span className="font-mono shrink-0 min-w-[3.25rem]">
              {r.user?.employeeId}
            </span>
            {departmentOf(r) && <DepartmentTag name={departmentOf(r)} />}
            <PunchSourceTag record={r} />
            {r.user?.team?.name && r.user.team.name !== departmentOf(r) && (
              <span className="truncate max-w-full">{r.user.team.name}</span>
            )}
            {r.afterExit && (r.firstPunchIn || r.lastPunchOut) && (
              <ExitAlert exit={r.afterExit} compact />
            )}
          </div>
        </div>
      </div>
      <div className="shrink-0 flex items-center gap-2">
        {children}
        {onEdit && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEdit();
            }}
            title="Edit in/out time"
            aria-label={`Edit attendance for ${r.user?.name}`}
            className="p-1 rounded text-slate-400 hover:text-[#072b53] hover:bg-slate-100 dark:hover:text-white dark:hover:bg-slate-800"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/** Counts for the day in the date picker, kept to one slim line. The detail is in each one's tooltip. */
function DayStatCards({
  isToday,
  loading,
  present,
  late,
  absent,
  notInYet,
  onLeave,
  wfh,
}: {
  isToday: boolean;
  loading: boolean;
  present: number;
  late: number;
  absent: number;
  notInYet: number;
  onLeave: number;
  wfh: number;
}) {
  const cards = [
    { key: "present", label: "Present", value: present, icon: UserCheck, tone: "text-emerald-600 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-500/10", note: late ? `incl. ${late} late` : "on time" },
    { key: "late", label: "Late", value: late, icon: Clock3, tone: "text-amber-600 bg-amber-50 dark:text-amber-400 dark:bg-amber-500/10", note: present ? `${Math.round((late / present) * 100)}% of present` : "nobody in" },
    {
      key: "absent",
      label: "Absent",
      value: absent,
      icon: UserX,
      tone: "text-rose-600 bg-rose-50 dark:text-rose-400 dark:bg-rose-500/10",
      note: isToday && notInYet ? `+ ${notInYet} not in yet` : "no punch, no leave",
    },
    { key: "leave", label: "On leave", value: onLeave, icon: Palmtree, tone: "text-sky-600 bg-sky-50 dark:text-sky-400 dark:bg-sky-500/10", note: "approved leave / LOP" },
    { key: "wfh", label: "WFH", value: wfh, icon: Home, tone: "text-violet-600 bg-violet-50 dark:text-violet-400 dark:bg-violet-500/10", note: "working from home" },
  ];
  return (
    <div data-tour="day-stats" className="grid grid-cols-5 gap-1.5 sm:flex sm:flex-wrap" aria-live="polite">
      {cards.map((c) => (
        // Phones: number above label, five across. Wider: icon, number and label on one line.
        <div
          key={c.key}
          title={c.note}
          className={`flex min-w-0 flex-col items-center justify-center rounded-lg px-1 py-1 sm:h-9 sm:flex-row sm:gap-1.5 sm:px-2.5 sm:py-0 ${c.tone}`}
        >
          <c.icon className="hidden sm:block w-3.5 h-3.5 shrink-0" aria-hidden />
          {/* Waits, dimmed, at the last number while loading, then counts to the new one. */}
          <span
            aria-hidden
            className={`text-sm sm:text-base font-extrabold leading-tight text-slate-900 dark:text-white transition-opacity duration-200 ${loading ? "opacity-40" : ""}`}
          >
            <CountUp value={c.value} active={!loading} />
          </span>
          {/* Screen readers get the final number only, not every step. */}
          <span className="sr-only">{loading ? "Loading" : c.value}</span>
          <span className="text-[10px] sm:text-[11px] font-semibold whitespace-nowrap text-slate-600 dark:text-slate-300">{c.label}</span>
        </div>
      ))}
    </div>
  );
}
