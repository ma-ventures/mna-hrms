import { AlertTriangle } from "lucide-react";
import { Tooltip } from "../../../components/ui/Tooltip";
import type { ExitInfo } from "../types";

const EXIT_WORD: Record<string, string> = {
  TERMINATION: "Terminated",
  RESIGNATION: "Resigned",
};

/** "7 Dec" from "2026-12-07". */
export const exitDayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

export const exitWord = (exit: ExitInfo) => EXIT_WORD[exit.type] ?? "Left";

/**
 * Red badge for someone whose exit is complete but who still punched on this day.
 * Shown wherever punches are listed, so it is never missed.
 */
export function ExitAlert({
  exit,
  compact = false,
}: {
  exit: ExitInfo;
  compact?: boolean;
}) {
  const word = exitWord(exit);
  const day = exitDayLabel(exit.lastWorkingDay);
  return (
    <Tooltip
      content={
        <>
          {word}, last working day {day}.
          <br />
          Punches after that date should not happen: check with HR.
        </>
      }
    >
      <span
        tabIndex={0}
        className="inline-flex items-center gap-1 shrink-0 px-1.5 py-px rounded-full border border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300 text-[10px] font-bold font-sans whitespace-nowrap"
      >
        <AlertTriangle className="w-3 h-3" aria-hidden />
        {compact ? `${word} ${day}` : `${word} ${day} · still punching`}
      </span>
    </Tooltip>
  );
}
