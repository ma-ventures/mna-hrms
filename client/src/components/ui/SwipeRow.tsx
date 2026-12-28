import { Children, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

const PHONE_QUERY = '(max-width: 639.98px)';

/**
 * A row of cards. On a phone it becomes a sideways swipe strip (the current card is centred,
 * the ones on either side peek in) with dots under it, so related cards sit side by side
 * instead of making a long page. From sm up it is a plain grid: pass the grid classes in
 * `className`.
 *
 * With `loop`, the strip is a true carousel on phones: a clone of the last card sits before
 * the first and a clone of the first after the last, so from any card you can swipe either
 * way and it never dead-ends. When a swipe lands on a clone, the scroll jumps silently to its
 * real twin. The clones render only in the phone swipe layout, so the desktop grid is untouched.
 */
export function SwipeRow({
  children,
  className = '',
  label,
  loop = false,
}: {
  children: ReactNode;
  className?: string;
  /** Read out by screen readers, e.g. "Attendance overview". */
  label: string;
  /** Make the phone strip loop endlessly in both directions (see above). */
  loop?: boolean;
}) {
  const base = Children.toArray(children).filter(Boolean);
  const n = base.length;
  const trackRef = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0); // index into the real cards

  // Only the phone layout scrolls; the clones (and the loop logic) belong to it alone.
  const [isPhone, setIsPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const onChange = () => setIsPhone(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const looping = loop && isPhone && n > 1;
  // Phone loop: [clone(last), ...real, clone(first)]. The real cards sit at DOM index 1..n.
  const slides = looping ? [base[n - 1], ...base, base[0]] : base;

  // Real card index for a DOM slide index (clones map to their twin).
  const realOf = useCallback(
    (dom: number) => (!looping ? dom : dom === 0 ? n - 1 : dom === n + 1 ? 0 : dom - 1),
    [looping, n],
  );

  // Scroll offset that centres a DOM slide in the track.
  const centerTarget = (dom: number) => {
    const track = trackRef.current;
    const slide = track?.children[dom] as HTMLElement | undefined;
    if (!track || !slide) return 0;
    return slide.offsetLeft - track.offsetLeft - (track.clientWidth - slide.offsetWidth) / 2;
  };

  // The DOM slide whose centre is nearest the track's centre.
  const nearestDom = () => {
    const track = trackRef.current;
    if (!track) return 0;
    const kids = [...track.children] as HTMLElement[];
    if (!kids.length) return 0;
    const viewCenter = track.scrollLeft + track.clientWidth / 2;
    const centerOf = (s: HTMLElement) => s.offsetLeft - track.offsetLeft + s.offsetWidth / 2;
    let best = 0;
    kids.forEach((s, i) => {
      if (Math.abs(centerOf(s) - viewCenter) < Math.abs(centerOf(kids[best]) - viewCenter)) best = i;
    });
    return best;
  };

  // On settle: if we landed on a clone, snap to its real twin; either way the dot is already
  // tracking the nearest card from the live scroll handler below.
  const sync = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const dom = nearestDom();
    if (looping && (dom === 0 || dom === n + 1)) {
      // Landed on a clone: snap to its real twin. 'instant' so it never animates across the
      // strip (the row has scroll-behavior: smooth, which would otherwise roll it visibly).
      const real = dom === 0 ? n - 1 : 0;
      track.scrollTo({ left: centerTarget(real + 1), behavior: 'instant' });
      setCurrent(real);
    } else {
      setCurrent(realOf(dom));
    }
  }, [looping, n, realOf]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    // Track the nearest card live as the finger moves, so the dots always point at the card
    // under the view — not at whichever way the swipe went. rAF-throttled so it stays cheap.
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setCurrent(realOf(nearestDom()));
      });
    };
    track.addEventListener('scroll', onScroll, { passive: true });

    // On settle: do the clone-wrap jump. scrollend where supported, else a short pause.
    let t = 0;
    const onSettle = () => sync();
    const supportsScrollEnd = 'onscrollend' in window;
    const onScrollForSettle = () => {
      window.clearTimeout(t);
      t = window.setTimeout(onSettle, 120);
    };
    if (supportsScrollEnd) track.addEventListener('scrollend', onSettle);
    else track.addEventListener('scroll', onScrollForSettle, { passive: true });

    return () => {
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(t);
      track.removeEventListener('scroll', onScroll);
      if (supportsScrollEnd) track.removeEventListener('scrollend', onSettle);
      else track.removeEventListener('scroll', onScrollForSettle);
    };
  }, [sync, realOf]);

  // Start (and re-start when the layout or count changes) on the first real card, no animation.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    track.scrollTo({ left: looping ? centerTarget(1) : 0, behavior: 'instant' });
    setCurrent(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [looping, n]);

  const goTo = (real: number, smooth = false) => {
    const track = trackRef.current;
    const dom = looping ? real + 1 : real;
    const slide = track?.children[dom] as HTMLElement | undefined;
    if (!track || !slide) return;
    track.scrollTo({ left: centerTarget(dom), behavior: smooth ? 'smooth' : 'auto' });
  };

  // Arrow labels: the names of the cards that a swipe or tap would bring in next, read from each
  // card's heading so SwipeRow needn't be told the titles. Shown on the nav arrows. Phone only.
  const [hints, setHints] = useState<{ prev: string | null; next: string | null }>({ prev: null, next: null });
  useEffect(() => {
    const track = trackRef.current;
    if (!track || !isPhone || n < 2) {
      setHints({ prev: null, next: null });
      return;
    }
    const titleAt = (real: number | null) => {
      if (real === null) return null;
      const el = track.children[looping ? real + 1 : real] as HTMLElement | undefined;
      return el?.querySelector('h1, h2, h3')?.textContent?.trim() || null;
    };
    const prevReal = looping ? (current - 1 + n) % n : current > 0 ? current - 1 : null;
    const nextReal = looping ? (current + 1) % n : current < n - 1 ? current + 1 : null;
    setHints({ prev: titleAt(prevReal), next: titleAt(nextReal) });
  }, [current, looping, n, isPhone]);

  // Arrow taps: move one card. When looping, step into the neighbouring DOM slide (a clone at
  // the ends), then sync's instant jump lands on its real twin — so it wraps seamlessly.
  const step = (dir: 1 | -1) => {
    const track = trackRef.current;
    if (!track) return;
    if (looping) {
      const dom = current + 1 + dir; // the current real card sits at DOM index current + 1
      const slide = track.children[dom] as HTMLElement | undefined;
      if (!slide) return;
      track.scrollTo({ left: centerTarget(dom), behavior: 'smooth' });
    } else {
      const next = current + dir;
      if (next >= 0 && next < n) goTo(next, true);
    }
  };

  return (
    <section aria-roledescription="carousel" aria-label={label} className="min-w-0">
      <div ref={trackRef} className={`swipe-row ${className}`}>
        {slides.map((child, dom) => {
          const isClone = looping && (dom === 0 || dom === n + 1);
          const real = realOf(dom);
          return (
            <div
              key={dom}
              role="group"
              aria-roledescription="slide"
              aria-label={`${real + 1} of ${n}`}
              aria-hidden={isClone || undefined}
              {...(isClone ? { inert: true as unknown as boolean } : {})}
              className="swipe-slide"
            >
              {child}
            </div>
          );
        })}
      </div>
      {n > 1 && (
        <div className="swipe-nav">
          <button
            type="button"
            className="swipe-arrow"
            aria-label={hints.prev ? `Previous card: ${hints.prev}` : `Previous card in ${label}`}
            onClick={() => step(-1)}
            disabled={!looping && current === 0}
          >
            <ChevronLeft className="w-4 h-4 shrink-0" aria-hidden />
            {hints.prev && <span className="swipe-arrow-label">{hints.prev}</span>}
          </button>
          <nav aria-label={`Choose a card in ${label}`} className="swipe-dots">
            {base.map((_, i) => (
              <button
                key={i}
                type="button"
                aria-label={`Card ${i + 1} of ${n}`}
                aria-current={i === current ? 'true' : undefined}
                onClick={() => goTo(i, true)}
              />
            ))}
          </nav>
          <button
            type="button"
            className="swipe-arrow"
            aria-label={hints.next ? `Next card: ${hints.next}` : `Next card in ${label}`}
            onClick={() => step(1)}
            disabled={!looping && current === n - 1}
          >
            {hints.next && <span className="swipe-arrow-label">{hints.next}</span>}
            <ChevronRight className="w-4 h-4 shrink-0" aria-hidden />
          </button>
        </div>
      )}
    </section>
  );
}
