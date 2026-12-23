// The three kinds of map. "Simple" is drawn from shapes inside the app; the
// other two come from the internet.
import type { GeoJSON } from 'geojson';
import type { GeoJSONSource, Map as LibreMap, StyleSpecification } from 'maplibre-gl';
import farBorders from '../../generated/shapes/far-borders.geojson';
import farCoast from '../../generated/shapes/far-coast.geojson';
import farLand from '../../generated/shapes/far-land.geojson';
import nearBorders from '../../generated/shapes/near-borders.geojson';
import nearLand from '../../generated/shapes/near-land.geojson';
import states from '../../generated/shapes/states.geojson';
import type { Theme } from '../../shared/themes.ts';
import type { MapType } from '../../shared/types.ts';
import { h } from './dom.ts';

const globe = { type: 'globe' } as const;
const wait = () => AbortSignal.timeout(9000);

/** On the web site the shapes are files beside this script, and what is imported is only their name. */
const script = document.currentScript as HTMLScriptElement | null;
export const besideThis = (name: string) => new URL(name, script?.src).href;

const urls = new Map<string, string>();
/**
 * In the app the map's worker gets the text by address, so the page itself never holds the parsed
 * shapes. A page opened from the disk has no origin that it could share with its worker, and
 * browsers refuse the worker that address, so there the shapes are handed over whole.
 */
function shape(text: string): GeoJSON | string {
  if (ON_THE_WEB) return besideThis(text);
  if (location.protocol === 'file:') return JSON.parse(text);
  if (!urls.has(text)) urls.set(text, URL.createObjectURL(new Blob([text], { type: 'application/json' })));
  return urls.get(text)!;
}
function gridLines(): GeoJSON {
  const lines: [number, number][][] = [];
  const steps = (from: number, to: number, by: number) =>
    Array.from({ length: (to - from) / by + 1 }, (_, i) => from + i * by);
  for (const x of steps(-180, 170, 10)) lines.push(steps(-80, 80, 5).map((y) => [x, y]));
  for (const y of steps(-80, 80, 10)) lines.push(steps(-180, 180, 5).map((x) => [x, y]));
  return { type: 'MultiLineString', coordinates: lines };
}

const DETAIL = 4; // the zoom where the finer coastline takes over
const nothing: GeoJSON = { type: 'FeatureCollection', features: [] };
let near = false;
/** Fetches the finer coastline the first time someone goes close enough to need it, or `early`. */
export function closer(map: LibreMap, early = false) {
  if (near || (!early && map.getZoom() < DETAIL - 1.5)) return;
  near = true;
  (map.getSource('nearLand') as GeoJSONSource | undefined)?.setData(shape(nearLand));
  (map.getSource('nearBorders') as GeoJSONSource | undefined)?.setData(shape(nearBorders));
}
function simple({ c }: Theme): StyleSpecification {
  const line = (id: string, color: string, width: number, zooms = {}) =>
    ({ id, type: 'line', source: id, ...zooms, paint: { 'line-color': color, 'line-width': width } }) as const;
  const fill = (id: string, zooms: object) =>
    ({ id, type: 'fill', source: id, ...zooms, paint: { 'fill-color': c.land } }) as const;
  const source = (data: GeoJSON | string, maxzoom = 8) =>
    ({ type: 'geojson', data, maxzoom, buffer: 16, tolerance: 0.5 }) as const;
  const below = { maxzoom: DETAIL };
  const above = { minzoom: DETAIL };
  return {
    version: 8,
    projection: globe,
    sources: {
      grid: source(gridLines()),
      states: source(shape(states)),
      farLand: source(shape(farLand), DETAIL),
      farCoast: source(shape(farCoast), DETAIL),
      farBorders: source(shape(farBorders), DETAIL),
      nearLand: source(near ? shape(nearLand) : nothing),
      nearBorders: source(near ? shape(nearBorders) : nothing),
    },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': c.sea } },
      line('grid', c.grid, 0.7),
      fill('farLand', below),
      fill('nearLand', above),
      line('states', c.state, 1, { minzoom: 2 }),
      line('farBorders', c.coast, 0.8, below),
      line('nearBorders', c.coast, 0.8, above),
      line('farCoast', c.coast, 1, below),
      { ...line('nearCoast', c.coast, 1, above), source: 'nearLand' },
    ],
  };
}

async function street(): Promise<StyleSpecification> {
  const r = await fetch('https://tiles.openfreemap.org/styles/liberty', { signal: wait() });
  if (!r.ok) throw new Error('The street map isn’t answering.');
  return { ...((await r.json()) as StyleSpecification), projection: globe };
}

const EOX = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2025_3857/default/g';
async function satellite(): Promise<StyleSpecification> {
  const r = await fetch(`${EOX}/0/0/0.jpg`, { signal: wait() });
  if (!r.ok) throw new Error('The satellite map isn’t answering.');
  return {
    version: 8,
    projection: globe,
    sources: { eox: { type: 'raster', tiles: [`${EOX}/{z}/{y}/{x}.jpg`], tileSize: 256, maxzoom: 14 } },
    layers: [
      { id: 'sea', type: 'background', paint: { 'background-color': '#0b1a33' } },
      { id: 'eox', type: 'raster', source: 'eox', paint: { 'raster-fade-duration': 150 } },
    ],
  };
}

export const styleFor = async (type: MapType, theme: Theme): Promise<StyleSpecification> =>
  type === 'street' ? street() : type === 'satellite' ? satellite() : simple(theme);

const link = (text: string, href: string) => h('a', { href, target: '_blank', rel: 'noreferrer' }, text);
export function credits(type: MapType): (Node | string)[] {
  // EOX asks for exactly these words for the 2025 pictures.
  if (type === 'satellite')
    return [
      'EOxCloudless ',
      link('https://cloudless.eox.at', 'https://cloudless.eox.at'),
      ' by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)',
    ];
  if (type === 'street')
    return [
      link('OpenFreeMap', 'https://openfreemap.org'),
      ' ',
      link('© OpenMapTiles', 'https://www.openmaptiles.org/'),
      ' Data from ',
      link('OpenStreetMap', 'https://www.openstreetmap.org/copyright'),
    ];
  return [
    link('Natural Earth', 'https://www.naturalearthdata.com'),
    ', place names ',
    link('GeoNames', 'https://www.geonames.org'),
  ];
}
/** How far out to be to see which part of a country it is. Just under DETAIL, so it needs only the coarse shapes. */
export const REGION = 3.9;
/** How close to go for a town, and how close anyone can go. */
export const ZOOM: Record<MapType, { town: number; max: number }> = {
  simple: { town: 8.2, max: 11 },
  street: { town: 10.5, max: 15 },
  satellite: { town: 10.8, max: 13.5 },
};
