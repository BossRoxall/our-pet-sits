// The globe. MapLibre draws the map; pins, routes, labels and the vehicle are
// drawn on a canvas above it, so they look the same on every kind of map.
import { geoDistance, geoInterpolate } from 'd3-geo';
import { Map as LibreMap, MercatorCoordinate, setWorkerUrl } from 'maplibre-gl';
import workerText from 'maplibre-worker';
import labels from '../../generated/labels.json';
import { vehicle } from '../../shared/journey.ts';
import type { Entry, MapType, Point, Vehicle } from '../../shared/types.ts';
import { besideThis, closer, credits, REGION, styleFor, ZOOM } from './basemaps.ts';
import { calm, h } from './dom.ts';
import { app, onPrefs, theme } from './state.ts';
import { drawVehicle } from './vehicles.ts';

setWorkerUrl(URL.createObjectURL(new Blob([workerText], { type: 'text/javascript' })));

type LngLat = [number, number];
type Town = [name: string, lng: number, lat: number, thousands: number];
let towns = labels as unknown as Town[];
if (ON_THE_WEB) {
  const file = besideThis(labels as unknown as string);
  towns = [];
  // Without the names of towns the map still works.
  fetch(file)
    .then((r) => r.json())
    .then((list: Town[]) => {
      towns = list;
      dispatchEvent(new Event('towns'));
    })
    .catch(() => {});
}
interface Stop {
  i: number;
  e: Entry;
  p: LngLat;
}
interface Group {
  x: number;
  y: number;
  r: number;
  here: boolean;
  color: string;
  stops: Stop[];
}
interface Trip {
  from: Stop;
  to: Stop;
  by: Vehicle;
  line: (t: number) => LngLat;
  done: number;
  arrived: boolean;
}
const RAD = Math.PI / 180;
const FOV = 0.6435011087932844; // MapLibre's own, in radians
const lngLat = ([lat, lng]: Point): LngLat => [lng, lat];

/** Creates the map with its type, credits and fallback; the family's form uses this too. */
export function makeMap(
  box: HTMLElement,
  options: { center: LngLat; zoom: number },
  notice: (text: string) => void,
  wanted = () => app.prefs.mapType,
  /** Only a picture: nothing on it moves, and it is always flat, as a globe seen through a narrow strip looks bent. */
  still = false,
) {
  const credit = h('p', { class: 'credit' });
  const holder = h('div', { class: 'map-holder' });
  box.prepend(holder, credit);
  const map = new LibreMap({
    container: holder,
    style: { version: 8, sources: {}, layers: [], projection: { type: 'globe' } },
    ...options,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    maxPitch: 0,
    fadeDuration: 0,
    maxTileCacheSize: 24, // the usual number is far more than anyone comes back to
    refreshExpiredTiles: false,
    interactive: !still,
  });
  // MapLibre ignores a change of size that comes before its first frame.
  const settle = requestAnimationFrame(() => map.resize());
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  const flat = () => still || app.prefs.mapShape === 'flat';
  const projection = () => ({ type: flat() ? 'mercator' : 'globe' }) as const;
  /** The same map, so what is in the middle stays there at the same size. */
  function bend() {
    // Side by side copies of a flat world would have no pins on them.
    map.setRenderWorldCopies(!flat());
    box.dataset.shape = flat() ? 'flat' : 'globe';
    if (map.getProjection()?.type !== projection().type) map.setProjection(projection());
  }
  let ready = false; // a style that is still on its way can't be bent
  map.on('style.load', () => {
    ready = true;
    bend();
  });
  let type: MapType = 'simple';
  let shown = '';
  let turn = 0;
  let failures = 0;
  async function use(want: MapType) {
    const key = want === 'simple' ? `simple ${theme().id}` : want;
    if (key === shown) return;
    const mine = ++turn;
    failures = 0;
    try {
      if (want === 'simple' && !still) closer(map);
      const style = await styleFor(want, theme());
      if (mine !== turn) return;
      shown = key;
      type = want;
      box.dataset.map = type;
      map.setMaxZoom(ZOOM[type].max);
      ready = false;
      map.setStyle({ ...style, projection: projection() }, { diff: false });
      credit.replaceChildren(...credits(type));
      if (want !== 'simple' || wanted() === 'simple') notice('');
    } catch {
      if (mine !== turn) return;
      notice(`The ${want} map can’t be reached, so this is the simple one. Check the internet connection.`);
      await use('simple');
    }
  }
  if (!still) map.on('zoom', () => type === 'simple' && closer(map));
  // Better in a quiet moment than in the middle of the first flight, where it would show.
  // On the web site it is a large file, so it waits until someone goes close.
  if (!ON_THE_WEB && !still) map.on('idle', () => type === 'simple' && closer(map, true));
  map.on('data', (e) => {
    if ('tile' in e && e.tile) failures = 0;
  });
  map.on('error', () => {
    if (type === 'simple') return notice('Part of the map couldn’t be drawn. Everything else still works.');
    if (++failures < 6) return;
    notice(`The ${type} map stopped loading, so this is the simple one.`);
    use('simple');
  });
  const again = () => {
    if (ready) bend();
    use(wanted());
  };
  window.addEventListener('online', again);
  const stop = onPrefs(again);
  again();
  return {
    map,
    type: () => type,
    remove() {
      turn++;
      cancelAnimationFrame(settle);
      stop();
      window.removeEventListener('online', again);
      map.remove();
    },
  };
}

