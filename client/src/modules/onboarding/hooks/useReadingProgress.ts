import { useEffect, useRef, useState, type RefObject } from 'react';

interface ReadingProgressResult {
  hasReachedEnd: boolean;
  endRef: RefObject<HTMLDivElement | null>;
}

/**
 * Tracks reading progress inside the induction scroll container.
 * The end counts as reached once the reader has scrolled through the content
 * (or the content fits on one screen).
 */
export function useReadingProgress(contentKey: string | number): ReadingProgressResult {
  // Remembered with its content, so new content never counts as read before it was shown.
  const [reachedKey, setReachedKey] = useState<string | number | null>(null);
  const hasReachedEnd = reachedKey === contentKey;
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setReachedKey(null);
    const container = document.getElementById('induction-scroll');
    if (!container) return;

    // Instant: a smooth scroll would still be near the old end when it is first measured.
    container.scrollTo({ top: 0, behavior: 'instant' });

    let frame = 0;
    const update = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const scrollable = container.scrollHeight - container.clientHeight;
        const nextProgress =
          scrollable <= 8
            ? 100
            : Math.min(100, Math.max(0, (container.scrollTop / scrollable) * 100));
        if (nextProgress >= 92) setReachedKey(contentKey);
      });
    };

    update();
    container.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setReachedKey(contentKey);
      },
      { root: container, threshold: 0.4 },
    );
    if (endRef.current) observer.observe(endRef.current);

    return () => {
      window.cancelAnimationFrame(frame);
      container.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer.disconnect();
    };
  }, [contentKey]);

  return { hasReachedEnd, endRef };
}
