import { ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react';

interface PaginationProps {
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  /** Phones: one short line (count, arrows, page x / y) instead of two. */
  compact?: boolean;
  /** First load, total not known yet: hold the bar's place so the rows above don't move when it arrives. */
  loading?: boolean;
}

function getPageNumbers(current: number, totalPages: number): (number | 'ellipsis')[] {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: (number | 'ellipsis')[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);

  if (start > 2) pages.push('ellipsis');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < totalPages - 1) pages.push('ellipsis');
  pages.push(totalPages);
  return pages;
}

export function Pagination({ total, page, pageSize, onPageChange, compact = false, loading = false }: PaginationProps) {
  const pending = loading && total <= 0;
  if (total <= pageSize && !pending) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, total);
  const items = getPageNumbers(page, totalPages);

  return (
    <div
      aria-hidden={pending || undefined}
      className={`${pending ? '[&>*]:invisible ' : ''}flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 ${
        compact ? 'shrink-0 px-3 sm:px-4 py-1.5' : 'flex-col sm:flex-row px-4 py-3'
      }`}
    >
      <span>
        Showing {start}–{end} of {total}
      </span>

      <nav role="navigation" aria-label="pagination" className="flex items-center">
        <ul className="flex flex-row items-center gap-1">
          <li>
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(Math.max(1, page - 1))}
              aria-label="Go to previous page"
              className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Previous</span>
            </button>
          </li>

          {compact && (
            <li className="sm:hidden px-1 font-semibold text-slate-800 dark:text-slate-100 whitespace-nowrap">
              {page} / {totalPages}
            </li>
          )}
          {items.map((item, idx) =>
            item === 'ellipsis' ? (
              <li key={`e-${idx}`} className={compact ? 'hidden sm:block' : undefined}>
                <span
                  aria-hidden
                  className="flex h-8 w-8 items-center justify-center text-slate-400"
                >
                  <MoreHorizontal className="h-4 w-4" />
                  <span className="sr-only">More pages</span>
                </span>
              </li>
            ) : (
              <li key={item} className={compact ? 'hidden sm:block' : undefined}>
                <button
                  type="button"
                  aria-current={item === page ? 'page' : undefined}
                  onClick={() => onPageChange(item)}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    item === page
                      ? 'border border-slate-300 bg-white font-semibold text-slate-900 shadow-2xs dark:border-slate-700 dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                  }`}
                >
                  {item}
                </button>
              </li>
            ),
          )}

          <li>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(Math.min(totalPages, page + 1))}
              aria-label="Go to next page"
              className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:pointer-events-none disabled:opacity-40 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
            >
              <span className="hidden sm:inline">Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
