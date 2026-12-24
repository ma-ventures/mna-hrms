/**
 * An employee ID in a fixed-width chip, placed to the left of the name, so names line up row
 * after row whatever the ID's length (MNA0003, EMP-99902, 409…).
 */
export function EmployeeIdChip({ id, className = 'inline-block' }: { id?: string | null; className?: string }) {
  // className carries the display (inline-block by default) so callers can hide it per breakpoint.
  return (
    <span
      title={id ?? undefined}
      className={`shrink-0 w-[4.75rem] truncate rounded bg-slate-100 px-1.5 py-0.5 text-center font-mono text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400 ${className}`}
    >
      {id || '—'}
    </span>
  );
}
