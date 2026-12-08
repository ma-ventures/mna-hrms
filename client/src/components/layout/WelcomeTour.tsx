import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { UserRole } from '../../modules/auth';
import { TOUR_ROLES, TOUR_STEPS, tourText, type TourStep } from './tourSteps';

const CARD_WIDTH = 340;
const CARD_HEIGHT = 220;
const GAP = 14;
const MIN_SCREEN_WIDTH = 1024; // the side menu is hidden below this width
const FIND_TIMEOUT_MS = 5000; // how long to wait for a page to load its content
const SETTLE_MS = 450; // lets the page-enter animation finish before measuring

const storageKey = (userId: string) => `mna_tour_done:${userId}`;

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Position of the element, cut to the part that is on screen. */
function boxOf(el: Element): Box | null {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) return null;
  const top = Math.max(r.top, 8);
  const left = Math.max(r.left, 8);
  const bottom = Math.min(r.bottom, window.innerHeight - 8);
  const right = Math.min(r.right, window.innerWidth - 8);
  if (bottom <= top || right <= left) return null;
  return { top, left, width: right - left, height: bottom - top };
}

/**
 * Brings the element into view by scrolling only its own scroll area.
 * scrollIntoView is avoided because it also moves the whole app shell.
 */
function scrollWithin(el: Element) {
  let area = el.parentElement;
  while (area) {
    const overflow = getComputedStyle(area).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && area.scrollHeight > area.clientHeight) break;
    area = area.parentElement;
  }
  if (!area) return;
  const er = el.getBoundingClientRect();
  const ar = area.getBoundingClientRect();
  const offset = er.top - ar.top + area.scrollTop;
  const tall = er.height > area.clientHeight * 0.7;
  const top = tall ? offset - 12 : offset - (area.clientHeight - er.height) / 2;
  area.scrollTo({ top: Math.max(0, top) });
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
 * Portal walkthrough. On first sign-in it shows the main parts of the portal
 * (menu, bell, Tour button, sign out). The Tour button explains only the page
 * that is open, in a few steps.
 */
export function WelcomeTour({ userId, firstName, role, roleTitle, startSignal }: WelcomeTourProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const [steps, setSteps] = useState<TourStep[] | null>(null);
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [ready, setReady] = useState(false);
  const [isPageTour, setIsPageTour] = useState(false);
  const direction = useRef(1);
  const startPath = useRef('/dashboard');
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;

  const allowed = TOUR_ROLES.includes(role);

  const start = useCallback((pageOnly: boolean) => {
    const forRole = TOUR_STEPS.filter((s) => tourText(s, role) !== '');
    // Tour button: the steps of the page that is open.
    const pageSteps = pageOnly ? forRole.filter((s) => s.path === pathRef.current) : [];
    // First sign-in, or a page with no steps: the general steps (no page of their own).
    const list = pageSteps.length > 0 ? pageSteps : forRole.filter((s) => !s.path && (!s.find || s.find()));
    setIsPageTour(pageSteps.length > 0);
    startPath.current = pathRef.current;
    direction.current = 1;
    setIndex(0);
    setReady(false);
    setSteps(list);
  }, [role]);

  useEffect(() => {
    if (!allowed || window.innerWidth < MIN_SCREEN_WIDTH) return;
    if (localStorage.getItem(storageKey(userId))) return;
    // Wait for the page to settle before pointing at things.
    const timer = window.setTimeout(() => start(false), 900);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, allowed]);

  useEffect(() => {
    if (startSignal > 0 && allowed) start(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSignal]);

  const finish = useCallback(() => {
    localStorage.setItem(storageKey(userId), '1');
    setSteps(null);
    setIndex(0);
    if (pathRef.current !== startPath.current) navigate(startPath.current);
  }, [userId, navigate]);

  const go = useCallback(
    (delta: number) => {
      direction.current = delta;
      setReady(false);
      setIndex((i) => i + delta);
    },
    [],
  );

  const step = steps ? steps[index] : undefined;

  // Open the step's page, wait for its element, then point at it.
  useEffect(() => {
    if (!steps) return;
    if (!step) {
      finish(); // walked past either end
      return;
    }
    let cancelled = false;
    let timer = 0;
    if (step.path && pathRef.current !== step.path) navigate(step.path);

    const began = Date.now();
    const show = (el: Element | null) => {
      if (el) {
        scrollWithin(el);
      }
      timer = window.setTimeout(() => {
        if (cancelled) return;
        setBox(el ? boxOf(el) : null);
        setReady(true);
      }, el ? SETTLE_MS : 0);
    };
    const look = () => {
      if (cancelled) return;
      if (!step.find) return show(null);
      const onPage = !step.path || pathRef.current === step.path;
      const el = onPage ? step.find() : null;
      if (el) return show(el);
      if (Date.now() - began < (step.optional ? 2500 : FIND_TIMEOUT_MS)) {
        timer = window.setTimeout(look, 150);
      } else if (step.optional) {
        // Not on this page for this user: drop the step so the count stays right.
        const back = direction.current < 0;
        setReady(false);
        setSteps((list) => (list ? list.filter((s) => s !== step) : list));
        if (back) setIndex((i) => i - 1);
      } else {
        show(null);
      }
    };
    look();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, index]);

  useEffect(() => {
    if (!steps) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finish();
    };
    const onResize = () => {
      const el = step?.find?.();
      setBox(el ? boxOf(el) : null);
    };
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [steps, step, finish]);

  if (!steps || !step) return null;

  const isFirst = index === 0;
  const greet = isFirst && !isPageTour; // name and role only on the first-login tour
  const isLast = index >= steps.length - 1;
  const cardStyle = cardPosition(box);

  return (
    <div className="fixed inset-0 z-[100]" role="dialog" aria-modal="true" aria-label="Portal tour">
      {ready && box ? (
        <div
          className="absolute rounded-xl border-2 border-amber-400 pointer-events-none transition-all duration-300"
          style={{
            top: box.top - 6,
            left: box.left - 6,
            width: box.width + 12,
            height: box.height + 12,
            boxShadow: '0 0 0 9999px rgba(4, 28, 56, 0.6)',
          }}
        />
      ) : (
        <div className="absolute inset-0 bg-[#041c38]/60" />
      )}

      {ready && (
        <div
          className="absolute bg-white dark:bg-[#0f172a] rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 p-4 transition-all duration-300"
          style={{ ...cardStyle, width: CARD_WIDTH }}
        >
          <p className="text-[10px] font-bold uppercase tracking-wider text-amber-600">
            Step {index + 1} of {steps.length}
          </p>
          <h4 className="text-sm font-bold text-slate-900 dark:text-white mt-1">
            {greet ? `${step.title}, ${firstName}` : step.title}
          </h4>
          {greet && (
            <p className="text-xs font-semibold text-[#072b53] dark:text-blue-300 mt-1.5">
              You are signed in as {roleTitle}.
            </p>
          )}
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
            {tourText(step, role)}
          </p>

          <div className="flex items-center justify-between mt-4">
            <button
              type="button"
              onClick={finish}
              className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              {isLast ? 'Close' : 'Skip tour'}
            </button>
            <div className="flex items-center gap-2">
              {!isFirst && (
                <button
                  type="button"
                  onClick={() => go(-1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Back
                </button>
              )}
              <button
                type="button"
                autoFocus
                onClick={() => (isLast ? finish() : go(1))}
                className="px-3.5 py-1.5 rounded-lg bg-[#072b53] text-white text-xs font-bold cursor-pointer hover:bg-[#0f3d75]"
              >
                {isLast ? 'Got it' : 'Next'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
