import { useEffect, useRef } from 'react';
import { EDGE_ZONE } from './useSwipeDays';

/** Below Tailwind's `lg` breakpoint the sidebar is a slide-in drawer. */
const DRAWER_QUERY = '(max-width: 1023px)';
/** How far (px) a finger must travel sideways before it counts as a swipe. */
const SWIPE_DISTANCE = 60;

/** True when the touch started inside something that scrolls sideways (a wide table, a chip row…). */
function inHorizontalScroller(target: EventTarget | null): boolean {
  for (let el = target as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
    if (el.matches('input, textarea, select, [data-no-sidebar-swipe]')) return true;
    if (el.scrollWidth > el.clientWidth + 1) {
      const { overflowX } = getComputedStyle(el);
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
  }
  return false;
}

/**
 * Phones and tablets: swipe left-to-right to open the sidebar drawer, and
 * right-to-left to close it. Mostly sideways movement only, so vertical
 * scrolling and pull-to-refresh are untouched; swipes that start inside
 * something that scrolls sideways are left alone.
 */
export function useSidebarSwipe(open: boolean, setOpen: (open: boolean) => void) {
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const media = window.matchMedia(DRAWER_QUERY);
    let start: { x: number; y: number } | null = null;

    const onStart = (e: TouchEvent) => {
      start = null;
      if (!media.matches || e.touches.length !== 1) return;
      if (!openRef.current && inHorizontalScroller(e.target)) return;
      // On pages where swiping changes the day, only a swipe from the left edge opens the menu.
      if (!openRef.current && e.touches[0].clientX >= EDGE_ZONE && (e.target as Element | null)?.closest?.('[data-day-swipe]')) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onEnd = (e: TouchEvent) => {
      if (!start) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      start = null;
      if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * 2) return;
      if (dx > 0 && !openRef.current) setOpen(true);
      else if (dx < 0 && openRef.current) setOpen(false);
    };
    const onCancel = () => { start = null; };

    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchend', onEnd, { passive: true });
    document.addEventListener('touchcancel', onCancel, { passive: true });
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onCancel);
    };
  }, [setOpen]);
}