export const NO_MAP = 'The map can’t be drawn on this computer just now. Restarting the computer may bring it back.';
type SitMapLike = Pick<
  SitMap,
  'held' | 'destroy' | 'show' | 'zoomBy' | 'overview' | 'goTo' | 'place' | 'travel' | 'stopTrip'
>;
interface Look {
  /** What a screen reader calls it. */
  label: string;
  still?: boolean;
}
/** The map, or, on a computer that can't draw one, a message in its place and everything else still working. */
export function sitMap(
  box: HTMLElement,
  pick: (indexes: number[]) => void,
  notice: (text: string) => void,
  look: Look,
): SitMapLike {
  try {
    return new SitMap(box, pick, notice, look);
  } catch (e) {
    console.info(e);
    box.querySelectorAll('.map-holder, .credit, .zoom, .map-types, .key').forEach((x) => x.remove());
    notice(NO_MAP);
    const nothing = () => {};
    return {
      held: false,
      destroy: nothing,
      show: nothing,
      zoomBy: nothing,
      overview: nothing,
      goTo: nothing,
      place: nothing,
      stopTrip: nothing,
      travel: async () => true,
    };
  }
}

class SitMap {
  private made: ReturnType<typeof makeMap>;
  private map: LibreMap;
  private canvas = h('canvas', { class: 'overlay', 'aria-hidden': 'true' });
  private ctx = this.canvas.getContext('2d')!;
  private under = h('canvas');
  private kept = false;
  private stops: Stop[] = [];
  private groups: Group[] = [];
  private current = -1;
  private trip: Trip | null = null;
  private run = 0;
  private frame = 0;
  private w = 0;
  private h = 0;
  /** While true the vehicle waits where it is. */
  held = false;

  private unwatch = () => {};
  private pick: (indexes: number[]) => void;
  private still: boolean;
  constructor(
    box: HTMLElement,
    pick: (indexes: number[]) => void,
    notice: (text: string) => void,
    { label, still = false }: Look,
  ) {
    this.pick = pick;
    this.still = still;
    this.made = makeMap(box, { center: [-55, 40], zoom: 1.2 }, notice, undefined, still);
    this.map = this.made.map;
    const holder = this.map.getCanvasContainer();
    holder.append(this.canvas);
    const el = this.map.getCanvas();
    if (still) this.map.getContainer().setAttribute('aria-hidden', 'true');
    else el.setAttribute('aria-label', label);
    this.map.on('render', () => this.draw());
    this.map.on('resize', () => this.size());
    this.map.on('click', (e) => {
      const g = this.hit(e.point.x, e.point.y);
      if (g) this.choose(g);
    });
    this.map.on('mousemove', (e) => {
      el.style.cursor = this.hit(e.point.x, e.point.y) ? 'pointer' : '';
    });
    this.size();
    this.map.jumpTo({ center: [-55, 40], zoom: this.worldZoom() });
    let shape = app.prefs.mapShape;
    this.unwatch = onPrefs((p) => {
      if (p.mapShape === shape) return;
      shape = p.mapShape;
      // Nothing in particular is being looked at, so all of the world should fit its new shape.
      if (this.current < 0 && this.map.getZoom() < 2.6) this.map.jumpTo({ center: [-55, 40], zoom: this.worldZoom() });
      this.touch();
    });
    document.fonts.ready.then(() => this.touch());
    window.addEventListener('towns', this.named);
  }
  private named = () => this.touch();
  destroy() {
    this.run++;
    cancelAnimationFrame(this.frame);
    this.unwatch();
    window.removeEventListener('towns', this.named);
    this.made.remove();
  }

