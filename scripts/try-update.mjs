// Tries the whole of an update on this computer: an app finds a newer version, fetches it, puts it in its
// own place and opens again. Both versions are made here, under another name and with an empty folder of
// their own, so nothing touches the real app, its settings or anyone's photos. Nothing leaves the computer.
//
//   npm run updates:try            with the certificate in the keychain, or none if there isn't one
//   npm run updates:try -- --unsigned
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { _electron } from 'playwright-core';
import { root } from './lib/cloudflare.mjs';
import { manifest, zipName } from './lib/release.ts';

const PORT = 47813;
const feed = `http://localhost:${PORT}`;
const arch = process.arch;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'petsits-try-')));
const say = (t) => console.log(`- ${t}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, fn, seconds = 90) => {
  for (let i = 0; i < seconds * 2; i++) {
    const r = await fn();
    if (r) return r;
    await wait(500);
  }
  throw new Error(`Waited too long for ${what}`);
};
const identities = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' }).stdout;
const identity = process.argv.includes('--unsigned') ? '' : /"(Developer ID Application: [^"]+)"/.exec(identities)?.[1];

function make(version) {
  say(`Making ${version}${identity ? ', signed' : ''}`);
  const src = path.join(home, `source-${version}`);
  fs.mkdirSync(src);
  for (const f of fs.readdirSync(root))
    if (!['out', '.git', '.wrangler'].includes(f)) execFileSync('cp', ['-Rc', path.join(root, f), src]);
  const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ ...pkg, version }));
  const env = { ...process.env, PETSITS_TRIAL: home, PETSITS_BUILD_FEED: feed, MAC_SIGN_IDENTITY: identity || '' };
  for (const k of ['MAC_NOTARY_PROFILE', 'APPLE_API_KEY']) delete env[k];
  execFileSync(process.execPath, ['scripts/package.mjs'], { cwd: src, env, stdio: ['ignore', 'ignore', 'inherit'] });
  return path.join(src, 'out');
}

// An empty family, so that it opens as usual.
fs.mkdirSync(path.join(home, 'PetSits', 'Timeline'), { recursive: true });
fs.writeFileSync(path.join(home, 'PetSits', 'timeline.csv'), 'Order,Type,Start,End,Place,Country,Folder\r\n');
const [older, newerOne] = [make('0.0.1'), make('0.0.2')];
const zip = path.join(newerOne, zipName('0.0.2', arch));
const good = manifest({ feed, arch, version: '0.0.2', zip });
let list = good;
const asked = [];
const server = http
  .createServer((q, a) => {
    asked.push(`${q.url} ${/sits\/([\d.]+)/i.exec(q.headers['user-agent'])?.[1] || ''}`.trim());
    if (q.url.endsWith('releases.json')) return a.end(JSON.stringify(list));
    if (q.url.endsWith('.zip'))
      return fs.createReadStream(zip).pipe(a.writeHead(200, { 'content-length': fs.statSync(zip).size }));
    a.writeHead(404).end();
  })
  .listen(PORT, 'localhost');

const place = path.join(home, 'Applications', 'Our Pet Sits.app');
const program = path.join(place, 'Contents/MacOS/Our Pet Sits');
const versionIn = () =>
  spawnSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', path.join(place, 'Contents/Info.plist')], {
    encoding: 'utf8',
  }).stdout.trim();
const running = () =>
  spawnSync('pgrep', ['-f', `^${program}`], { encoding: 'utf8' })
    .stdout.split('\n')
    .filter(Boolean);
async function open() {
  fs.rmSync(place, { recursive: true, force: true });
  execFileSync('ditto', [path.join(older, `Our Pet Sits-darwin-${arch}`, 'Our Pet Sits.app'), place]);
  const app = await _electron.launch({ executablePath: program });
  const page = await app.firstWindow();
  const is = () => page.evaluate(() => window.petsits.updateState());
  await until('the window', () => page.evaluate(() => !!window.petsits));
  return { app, page, is };
}

let failed;
try {
  say('A version that isn’t what the list says it is');
  list = structuredClone(good);
  list.releases[0].updateTo.sha256 = '0'.repeat(64);
  let a = await open();
  await a.page.evaluate(() => window.petsits.updateCheck());
  await until('it to be refused', async () => (await a.is()).is === 'failed');
  await a.app.close();
  await wait(3000);
  if (versionIn() !== '0.0.1') throw new Error('A damaged version was put in place');
  say('  refused, and the app is as it was');

  list = good;
  say('Later: it goes in place when the app is closed');
  a = await open();
  await a.page.evaluate(() => window.petsits.updateCheck());
  await until('the new version', async () => (await a.is()).is === 'ready');
  await a.page.getByRole('button', { name: 'Later' }).click();
  await a.app.close();
  await until('it to be put in place', () => versionIn() === '0.0.2');
  await wait(3000);
  if (running().length) throw new Error('It opened again without being asked');
  say('  done, and it stayed closed');

  say('Restart and update');
  a = await open();
  await a.page.evaluate(() => window.petsits.updateCheck());
  await a.page.getByRole('button', { name: 'Restart and update' }).click({ timeout: 90_000 });
  await until('it to be put in place', () => versionIn() === '0.0.2');
  const began = Date.now();
  await until('it to open again', () => running().length);
  await until('the new one to look for updates itself', () => asked.some((x) => x.endsWith('releases.json 0.0.2')));
  say(`  done: 0.0.2 opened by itself and looked for updates ${Math.round((Date.now() - began) / 1000)} s later`);
} catch (e) {
  failed = e;
} finally {
  for (const pid of running()) process.kill(Number(pid));
  server.close();
}
console.log(asked.join('\n'));
if (failed) {
  console.error(`\nIt didn’t work: ${failed.message}\nWhat was made is in ${home}`);
  process.exit(1);
}
await wait(1500);
fs.rmSync(home, { recursive: true, force: true });
console.log('\nUpdating works.');
