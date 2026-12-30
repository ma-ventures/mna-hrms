import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { SelectDropdown } from '../../../components/ui/SelectDropdown';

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
    <div className="flex items-center gap-1.5 max-sm:min-w-0 max-sm:flex-1 max-sm:gap-2">
      <div className={`${CONTROL} inline-flex items-stretch overflow-hidden max-sm:min-w-0 max-sm:flex-1`}>
        <button
          type="button"
          aria-label="Previous day"
          onClick={() => onChange(shiftDay(value, -1))}
          className="px-2 max-sm:px-3 max-[359px]:px-1 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <input
          type="date"
          aria-label="Day"
          value={value}
          max={max}
          onChange={(e) => e.target.value && onChange(e.target.value)}
          className="px-2 max-[359px]:px-1 max-sm:min-w-0 max-sm:flex-1 font-semibold bg-transparent outline-none dark:[color-scheme:dark] border-x border-slate-200 dark:border-slate-700"
        />
        <button
          type="button"
          aria-label="Next day"
          disabled={atMax}
          onClick={() => onChange(shiftDay(value, 1))}
          className="px-2 max-sm:px-3 max-[359px]:px-1 text-slate-500 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-35 disabled:cursor-default"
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
  return (
    <SelectDropdown
      className={width}
      ariaLabel={label}
      value={value}
      options={options}
      onChange={(v) => onChange(v as T)}
      highlighted={value !== options[0]?.value}
      buttonClassName="h-9 py-0 font-semibold"
    />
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
  phoneMenu = false,
  phonePinned,
}: {
  tabs: Array<StripTab<K>>;
  active: K;
  onSelect: (k: K) => void;
  size?: 'md' | 'sm';
  /** Phones show a dropdown instead: for strips with too many tabs to fit. */
  phoneMenu?: boolean;
  /** With phoneMenu: these tabs stay as buttons on phones; only the rest go in a "More" menu. */
  phonePinned?: K[];
}) {
  // One underline that slides to the picked tab (instead of jumping), measured from the tab.
  const list = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (el) setBar({ left: el.offsetLeft + 8, width: el.offsetWidth - 16 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (list.current) ro.observe(list.current);
    return () => ro.disconnect();
  }, [active, tabs]);
  return (
    <>
    {phoneMenu && phonePinned?.length ? (
      <PhonePinnedTabs tabs={tabs} active={active} onSelect={onSelect} pinned={phonePinned} />
    ) : phoneMenu && (
      <SelectDropdown
        ariaLabel="Show"
        className="sm:hidden py-1.5"
        buttonClassName="h-9 py-0 font-semibold"
        menuMinWidth={230}
        value={active}
        onChange={(v) => onSelect(v as K)}
        highlighted={active !== tabs[0]?.key}
        options={tabs.map((t) => ({ value: t.key, label: t.label, badge: t.count == null ? undefined : t.count.toLocaleString('en-IN') }))}
      />
    )}
    <div ref={list} role="tablist" className={`${phoneMenu ? 'max-sm:hidden ' : ''}relative flex items-end gap-0.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden`}>
      {tabs.map((t) => {
        const on = t.key === active;
        return (
          <button
            key={t.key}
            type="button"
            role="tab" data-tour-tab={t.key} data-tour-on={on || undefined}
            aria-selected={on}
            title={t.title}
            onClick={() => onSelect(t.key)}
            className={`relative inline-flex items-center gap-1.5 whitespace-nowrap px-3 ${size === 'md' ? 'h-11 text-[13px]' : 'h-10 text-xs'} font-semibold cursor-pointer transition-colors duration-200 ${
              on
                ? 'text-[#072b53] dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {t.label}
            {t.count !== undefined && t.count !== null && (
              <span
                className={`min-w-[22px] rounded-full px-1.5 text-center text-[11px] font-bold leading-[18px] tabular-nums transition-colors duration-200 ${
                  t.count && t.tone ? t.tone : on ? 'bg-slate-200 dark:bg-slate-700' : 'bg-slate-100 dark:bg-slate-800'
                }`}
              >
                {t.count.toLocaleString('en-IN')}
              </span>
            )}
          </button>
        );
      })}
      {bar && (
        <span
          aria-hidden
          className="tab-underline pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-[#072b53] dark:bg-slate-200"
          style={{ width: bar.width, transform: `translateX(${bar.left}px)` }}
        />
      )}
    </div>
    </>
  );
}

/**
 * Phones: the main tabs as a two-or-three button switch that is always visible, and the
 * remaining tabs in a small "More" menu beside it (it shows the tab's name when one is open).
 */
function PhonePinnedTabs<K extends string>({
  tabs,
  active,
  onSelect,
  pinned,
}: {
  tabs: Array<StripTab<K>>;
  active: K;
  onSelect: (k: K) => void;
  pinned: K[];
}) {
  const main = tabs.filter((t) => pinned.includes(t.key));
  const rest = tabs.filter((t) => !pinned.includes(t.key));
  const restActive = rest.some((t) => t.key === active);
  const pendingRest = rest.reduce((n, t) => n + (t.count ?? 0), 0);
  return (
    <div className="sm:hidden flex items-center gap-2 py-1">
      <div role="tablist" aria-label="Show" className="flex-1 flex h-9 p-0.5 gap-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/70 ring-1 ring-slate-200/80 dark:ring-slate-700">
        {main.map((t) => {
          const on = t.key === active;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onSelect(t.key)}
              className={`flex-1 min-w-0 inline-flex items-center justify-center gap-1 px-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors duration-200 ${
                on
                  ? 'bg-[#072b53] text-white shadow-md dark:bg-amber-500 dark:text-slate-950'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {t.label}
              {!!t.count && <span className="rounded-full bg-amber-400 text-slate-950 px-1.5 text-[11px] font-bold leading-[18px] tabular-nums">{t.count}</span>}
            </button>
          );
        })}
      </div>
      {rest.length > 0 && (
        <SelectDropdown
          ariaLabel="More views"
          className="shrink-0"
          buttonClassName="h-9 py-0 font-semibold [&_.text-slate-400]:text-slate-700 dark:[&_.text-slate-400]:text-slate-200"
          menuMinWidth={210}
          placeholder={pendingRest ? `More (${pendingRest})` : 'More'}
          value={restActive ? active : ''}
          onChange={(v) => onSelect(v as K)}
          highlighted={restActive}
          options={rest.map((t) => ({ value: t.key, label: t.label, badge: t.count == null ? undefined : t.count.toLocaleString('en-IN') }))}
        />
      )}
    </div>
  );
}

/** Small note under a list (rules, data freshness). */
export function FootNote({ children }: { children: ReactNode }) {
  return (
    <p data-tour="foot-note" className="px-3 py-2 border-t border-slate-200/80 dark:border-slate-800 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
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

/** Department as a small tag, coloured so Sales and Digital stand apart (Live attendance, Attendance day). */
export function DepartmentTag({ name }: { name: string }) {
  const key = name.toLowerCase();
  const tone = key.includes('sales')
    ? 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/30'
    : key.includes('digital')
      ? 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
      : 'bg-white text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700';
  return (
    <span className={`inline-flex h-[18px] items-center rounded border px-1.5 text-[10px] font-semibold leading-none truncate ${tone}`}>
      {name}
    </span>
  );
}
