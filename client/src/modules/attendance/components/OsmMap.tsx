import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { Basemap } from './quietBasemap';
import { Maximize2, Minus, Plus, Users } from 'lucide-react';

/**
 * A small OpenStreetMap view: a background with only the main names on it (quietBasemap),
 * and our own pins, dragging and zooming on top, laid out with the standard
 * Web Mercator maths, round pins on top, drag to move, wheel or buttons to zoom.
 * Enough for "who is where" on a handful of people; if that
 * background can't load, the ordinary picture tiles from tile.openstreetmap.org are used.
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
  /** Drawn instead of the round pin and its label, standing on the spot (its bottom centre is the point). */
  marker?: ReactNode;
}

/** Where to move the map: one spot, or an area that holds all the points. `key` changes for each move.
 *  `hop`: travel there by zooming out until both places fit and back in, instead of sliding. */
export type MapFocus = { key: string } & ({ lat: number; lng: number; hop?: boolean } | { points: Array<{ lat: number; lng: number }> });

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
const HOP_MS = 1500;
const HOP_ZOOM = 15;
const MARKER_DROP = 26;
/** The pins come in once the map behind them is complete: after its fade-in, or after this long on a slow connection. */
const PINS_AFTER_MS = 300;
const PINS_LATEST_MS = 9_000; // the clean map gives up after 8 s and turns into picture tiles
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2); // ease-in-out cubic
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
/** Tile images the browser already has, so they show at once instead of fading in again. */
const loadedTiles = new Set<string>();

