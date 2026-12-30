import { Map as BaseMap, setWorkerUrl, type LayerSpecification, type StyleSpecification } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';

/**
 * The map background with only the important names on it: areas, towns, main roads and their
 * numbers. The same OpenStreetMap data as the picture tiles, drawn in the browser from
 * OpenFreeMap (free, no key), so we choose what is labelled. Loaded only when a map is shown.
 */
const STYLE_URL = 'https://tiles.openfreemap.org/styles/bright';
const LOAD_TIMEOUT_MS = 8_000;

setWorkerUrl(workerUrl);

/** Left out: shops and other places, one-way arrows, lanes and small streets, names of streams and ponds, US road signs. */
const HIDDEN = /^(poi_|road_oneway|highway-name-path|highway-name-minor|waterway_line_label|water_name_|highway-shield-us|road_shield_us|label_village)/;
/** One name each, in English letters, instead of English plus the local script. */
const ONE_NAME = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];

function quiet(style: StyleSpecification): StyleSpecification {
  const layers = style.layers
    .filter((l) => !HIDDEN.test(l.id))
    .map((l) => {
      if (l.type !== 'symbol') return l;
      const layout: Record<string, unknown> = { ...l.layout };
      if (layout['text-field'] && !l.id.includes('shield')) layout['text-field'] = ONE_NAME;
      const next: Record<string, unknown> = { ...l, layout };
      if (l.id === 'highway-name-major') {
        next.filter = ['match', ['get', 'class'], ['primary', 'trunk'], true, false];
        layout['symbol-spacing'] = 500; // don't repeat a road's name every few centimetres
      }
      // Neighbourhoods: the larger ones, and not packed together.
      if (l.id === 'label_other') {
        next.filter = ['==', ['get', 'class'], 'suburb'];
        layout['text-padding'] = 14;
      }
      return next as unknown as LayerSpecification;
    });
  return { ...style, layers };
}

let stylePromise: Promise<StyleSpecification> | null = null;
function loadStyle() {
  stylePromise ??= fetch(STYLE_URL, { signal: AbortSignal.timeout(LOAD_TIMEOUT_MS) })
    .then((r) => {
      if (!r.ok) throw new Error(`Map style: ${r.status}`);
      return r.json() as Promise<StyleSpecification>;
    })
    .then(quiet)
    .catch((err) => {
      stylePromise = null; // try again with the next map
      throw err;
    });
  return stylePromise;
}

export interface Basemap {
  /** `zoom` is in the 256 px tile levels OsmMap uses. */
  move: (center: { lat: number; lng: number }, zoom: number) => void;
  resize: () => void;
  remove: () => void;
}

/**
 * Draws the background into `container`; `onReady` once it can be seen, `onFail` when it can't be,
 * `onDrawn` each time everything in view has finished loading.
 */
export async function createBasemap(
  container: HTMLElement,
  view: { center: { lat: number; lng: number }; zoom: number },
  onReady: () => void,
  onFail: () => void,
  onDrawn: () => void,
): Promise<Basemap> {
  const map = new BaseMap({
    container,
    style: await loadStyle(),
    center: view.center,
    zoom: view.zoom - 1, // its levels are for 512 px tiles
    interactive: false, // OsmMap handles dragging and zooming
    attributionControl: false,
    trackResize: false,
    fadeDuration: 150,
  });
  let ready = false;
  const timer = window.setTimeout(() => !ready && onFail(), LOAD_TIMEOUT_MS);
  map.once('load', () => {
    ready = true;
    window.clearTimeout(timer);
    onReady();
  });
  map.on('idle', onDrawn);
  // An error before any map data has arrived would leave an empty background, so give up on it;
  // later ones (a single tile that fails) are harmless.
  let drawn = false;
  map.on('sourcedata', (e) => {
    if (e.tile) drawn = true;
  });
  map.on('error', (e) => {
    console.warn('Map background:', e.error?.message);
    if (drawn) return;
    window.clearTimeout(timer);
    onFail();
  });
  return {
    move: (center, zoom) => void map.jumpTo({ center, zoom: zoom - 1 }),
    resize: () => void map.resize(),
    remove: () => {
      window.clearTimeout(timer);
      map.remove();
    },
  };
}
