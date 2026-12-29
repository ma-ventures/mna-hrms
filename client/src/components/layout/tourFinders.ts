import type { UserRole } from '../../modules/auth';

/**
 * Text for one step. `all` is the fallback; `HR` covers HR Coordinator and HR Admin
 * unless one of them has its own entry. A step with no text for a role is not shown to it.
 */
export type StepText = Partial<Record<UserRole | 'HR' | 'all', string>>;

export interface TourStep {
  /** Page the tour opens before showing this step. */
  path?: string;
  /** Finds the element to point at; none means a card in the centre. */
  find?: () => Element | null;
  /** In-page steps are skipped quietly when their element is not on the page. */
  optional?: boolean;
  /** Section to open first: the `data-tour-tab` value of its button. The tour puts the old one back at the end. */
  tab?: string;
  title: string;
  text: StepText;
  /** Used below 1024px instead of `text`, where the page works differently on a phone. */
  phoneText?: string;
}

// ---------- element finders ----------

/** On screen for the user. The copies a looping SwipeRow keeps at its ends (inert) do not count. */
export const visible = (el: Element) => {
  if (el.closest('[inert]')) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};
const starts = (el: Element, labels: string[]) => {
  // Compared without case: some headings are upper-cased by styling only.
  const t = (el.textContent ?? '').trim().toLowerCase();
  return labels.some((l) => t.startsWith(l.toLowerCase()));
};

export const sel = (selector: string) => () => document.querySelector(selector);
export const nav = (path: string) => sel(`nav [data-tour="${path}"]`);

/** First button in the page whose label starts with one of the given texts. */
export const btn = (...labels: string[]) => () =>
  [...document.querySelectorAll('main button')].find((b) => visible(b) && starts(b, labels)) ?? null;

/** First small piece of text in the page that starts with one of the given texts. */
export const label = (...labels: string[]) => () =>
  [...document.querySelectorAll('main *')].find(
    (el) =>
      el.children.length <= 1 &&
      visible(el) &&
      starts(el, labels) &&
      (el.textContent ?? '').trim().length < Math.max(...labels.map((l) => l.length)) + 14,
  ) ?? null;

export const parent = (find: () => Element | null) => () => find()?.parentElement ?? null;

/** Climbs from the found element to the first surrounding box of at least this size. */
export const grow = (find: () => Element | null, minWidth: number, minHeight: number) => () => {
  let el = find();
  const main = document.querySelector('main');
  while (el && el !== main) {
    const r = el.getBoundingClientRect();
    if (r.width >= minWidth && r.height >= minHeight) return el;
    el = el.parentElement;
  }
  return null;
};

/** A full-width row of cards; on a phone, as wide as most of the page. */
export const row = (find: () => Element | null) => () =>
  grow(find, Math.min(640, (document.querySelector('main')?.clientWidth ?? 640) * 0.8), 60)();

/** The card around a panel whose heading (h2) starts with one of the given texts. */
export const panel = (...titles: string[]) => () =>
  [...document.querySelectorAll('main h2')]
    .find((h) => visible(h) && starts(h, titles))
    ?.closest('.rounded-lg') ?? null;

/** The first visible element carrying this `data-tour` marker. */
export const at = (name: string) => vis(`[data-tour="${name}"]`);

/** The first visible element in the page that matches the selector. */
export function vis(selector: string) {
  return (inside?: Element | null) =>
    [...(inside ? inside.querySelectorAll(selector) : document.querySelectorAll(`main ${selector}`))].find(visible) ?? null;
}

/** A search box, found by how its placeholder starts, with its icon. */
export const search = (placeholder: string) => parent(vis(`input[placeholder^="${placeholder}"]`));

/** A dropdown, found by its accessible label. */
export const dropdown = (name: string) => vis(`button[aria-label^="${name}:"]`);

/** A DataTable (or other list region), found by its accessible label. */
export const list = (name: string) => vis(`[role="region"][aria-label^="${name}"]`);

/** The first of several finders that finds something, e.g. a row of chips or the dropdown phones get instead. */
export const either = (...finds: Array<() => Element | null>) => () => {
  for (const find of finds) {
    const el = find();
    if (el) return el;
  }
  return null;
};

/** One column of a DataTable: its cell in the first row, or the heading while there are no rows.
 *  Where the table shows cards instead (phones), the first card, which holds the same details. */
export const column = (table: string, heading: string) => () => {
  const region = list(table)();
  const named = [...(region?.querySelectorAll('th') ?? [])].filter((h) => starts(h, [heading]));
  const thead = region?.querySelector('thead');
  if (named.length > 0 && thead && !visible(thead)) return vis('tbody tr:first-child > td')(region);
  const th = named.find(visible);
  if (!th) return null;
  const left = th.getBoundingClientRect().left;
  const cells = [...(region?.querySelectorAll('tbody tr:first-child > td') ?? [])];
  return cells.find((c) => visible(c) && Math.abs(c.getBoundingClientRect().left - left) < 2) ?? th;
};

export const pager = vis('nav[aria-label="pagination"]');
export const refreshButton = vis('button[aria-label="Refresh"]');
