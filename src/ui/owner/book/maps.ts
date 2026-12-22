// The book's maps: drawn as lines, so they print sharply at any size.
import { type GeoProjection, geoDistance, geoMercator, geoPath } from 'd3-geo';
import type { FeatureCollection, GeoJSON, Position } from 'geojson';
import labels from '../../../generated/labels.json';
import farBorders from '../../../generated/shapes/far-borders.geojson';
import farLand from '../../../generated/shapes/far-land.geojson';
import nearBorders from '../../../generated/shapes/near-borders.geojson';
import nearLand from '../../../generated/shapes/near-land.geojson';
import states from '../../../generated/shapes/states.geojson';
import type { Entry } from '../../../shared/types.ts';

type LngLat = [number, number];
type Box = [w: number, s: number, e: number, n: number];
interface Piece {
  box: Box;
  shape: GeoJSON;
}
const towns = labels as unknown as [name: string, lng: number, lat: number, thousands: number][];
const EARTH = 6371;
const PT = 72;

const boxOf = (points: Position[]): Box => {
  const b: Box = [180, 90, -180, -90];
  for (const [x, y] of points) {
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  return b;
};
/** One island or one line at a time, so a small map only has to look at what is near it. */
function split(text: string): Piece[] {
  const out: Piece[] = [];
  const take = (g: GeoJSON | null) => {
    if (!g) return;
    if (g.type === 'FeatureCollection') for (const f of (g as FeatureCollection).features) take(f.geometry);
    else if (g.type === 'Feature') take(g.geometry);
    else if (g.type === 'GeometryCollection') g.geometries.forEach(take);
    else if (g.type === 'MultiPolygon')
      for (const coordinates of g.coordinates) take({ type: 'Polygon', coordinates } as GeoJSON);
    else if (g.type === 'MultiLineString')
      for (const coordinates of g.coordinates) take({ type: 'LineString', coordinates } as GeoJSON);
    else if (g.type === 'Polygon') out.push({ box: boxOf(g.coordinates[0]), shape: g });
    else if (g.type === 'LineString') out.push({ box: boxOf(g.coordinates), shape: g });
  };
  take(JSON.parse(text));
  return out;
}
const kept = new Map<string, Piece[]>();
const pieces = (text: string) => {
  if (!kept.has(text)) kept.set(text, split(text));
  return kept.get(text)!;
};
/** They are big, so they are let go of when the book is closed. */
export const forgetShapes = () => kept.clear();

const NS = 'http://www.w3.org/2000/svg';
function s(tag: string, props: Record<string, string | number>, ...kids: (Node | string)[]) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, String(v));
  el.append(...kids);
  return el;
}
const at = (e: Entry): LngLat => [e.at![1], e.at![0]];

interface Spot {
  p: LngLat;
  type: Entry['type'];
  name?: string;
}
interface MapOptions {
  w: number;
  h: number;
  projection: GeoProjection;
  near: boolean;
  spots: Spot[];
  trips?: [LngLat, LngLat][];
  /** How many towns to name, besides the ones that are being shown. */
  names?: number;
  dot?: number;
  label: string;
}
function draw({ w, h, projection, near, spots, trips = [], names = 0, dot = 2.4, label }: MapOptions) {
  projection.clipExtent([
    [-4, -4],
    [w + 4, h + 4],
  ]);
  const corners = [
    [0, 0],
    [w, h],
  ].map((c) => projection.invert!(c as LngLat)!);
  const view: Box = [corners[0][0], corners[1][1], corners[1][0], corners[0][1]];
  const seen = (b: Box) => b[0] <= view[2] && b[2] >= view[0] && b[1] <= view[3] && b[3] >= view[1];
  const path = geoPath(projection).digits(1);
  const d = (text: string) =>
    pieces(text)
      .filter((p) => seen(p.box))
      .map((p) => path(p.shape as Parameters<typeof path>[0]) || '')
      .join('');
  const text: Node[] = [];
  const taken: Box[] = [];
  /** Writes a name beside its dot, on whichever side has room, or not at all. */
  const name = (words: string, x: number, y: number, size: number, className: string, always = false) => {
    const long = words.length * size * 0.52;
    const sides: [number, string][] = [
      [x + dot + 2, 'start'],
      [x - dot - 2, 'end'],
    ];
    const boxes = sides.map(([tx, side]): Box => {
      const x0 = side === 'start' ? tx : tx - long;
      return [x0, y - size * 0.6, x0 + long, y + size * 0.6];
    });
    const clear = (b: Box) =>
      b[0] > 1 &&
      b[2] < w - 1 &&
      b[1] > 1 &&
      b[3] < h - 1 &&
      !taken.some((o) => o[0] < b[2] && o[2] > b[0] && o[1] < b[3] && o[3] > b[1]);
    let n = boxes.findIndex(clear);
    if (n < 0) {
      if (!always) return false;
      n = x > w / 2 ? 1 : 0;
    }
    taken.push(boxes[n]);
    text.push(
      s(
        'text',
        { x: sides[n][0], y: y + size * 0.35, 'text-anchor': sides[n][1], 'font-size': size, class: className },
        words,
      ),
    );
    return true;
  };
  const dots = spots.map((spot) => {
    const [x, y] = projection(spot.p)!;
    taken.push([x - dot, y - dot, x + dot, y + dot]);
    return { ...spot, x, y };
  });
  for (const x of dots) if (x.name) name(x.name, x.x, x.y, names ? 8 : 6.5, 'here', !!names);
  let left = names;
  for (const [words, lng, lat] of towns) {
    if (!left) break;
    if (lng < view[0] || lng > view[2] || lat < view[1] || lat > view[3]) continue;
    const [x, y] = projection([lng, lat])!;
    if (dots.some((o) => Math.hypot(o.x - x, o.y - y) < 9)) continue;
    if (!name(words, x, y, 6.5, 'town')) continue;
    text.push(s('circle', { cx: x.toFixed(1), cy: y.toFixed(1), r: 1, class: 'town' }));
    left--;
  }
  return s(
    'svg',
    {
      viewBox: `0 0 ${w} ${h}`,
      class: 'book-map',
      role: 'img',
      'aria-label': label,
      style: `width:${w / PT}in;height:${h / PT}in`,
    },
    s('rect', { width: w, height: h, class: 'sea' }),
    s('path', { d: d(near ? nearLand : farLand), class: 'land' }),
    s('path', { d: d(states), class: 'state' }),
    s('path', { d: d(near ? nearBorders : farBorders), class: 'border' }),
    ...trips.map((t) => s('path', { d: path({ type: 'LineString', coordinates: t }) || '', class: 'trip' })),
    ...dots.map((o) => s('circle', { cx: o.x.toFixed(1), cy: o.y.toFixed(1), r: dot, class: `dot ${o.type}` })),
    ...text,
  );
}

