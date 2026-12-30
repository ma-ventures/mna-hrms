/** A segmented switch: the filled pill slides to the option you pick. */
export function SlidingSwitch<T extends string>({
  label,
  options,
  value,
  onChange,
  className = '',
}: {
  label: string;
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  const at = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`relative grid h-10 auto-cols-fr grid-flow-col rounded-xl bg-slate-100 p-1 ring-1 ring-inset ring-slate-200 dark:bg-slate-800/80 dark:ring-slate-700 ${className}`}
    >
      <span
        aria-hidden
        className="absolute inset-y-1 left-1 rounded-lg bg-[#072b53] shadow-md shadow-[#072b53]/25 transition-transform duration-300 ease-[cubic-bezier(0.34,1.3,0.64,1)] motion-reduce:transition-none dark:bg-amber-400 dark:shadow-none"
        style={{ width: `calc((100% - 0.5rem) / ${options.length})`, transform: `translateX(${at * 100}%)` }}
      />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={`relative cursor-pointer whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors duration-200 ${
            o.value === value ? 'text-white dark:text-slate-900' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
