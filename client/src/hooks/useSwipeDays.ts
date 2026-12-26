import { useEffect, useRef, type RefObject } from 'react';

/** Phones and tablets only; desktop has the date arrows and a mouse. */
const TOUCH_QUERY = '(max-width: 1023px)';
/** How far (px) a finger must travel sideways before it counts as a swipe. */
const SWIPE_DISTANCE = 70;
/** Swipes that start this close to the left edge are left to the phone's own Back gesture. */
const EDGE_ZONE = 28;

/** True when the touch started on something that handles its own sideways drags. */
function ownsSideways(target: EventTarget | null, root: HTMLElement): boolean {
  for (let el = target as HTMLElement | null; el && el !== root; el = el.parentElement) {
    if (el.matches('input, textarea, select, [contenteditable="true"], [data-no-day-swipe], .touch-none')) return true;
    if (el.scrollWidth > el.clientWidth + 1) {
      const { overflowX } = getComputedStyle(el);
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
  }
  return false;
}

/**
 * Swipe left for the next day and right for the day before, on the element in `ref`.
 * Mostly sideways movement only, so scrolling is untouched. `canNext` stops it going
 * past today. The page slides a little in the swipe's direction so the change is felt.
 */
export function useSwipeDays(
  ref: RefObject<HTMLElement | null>,
  onPrev: () => void,
  onNext: () => void,
  canNext: boolean,
) {
  const latest = useRef({ onPrev, onNext, canNext });
  latest.current = { onPrev, onNext, canNext };

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    root.dataset.daySwipe = '';
    const media = window.matchMedia(TOUCH_QUERY);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let start: { x: number; y: number } | null = null;

    const onStart = (e: TouchEvent) => {
      start = null;
      if (!media.matches || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.clientX < EDGE_ZONE || ownsSideways(e.target, root)) return;
      start = { x: t.clientX, y: t.clientY };
    };
    const onEnd = (e: TouchEvent) => {
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      start = null;
      if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * 2) return;
      const next = dx < 0;
      if (next && !latest.current.canNext) {
        if (!reduced.matches) root.animate([{ translate: '0' }, { translate: '-10px' }, { translate: '0' }], { duration: 220, easing: 'ease-out' });
        return;
      }
      if (next) latest.current.onNext();
      else latest.current.onPrev();
      if (!reduced.matches) {
        root.animate(
          [{ translate: `${next ? 28 : -28}px`, opacity: 0.4 }, { translate: '0', opacity: 1 }],
          { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' },
        );
      }
    };
    const onCancel = () => { start = null; };

    root.addEventListener('touchstart', onStart, { passive: true });
    root.addEventListener('touchend', onEnd, { passive: true });
    root.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      delete root.dataset.daySwipe;
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onCancel);
    };
  }, [ref]);
}