/** Where one sit was, with a few towns that people know around it. Sizes are in inches. */
export function locator(e: Entry, w: number, h: number) {
  // Distances are bigger in America, and so is what it takes to recognise a place.
  const across = e.at![1] < -30 ? 900 : 360;
  const projection = geoMercator()
    .center(at(e))
    .scale((w * PT * EARTH * Math.cos((e.at![0] * Math.PI) / 180)) / across)
    .translate([(w * PT) / 2, (h * PT) / 2]);
  return draw({
    w: w * PT,
    h: h * PT,
    projection,
    near: true,
    spots: [{ p: at(e), type: e.type, name: e.place.split(',')[0] }],
    names: 4,
    dot: 3.4,
    label: `Map of where ${e.place} is`,
  });
}

function fitted(points: LngLat[], w: number, h: number, pad: number, most: number) {
  const b = boxOf(points);
  const projection = geoMercator().fitExtent(
    [
      [pad, pad],
      [w - pad, h - pad],
    ],
    {
      type: 'MultiPoint',
      coordinates: [
        [b[0], b[1]],
        [b[2], b[3]],
      ],
    } as Parameters<GeoProjection['fitExtent']>[1],
  );
  if (projection.scale() > most) {
    projection
      .center([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2])
      .scale(most)
      .translate([w / 2, h / 2]);
  }
  return projection;
}
const oneOfEach = (entries: Entry[]) => {
  const seen = new Map<string, Spot>();
  for (const e of entries) {
    const had = seen.get(e.at!.join());
    // A place that was ever a sit is shown as one.
    if (!had || e.type === 'Sit') seen.set(e.at!.join(), { p: at(e), type: e.type, name: e.place.split(',')[0] });
  }
  return [...seen.values()];
};
/** Everywhere in the book, joined in order. */
export function journey(entries: Entry[], w: number, h: number, { names = false, pad = 14 } = {}) {
  const placed = entries.filter((e) => e.at);
  const trips = placed
    .slice(1)
    .flatMap((e, i): [LngLat, LngLat][] => (placed[i].at!.join() === e.at!.join() ? [] : [[at(placed[i]), at(e)]]));
  const projection = fitted(placed.map(at), w * PT, h * PT, pad, 3600);
  return draw({
    w: w * PT,
    h: h * PT,
    projection,
    near: projection.scale() > 700,
    spots: oneOfEach(placed).map((x) => (names ? x : { ...x, name: undefined })),
    trips,
    dot: names ? 2.2 : 1.8,
    label: 'Map of the journey',
  });
}
/** The parts of the world with several places in them, biggest first. */
export function regions(entries: Entry[]): Entry[][] {
  const groups: Entry[][] = [];
  for (const e of entries.filter((x) => x.at)) {
    const near = groups.filter((g) => g.some((o) => geoDistance(at(o), at(e)) * EARTH < 1300));
    const joined = [...near.flat(), e];
    for (const g of near) groups.splice(groups.indexOf(g), 1);
    groups.push(joined);
  }
  const places = (g: Entry[]) => new Set(g.map((e) => e.at!.join())).size;
  return groups
    .filter((g) => places(g) > 2)
    .sort((a, b) => places(b) - places(a))
    .map((g) => entries.filter((e) => g.includes(e)));
}
