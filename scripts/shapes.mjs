// Turns the Natural Earth atlases into GeoJSON the simple map can use as it is.
// Doing it here keeps the app quick to start: the map's own worker reads the text.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { geoArea, geoEquirectangular, geoPath } from 'd3-geo';
import { feature, mesh } from 'topojson-client';

const require = createRequire(import.meta.url);

/** Cuts shapes where the map's two edges meet, which MapLibre leaves to us. */
function cut(shape) {
  const rings = [];
  const lines = [];
  let now = [];
  const flush = () => {
    if (now.length > 1) lines.push(now);
    now = [];
  };
  const add = (x, y) => now.push([x, -y]);
  const flat = geoEquirectangular()
    .scale(180 / Math.PI)
    .translate([0, 0])
    .precision(0);
  geoPath(flat, {
    moveTo(x, y) {
      flush();
      add(x, y);
    },
    lineTo: add,
    closePath() {
      now.push(now[0]);
      rings.push(now);
      now = [];
    },
    arc() {},
    beginPath() {},
  })(shape);
  flush();
  return { rings, lines };
}
const twiceArea = (r) => r.reduce((n, p, i) => (i ? n + r[i - 1][0] * p[1] - p[0] * r[i - 1][1] : 0), 0);
function inside([x, y], r) {
  let yes = false;
  for (let i = 1; i < r.length; i++) {
    const [ax, ay] = r[i - 1];
    const [bx, by] = r[i];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) yes = !yes;
  }
  return yes;
}
/** Leaves out points that move a line by less than `off` degrees (Douglas and Peucker's method). */
function simpler(line, off) {
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const todo = [[0, line.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    const [ax, ay] = line[a];
    const squash = Math.max(0.15, Math.cos((ay * Math.PI) / 180)); // degrees of longitude are shorter up north
    const dx = (line[b][0] - ax) * squash;
    const dy = line[b][1] - ay;
    const len = dx * dx + dy * dy;
    let far = off * off;
    let at = 0;
    for (let i = a + 1; i < b; i++) {
      const px = (line[i][0] - ax) * squash;
      const py = line[i][1] - ay;
      const t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > far) [far, at] = [d, i];
    }
    if (at) {
      keep[at] = 1;
      todo.push([a, at], [at, b]);
    }
  }
  return line.filter((_, i) => keep[i]);
}
/** Towns are looked at closely; the Arctic and Antarctic, with a third of the world's coastline, are not. */
const NEAR = 0.0025;
const POLAR = 0.03;
const thin = (list, least) =>
  list.map((l) => simpler(l, Math.abs(l[0][1]) > 66 ? POLAR : NEAR)).filter((l) => l.length >= least);

function polygons(shape, thinner = false) {
  // A few specks collapse to nothing in the source data and would come out as "the whole world".
  const pieces = shape.coordinates.map((coordinates) => ({ type: 'Polygon', coordinates }));
  const whole = pieces.filter((p) => geoArea(p) < 2 * Math.PI).flatMap((p) => cut(p).rings);
  const rings = thinner ? thin(whole, 4) : whole;
  const land = rings.filter((r) => twiceArea(r) < 0).map((r) => [r]);
  for (const lake of rings.filter((r) => twiceArea(r) > 0)) land.find(([r]) => inside(lake[0], r))?.push(lake);
  return { type: 'MultiPolygon', coordinates: land };
}
function lines(shape, thinner = false) {
  const all = cut(shape).lines;
  return { type: 'MultiLineString', coordinates: thinner ? thin(all, 2) : all };
}

/** Writes one file per layer. `far` is for the whole globe, `near` for a country or closer. */
export function makeShapes(dir) {
  if (fs.existsSync(path.join(dir, 'states.geojson'))) return;
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, shape, places) => {
    const round = 10 ** places;
    const text = JSON.stringify(shape, (_k, v) => (typeof v === 'number' ? Math.round(v * round) / round : v));
    fs.writeFileSync(path.join(dir, `${name}.geojson`), text);
  };
  for (const [name, atlas, places] of [
    ['far', require('world-atlas/countries-50m.json'), 2],
    ['near', require('world-atlas/countries-10m.json'), 3],
  ]) {
    const { countries, land } = atlas.objects;
    write(`${name}-land`, polygons(feature(atlas, land).features[0].geometry, name === 'near'), places);
    if (name === 'far') write('far-coast', lines(mesh(atlas, countries, (a, b) => a === b)), places);
    write(
      `${name}-borders`,
      lines(
        mesh(atlas, countries, (a, b) => a !== b),
        name === 'near',
      ),
      places,
    );
  }
  const us = require('us-atlas/states-10m.json');
  write('states', lines(mesh(us, us.objects.states, (a, b) => a !== b)), 3);
}