  /** Which entries to show, by their place in the whole list. */
  show(list: { e: Entry; i: number }[]) {
    this.stops = list.filter((s) => s.e.at).map(({ e, i }) => ({ e, i, p: lngLat(e.at!) }));
    this.touch();
  }
  zoomBy(d: number) {
    this.map.easeTo({ zoom: this.map.getZoom() + d, duration: calm.matches ? 0 : 300 });
  }
  /** All of it. With a `center`, the stop that was chosen stays chosen. */
  overview(center?: LngLat) {
    this.stopTrip();
    if (!center) this.current = -1;
    this.move(center || [-55, 40], this.worldZoom(), 1200);
  }
  /** Shows which part of the country a stop is in. */
  place(i: number, slowly = false) {
    this.stopTrip();
    this.current = i;
    const s = this.stops.find((x) => x.i === i);
    if (!s) return;
    if (slowly) this.move(s.p, REGION, 900);
    else this.map.jumpTo({ center: s.p, zoom: REGION });
  }
  goTo(i: number) {
    this.stopTrip();
    this.current = i;
    const s = this.stops.find((x) => x.i === i);
    if (!s) return this.touch();
    const z = ZOOM[this.made.type()];
    this.move(s.p, Math.min(z.max, Math.max(z.town - 2, Math.min(this.map.getZoom(), z.town))), 1400, true);
  }

  /** Travels from one stop to another. Resolves true on arrival, false if interrupted. */
  async travel(a: number, b: number): Promise<boolean> {
    const from = this.stops.find((s) => s.i === a);
    const to = this.stops.find((s) => s.i === b);
    this.stopTrip();
    this.current = b;
    const mine = this.run;
    const town = ZOOM[this.made.type()].town;
    if (!from || !to || calm.matches || geoDistance(from.p, to.p) < 0.0004) {
      if (from && to)
        this.trip = {
          from,
          to,
          by: vehicle(from.e.at!, to.e.at!, to.e.arrived),
          line: geoInterpolate(from.p, to.p),
          done: 1,
          arrived: true,
        };
      if (to) await this.move(to.p, town, 900);
      else this.touch();
      return mine === this.run;
    }
    const line = geoInterpolate(from.p, to.p);
    const trip: Trip = { from, to, by: vehicle(from.e.at!, to.e.at!, to.e.arrived), line, done: 0, arrived: false };
    this.trip = trip;
    const view = this.viewOf(from.p, to.p);
    await this.move(view.center, Math.min(town, view.zoom), 1100);
    if (mine !== this.run) return false;
    const far = geoDistance(from.p, to.p);
    await this.animate(2400 + Math.min(1, far / 1.2) * 1800, (t) => {
      trip.done = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
    });
    if (mine !== this.run) return false;
    trip.done = 1;
    trip.arrived = true;
    await this.move(to.p, town, 1300);
    return mine === this.run;
  }
  stopTrip() {
    this.run++;
    this.held = false;
    this.trip = null;
    this.map.stop();
    this.touch();
  }

