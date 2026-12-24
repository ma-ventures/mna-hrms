import type { ReactNode } from 'react';

export interface CardField {
  label: string;
  value: ReactNode;
}

/** Small grey pill for an ID on a card. */
export function CardId({ children }: { children: ReactNode }) {
  return (
    <span className="font-mono text-[10px] text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded break-all">
      {children}
    </span>
  );
}

/**
 * One row of a list as a phone card, the same on every page (pass it to DataTable's renderCard):
 * who or what on top with its state on the right, labelled facts below, then what can be done.
 */
export function ListCard({
  photo,
  title,
  onOpen,
  tags,
  aside,
  fields = [],
  children,
  footer,
}: {
  photo?: ReactNode;
  title: string;
  /** Makes the title a button. */
  onOpen?: () => void;
  /** ID and other small labels under the title. */
  tags?: ReactNode;
  /** Top right: the status, or the figure that matters most. */
  aside?: ReactNode;
  /** Two or four facts sit two to a line, otherwise three. */
  fields?: CardField[];
  /** Anything longer, between the facts and the actions. */
  children?: ReactNode;
  /** Actions, under a line. */
  footer?: ReactNode;
}) {
  const titleClass = 'block max-w-full truncate text-left text-sm font-bold text-slate-900 dark:text-white';
  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0f172a] p-2.5 shadow-xs">
      <div className="flex items-start gap-2.5">
        {photo}
        <div className="min-w-0 flex-1">
          {onOpen ? (
            <button type="button" onClick={onOpen} title={title} className={`${titleClass} cursor-pointer`}>
              {title}
            </button>
          ) : (
            <div title={title} className={titleClass}>
              {title}
            </div>
          )}
          {tags && (
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">{tags}</div>
          )}
        </div>
        {aside && <div className="shrink-0 max-w-[45%] text-right">{aside}</div>}
      </div>
      {fields.length > 0 && (
        <dl className={`mt-2 grid gap-x-2 gap-y-1.5 ${fields.length === 2 || fields.length === 4 ? 'grid-cols-2' : 'grid-cols-3'}`}>
          {fields.map((f) => (
            <div key={f.label} className="min-w-0">
              <dt className="text-[10px] font-medium text-slate-500 dark:text-slate-400">{f.label}</dt>
              <dd className="break-words text-xs @max-[20rem]:text-[11px] leading-snug font-semibold text-slate-800 dark:text-slate-100">
                {f.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {children && <div className="mt-2 empty:hidden">{children}</div>}
      {footer && (
        <div className="mt-2 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-1.5">{footer}</div>
      )}
    </div>
  );
}
