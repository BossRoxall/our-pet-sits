// Builds everything the app runs from into dist/.
//   dist/main.mjs, preload.cjs, heic-worker.cjs   the Electron side
//   dist/ui       the family's app
//   dist/shared   the viewer that goes in a shared copy: no editing code
//   dist/site     the same viewer for the web site, with the map's shapes in files of their own
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import esbuild from 'esbuild';
import { makeShapes } from './shapes.mjs';

const root = path.join(import.meta.dirname, '..');
const dist = path.join(root, 'dist');
const generated = path.join(root, 'src', 'generated');
const require = createRequire(import.meta.url);

/** GeoNames places (CC BY 4.0): a long list to search, a short one to label the simple map. */
function makeTowns() {
  const out = path.join(generated, 'towns.tsv');
  if (fs.existsSync(out)) return;
  const cities = require('all-the-cities');
  const more = require('cities.json/cities.json');
  const regions = new Map(require('cities.json/admin1.json').map((r) => [r.code, r.name]));
  const countries = new Intl.DisplayNames('en', { type: 'region' });
  const uk = { ENG: 'England', SCT: 'Scotland', WLS: 'Wales', NIR: 'Northern Ireland' };
  const line = (name, cc, admin, lat, lng) => {
    const region = cc === 'GB' ? '' : regions.get(`${cc}.${admin}`) || '';
    const country = cc === 'GB' ? uk[admin] || 'United Kingdom' : cc === 'US' ? 'USA' : countries.of(cc);
    return [name, region, country, Number(lat).toFixed(2), Number(lng).toFixed(2)].join('\t');
  };
  const seen = new Set();
  const lines = [];
  const add = (l) => {
    if (seen.has(l)) return;
    seen.add(l);
    lines.push(l);
  };
  const ranked = cities.filter((c) => /^PPL/.test(c.featureCode)).sort((a, b) => b.population - a.population);
  for (const c of ranked) add(line(c.name, c.country, c.adminCode, c.loc.coordinates[1], c.loc.coordinates[0]));
  for (const c of more) add(line(c.name, c.country, c.admin1, c.lat, c.lng));
  const least = { GB: 6000, IE: 3000, US: 12000, CY: 2000 };
  const labels = ranked
    .filter((c) => c.population >= (least[c.country] || 60000) && c.featureCode !== 'PPLX')
    .map((c) => [
      c.name,
      +c.loc.coordinates[0].toFixed(2),
      +c.loc.coordinates[1].toFixed(2),
      Math.round(c.population / 1000),
    ]);
  fs.mkdirSync(generated, { recursive: true });
  fs.writeFileSync(path.join(generated, 'labels.json'), JSON.stringify(labels));
  fs.writeFileSync(out, lines.join('\n'));
}

/** Background workers as text, so that they also start from a folder opened as a file. */
const workers = {
  'maplibre-worker': require.resolve('maplibre-gl/dist/maplibre-gl-worker.mjs'),
  'jpeg-worker': path.join(root, 'src/ui/owner/jpeg-worker.ts'),
};
const workerAsText = {
  name: 'worker-as-text',
  setup(b) {
    b.onResolve({ filter: /^(maplibre|jpeg)-worker$/ }, (a) => ({ path: a.path, namespace: 'worker' }));
    b.onLoad({ filter: /.*/, namespace: 'worker' }, async (a) => {
      const r = await esbuild.build({
        entryPoints: [workers[a.path]],
        bundle: true,
        minify: true,
        format: 'iife',
        write: false,
        legalComments: 'none',
      });
      return { contents: r.outputFiles[0].text, loader: 'text' };
    });
  },
};

/** On the web site the shapes are fetched when they are needed, so the first page comes quickly. */
const shapesApart = {
  name: 'shapes-apart',
  setup(b) {
    b.onLoad({ filter: /\.geojson$|generated.labels\.json$/ }, (a) => {
      const name = `map/${path.basename(a.path).replace(/\.geojson$/, '')}`.replace(/(\.json)?$/, '.json');
      fs.mkdirSync(path.join(dist, 'site', 'map'), { recursive: true });
      fs.copyFileSync(a.path, path.join(dist, 'site', name));
      return { contents: name, loader: 'text' };
    });
  },
};

