import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { X } from 'lucide-react';
import { PersonPhoto } from './PersonPhoto';

/**
 * A person's photo that grows when hovered (mouse and trackpad only) and opens full size
 * when clicked or tapped: a modal dialog that closes on the X, Esc, or a click outside.
 * With no photo at all it is just the initials, with nothing to open.
 */
export function ZoomablePhoto({
  name,
  sources,
  className,
  initialsClassName,
  caption,
}: {
  name?: string | null;
  /** Photo URLs in order of preference (same as PersonPhoto). */
  sources: (string | null | undefined)[];
  /** Size, shape and border of the small photo. */
  className: string;
  initialsClassName?: string;
  /** Under the big photo, e.g. the employee ID. */
  caption?: string;
}) {
  const hasPhoto = sources.some((s) => !!s && s.trim() !== '');
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  // Light dismiss where closedby="any" isn't supported (Safari): a click on the backdrop
  // lands on the dialog element itself, outside its content box.
  const onDialogClick = (e: MouseEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype || e.target !== e.currentTarget) return;
    const r = e.currentTarget.getBoundingClientRect();
    const inside = r.top <= e.clientY && e.clientY <= r.bottom && r.left <= e.clientX && e.clientX <= r.right;
    if (!inside) setOpen(false);
  };

  if (!hasPhoto) {
    return <PersonPhoto name={name} sources={sources} className={className} initialsClassName={initialsClassName} />;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`View ${name ?? 'the'} photo larger`}
        title="Click to view larger"
        className="photo-zoom relative z-0 shrink-0 self-start rounded-2xl cursor-zoom-in focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#072b53] dark:focus-visible:outline-amber-400"
      >
        <PersonPhoto name={name} sources={sources} className={className} initialsClassName={initialsClassName} />
      </button>

      <dialog
        ref={dialogRef}
        {...({ closedby: 'any' } as Record<string, string>)}
        aria-label={`${name ?? 'Photo'}, larger`}
        onClose={() => setOpen(false)}
        onClick={onDialogClick}
        className="photo-zoom-dialog m-auto p-0 bg-transparent max-w-[min(90vw,28rem)] w-full overflow-visible"
      >
        {open && (
          <figure className="relative rounded-2xl bg-white dark:bg-[#0f172a] p-2 shadow-2xl">
            <PersonPhoto
              name={name}
              sources={sources}
              className="w-full aspect-square max-h-[75dvh] object-cover rounded-xl text-6xl"
              initialsClassName={initialsClassName}
            />
            <figcaption className="px-2 pt-2 pb-1 flex items-baseline justify-between gap-2">
              <span className="text-sm font-bold text-slate-900 dark:text-white truncate">{name}</span>
              {caption && <span className="text-[11px] font-mono text-slate-500 shrink-0">{caption}</span>}
            </figcaption>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              autoFocus
              className="absolute -top-3 -right-3 w-9 h-9 grid place-items-center rounded-full bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-100 shadow-lg ring-1 ring-slate-200 dark:ring-slate-700 cursor-pointer hover:bg-slate-50"
            >
              <X className="w-4 h-4" />
            </button>
          </figure>
        )}
      </dialog>
    </>
  );
}
