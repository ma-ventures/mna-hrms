/*
 * Layout of the pages whose main content is a table or a long list: the page is exactly
 * one screen tall, everything above the list keeps its own height, and the list card
 * takes the rest. Only the rows scroll. `.page-fill` is in index.css.
 */

/** The page root. */
export const PAGE_FILL = 'page-fill flex flex-col gap-2.5 sm:gap-4 [&>*]:shrink-0';

/** The card holding the list. The minimum keeps rows readable when the screen is very
 *  short or a lot sits above the card; the page itself scrolls then. */
export const FILL_CARD =
  'flex-1 !shrink min-h-[24rem] sm:min-h-[18rem] flex flex-col bg-white dark:bg-[#0f172a] rounded-lg border border-slate-200/80 dark:border-slate-800 shadow-xs overflow-hidden';

/** The scrolling part of a FILL_CARD that is not a DataTable. */
export const FILL_SCROLL = 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden';
