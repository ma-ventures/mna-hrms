import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { UserRole } from '../../modules/auth';
import { onStepPage, TOUR_ROLES, TOUR_STEPS, tourText, type TourStep } from './tourSteps';
import { FROM_MENU } from './pageTrail';
import { wantsHomeTour } from '../../modules/onboarding/firstLogin';

const CARD_WIDTH = 340;
const CARD_HEIGHT = 220;
const GAP = 14;
const DESKTOP_WIDTH = 1024; // below this width a bottom bar replaces the side menu
const DOCK_MARGIN = 12; // space between the card and the screen edge on a small screen
const SPOT_PAD = 6; // the spotlight is this much larger than the item on every side
const FIND_TIMEOUT_MS = 5000; // how long to wait for a page to load its content
const PAGE_LOAD_MS = 2500; // a page open for less than this may still be adding its parts
const TAB_LOAD_MS = 400; // the same for a tab, on top of any loading it shows
const SETTLE_MS = 350; // after opening a page: lets its enter animation finish before measuring
const SAME_PAGE_SETTLE_MS = 40; // same page: only wait for the scroll to apply
const CLOSE_MS = 180; // matches .tour-closing in index.css
const MOVE_MS = 340; // matches the spotlight glide in index.css
const PAGE_GLIDE_MS = 420; // the page scrolling to the item
const SWIPE_GLIDE_MS = 520; // then the swipe strip moving to its card, plus a little for each card it passes
const SWIPE_EXTRA_MS = 180;

const storageKey = (userId: string) => `mna_tour_done:${userId}`;
/** Separate from storageKey: using the Tour button during induction must not use up this tour. */
const homeTourKey = (userId: string) => `mna_home_tour_done:${userId}`;

type TourMode = 'page' | 'home';

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Phones and tablets: there is no side menu, only the bottom bar. */
const isSmall = () => window.innerWidth < DESKTOP_WIDTH;
/** The card then sits across the bottom or top of the screen. A phone on its side is too low for that. */
const isDocked = () => isSmall() && window.innerHeight >= 520;

/** The element a step points at. For an item in the hidden side menu: the page's name, or the bottom bar's Menu button. */
function targetOf(step: TourStep): Element | null {
  const el = step.find?.() ?? null;
  if (!el || !isSmall() || !el.closest('aside') || el.closest('main')) return el;
  return document.querySelector(`[data-tour="${step.path ? 'page-title' : 'menu-button'}"]`);
}

/**
 * The element's rectangle. A card in a phone's swipe strip is shrunk and shifted by its slide-in
 * effect until it is in place, so for those it is the rectangle they have at rest.
 */
function rectOf(el: Element): { top: number; bottom: number; left: number; right: number; width: number; height: number } {
  const r = el.getBoundingClientRect();
  const strip = el.closest('.swipe-row');
  const page = el.closest('main');
  if (!strip || !page || !(el instanceof HTMLElement) || !scrolls(getComputedStyle(strip).overflowX)) return r;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== page) {
    y += node.offsetTop; // layout position: transforms are not in it
    node = node.offsetParent as HTMLElement | null;
  }
  if (!node) return r;
  const top = page.getBoundingClientRect().top + y - page.scrollTop;
  const width = el.offsetWidth;
  const height = el.offsetHeight;
  const left = (r.left + r.right - width) / 2; // it shrinks around its middle
  return { top, bottom: top + height, left, right: left + width, width, height };
}

/** Position of the element, cut to the part that is on screen. */
function boxOf(el: Element): Box | null {
  const r = rectOf(el);
  if (r.width === 0 || r.height === 0) return null;
  const top = Math.max(r.top, 8);
  const left = Math.max(r.left, 8);
  const bottom = Math.min(r.bottom, window.innerHeight - 8);
  const right = Math.min(r.right, window.innerWidth - 8);
  if (bottom <= top || right <= left) return null;
  return { top, left, width: right - left, height: bottom - top };
}

/** What the card takes up on a small screen: its height, and the notch / home bar of the phone. */
interface Dock {
  height: number;
  insetTop: number;
  insetBottom: number;
}

/**
 * Small screens: puts the card at the bottom or the top, whichever leaves more of the item
 * showing, and cuts the item's box only where the card would still cover it.
 */