/** What the map looks like: only the main names, the full street map, or satellite photos. */
type MapStyle = 'clean' | 'normal' | 'satellite';
// Satellite photos come from Esri and need a key (free at location.arcgis.com). It is visible to
// anyone using the site, so limit it to our web addresses there. No key: no Satellite button.
const SATELLITE_KEY = import.meta.env.VITE_ARCGIS_API_KEY as string | undefined;
const STYLES: Array<{ value: MapStyle; label: string }> = [
  { value: 'clean', label: 'Clean' },
  { value: 'normal', label: 'Normal' },
  ...(SATELLITE_KEY ? [{ value: 'satellite' as const, label: 'Satellite' }] : []),
];
const STYLE_STORAGE = 'hrms_map_style';
const tileUrl = (satellite: boolean, z: number, x: number, y: number) =>
  satellite
    ? `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?token=${encodeURIComponent(SATELLITE_KEY ?? '')}`
    : `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
function savedStyle(): MapStyle {
  try {
    const saved = localStorage.getItem(STYLE_STORAGE);
    return STYLES.find((s) => s.value === saved)?.value ?? 'clean';
  } catch {
    return 'clean';
  }
}

type View = { center: { lat: number; lng: number }; zoom: number };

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
function fit(pins: Array<{ lat: number; lng: number }>, w: number, h: number) {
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
  onExpand,
  movable = true,
}: {
  pins: MapPin[];
  /** Drawn under the pins and scaled with the zoom. */
  circles?: MapCircle[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  /** Move the map to this pin when it changes (e.g. picked from the list). */
  focus?: MapFocus | null;
  /** Pixels, or a CSS height such as '100%' to fill the box it sits in. */
  height?: number | string;
  /** Zoom buttons; off for a small preview map that isn't meant to be moved. */
  controls?: boolean;
  /** Adds an expand button, e.g. to open the map larger over the page. */
  onExpand?: () => void;
  /** Drag and wheel; off for a map inside a page that scrolls, so it never traps the scroll. */
  movable?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: typeof height === 'number' ? height : 0 });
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
  const animateTo = useCallback((to: View, hop?: { dip: number }) => {
    const target = { center: to.center, zoom: clamp(to.zoom, MIN_ZOOM, MAX_ZOOM) };
    const from = viewRef.current;
    stop();
    if (!from || reducedMotion()) {
      setView(target);
      return;
    }
    const start = performance.now();
    const step = (t: number) => {
      const k = ease(Math.min(1, Math.max(0, t - start) / (hop ? HOP_MS : MOVE_MS)));
      setView({
        center: {
          lat: from.center.lat + (target.center.lat - from.center.lat) * k,
          lng: from.center.lng + (target.center.lng - from.center.lng) * k,
        },
        // Lowest halfway, where most of the distance is covered.
        zoom: Math.max(MIN_ZOOM, from.zoom + (target.zoom - from.zoom) * k - (hop?.dip ?? 0) * 4 * k * (1 - k)),
      });
      if (k < 1) anim.current = { raf: requestAnimationFrame(step), to: target, from: from.zoom };
      else anim.current = null;
    };
    anim.current = { raf: requestAnimationFrame(step), to: target, from: from.zoom };
  }, []);

  // Fit everyone once, when the first positions arrive. Straight to that view, so its tiles load once
  // and the pins can follow.
  useEffect(() => {
    if (view || !size.w || !pins.length) return;
    const goal = fit(pins, size.w, size.h);
    if (pins.length === 1 && pins[0].marker) {
      // A marker stands above its spot, so put the spot a little below the middle.
      const at = project(goal.center.lat, goal.center.lng, goal.zoom);
      goal.center = unproject(at.x, at.y - MARKER_DROP, goal.zoom);
    }
    setView(goal);
  }, [pins, size, view]);

  useEffect(() => {
    if (!focus) return;
    if ('points' in focus) {
      const el = box.current;
      if (el && focus.points.length) animateTo(fit(focus.points, el.clientWidth, el.clientHeight));
    } else if (focus.hop) {
      // The pin stands above its spot, so the spot goes a little below the middle.
      const at = project(focus.lat, focus.lng, HOP_ZOOM);
      const center = unproject(at.x, at.y - MARKER_DROP, HOP_ZOOM);
      const from = viewRef.current;
      const el = box.current;
      const both = from && el ? fit([from.center, center], el.clientWidth, el.clientHeight).zoom : HOP_ZOOM;
      animateTo({ center, zoom: HOP_ZOOM }, { dip: Math.max(0, HOP_ZOOM - both) });
    } else
      animateTo({ center: { lat: focus.lat, lng: focus.lng }, zoom: Math.max(Math.round(viewRef.current?.zoom ?? 15), 15) });
  }, [focus, animateTo]);

  const current = view ?? { center: DEFAULT_CENTER, zoom: 11 };
  const z = current.zoom; // may be fractional while moving
  const c = project(current.center.lat, current.center.lng, z);
  const left = c.x - size.w / 2;
  const top = c.y - size.h / 2;

  // Small previews have no switch, so they always use the clean look.
  const [style, setStyle] = useState<MapStyle>(() => (controls ? savedStyle() : 'clean'));
  const [satelliteFailed, setSatelliteFailed] = useState(false);
  const pickStyle = (next: MapStyle) => {
    setStyle(next);
    setAnyTile(false);
    setSatelliteFailed(false);
    try {
      localStorage.setItem(STYLE_STORAGE, next);
    } catch {
      // private window: the choice lasts until the page closes
    }
  };

  // The clean background follows our centre and zoom. If it can't load, 'failed' shows the picture tiles.
  const baseBox = useRef<HTMLDivElement>(null);
  const base = useRef<Basemap | null>(null);
  const [baseState, setBaseState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const clean = style === 'clean' && baseState !== 'failed';
  const satellite = style === 'satellite';
  const currentRef = useRef(current);
  currentRef.current = current;
  const sized = size.w > 0 && size.h > 0;

  // The map first, then the pins: they wait until everything in view is drawn. Only for the first view.
  const [drawn, setDrawn] = useState(false);
  const [pinsIn, setPinsIn] = useState(false);
  const opened = view !== null && nearView && sized;
  useEffect(() => {
    if (!opened || pinsIn) return;
    const t = window.setTimeout(() => setPinsIn(true), drawn ? PINS_AFTER_MS : PINS_LATEST_MS);
    return () => window.clearTimeout(t);
  }, [opened, drawn, pinsIn]);
  useEffect(() => {
    const el = baseBox.current;
    if (!clean || !nearView || !sized || !el) return;
    let live = true;
    const fail = () => {
      if (!live) return;
      live = false; // a background still being made is dropped when it arrives
      base.current?.remove();
      base.current = null;
      setBaseState('failed');
    };
    import('./quietBasemap')
      .then((m) => (live ? m.createBasemap(el, currentRef.current, () => live && setBaseState('ready'), fail, () => live && viewRef.current && setDrawn(true)) : null))
      .then((made) => {
        if (!live) return made?.remove();
        base.current = made;
        made?.move(currentRef.current.center, currentRef.current.zoom); // it may have moved meanwhile
      })
      .catch(fail); // offline, or no WebGL
    return () => {
      live = false;
      base.current?.remove();
      base.current = null;
      setBaseState((s) => (s === 'ready' ? 'loading' : s));
    };
  }, [clean, nearView, sized]);
  useLayoutEffect(() => {
    base.current?.move({ lat: current.center.lat, lng: current.center.lng }, z);
  }, [current.center.lat, current.center.lng, z]);
  useEffect(() => base.current?.resize(), [size.w, size.h]);

  // Tiles come in whole zoom levels; in between, the nearest level is drawn scaled.
  const tiles = useMemo(() => {
    if (!size.w || !nearView || clean) return [];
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
          key: `${satellite ? 's' : 'n'}/${tz}/${tx}/${ty}`,
          src: tileUrl(satellite, tz, wx, ty),
          x: (tx * TILE - l) * k,
          y: (ty * TILE - t) * k,
          s: TILE * k,
        });
      }
    }
    return out;
  }, [z, current.center.lat, current.center.lng, size.w, size.h, nearView, clean, satellite]);

  // Picture tiles: drawn once each one has loaded or failed.
  const doneTiles = useRef(new Set<string>());
  const checkTiles = () => {
    if (view && !drawn && tiles.length && tiles.every((t) => loadedTiles.has(t.src) || doneTiles.current.has(t.src))) setDrawn(true);
  };
  useEffect(checkTiles);

  const zoomBy = useCallback(
    (d: number) => {
      // Stack quick clicks or wheel notches on the zoom we are already heading to.
      const base = anim.current?.to ?? viewRef.current ?? { center: DEFAULT_CENTER, zoom: 11 };
      animateTo({ center: base.center, zoom: Math.round(base.zoom) + d });
    },
    [animateTo],
  );

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!movable || (e.target as HTMLElement).closest('button, [data-pin]')) return;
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
    if (!el || !movable) return;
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
  }, [zoomBy, movable]);

  // Pins that would sit on top of each other when zoomed out are clustered (on full maps)
  // or fanned out so labels and faces stay readable.
  const { placed, clusters } = useMemo(() => {
    const raw = pins.map((p) => {
      const w = project(p.lat, p.lng, z);
      return { ...p, x: w.x - left, y: w.y - top };
    });

    type RawPin = (typeof raw)[number];
    const clustered: Array<{ id: string; x: number; y: number; items: RawPin[] }> = [];
    const singles: RawPin[] = [];

    if (controls && z < 15.5) {
      const used = new Set<string>();
      for (let i = 0; i < raw.length; i++) {
        const a = raw[i];
        if (used.has(a.id)) continue;
        // Keep the selected pin, non-marker pins, and faded pins unclustered.
        if (!a.marker || a.id === selectedId || a.faded) {
          singles.push(a);
          used.add(a.id);
          continue;
        }
        const group: RawPin[] = [a];
        used.add(a.id);
        for (let j = i + 1; j < raw.length; j++) {
          const b = raw[j];
          if (used.has(b.id) || !b.marker || b.id === selectedId || b.faded) continue;
          if (Math.hypot(b.x - a.x, b.y - a.y) < 72) {
            group.push(b);
            used.add(b.id);
          }
        }
        if (group.length > 1) {
          const cx = group.reduce((s, g) => s + g.x, 0) / group.length;
          const cy = group.reduce((s, g) => s + g.y, 0) / group.length;
          clustered.push({ id: `cluster-${group.map((g) => g.id).join('-')}`, x: cx, y: cy, items: group });
        } else {
          singles.push(a);
        }
      }
    } else {
      singles.push(...raw);
    }

    const spots: Array<{ x: number; y: number }> = clustered.map((c) => ({ x: c.x, y: c.y }));
    const placedSingles = singles.map((p) => {
      let { x, y } = p;
      const step = p.marker ? 76 : 30;
      const near = spots.filter((s) => Math.hypot(s.x - x, s.y - y) < step).length;
      if (near) {
        const a = (near * Math.PI) / 3;
        x += Math.cos(a) * step;
        y += Math.sin(a) * step;
      }
      spots.push({ x, y });
      return { ...p, x, y };
    });

    return { placed: placedSingles, clusters: clustered };
  }, [pins, z, left, top, controls, selectedId]);

  return (
    <div
      ref={box}
      data-osm-map
      style={{ height }}
      className={`relative w-full overflow-hidden rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 select-none ${movable ? 'touch-none cursor-grab active:cursor-grabbing' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {clean && (
        // Sized by the wrapper: the library makes its own box position: relative.
        <div aria-hidden className={`absolute inset-0 pointer-events-none transition-opacity duration-300 dark:brightness-[0.7] dark:contrast-[1.1] ${baseState === 'ready' ? '' : 'opacity-0'}`}>
          <div ref={baseBox} className="h-full w-full" />
        </div>
      )}
      {!(clean && baseState === 'ready') && !anyTile && !tiles.some((t) => loadedTiles.has(t.src)) && (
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
          onError={() => {
            doneTiles.current.add(t.src);
            checkTiles();
            if (satellite) setSatelliteFailed(true);
          }}
          onLoad={(e) => {
            loadedTiles.add(t.src);
            setAnyTile(true);
            checkTiles();
            e.currentTarget.style.opacity = '1';
          }}
          className="absolute max-w-none transition-opacity duration-200 dark:brightness-[0.7] dark:contrast-[1.1]"
          style={{ left: t.x, top: t.y, width: t.s + 0.5, height: t.s + 0.5, opacity: loadedTiles.has(t.src) ? 1 : 0 }}
        />
      ))}
      {pinsIn && circles.map((ci) => {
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
      {pinsIn && clusters.map((c) => {
        const names = c.items.map((x) => x.label.split(' · ')[0]).slice(0, 2).join(', ');
        return (
          <button
            key={c.id}
            type="button"
            data-pin
            title={`${c.items.length} nearby places (${c.items.map((x) => x.label).join(', ')}). Click to zoom in.`}
            onClick={() => {
              const target = fit(c.items, size.w, size.h);
              animateTo({ center: target.center, zoom: Math.max(target.zoom, Math.min(MAX_ZOOM, Math.ceil(z) + 2)) });
            }}
            className="absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer flex flex-col items-center gap-1 group"
            style={{ left: c.x, top: c.y, zIndex: 15 }}
          >
            <span className="flex h-10 min-w-10 items-center justify-center rounded-full bg-[#072b53] px-2.5 text-xs font-bold text-white shadow-[0_0_0_3px_#fff,0_4px_10px_rgb(0_0_0/0.35)] transition-transform duration-150 group-hover:scale-110">
              {c.items.length} sites
            </span>
            <span className="whitespace-nowrap rounded bg-white/95 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800 shadow">
              {names}{c.items.length > 2 ? ` +${c.items.length - 2}` : ''}
            </span>
          </button>
        );
      })}
      {pinsIn && placed.map((p, i) => {
        const selected = p.id === selectedId;
        // A marker brings its own content and buttons, so it isn't wrapped in one.
        if (p.marker) {
          return (
            <div
              key={p.id}
              data-pin
              className={`absolute h-0 w-0 transition-[opacity,filter] duration-300 motion-reduce:transition-none has-[[data-open=true]]:!z-30 ${p.faded ? 'opacity-30 blur-[1.5px] grayscale' : ''}`}
              style={{ left: p.x, top: p.y, zIndex: selected ? 20 : p.faded ? 6 : 10 }}
            >
              <div className="absolute bottom-0 left-1/2 w-max -translate-x-1/2">{p.marker}</div>
            </div>
          );
        }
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
        <div
          data-pin
          role="radiogroup"
          aria-label="Map style"
          className="absolute left-2 top-2 inline-flex cursor-default rounded-lg border border-slate-200 bg-white p-0.5 shadow dark:border-slate-700 dark:bg-slate-900"
        >
          {STYLES.map((s) => (
            <button
              key={s.value}
              type="button"
              role="radio"
              aria-checked={style === s.value}
              onClick={() => pickStyle(s.value)}
              className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-semibold ${
                style === s.value ? 'bg-[#072b53] text-white' : 'text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      {satellite && satelliteFailed && (
        <p role="status" className="absolute left-2 top-11 rounded bg-white/95 px-2 py-1 text-[11px] font-medium text-amber-700 shadow">
          Some satellite photos could not load.
        </p>
      )}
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
          title="Show everyone"
          onClick={() => animateTo(fit(pins, size.w, size.h))}
          className="p-1.5 border-t border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
        >
          <Users className="w-4 h-4" />
        </button>
        {onExpand && (
          <button
            type="button"
            aria-label="Expand map"
            title="Expand map"
            onClick={onExpand}
            className="p-1.5 border-t border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        )}
      </div>
      )}
    </div>
  );
}
