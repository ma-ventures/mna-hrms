import type { Key, MouseEvent, ReactNode } from 'react';

export interface DataColumn<T> {
  key: string;
  header: ReactNode;
  /**
   * Width, padding, alignment and visibility, used by the heading and every cell.
   * Use container queries, which follow the table's own width rather than the screen's:
   *   (none)          narrow, phones
   *   @min-[44rem]:   medium, tablets and small laptops
   *   @5xl:           wide
   */
  className?: string;
  cell: (row: T) => ReactNode;
}

/** A column that only shows from the medium / wide table width. */
export const FROM_MEDIUM = 'hidden @min-[44rem]:table-cell';
export const FROM_WIDE = 'hidden @5xl:table-cell';

interface DataTableProps<T> {
  /** What the table lists, for screen readers. */
  label: string;
  columns: DataColumn<T>[];
  rows: T[];
  rowKey: (row: T) => Key;
  loading?: boolean;
  /** Placeholder rows while loading: the page size, so the height stays the same. */
  skeletonRows?: number;
  /** Height of a placeholder row at each table width. */
  skeletonClass?: string;
  /** Shown instead of rows when there are none (or when loading failed). */
  empty: ReactNode;
  /** Changing this (e.g. the page number) starts the list from the top again. */
  resetKey?: Key;
  /** Click anywhere on a row, except on a control inside it. */
  onRowClick?: (row: T) => void;
  /** Pointer entered a row (for hover cards); gets the row element so a card can sit beside it. */
  onRowHover?: (tr: HTMLTableRowElement, row: T) => void;
  onRowLeave?: () => void;
}

/** Headings stay put while the rows scroll; the line is a shadow because borders scroll away. */
const TH =
  'sticky top-0 z-10 py-2 bg-slate-50 dark:bg-slate-900 shadow-[inset_0_-1px_0_var(--color-slate-200)] dark:shadow-[inset_0_-1px_0_var(--color-slate-800)]';

/**
 * The app's table: headings fixed at the top, only the rows scroll, never sideways.
 * Put it in a FILL_CARD with the filters above and a compact Pagination below.
 */
export function DataTable<T>({
  label,
  columns,
  rows,
  rowKey,
  loading = false,
  skeletonRows = 10,
  skeletonClass = 'h-20 @min-[44rem]:h-11 @5xl:h-10',
  empty,
  resetKey,
  onRowClick,
  onRowHover,
  onRowLeave,
}: DataTableProps<T>) {
  const openRow = (e: MouseEvent<HTMLElement>, row: T) => {
    if ((e.target as HTMLElement).closest('button, a, input, select, textarea, label')) return;
    onRowClick?.(row);
  };
  return (
    <div
      key={resetKey}
      role="region"
      aria-label={label}
      aria-busy={loading}
      tabIndex={0}
      className="@container flex-1 min-h-0 overflow-y-auto overflow-x-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#072b53]/40"
    >
      <table className="w-full table-fixed text-left border-separate border-spacing-0">
        <thead>
          <tr className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            {columns.map((c) => (
              <th key={c.key} scope="col" className={`${TH} ${c.className ?? ''}`}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-xs [&>tr:not(:last-child)>td]:border-b [&>tr>td]:border-slate-100 dark:[&>tr>td]:border-slate-800/70">
          {loading
            ? Array.from({ length: skeletonRows }, (_, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key} className={`py-2 ${c.className ?? ''}`}>
                      <div className={`flex items-center ${skeletonClass}`}>
                        <div className="h-3.5 w-4/5 rounded skeleton-shimmer" />
                      </div>
                    </td>
                  ))}
                </tr>
              ))
            : rows.map((row) => (
                <tr
                  key={rowKey(row)}
                  onClick={onRowClick ? (e) => openRow(e, row) : undefined}
                  onMouseEnter={onRowHover ? (e) => onRowHover(e.currentTarget, row) : undefined}
                  onMouseLeave={onRowLeave}
                  className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${onRowClick ? 'cursor-pointer' : ''}`}
                >
                  {columns.map((c) => (
                    <td key={c.key} className={`py-2 align-middle ${c.className ?? ''}`}>
                      {c.cell(row)}
                    </td>
                  ))}
                </tr>
              ))}
        </tbody>
      </table>
      {!loading && rows.length === 0 && (
        <div className="px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">{empty}</div>
      )}
    </div>
  );
}
