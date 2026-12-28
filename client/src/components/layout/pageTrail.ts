/** Sent with menu clicks (and the tour's page changes): these start fresh, with no back arrow. */
export const FROM_MENU = { fromMenu: true };

export interface VisitedPage {
  page: string;
  /** The page's full address, with its tab and filters. */
  url: string;
}

/** The pages someone came through by links inside pages, for the header's back arrow. */
export interface PageTrail {
  key: string;
  page: string;
  url: string;
  visited: VisitedPage[];
  /** The list as it was at each browser history entry, for the browser's Back and Forward. */
  saved: Record<string, VisitedPage[]>;
}

export interface PageVisit {
  key: string;
  page: string;
  url: string;
  type: 'PUSH' | 'REPLACE' | 'POP';
  state: unknown;
}

function visitedAfter(trail: PageTrail, { key, page, type, state }: PageVisit): VisitedPage[] {
  if (page === '/dashboard' || (state as { fromMenu?: boolean } | null)?.fromMenu) return [];
  if (type === 'POP') return trail.saved[key] ?? [];
  // Only the tab, filters or state changed.
  if (page === trail.page) return trail.visited;
  // Going back to a page on the list takes it and everything after it off.
  const index = trail.visited.findIndex((v) => v.page === page);
  if (index >= 0) return trail.visited.slice(0, index);
  // A redirect, or going up from a page to the list it belongs to, is not a step further in.
  if (type === 'REPLACE' || trail.page.startsWith(`${page}/`)) return trail.visited;
  return [...trail.visited, { page: trail.page, url: trail.url }];
}

export function nextTrail(trail: PageTrail, visit: PageVisit): PageTrail {
  const visited = visitedAfter(trail, visit);
  const { key, page, url } = visit;
  return { key, page, url, visited, saved: { ...trail.saved, [key]: visited } };
}
