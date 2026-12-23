import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { Minus, Plus, Maximize2 } from 'lucide-react';

/**
 * A small OpenStreetMap view with no map library: tiles laid out with the standard
 * Web Mercator maths, round pins on top, drag to move, wheel or buttons to zoom.
 * Enough for "who is where" on a handful of people; tiles come from tile.openstreetmap.org,
 * the same tiles the CRM's live map uses.
 */

export interface MapPin {
  id: string;
  lat: number;
  lng: number;
  color: string;
  label: string;
  initials: string;
  faded?: boolean;
  ring?: string;
}

const TILE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 18;
const DEFAULT_CENTER = { lat: 12.9716, lng: 77.5946 }; // Bengaluru

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** World pixel position of a coordinate at a zoom level. */
function project(lat: number, lng: number, z: number) {
  const scale = TILE * 2 ** z;
  const s = Math.sin((clamp(lat, -85.05, 85.05) * Math.PI) / 180);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale,
  };
}

function unproject(x: number, y: number, z: number) {
  const scale = TILE * 2 ** z;
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  return { lat: (180 / Math.PI) * Math.atan(Math.sinh(n)), lng };
}

/** The zoom and centre that show all the pins, with some room at the edges. */
function fit(pins: MapPin[], w: number, h: number) {
  if (!pins.length || !w || !h) return { center: DEFAULT_CENTER, zoom: 11 };
  if (pins.length === 1) return { center: { lat: pins[0].lat, lng: pins[0].lng }, zoom: 15 };
  const lats = pins.map((p) => p.lat);
  const lngs = pins.map((p) => p.lng);
  const center = {
    lat: (Math.min(...lats) + Math.max(...lats)) / 2,
    lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
  };
  for (let z = 16; z >= MIN_ZOOM; z--) {
    const a = project(Math.max(...lats), Math.min(...lngs), z);
    const b = project(Math.min(...lats), Math.max(...lngs), z);
    if (b.x - a.x <= w - 100 && b.y - a.y <= h - 100) return { center, zoom: z };
  }
  return { center, zoom: MIN_ZOOM };
}

export function OsmMap({
  pins,
  selectedId,
  onSelect,
  focus,
  height = 520,
}: {
  pins: MapPin[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Move the map to this pin when it changes (e.g. picked from the list). */
  focus?: { lat: number; lng: number; key: string } | null;
  height?: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: height });
  const [view, setView] = useState<{ center: { lat: number; lng: number }; zoom: number } | null>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Fit everyone once, when the first positions arrive.
  useEffect(() => {
    if (view || !size.w || !pins.length) return;
    setView(fit(pins, size.w, size.h));
  }, [pins, size, view]);

  useEffect(() => {
    if (focus) setView((v) => ({ center: { lat: focus.lat, lng: focus.lng }, zoom: Math.max(v?.zoom ?? 15, 15) }));
  }, [focus]);

  const current = view ?? { center: DEFAULT_CENTER, zoom: 11 };
  const z = current.zoom;
  const c = project(current.center.lat, current.center.lng, z);
  const left = c.x - size.w / 2;
  const top = c.y - size.h / 2;

  const tiles = useMemo(() => {
    if (!size.w) return [];
    const n = 2 ** z;
    const out: Array<{ key: string; src: string; x: number; y: number }> = [];
    for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + size.w) / TILE); tx++) {
      for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + size.h) / TILE); ty++) {
        if (ty < 0 || ty >= n) continue;
        const wx = ((tx % n) + n) % n;
        out.push({
          key: `${z}/${tx}/${ty}`,
          src: `https://tile.openstreetmap.org/${z}/${wx}/${ty}.png`,
          x: tx * TILE - left,
          y: ty * TILE - top,
        });
      }
    }
    return out;
  }, [z, left, top, size.w, size.h]);

  const zoomBy = useCallback((d: number) => {
    setView((v) => {
      const cur = v ?? { center: DEFAULT_CENTER, zoom: 11 };
      return { ...cur, zoom: clamp(cur.zoom + d, MIN_ZOOM, MAX_ZOOM) };
    });
  }, []);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y, moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    setView({ center: unproject(d.cx - dx, d.cy - dy, z), zoom: z });
  };
  const onPointerUp = () => {
    drag.current = null;
  };
  // Wheel zooms the map instead of scrolling the page; one step per notch burst.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let last = 0;
    const onWheel = (e: globalThis.WheelEvent) => {
      e.preventDefault();
      const now = Date.now();
      if (now - last < 180 || Math.abs(e.deltaY) < 2) return;
      last = now;
      zoomBy(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomBy]);

  // Pins that would sit on top of each other are fanned out a little.
  const placed = useMemo(() => {
    const spots: Array<{ x: number; y: number }> = [];
    return pins.map((p) => {
      const w = project(p.lat, p.lng, z);
      let x = w.x - left;
      let y = w.y - top;
      const near = spots.filter((s) => Math.hypot(s.x - x, s.y - y) < 30).length;
      if (near) {
        const a = (near * Math.PI) / 3;
        x += Math.cos(a) * 30;
        y += Math.sin(a) * 30;
      }
      spots.push({ x, y });
      return { ...p, x, y };
    });
  }, [pins, z, left, top]);

  return (
    <div
      ref={box}
      style={{ height }}
      className="relative w-full overflow-hidden rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 select-none touch-none cursor-grab active:cursor-grabbing"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {tiles.map((t) => (
        <img
          key={t.key}
          src={t.src}
          alt=""
          draggable={false}
          loading="lazy"
          className="absolute w-64 h-64 max-w-none dark:brightness-[0.7] dark:contrast-[1.1]"
          style={{ left: t.x, top: t.y }}
        />
      ))}
      {placed.map((p) => {
        const selected = p.id === selectedId;
        return (
          <button
            key={p.id}
            type="button"
            title={p.label}
            onClick={() => onSelect?.(p.id)}
            className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer"
            style={{ left: p.x, top: p.y, zIndex: selected ? 20 : 10, opacity: p.faded ? 0.55 : 1 }}
          >
            <span
              className="flex items-center justify-center w-8 h-8 rounded-full text-white text-[11px] font-bold shadow-md"
              style={{ background: p.color, border: `2px solid ${p.ring ?? '#fff'}`, outline: selected ? '3px solid rgba(7,43,83,.5)' : 'none' }}
            >
              {p.initials}
            </span>
            <span className="absolute top-9 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-white/95 px-1 text-[10px] font-semibold text-slate-800 shadow">
              {p.label}
            </span>
          </button>
        );
      })}

      <div className="absolute right-2 top-2 flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow dark:border-slate-700 dark:bg-slate-900">
        <button type="button" aria-label="Zoom in" onClick={() => zoomBy(1)} className="p-1.5 text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer">
          <Plus className="w-4 h-4" />
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => zoomBy(-1)} className="p-1.5 border-t border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer">
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          aria-label="Show everyone"
          onClick={() => setView(fit(pins, size.w, size.h))}
          className="p-1.5 border-t border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
      </div>
      <a
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
        className="absolute bottom-0 right-0 bg-white/85 px-1.5 text-[10px] text-slate-600"
      >
        © OpenStreetMap contributors
      </a>
    </div>
  );
}
