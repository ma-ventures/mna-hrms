import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const OPEN_DELAY_MS = 150;
const GAP = 8;

/**
 * A styled hover/focus tooltip (instead of the browser's plain `title` box).
 * Opens above the trigger (below when there is no room), stays inside the window,
 * closes on scroll or Escape, and is linked to the trigger with aria-describedby.
 */
export function Tooltip({
  content,
  children,
  className = '',
}: {
  /** What the tooltip says; a string or a few lines of markup. */
  content: ReactNode;
  children: ReactNode;
  /** Classes for the wrapper around the trigger. */
  className?: string;
}) {
  const id = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; below: boolean } | null>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Place it once it has rendered and its size is known.
  useEffect(() => {
    if (!open) return;
    const a = anchorRef.current?.getBoundingClientRect();
    const b = bubbleRef.current?.getBoundingClientRect();
    if (!a || !b) return;
    const below = a.top - GAP - b.height < 8;
    const top = below ? a.bottom + GAP : a.top - GAP - b.height;
    const left = Math.min(Math.max(8, a.left + a.width / 2 - b.width / 2), window.innerWidth - b.width - 8);
    setPos({ top, left, below });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => hide();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    window.addEventListener('scroll', close, true);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', close, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const show = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), OPEN_DELAY_MS);
  };
  function hide() {
    window.clearTimeout(timer.current);
    setOpen(false);
    setPos(null);
  }

  return (
    <span
      ref={anchorRef}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      aria-describedby={open ? id : undefined}
      className={`inline-flex ${className}`}
    >
      {children}
      {open &&
        createPortal(
          <div
            ref={bubbleRef}
            id={id}
            role="tooltip"
            style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
            className={`pointer-events-none fixed z-[10001] max-w-[260px] rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] leading-snug text-white shadow-xl ring-1 ring-white/10 dark:bg-slate-700 ${pos ? 'tooltip-in' : 'invisible'}`}
          >
            {content}
          </div>,
          document.body,
        )}
    </span>
  );
}
