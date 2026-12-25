import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { CountUp } from './CountUp';

export interface StatItem {
  label: string;
  /** Shorter label for phones. */
  short?: string;
  value: number | string;
  icon?: LucideIcon;
  /** Tailwind text colour of the icon. */
  color?: string;
  /** Tailwind text colour of the number. */
  valueClass?: string;
  /** Small extra detail; shown where it fits on the same line, and always in the tooltip. */
  note?: string;
}

const COLUMNS: Record<number, string> = {
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
};

/**
 * The page's key numbers in one slim row, so the table below gets the height.
 * `wide` is for long values such as rupee totals: two per row on phones.
 */
export function StatStrip({ items, loading = false, wide = false }: { items: StatItem[]; loading?: boolean; wide?: boolean }) {
  const inline = wide
    ? { cell: '2xl:flex-row 2xl:justify-start 2xl:gap-2 2xl:px-4 2xl:py-2', icon: 'hidden 2xl:block' }
    : { cell: 'xl:flex-row xl:justify-start xl:gap-2 xl:px-4 xl:py-2', icon: 'hidden xl:block' };
  const number = (item: StatItem): ReactNode =>
    loading ? <span className="inline-block h-4 w-10 rounded skeleton-shimmer align-middle" /> : <CountUp value={item.value} />;
  return (
    <dl data-tour="stats"
      className={`shrink-0 grid gap-px overflow-hidden rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-200/80 dark:bg-slate-800 shadow-xs ${
        wide ? 'grid-cols-2 lg:grid-cols-4' : (COLUMNS[items.length] ?? 'grid-cols-4')
      }`}
    >
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <div
            key={item.label}
            title={item.note ? `${item.label}: ${item.note}` : undefined}
            className={`flex flex-col items-center justify-center min-w-0 px-1 py-1.5 text-center bg-white dark:bg-[#0f172a] ${inline.cell}`}
          >
            {Icon && <Icon aria-hidden className={`${inline.icon} w-4 h-4 shrink-0 ${item.color ?? 'text-slate-400'}`} />}
            <dt className="max-w-full truncate text-[11px] sm:text-xs font-semibold text-slate-500 dark:text-slate-400">
              <span className="sm:hidden">{item.short ?? item.label}</span>
              <span className="hidden sm:inline">{item.label}</span>
            </dt>
            <dd className={`text-base font-extrabold whitespace-nowrap ${item.valueClass ?? 'text-slate-900 dark:text-white'}`}>
              {number(item)}
            </dd>
            {item.note && (
              <dd className={`hidden ${items.length > 4 ? '2xl:block' : 'xl:block'} max-w-full truncate text-[11px] text-slate-500 dark:text-slate-400`}>{item.note}</dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}