  private move(center: LngLat, zoom: number, ms: number, hop = false): Promise<void> {
    return new Promise((ok) => {
      if (calm.matches) {
        this.map.jumpTo({ center, zoom });
        return ok();
      }
      const c = this.map.getCenter();
      const far = geoDistance([c.lng, c.lat], center);
      if (far < 1e-6 && Math.abs(this.map.getZoom() - zoom) < 0.01) return ok();
      // Finish any earlier move first, so its ending isn't taken for this one's.
      this.map.stop();
      this.map.once('moveend', () => ok());
      if (hop && far > 0.02) this.map.flyTo({ center, zoom, duration: ms + Math.min(900, far * 900) });
      else this.map.easeTo({ center, zoom, duration: ms });
    });
  }
  private animate(ms: number, step: (t: number) => void): Promise<void> {
    const mine = this.run;
    return new Promise((ok) => {
      let spent = 0;
      let last = performance.now();
      const tick = (now: number) => {
        if (mine !== this.run) return ok();
        if (now - last < 6) return requestAnimationFrame(tick); // as smooth as the map, up to 120 a second
        // A long gap means the window was hidden; carry on from where it was.
        if (!this.held) spent += Math.min(100, now - last);
        last = now;
        step(Math.min(1, spent / ms));
        if (!this.held) this.draw(false);
        if (spent < ms) requestAnimationFrame(tick);
        else {
          this.under.width = this.under.height = 0;
          this.kept = false;
          ok();
        }
      };
      requestAnimationFrame(tick);
    });
  }

  // ---------- geometry ----------
  private radius(zoom = this.map.getZoom(), lat = this.map.getCenter().lat) {
    return (512 * 2 ** zoom) / (2 * Math.PI) / Math.cos(lat * RAD);
  }
  private distance() {
    return this.h / 2 / Math.tan(FOV / 2);
  }
  private solve(lat: number, fits: (R: number) => boolean) {
    let lo = -1;
    let hi = 14;
    for (let n = 0; n < 30; n++) {
      const mid = (lo + hi) / 2;
      if (fits(this.radius(mid, lat))) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  private get flat() {
    return this.still || app.prefs.mapShape === 'flat';
  }
  /** How wide the whole flat world is, in pixels. */
  private world(zoom = this.map.getZoom()) {
    return 512 * 2 ** zoom;
  }
  private worldZoom() {
    if (this.flat) return Math.log2(Math.max(this.w, 320) / 512);
    const d = this.distance();
    const room = Math.min(this.w, this.h) * 0.45;
    return this.solve(40, (R) => (d * R) / Math.sqrt((R + d) ** 2 - R * R) < room);
  }
  /** The closest view that still holds both ends, with room for their labels. */
  private viewOf(a: LngLat, b: LngLat): { center: LngLat; zoom: number } {
    const line = geoInterpolate(a, b);
    if (!this.flat) return { center: line(0.5), zoom: this.zoomFor(a, b) };
    // The shortest way bends towards the pole on a flat map, so all of it has to fit.
    const points = Array.from({ length: 17 }, (_, i) => MercatorCoordinate.fromLngLat(line(i / 16)));
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const [west, east, north, south] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const { lng, lat } = new MercatorCoordinate((west + east) / 2, (north + south) / 2).toLngLat();
    // A trip that leaves on one side and comes in on the other needs the whole width.
    if (xs.some((x, i) => i && Math.abs(x - xs[i - 1]) > 0.5)) return { center: [0, lat], zoom: this.worldZoom() };
    const across = Math.max(120, this.w - 260) / Math.max(1e-6, east - west);
    const down = Math.max(90, this.h - 300) / Math.max(1e-6, south - north);
    return { center: [lng, lat], zoom: Math.max(this.worldZoom(), Math.log2(Math.min(across, down) / 512)) };
  }
  private zoomFor(a: LngLat, b: LngLat) {
    const mid = geoInterpolate(a, b)(0.5);
    const half = geoDistance(a, b) / 2;
    const north = Math.abs(b[1] - a[1]);
    const east = Math.abs(((((b[0] - a[0] + 540) % 360) + 360) % 360) - 180) * Math.cos(mid[1] * RAD);
    const len = Math.hypot(north, east) || 1;
    // Clear of the signs at each end, and of the buttons in the top corners.
    const room = Math.min(
      Math.max(60, this.w / 2 - 130) / Math.max(0.05, east / len),
      Math.max(45, this.h / 2 - 150) / Math.max(0.05, north / len),
    );
    const d = this.distance();
    return this.solve(mid[1], (R) => (d * R * Math.sin(half)) / (d + R * (1 - Math.cos(half))) < room);
  }
  private project(p: LngLat): [number, number] | null {
    const c = this.map.getCenter();
    const R = this.radius();
    if (!this.flat && Math.cos(geoDistance([c.lng, c.lat], p)) < R / (R + this.distance())) return null; // behind the globe
    const { x, y } = this.map.project(p);
    return [x, y];
  }

  // ---------- drawing ----------
  private size() {
    const el = this.map.getContainer();
    const d = devicePixelRatio || 1;
    this.w = el.clientWidth;
    this.h = el.clientHeight;
    this.canvas.width = Math.round(this.w * d);
    this.canvas.height = Math.round(this.h * d);
    this.ctx.setTransform(d, 0, 0, d, 0, 0);
    this.touch();
  }
  private touch() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.draw());
  }

