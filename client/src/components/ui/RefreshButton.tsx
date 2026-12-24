import { RefreshCw } from 'lucide-react';
import { Tooltip } from './Tooltip';

/** Icon-only refresh, for a toolbar where the space belongs to the list. */
export function RefreshButton({ onClick, busy, disabled = busy }: { onClick: () => void; busy: boolean; disabled?: boolean }) {
  return (
    <Tooltip content="Refresh">
      <button
        type="button"
        aria-label="Refresh"
        disabled={disabled}
        onClick={onClick}
        className="h-9 w-9 shrink-0 grid place-items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-60"
      >
        <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
      </button>
    </Tooltip>
  );
}
