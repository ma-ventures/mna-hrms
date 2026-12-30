import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { MapPin } from 'lucide-react';
import { PersonPhoto } from '../../../components/ui/PersonPhoto';

export interface PinPerson {
  id: string;
  name: string;
  /** Photo URLs in order of preference; initials when none loads. */
  sources: (string | null | undefined)[];
  /** Ring colour: where they are (on site, in office, on break). */
  color: string;
  /** Position is old. */
  faded?: boolean;
}

const PREVIEW = 3;
const PIN_PX = 32; // the open faces sit this far above the spot (bottom-8), clear of the pin
const PIN_LANDS_MS = 340; // the first face waits for the pin to drop, the rest follow one by one
const FACE_STEP_MS = 100;
const CLOSE_MS = 180; // so a small slip of the pointer doesn't shut it
const FOLD_MS = 160; // the closing animation (map-people-close)
const TIP_HALF = 84; // half the widest name label, plus a little air
const OPEN_STEP_MS = 14; // each face follows the one before it
/** A face you can press: it lifts above its neighbours under the pointer. */
const FACE_BUTTON =
  'relative cursor-pointer rounded-full transition-transform duration-150 hover:z-20 hover:scale-120 focus-visible:z-20 focus-visible:scale-120 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#072b53] aria-pressed:z-10';

function Face({ person, size, selected, delay = 0 }: { person: PinPerson; size: string; selected: boolean; delay?: number }) {
  return (
    <span
      className="map-face-in block rounded-full bg-white"
      // The white edge keeps overlapping faces apart; the picked person gets a thick amber ring.
      style={{
        animationDelay: `${delay}ms`,
        boxShadow: `0 0 0 2px ${selected ? '#f59e0b' : person.color}, 0 0 0 ${selected ? '5px #f59e0b' : '3.5px #fff'}, 0 3px 6px 2px rgb(0 0 0 / 0.3)`,
      }}
    >
      <PersonPhoto
        name={person.name}
        sources={person.sources}
        className={`${size} rounded-full ${person.faded && !selected ? 'opacity-55' : ''}`}
        initialsClassName="bg-slate-700 text-white"
      />
    </span>
  );
}

/**
 * Everyone at one place on the live map: a location pin with the first few faces above it,
 * slightly overlapping, and "+N".
 * Hovering or pressing "+N" opens it to all the faces. Resting on a face
 * shows the name and tells the list (onHover); only a click selects that person.
 */