makeTowns();
makeShapes(path.join(generated, 'shapes'));
fs.rmSync(dist, { recursive: true, force: true });
const { version } = require('../package.json');
const define = {
  APP_VERSION: JSON.stringify(version),
  ON_THE_WEB: 'false',
  // Only scripts/package.mjs gives one, and only for a signed app: nothing else can update itself.
  UPDATE_FEED: JSON.stringify(process.env.PETSITS_BUILD_FEED || ''),
  // An app made to try updates keeps to this folder, since macOS opens it again with no other word of where to look.
  TRIAL: JSON.stringify(process.env.PETSITS_TRIAL || ''),
};
const node = {
  bundle: true,
  platform: 'node',
  target: 'node24',
  external: ['electron'],
  sourcemap: false,
  absWorkingDir: root,
  define,
};
const ui = {
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome120', 'safari17', 'firefox121'],
  charset: 'utf8',
  absWorkingDir: root,
  define,
  loader: { '.woff2': 'file', '.woff': 'empty', '.geojson': 'text' },
  assetNames: 'fonts/[name]',
  plugins: [workerAsText],
  metafile: true,
  legalComments: 'none',
};
const [, , , , shared, site] = await Promise.all([
  esbuild.build({ ...node, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.mjs', format: 'esm' }),
  esbuild.build({ ...node, entryPoints: ['src/main/heic-worker.ts'], outfile: 'dist/heic-worker.cjs', format: 'cjs' }),
  esbuild.build({ ...node, entryPoints: ['src/preload/preload.ts'], outfile: 'dist/preload.cjs', format: 'cjs' }),
  esbuild.build({
    ...ui,
    entryPoints: { app: 'src/ui/app.ts', style: 'src/ui/app.css', book: 'src/ui/book-print.css' },
    outdir: 'dist/ui',
  }),
  esbuild.build({ ...ui, entryPoints: { app: 'src/ui/shared.ts', style: 'src/ui/shared.css' }, outdir: 'dist/shared' }),
  esbuild.build({
    ...ui,
    define: { ...define, ON_THE_WEB: 'true' },
    plugins: [workerAsText, shapesApart],
    entryPoints: { app: 'src/ui/shared.ts', style: 'src/ui/shared.css' },
    outdir: 'dist/site',
  }),
]);
const leaked = [shared, site].flatMap((b) => Object.keys(b.metafile.inputs)).filter((f) => f.includes('src/ui/owner/'));
if (leaked.length) throw new Error(`Editing code reached the shared copy: ${leaked.join(', ')}`);

const page = fs.readFileSync(path.join(root, 'src/ui/index.html'), 'utf8');
fs.writeFileSync(path.join(dist, 'ui/index.html'), page);
fs.copyFileSync(path.join(root, 'src/ui/book.html'), path.join(dist, 'ui/book.html'));
fs.writeFileSync(
  path.join(dist, 'shared/index.html'),
  page
    .replace(/ *<meta http-equiv[^>]*>\n/, '')
    .replace('href="style.css"', 'href="files/style.css"')
    .replace('<script src="app.js">', '<script src="files/data.js"></script>\n  <script src="files/app.js">'),
);
// {app} and {data} are filled in when it is published. The site sends the rules about content itself.
fs.writeFileSync(
  path.join(dist, 'site/index.html'),
  page
    .replace(/ *<meta http-equiv[^>]*>\n/, '')
    .replace('href="style.css"', 'href="/{app}/style.css"')
    .replace('<script src="app.js">', '<script defer src="/{data}"></script>\n  <script defer src="/{app}/app.js">'),
);
fs.copyFileSync(path.join(generated, 'towns.tsv'), path.join(dist, 'towns.tsv'));
fs.mkdirSync(path.join(dist, 'libheif'));
// It is written as CommonJS, and this project is not.
fs.writeFileSync(path.join(dist, 'libheif', 'package.json'), '{ "type": "commonjs" }\n');
for (const f of ['libheif-bundle.js', 'LICENSE'])
  fs.copyFileSync(path.join(root, 'node_modules/libheif-js/libheif-wasm', f), path.join(dist, 'libheif', f));

// The licences of everything built in go wherever the app and the shared copies go.
const licence = (list) =>
  list
    .map(([name, file]) => `${name}\n\n${fs.readFileSync(path.join(root, 'node_modules', file), 'utf8').trim()}\n`)
    .join(`\n${'-'.repeat(70)}\n\n`);
const both = [
  ['MapLibre GL JS', 'maplibre-gl/LICENSE.txt'],
  ['d3-geo', 'd3-geo/LICENSE'],
  ['Cabin (typeface)', '@fontsource/cabin/LICENSE'],
  ['Literata (typeface)', '@fontsource/literata/LICENSE'],
  ['world-atlas, from Natural Earth (public domain)', 'world-atlas/LICENSE'],
  ['us-atlas, from the US Census Bureau (public domain)', 'us-atlas/LICENSE'],
];
const places = `Place names and positions: GeoNames (https://www.geonames.org), CC BY 4.0.\n\n${'-'.repeat(70)}\n\n`;
for (const to of ['shared', 'site']) fs.writeFileSync(path.join(dist, to, 'licences.txt'), places + licence(both));
fs.writeFileSync(
  path.join(dist, 'licences.txt'),
  `${places}libheif: see libheif/LICENSE (LGPL 3.0)\n\n${licence([...both, ['ProseMirror', 'prosemirror-view/LICENSE']])}`,
);
