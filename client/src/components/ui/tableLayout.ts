/*
 * Layout of the pages whose main content is a table or a long list: the page is exactly
 * one screen tall, everything above the list keeps its own height, and the list card
 * takes the rest. Only the rows scroll. `.page-fill` is in index.css.
 */

/** The page root. */
export const PAGE_FILL = 'page-fill flex flex-col gap-2.5 sm:gap-4 [&>*]:shrink-0';

/** The card holding the list. The minimum keeps rows readable when the screen is very
 *  short or a lot sits above the card; the page itself scrolls then. On phones it runs
 *  edge to edge (`.edge-card` in index.css), so the list gets the full screen width. */
export const FILL_CARD =
  'edge-card flex-1 !shrink min-h-[24rem] sm:min-h-[18rem] flex flex-col bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden';

/** The scrolling part of a FILL_CARD that is not a DataTable. `relative` keeps hidden
 *  (sr-only) labels inside it; otherwise they stretch the page. */
export const FILL_SCROLL = 'relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden';

/** A list that is not a DataTable: on phones its rows are cards like ListCard's, on a grey ground. */
export const PHONE_CARDS = 'max-sm:bg-slate-100/70 dark:max-sm:bg-slate-950/40 max-sm:p-2 max-sm:space-y-2';
export const PHONE_CARD =
  'max-sm:rounded-lg max-sm:border max-sm:border-slate-200 dark:max-sm:border-slate-700 max-sm:bg-white dark:max-sm:bg-[#0f172a] max-sm:shadow-xs';
