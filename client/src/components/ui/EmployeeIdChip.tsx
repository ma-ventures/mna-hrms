/**
 * An employee ID in a fixed-width chip, placed to the left of the name, so names line up row
 * after row whatever the ID's length (MNA0003, EMP-99902, 409…).
 */
export function EmployeeIdChip({ id, className = 'inline-block' }: { id?: string | null; className?: string }) {
  // className carries the display (inline-block by default) so callers can hide it per breakpoint.
  // No ID (e.g. a candidate): keep the space so names still line up, but show nothing in it.
  if (!id) return <span aria-hidden className={`shrink-0 w-[4.75rem] ${className}`} />;
  // Candidates' tracking codes (MAV/CAND/2026/0042) are too long for the chip: show CAND-0042.
  const candidate = /\/CAND\/\d{4}\/(\d+)$/i.exec(id);
  return (
    <span
      title={id ?? undefined}
      className={`shrink-0 w-[4.75rem] truncate rounded bg-slate-100 px-1.5 py-0.5 text-center font-mono text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400 ${className}`}
    >
      {candidate ? `CAND-${candidate[1]}` : id}
    </span>
  );
}
