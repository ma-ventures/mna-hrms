import { Children, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * A row of cards. On a phone it becomes a sideways swipe strip (the next card peeks in)
 * with dots under it, so related cards sit side by side instead of making a long page.
 * From sm up it is a plain grid: pass the grid classes in `className`.
 */
export function SwipeRow({
  children,
  className = '',
  label,
}: {
  children: ReactNode;
  className?: string;
  /** Read out by screen readers, e.g. "Attendance overview". */
  label: string;
}) {
  const items = Children.toArray(children).filter(Boolean);
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);

  // The slide nearest the track's left edge is the current one.
  const sync = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const slides = [...track.children] as HTMLElement[];
    const left = track.scrollLeft;
    let best = 0;
    slides.forEach((s, i) => {
      if (Math.abs(s.offsetLeft - track.offsetLeft - left) < Math.abs(slides[best].offsetLeft - track.offsetLeft - left)) best = i;
    });
    setCurrent(best);
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    // scrollend where supported; otherwise a short pause after the last scroll event.
    if ('onscrollend' in window) {
      track.addEventListener('scrollend', sync);
      return () => track.removeEventListener('scrollend', sync);
    }
    let t = 0;
    const onScroll = () => {
      window.clearTimeout(t);
      t = window.setTimeout(sync, 120);
    };
    track.addEventListener('scroll', onScroll, { passive: true });
    return () => track.removeEventListener('scroll', onScroll);
  }, [sync]);

  const goTo = (i: number) => {
    const track = trackRef.current;
    const slide = track?.children[i] as HTMLElement | undefined;
    if (!track || !slide) return;
    track.scrollTo({ left: slide.offsetLeft - track.offsetLeft });
  };

  return (
    <section aria-roledescription="carousel" aria-label={label} className="min-w-0">
      <div ref={trackRef} className={`swipe-row ${className}`}>
        {items.map((child, i) => (
          <div
            key={i}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${items.length}`}
            className="swipe-slide"
          >
            {child}
          </div>
        ))}
      </div>
      {items.length > 1 && (
        <nav aria-label={`Choose a card in ${label}`} className="swipe-dots">
          {items.map((_, i) => (
            <button
              key={i}
              type="button"
              aria-label={`Card ${i + 1} of ${items.length}`}
              aria-current={i === current ? 'true' : undefined}
              onClick={() => goTo(i)}
            />
          ))}
        </nav>
      )}
    </section>
  );
}
