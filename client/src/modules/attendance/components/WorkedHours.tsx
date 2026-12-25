import { Hourglass } from 'lucide-react';
import { isUnreconciled, useMinuteClock, workedHours } from '../workedHours';

type Rec = Parameters<typeof workedHours>[0];

/** A day's hours; counts up live for someone who is in today and hasn't punched out. */
export function WorkedHours({ record, className = '' }: { record: Rec; className?: string }) {
  const { text, running } = workedHours(record, useMinuteClock());
  return (
    <span className={`${className} ${running ? 'text-emerald-700! dark:text-emerald-400!' : ''}`} title={running ? 'Still at work: counted from the first punch' : undefined}>
      {text}
    </span>
  );
}

/** "Not reconciled yet" on today's records: status and hours are settled overnight. */
export function NotReconciledNote({ record, className = '' }: { record: Rec; className?: string }) {
  if (!isUnreconciled(record ?? undefined, useMinuteClock())) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 ${className}`}
      title="Today's status and hours are provisional. They are settled at 12:05 am, or sooner when HR presses Recalculate."
    >
      <Hourglass className="w-3 h-3 shrink-0" />
      Not reconciled yet
    </span>
  );
}