function dockAround(box: Box, dock: Dock): { atTop: boolean; box: Box } {
  const space = DOCK_MARGIN + dock.height + GAP + SPOT_PAD;
  const end = box.top + box.height;
  const endAbove = Math.min(end, window.innerHeight - dock.insetBottom - space); // card at the bottom
  const startBelow = Math.max(box.top, dock.insetTop + space); // card at the top
  const atTop = end - startBelow > endAbove - box.top;
  const top = atTop ? startBelow : box.top;
  return { atTop, box: { ...box, top, height: Math.max(0, (atTop ? end : endAbove) - top) } };
}

/**
 * Brings the element into view by scrolling only the scroll areas around it, inner first
 * (e.g. a list, then the page). scrollIntoView is avoided because it also moves the whole app shell.
 */
function scrollWithin(el: Element) {
  for (let area = el.parentElement; area && area !== document.body; area = area.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(area);
    if (scrolls(overflowY) && area.scrollHeight > area.clientHeight) scrollArea(area, el);
    if (scrolls(overflowX) && area.scrollWidth > area.clientWidth) scrollSideways(area, el);
  }
}

const scrolls = (overflow: string) => overflow === 'auto' || overflow === 'scroll';

/** Only when part of the element is cut off at the side. */
function scrollSideways(area: Element, el: Element) {
  const er = rectOf(el);
  const ar = area.getBoundingClientRect();
  if (er.left >= ar.left && er.right <= ar.right) return;
  const by = er.width < ar.width ? er.left - ar.left - (ar.width - er.width) / 2 : er.left - ar.left - 8;
  // 'instant': a swipe strip scrolls smoothly by default, and would be measured halfway there.
  area.scrollTo({ left: area.scrollLeft + by, behavior: 'instant' });
}

function scrollArea(area: Element, el: Element) {
  const er = rectOf(el);
  const ar = area.getBoundingClientRect();
  const offset = er.top - ar.top + area.scrollTop;
  // A phone has the card across the bottom, so the element goes to the top.
  const tall = isDocked() || er.height > area.clientHeight * 0.7;
  const top = tall ? offset - 12 : offset - (area.clientHeight - er.height) / 2;
  area.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
}

/** Scrolls one area at an even pace the eye can follow. Returns a function that ends it early. */
function glideArea(area: HTMLElement, to: { left: number; top: number }, ms: number, done: () => void): () => void {
  const from = { left: area.scrollLeft, top: area.scrollTop };
  // Snapping would pull every frame back to the nearest card.
  const snap = area.style.scrollSnapType;
  area.style.scrollSnapType = 'none';
  const began = performance.now();
  let frame = 0;
  const tick = () => {
    const t = Math.min(1, (performance.now() - began) / ms);
    const eased = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2; // slow start, slow stop
    area.scrollTo({
      left: from.left + (to.left - from.left) * eased,
      top: from.top + (to.top - from.top) * eased,
      behavior: 'instant',
    });
    if (t < 1) {
      frame = requestAnimationFrame(tick);
      return;
    }
    area.style.scrollSnapType = snap;
    done();
  };
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    area.style.scrollSnapType = snap;
  };
}

/**
 * Glides the element into view in moves the user can follow: first the page scrolls to the right
 * place, then the swipe strip slides past its other cards to this one. That shows where the card
 * sits. Returns the box it will end up in, so that the spotlight can already wait there, and calls
 * `done` once everything has stopped. `stop` ends it early.
 */
function glideTo(el: Element, done: () => void): { box: Box | null; stop: () => void } {
  const areas: HTMLElement[] = [];
  for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) areas.push(a);
  const positions = () => areas.map((a) => ({ left: a.scrollLeft, top: a.scrollTop }));
  const from = positions();
  // Go there, measure, and come back: all before the browser paints, so nothing is seen.
  scrollWithin(el);
  const box = boxOf(el);
  const to = positions();
  const moves = areas
    .map((area, i) => ({ area, from: from[i], to: to[i] }))
    .filter((m) => Math.abs(m.from.left - m.to.left) > 1 || Math.abs(m.from.top - m.to.top) > 1)
    .reverse(); // the page first, what is inside it after
  let end = () => {};
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) moves.length = 0;
  for (const m of moves) m.area.scrollTo({ ...m.from, behavior: 'instant' });
  const next = () => {
    const m = moves.shift();
    if (!m) return done();
    const cards = Math.abs(m.to.left - m.from.left) / Math.max(1, m.area.clientWidth);
    const ms = cards > 0.05 ? SWIPE_GLIDE_MS + SWIPE_EXTRA_MS * Math.max(0, Math.round(cards) - 1) : PAGE_GLIDE_MS;
    end = glideArea(m.area, m.to, ms, next);
  };
  next();
  return { box, stop: () => end() };
}