  /** While only the vehicle moves, everything under it is one saved picture. */
  private draw(mapMoved = true) {
    if (!this.w) return;
    const { ctx, canvas, under } = this;
    ctx.clearRect(0, 0, this.w, this.h);
    if (mapMoved || !this.trip || !this.kept) {
      this.drawRoute();
      this.drawPins();
      this.kept = !mapMoved;
      if (this.kept) {
        under.width = canvas.width;
        under.height = canvas.height;
        under.getContext('2d')!.drawImage(canvas, 0, 0);
      }
    } else ctx.drawImage(under, 0, 0, this.w, this.h);
    this.drawTrip();
  }
  private look() {
    const { c } = theme();
    const type = this.made.type();
    if (type === 'satellite')
      return {
        ...c,
        label: '#ffffff',
        town: '#e4ebf2',
        halo: '#101820',
        route: '#ffffff',
        sit: '#c4115f',
        between: '#9a4a0d',
        home: '#3f4d46',
        onPin: '#ffffff',
      };
    if (type === 'street')
      return {
        ...c,
        label: '#22312b',
        halo: '#ffffff',
        route: '#22312b',
        ...(theme().dark && { sit: '#c4115f', between: '#9a4a0d', home: '#4a5a52', onPin: '#ffffff' }),
      };
    return c;
  }
  private trace(line: (t: number) => LngLat, to = 1, far = 0.3) {
    const { ctx } = this;
    const n = Math.max(2, Math.ceil(to * Math.min(60, 4 + far * 60)));
    let down = false;
    let x = 0;
    const half = this.flat ? this.world() / 2 : Infinity;
    for (let k = 0; k <= n; k++) {
      const p = this.project(line((k / n) * to));
      // Off one edge of the flat map and in at the other.
      if (p && Math.abs(p[0] - x) > half) down = false;
      if (p) x = p[0];
      if (p) down ? ctx.lineTo(...p) : ctx.moveTo(...p);
      down = !!p;
    }
  }
  private lines = new Map<string, { line: (t: number) => LngLat; far: number }>();
  private drawRoute() {
    const { ctx, stops } = this;
    ctx.beginPath();
    for (let k = 1; k < stops.length; k++) {
      const a = stops[k - 1].p;
      const b = stops[k].p;
      const key = `${a} ${b}`;
      let l = this.lines.get(key);
      if (!l) {
        l = { line: geoInterpolate(a, b), far: geoDistance(a, b) };
        this.lines.set(key, l);
      }
      if (l.far > 1e-4) this.trace(l.line, 1, l.far);
    }
    ctx.strokeStyle = this.look().route;
    ctx.globalAlpha = this.trip ? 0.1 : 0.2;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  private drawTrip() {
    const t = this.trip;
    if (!t) return;
    const { ctx } = this;
    const c = this.look();
    const far = geoDistance(t.from.p, t.to.p);
    ctx.lineCap = 'round';
    ctx.beginPath();
    this.trace(t.line, 1, far);
    ctx.strokeStyle = c.route;
    ctx.lineWidth = 2;
    ctx.setLineDash([1, 8]);
    if (!t.arrived) ctx.stroke();
    ctx.setLineDash([]);
    if (t.done > 0) {
      ctx.beginPath();
      this.trace(t.line, t.done, far);
      ctx.strokeStyle = c.halo;
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.strokeStyle = c.sit;
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    if (t.arrived) return;
    const a = this.project(t.from.p);
    const b = this.project(t.to.p);
    if (a && b) {
      const above = a[1] <= b[1];
      this.flag('Leaving', t.from.e.place, a, above, c.halo, c.label, c.route);
      this.flag('Going to', t.to.e.place, b, !above, c.sit, c.onPin, c.sit);
    }
    const here = this.project(t.line(t.done));
    const ahead = this.project(t.line(Math.min(1, t.done + 0.02)));
    const behind = this.project(t.line(Math.max(0, t.done - 0.02)));
    if (here && (ahead || behind)) {
      const p = ahead || here;
      const q = behind || here;
      drawVehicle(ctx, t.by, here[0], here[1], Math.atan2(p[1] - q[1], p[0] - q[0]), {
        fill: c.sit,
        rim: c.halo,
        dark: c.label,
      });
    }
  }
  /** A sign on a short post, above or below its place. */
  private flag(
    small: string,
    big: string,
    [x, y]: [number, number],
    above: boolean,
    back: string,
    text: string,
    edge: string,
  ) {
    const { ctx } = this;
    ctx.font = '700 19px Cabin, sans-serif';
    const w = Math.min(this.w - 24, Math.max(ctx.measureText(big).width, 60) + 28);
    const top = above ? y - 78 : y + 26;
    const edge0 = top < 180 ? 80 : 12; // the zoom buttons are in that corner
    const left = Math.max(edge0, Math.min(this.w - w - 12, x - w / 2));
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, above ? top + 52 : top);
    ctx.strokeStyle = edge;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(left, top, w, 52, 6);
    ctx.fillStyle = back;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = text;
    ctx.textBaseline = 'middle';
    ctx.fillText(big, left + 14, top + 34, w - 28);
    ctx.font = '500 14px Cabin, sans-serif';
    ctx.fillText(small, left + 14, top + 15);
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, 7);
    ctx.fillStyle = edge;
    ctx.fill();
  }

