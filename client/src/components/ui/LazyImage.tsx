import { useEffect, useRef, useState } from 'react';

/**
 * Photos load only when they come near the screen, and at most MAX_ACTIVE at a time, so a long
 * list of people never asks the server for every photo at once. While a photo waits or loads, a
 * grey shimmer (the same as the loading skeletons) holds its place; then the photo fades in. A photo already seen in this
 * session shows straight away.
 */
const MAX_ACTIVE = 4;
let active = 0;
const waiting: Array<() => void> = [];
const loaded = new Set<string>();

function takeSlot(start: () => void) {
  if (active < MAX_ACTIVE) {
    active++;
    start();
  } else waiting.push(start);
}
function freeSlot() {
  const next = waiting.shift();
  if (next) next();
  else active = Math.max(0, active - 1);
}

export function LazyImage({
  src,
  alt,
  className,
  onError,
}: {
  src: string;
  alt: string;
  /** Size, shape and border of the box; the photo fills it. */
  className?: string;
  onError?: () => void;
}) {
  const box = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<string | null>(() => (loaded.has(src) ? src : null));
  const [done, setDone] = useState(() => loaded.has(src));

  useEffect(() => {
    if (loaded.has(src)) {
      setShown(src);
      setDone(true);
      return;
    }
    setShown(null);
    setDone(false);
    const el = box.current;
    if (!el) return;
    let cancelled = false;
    let queued: (() => void) | null = null;
    let holding = false;
    const release = () => {
      if (holding) {
        holding = false;
        freeSlot();
      }
    };
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        queued = () => {
          queued = null;
          if (cancelled) return freeSlot();
          holding = true;
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => {
            release();
            loaded.add(src);
            if (!cancelled) setShown(src);
          };
          img.onerror = () => {
            release();
            if (!cancelled) onError?.();
          };
          img.src = src;
        };
        takeSlot(queued);
      },
      { rootMargin: '200px' },
    );
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
      if (queued) {
        const i = waiting.indexOf(queued);
        if (i >= 0) waiting.splice(i, 1);
      }
      release();
    };
    // onError is read when the load ends; a new function each render shouldn't restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  return (
    <span
      ref={box}
      className={`${className ?? ''} relative inline-block overflow-hidden align-middle bg-slate-100 dark:bg-slate-800`}
      role="img"
      aria-label={alt}
    >
      {!done && <span aria-hidden className="skeleton-shimmer absolute inset-0" />}
      {shown && (
        <img
          src={shown}
          alt=""
          decoding="async"
          className={`absolute inset-0 w-full h-full object-cover ${done ? '' : 'lazy-img-in'}`}
          onAnimationEnd={() => setDone(true)}
        />
      )}
    </span>
  );
}