const TAB_ATTR = 'data-tour-tab';
const findTab = (name: string) => document.querySelector<HTMLElement>(`main [${TAB_ATTR}="${name}"]`);
const isOpen = (tab: Element) => tab.hasAttribute('data-tour-on');
/** False when the page shows no tabs of this group to this user (e.g. Recruitment for a Team Leader):
 *  its only section is then already on screen. */
const hasTabGroup = (name: string) => !!document.querySelector(`main [${TAB_ATTR}^="${name.split(':')[0]}:"]`);
/** The page is still loading: a table says so, or a refresh icon is spinning. */
const pageBusy = () => !!document.querySelector('main [aria-busy="true"], main .animate-spin');

/**
 * Full-screen shape with a rounded hole over the highlighted element (even-odd fill),
 * used as the clip-path of the grey layer. The command list is the same for every
 * hole (a zero-size one included), so the browser can animate between steps.
 */
function holePath(spot: { top: number; left: number; width: number; height: number; borderRadius: number }) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const { top: y, left: x, width: w, height: h } = spot;
  const r = Math.min(spot.borderRadius, w / 2, h / 2);
  const hole =
    `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}` +
    `A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}` +
    `V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
  return `path(evenodd, "M0 0H${vw}V${vh}H0Z${hole}")`;
}

function cardPosition(box: Box | null): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top: number;
  let left: number;
  if (!box) {
    top = vh / 2 - CARD_HEIGHT / 2;
    left = vw / 2 - CARD_WIDTH / 2;
  } else if (box.left + box.width + GAP + CARD_WIDTH <= vw) {
    top = box.top; // right of the element
    left = box.left + box.width + GAP;
  } else if (box.top + box.height + GAP + CARD_HEIGHT <= vh) {
    top = box.top + box.height + GAP; // below it
    left = box.left + box.width - CARD_WIDTH;
  } else if (box.top - GAP - CARD_HEIGHT >= 0) {
    top = box.top - GAP - CARD_HEIGHT; // above it
    left = box.left + box.width - CARD_WIDTH;
  } else if (box.left - GAP - CARD_WIDTH >= 0) {
    top = box.top; // left of it
    left = box.left - GAP - CARD_WIDTH;
  } else {
    top = box.top + box.height - CARD_HEIGHT - 16; // inside its bottom-right corner
    left = box.left + box.width - CARD_WIDTH - 16;
  }
  return {
    top: Math.max(12, Math.min(top, vh - CARD_HEIGHT - 12)),
    left: Math.max(12, Math.min(left, vw - CARD_WIDTH - 12)),
  };
}

interface WelcomeTourProps {
  userId: string;
  firstName: string;
  /** The role whose pages are on screen (EMPLOYEE while in employee view). */
  role: UserRole;
  roleTitle: string;
  /** Increase this number to start the tour from the top-bar button. */
  startSignal: number;
}

/**
 * Portal walkthrough. It opens by itself only on the user's very first
 * sign-in, once, showing the main parts of the portal (menu, bell, Tour
 * button, sign out). After that only the Tour button opens it, and it then
 * explains the page that is open, in a few steps.
 */
export function WelcomeTour({ userId, firstName, role, roleTitle, startSignal }: WelcomeTourProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [steps, setSteps] = useState<TourStep[] | null>(null);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [ready, setReady] = useState(false);
  const [isPageTour, setIsPageTour] = useState(false);
  /** The step the card is showing. It changes only once the next target is found,
   *  so the old text stays put (dimmed) while the next page loads. */
  const [shown, setShown] = useState<{ step: TourStep; index: number } | null>(null);
  const [closing, setClosing] = useState(false);
  /** True while the spotlight glides: the blur is dropped then, it's too costly to redraw every frame. */
  const [moving, setMoving] = useState(false);
  const direction = useRef(1);
  const startPath = useRef('/dashboard');
  /** Tabs that were open before the tour switched them, to put back at the end. */
  const tabsBefore = useRef<string[]>([]);
  /** Looking through the page and its tabs, before the first step shows. */
  const [preparing, setPreparing] = useState(false);
  const isPreparing = useRef(false);
  const nextButton = useRef<HTMLButtonElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [dock, setDock] = useState<Dock>({ height: 220, insetTop: 0, insetBottom: 0 });
  // The card's height changes with its text: measured before each paint, so nothing jumps.
  useLayoutEffect(() => {
    if (!overlay.current || !card.current) return;
    const { paddingTop, paddingBottom } = getComputedStyle(overlay.current);
    const next = {
      height: card.current.offsetHeight,
      insetTop: parseFloat(paddingTop) || 0,
      insetBottom: parseFloat(paddingBottom) || 0,
    };
    setDock((d) =>
      d.height === next.height && d.insetTop === next.insetTop && d.insetBottom === next.insetBottom ? d : next,
    );
  });
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;
  const pageOpenedAt = useRef(0);
  useEffect(() => {
    pageOpenedAt.current = Date.now();
  }, [location.pathname]);
  const startTimer = useRef(0);
  useEffect(
    () => () => {
      window.clearTimeout(startTimer.current);
      isPreparing.current = false;
    },
    [],
  );

  const allowed = TOUR_ROLES.includes(role); // automatic tour after the induction only

  /** Opens a tab of the page, remembering the one that was open in the same group. */
  const openTab = useCallback((tab: HTMLElement) => {
    const group = [...(tab.parentElement?.querySelectorAll(`[${TAB_ATTR}]`) ?? [])];
    const names = group.map((t) => t.getAttribute(TAB_ATTR) ?? '');
    const before = group.findIndex(isOpen);
    if (before >= 0 && !names.some((n) => tabsBefore.current.includes(n))) tabsBefore.current.push(names[before]);
    tab.click();
  }, []);

  const restoreTabs = useCallback(() => {
    for (const name of tabsBefore.current) {
      const tab = findTab(name);
      if (tab && !isOpen(tab)) tab.click();
    }
    tabsBefore.current = [];
  }, []);

  /**
   * Walks through the steps before the tour opens, tabs included, and passes on only those whose
   * part is on the page for this user. The step count is then right from the first step to the last.
   */
  const prepare = useCallback((list: TourStep[], done: (found: TourStep[]) => void) => {
    const found: TourStep[] = [];
    let i = 0;
    let openedTab = '';
    let currentTab = document.querySelector(`main [${TAB_ATTR}][data-tour-on]`)?.getAttribute(TAB_ATTR) ?? undefined;
    let settledAt = pageOpenedAt.current + PAGE_LOAD_MS;
    let giveUpAt = Date.now() + FIND_TIMEOUT_MS;
    isPreparing.current = true;

    const look = () => {
      if (pathRef.current !== startPath.current) {
        // The user went to another page meanwhile.
        isPreparing.current = false;
        tabsBefore.current = [];
        setPreparing(false);
        return;
      }
      const wait = () => {
        setPreparing(true);
        startTimer.current = window.setTimeout(look, 60);
      };
      for (; i < list.length; i++) {
        const step = list[i];
        if (!step.optional) {
          found.push(step);
          continue;
        }
        const tab = step.tab ? findTab(step.tab) : null;
        if (step.tab && tab && !isOpen(tab)) {
          if (openedTab !== step.tab) {
            openedTab = step.tab;
            settledAt = Date.now() + TAB_LOAD_MS;
            giveUpAt = Date.now() + FIND_TIMEOUT_MS;
            openTab(tab);
          }
          if (Date.now() < giveUpAt) return wait();
          continue;
        }
        if (step.tab && tab) currentTab = step.tab;
        const reachable = !step.tab || !!tab || !hasTabGroup(step.tab);
        if (reachable && targetOf(step)) {
          // Remember the tab it was seen in, so that Back from another tab finds it again.
          found.push(step.path && !step.tab && currentTab ? { ...step, tab: currentTab } : step);
        } else if (Date.now() < settledAt || (pageBusy() && Date.now() < giveUpAt)) {
          return wait();
        }
      }
      isPreparing.current = false;
      restoreTabs();
      done(found);
    };
    look();
  }, [openTab, restoreTabs]);

  const start = useCallback((mode: TourMode) => {
    if (isPreparing.current) return;
    const forRole = TOUR_STEPS.filter((s) => tourText(s, role) !== '');
    const pageOnly = mode === 'page';
    // Tour button: the steps of the page that is open.
    const pageSteps = pageOnly ? forRole.filter((s) => !!s.path && onStepPage(s.path, pathRef.current)) : [];
    // First sign-in, or a page with no steps: the general steps (no page of their own).
    const general = (s: TourStep) => !s.path && (!s.find || s.find());
    // After the induction: the general steps with the home page steps in between
    // (welcome, menu, the dashboard's parts, then bell, Tour button, sign out).
    const list =
      mode === 'home'
        ? forRole.filter((s) => (s.path ? s.path === '/dashboard' : general(s)))
        : pageSteps.length > 0
          ? pageSteps
          : forRole.filter(general);
    setIsPageTour(pageSteps.length > 0);
    startPath.current = pathRef.current;
    direction.current = 1;
    tabsBefore.current = [];
    setIndex(0);
    setReady(false);
    setShown(null);
    setBox(null);
    setClosing(false);
    setMoving(false);
    setSteps(null);
    window.clearTimeout(startTimer.current);
    prepare(list, setSteps);
  }, [role, prepare]);

  // Opens by itself once, when a new joiner reaches the dashboard after passing
  // the induction's Grand Final Quiz (the result page sends HOME_TOUR_STATE).
  const homeTour = location.pathname === '/dashboard' && wantsHomeTour(location.state);
  useEffect(() => {
    if (!homeTour) return;
    const clearFlag = () =>
      // Drop the flag from history so a reload or Back does not ask again.
      navigate(location.pathname + location.search, { replace: true, state: null });
    if (!allowed || localStorage.getItem(homeTourKey(userId))) {
      clearFlag();
      return;
    }
    // Wait for the dashboard to load its cards before pointing at them.
    const timer = window.setTimeout(() => {
      // Mark it seen as soon as it opens: a reload or closed tab mid-tour
      // must not bring it back.
      localStorage.setItem(homeTourKey(userId), '1');
      clearFlag();
      start('home');
    }, 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeTour, userId, allowed]);

  useEffect(() => {
    if (startSignal > 0) start('page'); // the Tour button works for every role
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSignal]);

  const finish = useCallback(() => {
    localStorage.setItem(storageKey(userId), '1');
    restoreTabs();
    setPreparing(false);
    setClosing(true); // fade out first, then unmount
    window.setTimeout(() => {
      setSteps(null);
      setIndex(0);
      setShown(null);
      setBox(null);
      setClosing(false);
      if (pathRef.current !== startPath.current) navigate(startPath.current, { state: FROM_MENU });
    }, CLOSE_MS);
  }, [userId, navigate, restoreTabs]);

  const go = useCallback(
    (delta: number) => {
      if (!ready) return; // ignore double clicks while the next step loads
      direction.current = delta;
      setReady(false);
      setIndex((i) => i + delta);
    },
    [ready],
  );

  // A tab may put the cursor in its own search box: keep Enter on the tour's button.
  useEffect(() => {
    if (ready) nextButton.current?.focus({ preventScroll: true });
  }, [ready]);

  const step = steps ? steps[index] : undefined;

  // Small screens: spare room under the page while the tour is open, so that the last items can
  // also scroll up clear of the card. Must run before the step below scrolls to its item.
  useEffect(() => {
    const page = document.querySelector<HTMLElement>('main');
    if (!steps || !page || !isDocked()) return;
    const before = page.style.paddingBottom;
    page.style.paddingBottom = '50dvh';
    return () => {
      page.style.paddingBottom = before;
    };
  }, [steps]);

  // Open the step's page, wait for its element, then point at it.
  useEffect(() => {
    if (!steps) return;
    if (!step) {
      finish(); // walked past either end
      return;
    }
    let cancelled = false;
    let timer = 0;
    // A step on a page with a variable part (/employees/:id) is only shown while that page is open.
    const changesPage = !!step.path && !step.path.includes(':') && !onStepPage(step.path, pathRef.current);
    if (changesPage) navigate(step.path!, { state: FROM_MENU });

    const began = Date.now();
    let switchedTab = false;
    let stopGlide = () => {};
    const show = (el: Element | null) => {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        const began = performance.now();
        const settle = () => {
          // Not before the spotlight itself has arrived.
          timer = window.setTimeout(() => {
            if (cancelled) return;
            setMoving(false);
            const now = el ? targetOf(step) : null;
            if (!now) return;
            // Something may have loaded meanwhile and moved it: line up exactly.
            scrollWithin(now);
            setBox(boxOf(now));
          }, Math.max(0, MOVE_MS - (performance.now() - began)));
        };
        setMoving(true);
        if (el) {
          const glide = glideTo(el, settle);
          stopGlide = glide.stop;
          setBox(glide.box);
        } else {
          setBox(null);
          settle();
        }
        setShown({ step, index });
        setReady(true);
        setPreparing(false);
      }, el ? (changesPage || switchedTab ? SETTLE_MS : SAME_PAGE_SETTLE_MS) : 0);
    };
    const look = () => {
      if (cancelled) return;
      if (!step.find) return show(null);
      const onPage = !step.path || onStepPage(step.path, pathRef.current);
      const tab = onPage && step.tab ? findTab(step.tab) : null;
      if (tab && !isOpen(tab) && !switchedTab) {
        switchedTab = true;
        openTab(tab);
      }
      const inPlace = onPage && (!step.tab || (tab ? isOpen(tab) : !hasTabGroup(step.tab)));
      const el = inPlace ? targetOf(step) : null;
      if (el) return show(el);
      // The part was there when the tour started. If it has gone since, the step still shows, in the
      // centre: dropping it would change the step count.
      if (Date.now() - began < FIND_TIMEOUT_MS) timer = window.setTimeout(look, 150);
      else show(null);
    };
    look();
    return () => {
      cancelled = true;
      stopGlide();
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, index]);

  useEffect(() => {
    if (!steps) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'ArrowLeft' && index > 0) go(-1);
    };
    const onResize = () => {
      const el = step ? targetOf(step) : null;
      setBox(el ? boxOf(el) : null);
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [steps, step, finish, go, index]);

  // Escape also stops the tour while it is still being prepared.
  useEffect(() => {
    if (!preparing || steps) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      window.clearTimeout(startTimer.current);
      isPreparing.current = false;
      restoreTabs();
      setPreparing(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [preparing, steps, restoreTabs]);

  // Covers the page while its tabs are opened one after another. Same outer element as the
  // tour below, so the tour takes over without fading in again.
  if (preparing && !shown) {
    return (
      <div className="tour-overlay fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Portal tour">
        <div className="absolute inset-0 bg-slate-900/70 backdrop-blur-md" />
        <div
          role="status"
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-60 bg-white dark:bg-[#0f172a] rounded-lg shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
        >
          <div className="h-1 bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
            <div className="tour-loading-bar absolute inset-y-0 w-2/5 bg-amber-400/80 rounded-full" />
          </div>
          <p className="p-4 text-center text-sm font-bold text-slate-900 dark:text-white">Preparing the tour…</p>
        </div>
      </div>
    );
  }

  if (!steps || !step) return null;
  // Nothing on screen until the first item is found: the layer then fades in with its
  // hole already on that item. Showing it earlier flashed the whole page undimmed while
  // the spotlight grew out of the middle of the screen.
  if (!shown) return null;

  const isFirst = index === 0;
  const isLast = index >= steps.length - 1;
  const docked = isDocked();
  // Small screens: at the bottom, or at the top when more of the highlighted item shows that way.
  const placed = docked && box ? dockAround(box, dock) : null;
  const dockTop = !!placed?.atTop;
  const hole = placed ? placed.box : box;
  const cardStyle: CSSProperties = !docked
    ? { ...cardPosition(box), width: CARD_WIDTH }
    : dockTop
      ? { left: DOCK_MARGIN, right: DOCK_MARGIN, top: DOCK_MARGIN + dock.insetTop }
      : { left: DOCK_MARGIN, right: DOCK_MARGIN, bottom: DOCK_MARGIN + dock.insetBottom };
  // With no target the spotlight shrinks to a point in the middle, so the whole
  // screen dims; with one it glides to it. It never unmounts between steps.
  const spot = hole
    ? {
        top: hole.top - SPOT_PAD,
        left: hole.left - SPOT_PAD,
        width: hole.width + SPOT_PAD * 2,
        height: hole.height + SPOT_PAD * 2,
        borderRadius: 12,
      }
    : { top: window.innerHeight / 2, left: window.innerWidth / 2, width: 0, height: 0, borderRadius: 9999 };
  const view = shown ?? { step, index };
  const progress = ((view.index + 1) / steps.length) * 100;
  const greetView = view.index === 0 && !isPageTour; // name and role only on the first-login tour

  return (
    <div
      ref={overlay}
      // The padding only carries the phone's notch and home bar sizes, read above.
      style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
      className={`tour-overlay fixed inset-0 z-[100] ${closing ? 'tour-closing' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label="Portal tour"
    >
      {/* Everything except the highlighted item: darkened, greyed out and softly blurred. */}
      <div className={`tour-dim absolute inset-0 ${moving ? 'tour-dim-moving' : ''}`} style={{ clipPath: holePath(spot) }} />
      <div
        className={`tour-spotlight absolute border-2 pointer-events-none ${
          box ? (ready ? 'border-amber-400 tour-spotlight-pulse' : 'border-amber-400/40') : 'border-transparent'
        }`}
        style={spot}
      />

      {(
        <div
          ref={card}
          key={docked ? (dockTop ? 'top' : 'bottom') : 'beside'}
          className="tour-card absolute max-lg:mx-auto max-lg:max-w-md bg-white dark:bg-[#0f172a] rounded-lg shadow-2xl border border-slate-200 dark:border-slate-700 overflow-hidden"
          style={cardStyle}
        >
          {/* Progress, or a moving bar while the next page loads */}
          <div className="h-1 bg-slate-100 dark:bg-slate-800 relative overflow-hidden">
            {ready ? (
              <div
                className="h-full bg-amber-400 transition-[width] duration-500 ease-out"
                style={{ width: `${progress}%` }}
              />
            ) : (
              <div className="tour-loading-bar absolute inset-y-0 w-2/5 bg-amber-400/80 rounded-full" />
            )}
          </div>

          <div className={`p-4 transition-opacity duration-200 ${ready ? 'opacity-100' : 'opacity-50'}`}>
            <div
              key={view.index}
              className={direction.current < 0 ? 'tour-content-back' : 'tour-content-next'}
            >
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-600">
                Step {view.index + 1} of {steps.length}
              </p>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-1">
                {greetView ? `${view.step.title}, ${firstName}` : view.step.title}
              </h4>
              {greetView && (
                <p className="text-xs font-semibold text-[#072b53] dark:text-blue-300 mt-1.5">
                  You are signed in as {roleTitle}.
                </p>
              )}
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
                {tourText(view.step, role, isSmall())}
              </p>
            </div>

            <div className="flex items-center justify-between mt-4">
              <button
                type="button"
                onClick={finish}
                className="max-lg:py-2.5 max-lg:pr-3 text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer transition-colors"
              >
                {isLast ? 'Close' : 'Skip tour'}
              </button>
              <div className="flex items-center gap-2">
                {!isFirst && (
                  <button
                    type="button"
                    onClick={() => go(-1)}
                    disabled={!ready}
                    className="px-3 py-1.5 max-lg:px-4 max-lg:py-2.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer transition-all hover:bg-slate-50 dark:hover:bg-slate-800 active:scale-95 disabled:cursor-wait"
                  >
                    Back
                  </button>
                )}
                <button
                  ref={nextButton}
                  type="button"
                  autoFocus
                  onClick={() => (isLast ? finish() : go(1))}
                  disabled={!ready}
                  className="px-3.5 py-1.5 max-lg:px-5 max-lg:py-2.5 rounded-lg bg-[#072b53] text-white text-xs font-bold cursor-pointer transition-all hover:bg-[#0f3d75] hover:shadow-md active:scale-95 disabled:cursor-wait"
                >
                  {isLast ? 'Got it' : 'Next'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
