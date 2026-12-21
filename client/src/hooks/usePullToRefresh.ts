import { useEffect, useRef, useState, type RefObject } from 'react';
import { getFailedRequestCount } from '../services/httpClient';

/** Stretch (after resistance) needed before letting go refreshes. */
export const PULL_THRESHOLD = 72;
/** The stretch never goes past this, however far the finger travels. */
export const MAX_PULL = 130;
/** Height the page stays pulled down to while refreshing and showing the result. */
export const HOLD_HEIGHT = 56;
/** Shortest time the "Refreshing" state shows, so it never just flickers. */
const MIN_REFRESH_MS = 650;
/** How long the "Updated" / error message stays before the page slides back up. */
const MESSAGE_MS = 1100;
const SETTLE_MS = 280;

export type PullPhase = 'idle' | 'pulling' | 'refreshing' | 'done' | 'error';
export type RefreshOutcome = 'ok' | 'error';

type AnimatedRefresh = (task: () => unknown) => Promise<boolean>;
/** Set by the mounted pull-to-refresh (AppLayout's <main>), so buttons can run the same animation. */
let animatedRefresh: AnimatedRefresh | null = null;

/**
 * Runs `task` (a page's reload) with the pull-to-refresh animation: the page slides down,
 * "Refreshing…" with the blur and glow, then the result, then it slides back up. Resolves
 * true once the task has finished, false when a refresh is already running (nothing done).
 * Returns null when no pull-to-refresh is mounted (the caller should just run the task).
 */
export function requestAnimatedRefresh(task: () => unknown): Promise<boolean> | null {
  return animatedRefresh ? animatedRefresh(task) : null;
}

/** Rubber-band resistance: easy at first, harder the further you pull. */
function resist(dy: number): number {
  return MAX_PULL * (1 - Math.exp(-dy / 180));
}

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * True when the touch started somewhere that should keep its own gesture:
 * a popup/modal (position: fixed) or an inner list that is scrolled down.
 */
function blockedByInnerElement(target: EventTarget | null, container: HTMLElement): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== container) {
    const style = window.getComputedStyle(el);
    if (style.position === 'fixed') return true;
    const scrollsY = /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight;
    if (scrollsY && el.scrollTop > 0) return true;
    el = el.parentElement;
  }
  return false;
}

/**
 * Pull-to-refresh for a scroll container. The installed app (and the mobile
 * browser) only does a native pull-to-refresh when the page itself scrolls;
 * our layout scrolls an inner <main>, so we provide the gesture ourselves.
 *
 * The pull distance changes every frame, so it is NOT React state (that would
 * re-render the whole page 60 times a second and stutter on phones). It is
 * written straight onto the container as CSS variables:
 *   --ptr-pull      how far the page is moved down (px)
 *   --ptr-sag       how far the band's bottom edge sags in the middle (px)
 *   --ptr-progress  0..1 towards the refresh threshold
 * React only hears about the few real changes: phase and "armed".
 */
