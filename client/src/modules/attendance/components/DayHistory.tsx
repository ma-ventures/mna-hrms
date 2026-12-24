import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Clock } from "lucide-react";
import { attendanceApi } from "../attendance.api";
import type { AttendanceMasterRecord } from "../types";
import { shiftDay } from "./attendanceUi";

/* The lower half of a person's day drawer: the day drawn on a timeline, and their last 14 days. */

const DAY_START = 7 * 60; // 7 AM
const DAY_END = 22 * 60; // 10 PM

/** Minutes since midnight in India time. */
function istMinutes(iso: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return n("hour") * 60 + n("minute");
}

/** "09:30 AM" / "9:30" -> minutes since midnight, or null. */
function parseClock(label: string | undefined): number | null {
  const m = label?.match(/(\d{1,2}):(\d{2})\s*(am|pm)?/i);
  if (!m) return null;
  let h = Number(m[1]);
  const ap = m[3]?.toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return h * 60 + Number(m[2]);
}

const pct = (mins: number) =>
  `${((Math.min(Math.max(mins, DAY_START), DAY_END) - DAY_START) / (DAY_END - DAY_START)) * 100}%`;

const clock = (mins: number) => {
  const h = Math.floor(mins / 60);
  return `${((h + 11) % 12) + 1} ${h < 12 ? "AM" : "PM"}`;
};

export interface TimelineSpan {
  from: string;
  to: string | null;
  kind: "office" | "site" | "break";
}

/** The working day as bars on a 7 AM–10 PM line, with the late cutoff marked. */
export function DayTimeline({
  spans,
  cutoffLabel,
  isToday,
}: {
  spans: TimelineSpan[];
  cutoffLabel?: string;
  isToday: boolean;
}) {
  const now = istMinutes(new Date().toISOString());
  const cutoff = parseClock(cutoffLabel);
  const ticks = [9 * 60, 12 * 60, 15 * 60, 18 * 60, 21 * 60];
  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 p-4">
      <h3 className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-4">
        <Clock className="w-3.5 h-3.5" /> Day timeline
      </h3>
      {/* Keyed on the day's spans: switching dates re-runs the grow-in animation. */}
      <div className="relative h-8" key={spans.map((s) => `${s.from}-${s.to ?? ""}`).join("|") || "empty"}>
        <div className="absolute inset-x-0 top-3 h-2 rounded-full bg-slate-100 dark:bg-slate-800" />
        {spans.map((s, i) => {
          const a = istMinutes(s.from);
          const b = s.to ? istMinutes(s.to) : isToday ? now : a + 4;
          const tone =
            s.kind === "break"
              ? "bg-amber-400"
              : s.kind === "site"
                ? "bg-violet-500"
                : "bg-emerald-500";
          return (
            <div
              key={i}
              className="timeline-bar absolute top-3 h-2"
              style={{
                left: pct(a),
                width: `max(6px, calc(${pct(b)} - ${pct(a)}))`,
                animationDelay: `${Math.min(i, 8) * 70}ms`,
              }}
            >
              <div className={`h-full w-full rounded-full ${tone} ${!s.to && isToday ? "animate-pulse" : ""}`} />
            </div>
          );
        })}
        {cutoff !== null && (
          <div
            className="timeline-mark absolute top-1 h-6 border-l-2 border-dashed border-orange-400"
            style={{ left: pct(cutoff) }}
            title={`Late after ${cutoffLabel}`}
          />
        )}
        {isToday && now > DAY_START && now < DAY_END && (
          <div
            className="timeline-mark absolute top-0 h-8 w-px bg-[#072b53] dark:bg-slate-300"
            style={{ left: pct(now) }}
          />
        )}
      </div>
      <div className="relative h-4 text-[10px] text-slate-400">
        {ticks.map((t) => (
          <span
            key={t}
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{ left: pct(t) }}
          >
            {clock(t)}
          </span>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
        <Legend tone="bg-emerald-500" label="Working" />
        {spans.some((s) => s.kind === "site") && (
          <Legend tone="bg-violet-500" label="Site visit" />
        )}
        {spans.some((s) => s.kind === "break") && (
          <Legend tone="bg-amber-400" label="Break" />
        )}
        {cutoff !== null && (
          <Legend
            tone="border-l-2 border-dashed border-orange-400 rounded-none w-0"
            label={`Late after ${cutoffLabel}`}
          />
        )}
        {spans.length === 0 && <span>No punches this day.</span>}
      </div>
    </section>
  );
}

function Legend({ tone, label }: { tone: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`inline-block h-2 w-2 rounded-full ${tone}`} />
      {label}
    </span>
  );
}

const STATUS_TONE: Record<string, { dot: string; label: string }> = {
  PRESENT: { dot: "bg-emerald-500", label: "Present" },
  HALF_DAY: { dot: "bg-amber-500", label: "Half day" },
  ABSENT: { dot: "bg-rose-500", label: "Absent" },
  LOP: { dot: "bg-rose-500", label: "LOP" },
  ON_LEAVE: { dot: "bg-sky-500", label: "On leave" },
  WFH: { dot: "bg-indigo-500", label: "WFH" },
  HOLIDAY: { dot: "bg-slate-400", label: "Holiday" },
  WEEK_OFF: { dot: "bg-slate-300", label: "Week off" },
};

const shortTime = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Kolkata",
      })
    : "—";

const hrs = (h: number) =>
  h > 0
    ? `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, "0")}m`
    : "—";

