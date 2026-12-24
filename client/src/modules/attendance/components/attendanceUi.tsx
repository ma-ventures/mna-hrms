import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';

/*
 * Shared pieces of the Attendance page, so every view looks the same: one bordered panel,
 * a tab strip, a 36 px toolbar, then the list (the CRM's Attendance layout).
 */

/** Height and look shared by toolbar controls. */
export const CONTROL =
  'h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] text-xs text-slate-700 dark:text-slate-200';

export const TOOLBAR = 'flex flex-wrap items-center gap-2 px-3 py-2.5 border-b border-slate-200/80 dark:border-slate-800';

export function shiftDay(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Previous day, date picker, next day, and "Today" when on another day. */
export function DateNav({ value, max, onChange }: { value: string; max: string; onChange: (d: string) => void }) {
  const atMax = value >= max;
  return (
    <div className="flex items-center gap-1.5">
      <div className={`${CONTROL} inline-flex items-stretch overflow-hidden`}>
        <button
          type="button"
          aria-label="Previous day"
          onClick={() => onChange(shiftDay(value, -1))}
          className="px-2 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <input
          type="date"
          aria-label="Day"
          value={value}
          max={max}
          onChange={(e) => e.target.value && onChange(e.target.value)}
          className="px-2 font-semibold bg-transparent outline-none dark:[color-scheme:dark] border-x border-slate-200 dark:border-slate-700"
        />
        <button
          type="button"
          aria-label="Next day"
          disabled={atMax}
          onClick={() => onChange(shiftDay(value, 1))}
          className="px-2 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-35 disabled:cursor-default"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      {!atMax && (
        <button type="button" onClick={() => onChange(max)} className={`${CONTROL} px-3 font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer`}>
          Today
        </button>
      )}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative flex-1 min-w-[180px] sm:max-w-[280px]">
      <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`${CONTROL} w-full pl-8 pr-3 outline-none focus:border-[#072b53] dark:focus:border-slate-500`}
      />
    </div>
  );
}

/** A labelled dropdown; it shows as active (tinted) when something other than the first option is chosen. */
export function SelectBox<T extends string>({
  label,
  value,
  options,
  onChange,
  width = 'w-44',
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  width?: string;
}) {
  const active = value !== options[0]?.value;
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      className={`${CONTROL} ${width} px-2.5 font-semibold outline-none cursor-pointer ${
        active ? 'border-[#072b53]/50 bg-[#072b53]/5 dark:border-slate-400 dark:bg-slate-800' : ''
      }`}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export interface StripTab<K extends string> {
  key: K;
  label: string;
  count?: number | null;
  /** Tailwind classes for the count pill when it is not zero. */
  tone?: string;
  title?: string;
}

/** Tabs with an underline and an optional count pill (the CRM's status strip). */
export function TabStrip<K extends string>({
  tabs,
  active,
  onSelect,
  size = 'md',
}: {
  tabs: Array<StripTab<K>>;
  active: K;
  onSelect: (k: K) => void;
  size?: 'md' | 'sm';
}) {
  return (
    <div role="tablist" className="flex items-end gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={on}
            title={t.title}
            onClick={() => onSelect(t.key)}
            className={`relative inline-flex items-center gap-1.5 whitespace-nowrap px-3 ${size === 'md' ? 'h-11 text-[13px]' : 'h-10 text-xs'} font-semibold cursor-pointer transition-colors ${
              on
                ? 'text-[#072b53] dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {t.label}
            {t.count !== undefined && t.count !== null && (
              <span
                className={`min-w-[22px] rounded-full px-1.5 text-center text-[11px] font-bold leading-[18px] tabular-nums ${
                  t.count && t.tone ? t.tone : on ? 'bg-slate-200 dark:bg-slate-700' : 'bg-slate-100 dark:bg-slate-800'
                }`}
              >
                {t.count.toLocaleString('en-IN')}
              </span>
            )}
            <span
              className={`absolute inset-x-2 bottom-0 h-0.5 rounded-full ${on ? 'bg-[#072b53] dark:bg-slate-200' : 'bg-transparent'}`}
            />
          </button>
        );
      })}
    </div>
  );
}

/** Small note under a list (rules, data freshness). */
export function FootNote({ children }: { children: ReactNode }) {
  return (
    <p className="px-3 py-2 border-t border-slate-200/80 dark:border-slate-800 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
      {children}
    </p>
  );
}

export function EmptyRow({ cols, children }: { cols: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={cols} className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
        {children}
      </td>
    </tr>
  );
}

/** Table header cell, sticky under the toolbar. */
export const TH =
  'sticky top-0 z-[1] bg-slate-50 dark:bg-slate-900 py-2.5 px-3 text-left text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 border-b border-slate-200/80 dark:border-slate-800';
export const TD = 'py-2.5 px-3 align-middle';