export function MapPeoplePin({
  people,
  label,
  selectedId,
  onPick,
  onHover,
  onMore,
}: {
  people: PinPerson[];
  label: string;
  selectedId: string | null;
  onPick: (id: string) => void;
  /** The face under the pointer (or focused by keyboard), null when none. */
  onHover: (id: string | null) => void;
  /** Given: "+N" does this instead of opening everyone here (a small map linking to the full one). */
  onMore?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const closing = useRef(0);
  const [open, setOpen] = useState(false);
  const [folding, setFolding] = useState(false);
  const [box, setBox] = useState<{ dx: number; dy: number; w: number; h: number } | null>(null);
  // Only the first appearance plays in order; someone who punches in later pops up at once.
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setArrived(true), PIN_LANDS_MS + (PREVIEW + 1) * FACE_STEP_MS + 400);
    return () => window.clearTimeout(t);
  }, []);
  const popDelay = (i: number) => (arrived ? 0 : PIN_LANDS_MS + i * FACE_STEP_MS);

  // The name sits outside the faces' scroll box, which would clip it, and inside the map's edges.
  const [tip, setTip] = useState<{ name: string; x: number; y: number } | null>(null);
  const point = (p: PinPerson, face: HTMLElement) => {
    onHover(p.id);
    const at = root.current?.getBoundingClientRect();
    const map = root.current?.closest('[data-osm-map]')?.getBoundingClientRect();
    if (!at || !map) return;
    const f = face.getBoundingClientRect();
    const middle = Math.max(map.left + TIP_HALF, Math.min(map.right - TIP_HALF, f.left + f.width / 2));
    // Above the face, or below it at the top edge of the map.
    const above = f.top - 30 > map.top;
    setTip({ name: p.name, x: middle - at.left, y: (above ? f.top - 28 : f.bottom + 8) - at.top });
  };
  const unpoint = useCallback(() => {
    setTip(null);
    onHover(null);
  }, [onHover]);
  const pointing = (p: PinPerson) => ({
    onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => e.pointerType === 'mouse' && point(p, e.currentTarget),
    onPointerLeave: (e: ReactPointerEvent<HTMLElement>) => e.pointerType === 'mouse' && unpoint(),
    onFocus: (e: FocusEvent<HTMLElement>) => e.currentTarget.matches(':focus-visible') && point(p, e.currentTarget),
    onBlur: unpoint,
  });

  const show = () => {
    window.clearTimeout(closing.current);
    setFolding(false);
    setOpen(true);
  };
  const hide = useCallback((after = 0) => {
    window.clearTimeout(closing.current);
    closing.current = window.setTimeout(() => {
      setFolding(true);
      unpoint(); // the faces go away without a pointer-leave of their own
      closing.current = window.setTimeout(() => {
        setOpen(false);
        setFolding(false);
      }, FOLD_MS);
    }, after);
  }, [unpoint]);
  useEffect(() => () => window.clearTimeout(closing.current), []);

  // The map clips what leaves it, so size the open panel to the map and nudge it back inside.
  useLayoutEffect(() => {
    if (!open) {
      setBox(null);
      return;
    }
    const map = root.current?.closest('[data-osm-map]')?.getBoundingClientRect();
    const at = root.current?.getBoundingClientRect();
    const el = panel.current;
    if (!map || !at || !el) return;
    const w = Math.min(348, map.width - 16);
    const h = map.height - 16;
    el.style.maxWidth = `${w}px`;
    el.style.maxHeight = `${h}px`;
    const mid = at.left + at.width / 2;
    const left = mid - el.offsetWidth / 2;
    const top = at.bottom - PIN_PX - el.offsetHeight;
    const inside = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    setBox({
      dx: inside(left, map.left + 8, Math.max(map.left + 8, map.right - 8 - el.offsetWidth)) - left,
      dy: inside(top, map.top + 8, Math.max(map.top + 8, map.bottom - 8 - el.offsetHeight)) - top,
      w,
      h,
    });
  }, [open, people.length]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) hide();
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && hide();
    // The map zooms on the wheel; over a list of faces that is long enough to scroll, scroll it.
    const el = panel.current;
    const wheel = (e: WheelEvent) => {
      if (el && el.scrollHeight > el.clientHeight) e.stopPropagation();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', esc);
    el?.addEventListener('wheel', wheel);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', esc);
      el?.removeEventListener('wheel', wheel);
    };
  }, [open, hide]);

  // Closed, the picked person comes to the front so the pin shows who is selected.
  const picked = people.find((p) => p.id === selectedId);
  const preview = (picked ? [picked, ...people.filter((p) => p !== picked)] : people).slice(0, PREVIEW);
  const more = people.length - preview.length;

  return (
    <div
      ref={root}
      data-open={open}
      className="relative"
      // Coming back before it has closed keeps it open.
      onPointerEnter={(e) => e.pointerType === 'mouse' && open && show()}
      onPointerLeave={(e) => e.pointerType === 'mouse' && open && hide(CLOSE_MS)}
      onBlur={(e) => open && e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && hide()}
    >
      <div
        className={`flex items-center justify-center transition-opacity duration-150 ${open && !folding ? 'opacity-0' : ''}`}
      >
        {preview.map((p, i) => (
          <button
            key={p.id}
            type="button"
            {...pointing(p)}
            aria-label={p.name}
            aria-pressed={p.id === selectedId}
            onClick={() => onPick(p.id)}
            className={`${FACE_BUTTON} ${i ? '-ml-2' : ''}`}
            style={{ zIndex: p.id === selectedId ? PREVIEW + 1 : i }}
          >
            <Face person={p} size="h-9 w-9 text-[11px]" selected={p.id === selectedId} delay={popDelay(i)} />
          </button>
        ))}
        {more > 0 && (
          <button
            // A new key when someone joins or leaves, so the count pops again.
            key={`more-${more}`}
            type="button"
            aria-expanded={onMore ? undefined : open}
            title={onMore ? 'See everyone on the live map' : undefined}
            aria-label={onMore ? `${label}: see everyone on the live map` : `${label}: show all ${people.length} people`}
            // Touch has no hover: there the tap opens it, and a tap elsewhere closes it.
            onPointerEnter={(e) => !onMore && e.pointerType === 'mouse' && show()}
            onClick={onMore ?? show}
            className="map-face-in relative -ml-2 grid h-9 min-w-9 cursor-pointer place-items-center rounded-full bg-[#072b53] px-1.5 text-xs font-bold tabular-nums text-white shadow-[0_0_0_3px_#fff,0_3px_6px_2px_rgb(0_0_0/0.3)]"
            style={{ zIndex: PREVIEW + 1, animationDelay: `${popDelay(preview.length)}ms` }}
          >
            +{more}
          </button>
        )}
      </div>
      <span aria-hidden className="face-pin-ripple absolute -bottom-5 left-1/2 -ml-6 h-12 w-12 rounded-full bg-[#072b53]" />
      <MapPin
        aria-hidden
        className="map-pin-jump relative mx-auto mt-1 h-8 w-8 fill-[#072b53] text-white [filter:drop-shadow(0_2px_2px_rgb(0_0_0/0.4))]"
        strokeWidth={1.75}
      />
      <span className="pointer-events-none absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded bg-white/95 px-1 text-[10px] font-semibold text-slate-800 shadow">
        {label}
      </span>

      {tip && (
        <span
          aria-hidden
          className="pointer-events-none absolute z-50 max-w-40 -translate-x-1/2 truncate rounded-md bg-slate-900 px-2 py-0.5 text-[11px] leading-4 font-semibold text-white shadow-lg"
          style={{ left: tip.x, top: tip.y }}
        >
          {tip.name}
        </span>
      )}
      {open && (
        <div
          className="absolute bottom-8 left-1/2"
          style={{ transform: `translate(calc(-50% + ${box?.dx ?? 0}px), ${box?.dy ?? 0}px)`, visibility: box ? undefined : 'hidden' }}
        >
          <div
            ref={panel}
            onScroll={unpoint}
            role="group"
            aria-label={`${label}: ${people.length} people`}
            className={`${folding ? 'map-people-close' : 'map-people-open'} flex w-max touch-pan-y flex-wrap justify-center overflow-y-auto p-4 [scrollbar-width:none]`}
            style={{ maxWidth: box?.w, maxHeight: box?.h }}
          >
            {people.map((p, i) => (
              <button
                key={p.id}
                type="button"
                {...pointing(p)}
                aria-label={p.name}
                aria-pressed={p.id === selectedId}
                onClick={() => onPick(p.id)}
                className={`${FACE_BUTTON} -mx-0.5 my-1`}
              >
                {/* Fans out from the front; capped so a full office opens in under a second. */}
                <Face person={p} size="h-9 w-9 text-[11px]" selected={p.id === selectedId} delay={Math.min(i, 30) * OPEN_STEP_MS} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