/** The 14 days up to (and including) `date`: a summary and one line per day. */
export function RecentDays({ userId, date }: { userId: string; date: string }) {
  const [rows, setRows] = useState<AttendanceMasterRecord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const from = shiftDay(date, -13);

  useEffect(() => {
    let alive = true;
    setRows(null);
    setFailed(false);
    attendanceApi
      .getMaster({ userId, startDate: from, endDate: date })
      .then((r) => alive && setRows(r ?? []))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [userId, from, date]);

  const days = useMemo(() => {
    const byDay = new Map(
      (rows ?? []).map((r) => [r.attendanceDate.slice(0, 10), r]),
    );
    return Array.from({ length: 14 }, (_, i) => {
      const day = shiftDay(date, -i);
      return { day, rec: byDay.get(day) };
    });
  }, [rows, date]);

  const summary = useMemo(() => {
    const r = rows ?? [];
    const worked = r.filter((x) => x.totalWorkHours > 0);
    return {
      present: r.filter((x) => x.status === "PRESENT").length,
      half: r.filter((x) => x.status === "HALF_DAY").length,
      late: r.filter((x) => x.isLate).length,
      absent: r.filter((x) => x.status === "ABSENT" || x.status === "LOP")
        .length,
      avg: worked.length
        ? worked.reduce((s, x) => s + x.totalWorkHours, 0) / worked.length
        : 0,
    };
  }, [rows]);

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
      <h3 className="flex items-center gap-1.5 px-4 pt-4 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
        <CalendarDays className="w-3.5 h-3.5" /> Last 14 days
      </h3>

      {failed ? (
        <p className="px-4 py-4 text-slate-500">
          Could not load the last 14 days.
        </p>
      ) : !rows ? (
        <div className="p-4 space-y-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-7 rounded bg-slate-100 dark:bg-slate-800 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 px-4 py-3">
            <Chip
              label="Present"
              value={summary.present}
              tone="text-emerald-700 dark:text-emerald-300"
            />
            <Chip
              label="Half day"
              value={summary.half}
              tone="text-amber-700 dark:text-amber-300"
            />
            <Chip
              label="Late"
              value={summary.late}
              tone="text-orange-600 dark:text-orange-300"
            />
            <Chip
              label="Absent"
              value={summary.absent}
              tone="text-rose-700 dark:text-rose-300"
            />
            <Chip
              label="Avg hours"
              value={hrs(summary.avg)}
              tone="text-slate-800 dark:text-slate-100"
            />
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
            {days.map(({ day, rec }) => {
              const d = new Date(`${day}T00:00:00Z`);
              const weekend = d.getUTCDay() === 0;
              const meta = rec
                ? (STATUS_TONE[rec.status] ?? {
                    dot: "bg-slate-300",
                    label: rec.status,
                  })
                : null;
              return (
                <li
                  key={day}
                  className={`grid grid-cols-[6rem_1fr_auto] sm:grid-cols-[6rem_1fr_4.5rem_4.5rem_3.5rem] items-center gap-x-2 gap-y-0.5 px-4 py-2 ${
                    weekend
                      ? "bg-[repeating-linear-gradient(135deg,rgba(148,163,184,0.12)_0_6px,transparent_6px_12px)] dark:bg-[repeating-linear-gradient(135deg,rgba(148,163,184,0.08)_0_6px,transparent_6px_12px)]"
                      : day === date
                        ? "bg-slate-50 dark:bg-slate-800/40"
                        : ""
                  }`}
                >
                  {/* Weekday, day and month in their own slots so every row lines up. */}
                  <span
                    className={`grid grid-cols-[2rem_1.25rem_1fr] gap-1 tabular-nums ${weekend ? "text-slate-400" : "text-slate-700 dark:text-slate-200"}`}
                  >
                    <span>
                      {d.toLocaleDateString("en-IN", {
                        weekday: "short",
                        timeZone: "UTC",
                      })}
                    </span>
                    <span className="text-right">{d.getUTCDate()}</span>
                    <span>
                      {d.toLocaleDateString("en-IN", {
                        month: "short",
                        timeZone: "UTC",
                      })}
                    </span>
                  </span>
                  <span className="flex items-center gap-1.5 min-w-0">
                    {meta ? (
                      <>
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`}
                        />
                        <span className="truncate text-slate-700 dark:text-slate-200">
                          {meta.label}
                        </span>
                        {rec?.isLate && (
                          <span className="shrink-0 rounded bg-orange-50 px-1 text-[10px] font-bold text-orange-600 dark:bg-orange-950/40 dark:text-orange-300">
                            Late
                          </span>
                        )}
                      </>
                    ) : weekend ? (
                      <span className="inline-flex h-5 items-center rounded-md border border-slate-200 bg-white px-1.5 text-[10px] font-semibold text-slate-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400">
                        Week off
                      </span>
                    ) : (
                      <span className="text-slate-400">No record</span>
                    )}
                  </span>
                  {/* Phones: in and out share a second line, left out when there were no punches. */}
                  <span
                    className={`tabular-nums text-slate-600 dark:text-slate-300 max-sm:order-last max-sm:col-span-2 max-sm:col-start-2 sm:contents ${
                      rec?.firstPunchIn || rec?.lastPunchOut ? "" : "max-sm:hidden"
                    }`}
                  >
                    <span>{shortTime(rec?.firstPunchIn)}</span>
                    <span className="sm:hidden"> – </span>
                    <span>{shortTime(rec?.lastPunchOut)}</span>
                  </span>
                  <span className="tabular-nums text-right font-semibold text-slate-700 dark:text-slate-200">
                    {hrs(rec?.totalWorkHours ?? 0)}
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function Chip({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | string;
  tone: string;
}) {
  return (
    <div className="flex-1 basis-[28%] sm:basis-0 rounded-lg bg-slate-50 dark:bg-slate-800/50 px-2 py-2 text-center">
      <p className={`text-sm font-bold tabular-nums ${tone}`}>{value}</p>
      <p className="text-[10px] text-slate-500 dark:text-slate-400">{label}</p>
    </div>
  );
}
