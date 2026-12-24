import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PersonPhoto } from './PersonPhoto';

/** Enlarged photo size, px: 'lg' for a profile header, 'sm' for list rows. */
const SIZES = { lg: 288, sm: 152 } as const;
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
  size = 'lg',
  caption,
}: {
  name: string;
  /** How big the preview is (default 'lg'). */
  size?: keyof typeof SIZES;
  /** Optional lines under the photo, e.g. name and employee ID. */
  caption?: ReactNode;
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
      const card = SIZES[size] + PAD * 2;
      // Beside the photo (right, or left if there is no room), top-aligned with it and kept
      // inside the window.
      const fitsRight = r.right + GAP + card <= window.innerWidth - 8;
      const left = fitsRight ? r.right + GAP : Math.max(8, r.left - GAP - card);
      const height = card + (caption ? 44 : 0);
      const top = Math.min(Math.max(8, r.top), window.innerHeight - height - 8);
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
              className={size === 'lg' ? 'h-72 w-72 rounded-xl text-5xl' : 'h-[152px] w-[152px] rounded-xl text-3xl object-cover'}
              initialsClassName="bg-[#072b53] text-white"
            />
            {caption && <div className="px-1 pt-2 pb-0.5" style={{ maxWidth: SIZES[size] }}>{caption}</div>}
          </div>,
          document.body,
        )}
    </span>
  );
}