  private drawPins() {
    const { ctx, w, h: hgt } = this;
    const c = this.look();
    const type = this.made.type();
    const zoom = this.map.getZoom();
    const travelling = this.trip && !this.trip.arrived;
    const groups: Group[] = [];
    const order = [...this.stops].sort(
      (a, b) =>
        Number(b.i === this.current) - Number(a.i === this.current) ||
        Number(b.e.type === 'Sit') - Number(a.e.type === 'Sit'),
    );
    for (const s of order) {
      const at = this.project(s.p);
      if (!at || at[0] < -20 || at[1] < -20 || at[0] > w + 20 || at[1] > hgt + 20) continue;
      const g = groups.find((q) => Math.hypot(q.x - at[0], q.y - at[1]) < 24);
      if (g) g.stops.push(s);
      else groups.push({ x: at[0], y: at[1], r: 0, here: false, color: '', stops: [s] });
    }
    const boxes: [number, number, number, number][] = [];
    const label = (text: string, x: number, y: number, r: number, font: string, color: string, always = false) => {
      ctx.font = font;
      const wide = ctx.measureText(text).width;
      const box: [number, number, number, number] = [x + r + 5, y - 10, wide, 20];
      // The one that has to be there goes under its pin where there is no room beside it.
      if (always && box[0] + wide > w - 6 && x < w) {
        box[0] = Math.max(6, Math.min(w - wide - 6, x - wide / 2));
        box[1] = y + r + 6;
      }
      if (
        !always &&
        (box[0] + box[2] > w ||
          boxes.some(
            (b) => box[0] < b[0] + b[2] && box[0] + box[2] > b[0] && box[1] < b[1] + b[3] && box[1] + box[3] > b[1],
          ))
      )
        return false;
      boxes.push(box);
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = c.halo;
      ctx.strokeText(text, box[0], box[1] + 10, w - 12);
      ctx.fillStyle = color;
      ctx.fillText(text, box[0], box[1] + 10, w - 12);
      return true;
    };
    for (const g of groups) {
      g.stops.sort((a, b) => a.i - b.i);
      const sits = g.stops.some((s) => s.e.type === 'Sit');
      g.here = g.stops.some((s) => s.i === this.current);
      g.color = sits ? c.sit : g.stops.some((s) => s.e.type === 'Between') ? c.between : c.home;
      g.r = g.stops.length > 1 ? 12 + Math.min(9, g.stops.length / 5) : sits ? 8 : 6;
      boxes.push([g.x - g.r, g.y - g.r, g.r * 2, g.r * 2]);
    }
    ctx.globalAlpha = travelling ? 0.35 : 1;
    for (const g of [...groups].sort((a, b) => Number(a.here) - Number(b.here))) {
      if (g.here) {
        ctx.beginPath();
        ctx.arc(g.x, g.y, g.r + 7, 0, 7);
        ctx.strokeStyle = g.color;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(g.x, g.y, g.r, 0, 7);
      ctx.fillStyle = g.color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = c.halo;
      ctx.stroke();
      if (g.stops.length > 1) {
        ctx.font = '700 14px Cabin, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = c.onPin;
        ctx.fillText(String(g.stops.length), g.x, g.y + 0.5);
        ctx.textAlign = 'left';
      }
    }
    ctx.globalAlpha = 1;
    this.groups = travelling ? [] : groups;
    if (!travelling) {
      const now = groups.find((g) => g.here);
      if (now)
        label(
          now.stops.find((s) => s.i === this.current)!.e.place,
          now.x,
          now.y,
          now.r + 6,
          '700 20px Cabin, sans-serif',
          c.label,
          true,
        );
      if (zoom > 5)
        for (const g of groups) {
          const names = new Set(g.stops.map((s) => s.e.place));
          if (!g.here && names.size === 1) label([...names][0], g.x, g.y, g.r, '600 16px Cabin, sans-serif', c.label);
        }
    }
    // The street map has its own names. The others get towns, big ones first.
    if (type === 'street' || zoom < 3.6) return;
    const least = zoom < 4.5 ? 1500 : zoom < 5.5 ? 500 : zoom < 6.5 ? 200 : zoom < 7.5 ? 70 : zoom < 8.5 ? 20 : 6;
    const b = this.map.getBounds();
    let room = 45;
    for (const [name, lng, lat, thousands] of towns) {
      if (thousands < least || !room) break;
      if (lat < b.getSouth() || lat > b.getNorth() || lng < b.getWest() || lng > b.getEast()) continue;
      const at = this.project([lng, lat]);
      if (
        at &&
        at[0] > 0 &&
        at[1] > 0 &&
        at[0] < w &&
        at[1] < hgt &&
        label(name, at[0], at[1], 0, `${thousands >= 200 ? 600 : 400} 15px Cabin, sans-serif`, c.town)
      ) {
        room--;
        ctx.fillRect(at[0] - 2, at[1] - 2, 4, 4);
      }
    }
  }

  private hit(x: number, y: number) {
    return this.groups.find((g) => Math.hypot(g.x - x, g.y - y) < Math.max(g.r + 5, 16));
  }
  private choose(g: Group) {
    const spread = Math.max(...g.stops.map((s) => geoDistance(s.p, g.stops[0].p)));
    const max = ZOOM[this.made.type()].max;
    if (g.stops.length > 1 && spread > 0.0006 && this.map.getZoom() < max - 0.2) {
      const mid: LngLat = [0, 1].map((k) => g.stops.reduce((a, s) => a + s.p[k], 0) / g.stops.length) as LngLat;
      const want = this.solve(mid[1], (R) => R * spread < Math.min(this.w, this.h) * 0.35);
      this.stopTrip();
      this.move(mid, Math.min(max, Math.max(this.map.getZoom() + 1, want)), 700);
    } else this.pick(g.stops.map((s) => s.i));
  }
}
