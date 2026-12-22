import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PersonPhoto } from './PersonPhoto';

const SIZE = 288; // enlarged photo, px
const GAP = 12;
const PAD = 8; // card padding around the photo, px
const OPEN_DELAY_MS = 200;

/**
 * Wraps a person's photo: resting the mouse on it shows the same photo much larger beside it.
 * Only when there is a photo (initials have nothing to enlarge). The photo is already on the
 * page, so the preview is supplemental and needs no keyboard trigger.
 */
export function PhotoHoverPreview({
  name,
  sources,
  children,
}: {
  name: string;
  /** Same photo sources as the small photo, in the same order. */
  sources: (string | null | undefined)[];
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const hasPhoto = sources.some((s) => !!s && s.trim() !== '');

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    window.addEventListener('scroll', close, true);
    return () => window.removeEventListener('scroll', close, true);
  }, [pos]);

  const show = () => {
    if (!hasPhoto) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const r = anchorRef.current?.getBoundingClientRect();
      if (!r) return;
      const card = SIZE + PAD * 2;
      // Beside the photo (right, or left if there is no room), top-aligned with it and kept
      // inside the window.
      const fitsRight = r.right + GAP + card <= window.innerWidth - 8;
      const left = fitsRight ? r.right + GAP : Math.max(8, r.left - GAP - card);
      const top = Math.min(Math.max(8, r.top), window.innerHeight - card - 8);
      setPos({ top, left });
    }, OPEN_DELAY_MS);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setPos(null);
  };

  return (
    <span ref={anchorRef} onMouseEnter={show} onMouseLeave={hide} className={`inline-flex shrink-0 ${hasPhoto ? 'cursor-zoom-in' : ''}`}>
      {children}
      {pos &&
        createPortal(
          <div
            role="presentation"
            style={{ top: pos.top, left: pos.left, padding: PAD }}
            className="photo-preview-in pointer-events-none fixed z-[9999] rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <PersonPhoto
              name={name}
              sources={sources}
              className="h-72 w-72 rounded-xl text-5xl"
              initialsClassName="bg-[#072b53] text-white"
            />
          </div>,
          document.body,
        )}
    </span>
  );
}