export function usePullToRefresh(
  containerRef: RefObject<HTMLElement | null>,
  onRefresh: () => Promise<RefreshOutcome>,
  /** Re-attach when this turns true, e.g. once the container is rendered. */
  enabled = true,
) {
  const [phase, setPhase] = useState<PullPhase>('idle');
  const [armed, setArmedState] = useState(false);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    const el = containerRef.current;
    if (!enabled || !el) return;

    let startX = 0;
    let startY = 0;
    let tracking = false; // touch began at the top, gesture not decided yet
    let pulling = false; // vertical pull confirmed (finger still down)
    let current = 0; // the pull shown on screen right now
    let armed = false; // past the threshold
    let busy = false; // refreshing, showing the result, or settling
    let frame = 0;
    const timers: number[] = [];
    let disposed = false;

    const setArmed = (value: boolean) => {
      if (value === armed) return;
      armed = value;
      setArmedState(value);
    };

    const show = (value: number) => {
      current = value;
      const sag = pulling ? Math.min(18, value * 0.22) : 0;
      el.style.setProperty('--ptr-pull', `${value.toFixed(1)}px`);
      el.style.setProperty('--ptr-sag', `${sag.toFixed(1)}px`);
      el.style.setProperty('--ptr-progress', Math.min(1, value / PULL_THRESHOLD).toFixed(3));
    };

    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(() => !disposed && fn(), ms));
    };

    /** Glide the page to `to` px with a soft ease-out. */
    const glideTo = (to: number, done?: () => void) => {
      cancelAnimationFrame(frame);
      const from = current;
      if (reducedMotion() || from === to) {
        show(to);
        done?.();
        return;
      }
      const start = performance.now();
      const step = (now: number) => {
        if (disposed) return;
        const t = Math.min(1, (now - start) / SETTLE_MS);
        const eased = 1 - Math.pow(1 - t, 3);
        show(from + (to - from) * eased);
        if (t < 1) frame = requestAnimationFrame(step);
        else done?.();
      };
      frame = requestAnimationFrame(step);
    };

    const toIdle = () => {
      show(0);
      setArmed(false);
      setPhase('idle');
      busy = false;
    };

    const onStart = (e: TouchEvent) => {
      if (busy || e.touches.length !== 1 || el.scrollTop > 0) return;
      if (blockedByInnerElement(e.target, el)) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
    };

    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!pulling) {
        // Wait for a clear direction: sideways swipes (tables, carousels) and
        // upward scrolls are left alone.
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dy <= 0 || Math.abs(dx) > dy || el.scrollTop > 0) {
          tracking = false;
          return;
        }
        pulling = true;
        cancelAnimationFrame(frame);
        show(0);
        setPhase('pulling');
      }
      if (e.cancelable) e.preventDefault(); // stop the iOS rubber-band bounce
      const distance = resist(Math.max(0, dy));
      const nowArmed = distance >= PULL_THRESHOLD;
      if (nowArmed && !armed) navigator.vibrate?.(8);
      setArmed(nowArmed);
      show(distance);
    };

    const onEnd = () => {
      tracking = false;
      if (!pulling) return;
      pulling = false;
      busy = true;

      if (!armed) {
        show(current); // flattens the sag now that the finger is up
        glideTo(0, toIdle);
        return;
      }

      runRefresh(() => onRefreshRef.current());
    };

    /** Hold the page down showing "Refreshing…", run the task, show the result, slide back up. */
    const runRefresh = (task: () => Promise<RefreshOutcome>) => {
      busy = true;
      setPhase('refreshing');
      glideTo(HOLD_HEIGHT);
      const started = Date.now();
      const finish = (outcome: RefreshOutcome) => {
        const wait = Math.max(0, MIN_REFRESH_MS - (Date.now() - started));
        later(() => {
          setPhase(outcome === 'ok' ? 'done' : 'error');
          later(() => glideTo(0, toIdle), MESSAGE_MS);
        }, wait);
      };
      // Start the reload after the page has settled into place, so the two don't fight.
      later(() => task().then(finish, () => finish('error')), SETTLE_MS);
    };

    // A Refresh button (useRefresh, phones) runs its page's own reload with this animation.
    const requestRefresh: AnimatedRefresh = (task) =>
      new Promise<boolean>((resolve) => {
        if (busy || disposed) {
          resolve(false);
          return;
        }
        busy = true;
        const begin = () =>
          runRefresh(async () => {
            // Pages' loaders report their own errors and don't throw, so a failed request
            // during the reload also counts as an error (same as the pull gesture).
            const failedBefore = getFailedRequestCount();
            try {
              await task();
              return getFailedRequestCount() > failedBefore ? 'error' : 'ok';
            } catch {
              return 'error';
            } finally {
              resolve(true);
            }
          });
        if (el.scrollTop > 0) {
          // Scroll back to the top first, so the band and the message are on screen.
          el.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
          later(begin, reducedMotion() ? 0 : 320);
        } else {
          begin();
        }
      });
    animatedRefresh = requestRefresh;

    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      disposed = true;
      if (animatedRefresh === requestRefresh) animatedRefresh = null;
      cancelAnimationFrame(frame);
      timers.forEach((t) => window.clearTimeout(t));
      el.style.removeProperty('--ptr-pull');
      el.style.removeProperty('--ptr-sag');
      el.style.removeProperty('--ptr-progress');
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [containerRef, enabled]);

  return { phase, armed };
}
