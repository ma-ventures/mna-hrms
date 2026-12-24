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
  /** A soft pulsing halo, for the one pin that matters most (the office). */
  pulse?: boolean;
}

/** A shaded area in metres around a point, e.g. the office geofence. */
export interface MapCircle {
  id: string;
  lat: number;
  lng: number;
  radiusM: number;
  color: string;
  label?: string;
}

const TILE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 18;
const DEFAULT_CENTER = { lat: 12.9716, lng: 77.5946 }; // Bengaluru

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const MOVE_MS = 420;
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2); // ease-in-out cubic
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
/** Tile images the browser already has, so they show at once instead of fading in again. */
const loadedTiles = new Set<string>();

type View = { center: { lat: number; lng: number }; zoom: number };

/** A round distance (1, 2 or 5 x 10^n metres) that fits in about 90 px, for the scale bar. */
function scaleBar(mPerPx: number) {
  const max = mPerPx * 90;
  const p = 10 ** Math.floor(Math.log10(max));
  const m = [5, 2, 1].map((k) => k * p).find((v) => v <= max) ?? p;
  return { px: m / mPerPx, label: m >= 1000 ? `${m / 1000} km` : `${m} m` };
}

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
  circles = [],
  height = 520,
  controls = true,
}: {
  pins: MapPin[];
  /** Drawn under the pins and scaled with the zoom. */
  circles?: MapCircle[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Move the map to this pin when it changes (e.g. picked from the list). */
  focus?: { lat: number; lng: number; key: string } | null;
  height?: number;
  /** Zoom buttons; off for a small preview map that isn't meant to be moved. */
  controls?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: height });
  const [view, setView] = useState<View | null>(null);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number; moved: boolean } | null>(null);
  const anim = useRef<{ raf: number; to: View; from: number } | null>(null);
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Tiles are only asked for once the map is about to scroll into view. The browser's own
  // lazy loading starts far off-screen (often 1000+ px), which in a scrolling panel means
  // straight away. Until the first tiles arrive the map shows a shimmer.
  const [nearView, setNearView] = useState(false);
  const [anyTile, setAnyTile] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el || nearView) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNearView(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNearView(true), { rootMargin: '150px' });
    io.observe(el);
    return () => io.disconnect();
  }, [nearView]);

  const stop = () => {
    if (anim.current) cancelAnimationFrame(anim.current.raf);
    anim.current = null;
  };
  useEffect(() => stop, []);

  /** Glide to a view: centre and zoom move together (zoom passes through in-between levels). */
  const animateTo = useCallback((to: View) => {
    const target = { center: to.center, zoom: clamp(to.zoom, MIN_ZOOM, MAX_ZOOM) };
    const from = viewRef.current;
    stop();
    if (!from || reducedMotion()) {
      setView(target);
      return;
    }
    const start = performance.now();
    const step = (t: number) => {
      const k = ease(Math.min(1, (t - start) / MOVE_MS));
      setView({
        center: {
          lat: from.center.lat + (target.center.lat - from.center.lat) * k,
          lng: from.center.lng + (target.center.lng - from.center.lng) * k,
        },
        zoom: from.zoom + (target.zoom - from.zoom) * k,
      });
      if (k < 1) anim.current = { raf: requestAnimationFrame(step), to: target, from: from.zoom };
      else anim.current = null;
    };
    anim.current = { raf: requestAnimationFrame(step), to: target, from: from.zoom };
  }, []);

  // Fit everyone once, when the first positions arrive: fly in from a little further out.
  useEffect(() => {
    if (view || !size.w || !pins.length) return;
    const goal = fit(pins, size.w, size.h);
    // A small preview opens straight at its view: no fly-in, so only the tiles it shows load.
    if (!controls) {
      setView(goal);
      return;
    }
    setView({ ...goal, zoom: Math.max(MIN_ZOOM, goal.zoom - 2) });
    viewRef.current = { ...goal, zoom: Math.max(MIN_ZOOM, goal.zoom - 2) };
    animateTo(goal);
  }, [pins, size, view, animateTo, controls]);

  useEffect(() => {
    if (focus)
      animateTo({ center: { lat: focus.lat, lng: focus.lng }, zoom: Math.max(Math.round(viewRef.current?.zoom ?? 15), 15) });
  }, [focus, animateTo]);

  const current = view ?? { center: DEFAULT_CENTER, zoom: 11 };
  const z = current.zoom; // may be fractional while moving
  const c = project(current.center.lat, current.center.lng, z);
  const left = c.x - size.w / 2;
  const top = c.y - size.h / 2;

  // Tiles come in whole zoom levels; in between, the nearest level is drawn scaled.
  const tiles = useMemo(() => {
    if (!size.w || !nearView) return [];
    // While gliding, stay on the lower of the start and end levels (fewest tiles) instead of
    // fetching every level passed through; the sharp tiles load once the map settles.
    const a = anim.current;
    const tz = clamp(Math.round(a ? Math.min(a.from, a.to.zoom) : z), MIN_ZOOM, MAX_ZOOM);
    const k = 2 ** (z - tz);
    const n = 2 ** tz;
    const ct = project(current.center.lat, current.center.lng, tz);
    const l = ct.x - size.w / (2 * k);
    const t = ct.y - size.h / (2 * k);
    const out: Array<{ key: string; src: string; x: number; y: number; s: number }> = [];
    for (let tx = Math.floor(l / TILE); tx <= Math.floor((l + size.w / k) / TILE); tx++) {
      for (let ty = Math.floor(t / TILE); ty <= Math.floor((t + size.h / k) / TILE); ty++) {
        if (ty < 0 || ty >= n) continue;
        const wx = ((tx % n) + n) % n;
        out.push({
          key: `${tz}/${tx}/${ty}`,
          src: `https://tile.openstreetmap.org/${tz}/${wx}/${ty}.png`,
          x: (tx * TILE - l) * k,
          y: (ty * TILE - t) * k,
          s: TILE * k,
        });
      }
    }
    return out;
  }, [z, current.center.lat, current.center.lng, size.w, size.h, nearView]);

  const zoomBy = useCallback(
    (d: number) => {
      // Stack quick clicks or wheel notches on the zoom we are already heading to.
      const base = anim.current?.to ?? viewRef.current ?? { center: DEFAULT_CENTER, zoom: 11 };
      animateTo({ center: base.center, zoom: Math.round(base.zoom) + d });
    },
    [animateTo],
  );

  const mPerPx = (40_075_016.686 * Math.cos((current.center.lat * Math.PI) / 180)) / (TILE * 2 ** z);
  const bar = scaleBar(mPerPx);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    stop();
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
      {!anyTile && !tiles.some((t) => loadedTiles.has(t.src)) && (
        <div aria-hidden className="absolute inset-0 skeleton-shimmer" />
      )}
      {tiles.map((t) => (
        <img
          key={t.key}
          src={t.src}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          onLoad={(e) => {
            loadedTiles.add(t.src);
            setAnyTile(true);
            e.currentTarget.style.opacity = '1';
          }}
          className="absolute max-w-none transition-opacity duration-200 dark:brightness-[0.7] dark:contrast-[1.1]"
          style={{ left: t.x, top: t.y, width: t.s + 0.5, height: t.s + 0.5, opacity: loadedTiles.has(t.src) ? 1 : 0 }}
        />
      ))}
      {circles.map((ci) => {
        const pt = project(ci.lat, ci.lng, z);
        // Metres per pixel at this latitude and zoom (Web Mercator).
        const mPerPx = (40_075_016.686 * Math.cos((ci.lat * Math.PI) / 180)) / (TILE * 2 ** z);
        const d = Math.max(8, (2 * ci.radiusM) / mPerPx);
        return (
          <div
            key={ci.id}
            title={ci.label}
            aria-hidden
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full pointer-events-none"
            style={{
              left: pt.x - left,
              top: pt.y - top,
              width: d,
              height: d,
              background: `${ci.color}22`,
              border: `2px dashed ${ci.color}`,
              zIndex: 5,
            }}
          />
        );
      })}
      {placed.map((p, i) => {
        const selected = p.id === selectedId;
        return (
          <button
            key={p.id}
            type="button"
            title={p.label}
            onClick={() => onSelect?.(p.id)}
            className="map-pin group absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer"
            style={{ left: p.x, top: p.y, zIndex: selected ? 20 : 10, opacity: p.faded ? 0.55 : 1, animationDelay: `${Math.min(i, 20) * 25}ms` }}
          >
            {p.pulse && <span aria-hidden className="map-pin-pulse absolute inset-0 rounded-full" style={{ background: p.color }} />}
            <span
              className={`relative flex items-center justify-center w-8 h-8 rounded-full text-white text-[11px] font-bold shadow-md transition-transform duration-200 group-hover:-translate-y-0.5 ${selected ? 'scale-115' : ''}`}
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

      {controls && (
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
          onClick={() => animateTo(fit(pins, size.w, size.h))}
          className="p-1.5 border-t border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
      </div>
      )}
      <div aria-hidden className="absolute left-2 bottom-2 pointer-events-none">
        <div className="h-1.5 border-x-2 border-b-2 border-slate-700/80 dark:border-slate-200/80" style={{ width: bar.px }} />
        <span className="block mt-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-200 [text-shadow:0_0_3px_white] dark:[text-shadow:0_0_3px_black]">
          {bar.label}
        </span>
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
