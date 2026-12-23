import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { R2Bucket } from '@cloudflare/workers-types';
import { createTestHarness } from 'wrangler';
import { ask } from './stand-in.ts';

const root = path.join(import.meta.dirname, '..', '..');
const server = createTestHarness({ root, workers: [{ configPath: path.join(root, 'updates/wrangler.jsonc') }] });
let at = '';
let BUILDS: R2Bucket;
before(async () => {
  const { url } = await server.listen();
  assert.match(url.hostname, /^(localhost|127\.0\.0\.1)$/, 'tests must stay on this computer');
  at = url.origin;
  ({ BUILDS } = await server.getWorker<{ BUILDS: R2Bucket }>().getEnv());
});
after(() => server.close());
const ZIP = 'mac/arm64/1.2.3/Our-Pet-Sits-1.2.3-mac-arm64.zip';

test('the update address gives out the app and nothing else', async () => {
  assert.match((await ask(at, '/')).text, /nothing here yet/);
  await BUILDS.put(ZIP, '0123456789', { httpMetadata: { contentType: 'application/zip' } });
  await BUILDS.put('mac/arm64/releases.json', '{"currentRelease":"1.2.3","releases":[]}', {
    httpMetadata: { contentType: 'application/json' },
  });
  await BUILDS.put('secret.txt', 'no');

  const list = await ask(at, '/mac/arm64/releases.json');
  assert.equal(list.status, 200);
  assert.equal(list.headers['content-type'], 'application/json');
  assert.equal(list.headers['cache-control'], 'no-store');
  const all = await ask(at, `/${ZIP}`);
  assert.deepEqual([all.status, all.text, all.headers['content-type']], [200, '0123456789', 'application/zip']);
  assert.equal(all.headers['content-length'], '10');

  // A download that broke off carries on.
  const rest = await ask(at, `/${ZIP}`, { headers: { range: 'bytes=4-' } });
  assert.deepEqual([rest.status, rest.text, rest.headers['content-range']], [206, '456789', 'bytes 4-9/10']);
  const end = await ask(at, `/${ZIP}`, { headers: { range: 'bytes=-3' } });
  assert.deepEqual([end.status, end.text, end.headers['content-range']], [206, '789', 'bytes 7-9/10']);
  const changed = await ask(at, `/${ZIP}`, { headers: { range: 'bytes=4-', 'if-range': '"other"' } });
  assert.equal(changed.status, 200);

  for (const p of ['/secret.txt', '/mac/', '/mac/arm64/', '/mac/arm64/../../secret.txt', '/mac/x64/releases.json'])
    assert.equal((await ask(at, p)).status, 404, p);
  for (const method of ['PUT', 'POST', 'DELETE']) assert.equal((await ask(at, `/${ZIP}`, { method })).status, 405);
  assert.match((await ask(at, '/')).text, /href="\/mac\/arm64\/1\.2\.3\/Our-Pet-Sits-1\.2\.3-mac-arm64\.dmg"/);
  assert.doesNotMatch((await ask(at, '/')).text, /Intel processor/);
});

test('a release sends the list of versions last, and leaves it alone if anything goes wrong', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-release-'));
  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const store = path.join(dir, 'store');
  const web = http.createServer((q, a) => {
    const f = path.join(store, q.url!);
    if (fs.existsSync(f)) a.end(fs.readFileSync(f));
    else a.writeHead(404).end();
  });
  await new Promise<void>((ok) => web.listen(0, 'localhost', ok));
  t.after(() => {
    web.close();
    fs.rmSync(dir, { recursive: true });
  });
  const feed = `http://localhost:${(web.address() as { port: number }).port}`;
  const names = ['arm64', 'x64'].flatMap((a) => ['zip', 'dmg'].map((e) => `Our-Pet-Sits-${version}-mac-${a}.${e}`));
  for (const n of names) fs.writeFileSync(path.join(dir, n), n);
  const account = path.join(dir, 'account.json');
  const release = (part: object) => {
    fs.writeFileSync(account, JSON.stringify({ signedIn: true, ran: [], store, ...part }));
    // Not spawnSync: the server above has to answer in the meantime.
    return new Promise<{ code: number | null; text: string; ran: string[] }>((ok) => {
      const p = spawn(process.execPath, ['scripts/release.mjs', '--only-send'], {
        cwd: root,
        env: {
          ...process.env,
          PETSITS_WRANGLER: path.join(import.meta.dirname, 'fake-wrangler.mjs'),
          FAKE_ACCOUNT: account,
          PETSITS_RELEASE_OUT: dir,
          PETSITS_RELEASE_FEED: feed,
        },
      });
      let text = '';
      for (const s of [p.stdout, p.stderr]) s.on('data', (b) => (text += b));
      p.on('close', (code) => ok({ code, text, ran: JSON.parse(fs.readFileSync(account, 'utf8')).ran }));
    });
  };
  const lists = () => ['arm64', 'x64'].map((a) => path.join(store, 'mac', a, 'releases.json'));

  const broken = await release({ failOn: '.dmg' });
  assert.equal(broken.code, 1);
  assert.match(broken.text, /Everyone still has the version before/);
  assert.ok(!lists().some((f) => fs.existsSync(f)));

  for (const f of lists()) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const was = (v: string) => ({ version: v, updateTo: {} });
    fs.writeFileSync(f, JSON.stringify({ currentRelease: '0.0.2', releases: [was('0.0.2'), was('0.0.1')] }));
  }
  const good = await release({});
  assert.equal(good.code, 0, good.text);
  const puts = good.ran.filter((r) => r.startsWith('r2 object put'));
  assert.equal(puts.length, 6);
  assert.ok(puts.slice(-2).every((r) => r.includes('releases.json')));
  assert.ok(
    good.ran.every((r) => !/our-pet-sits\//.test(r)),
    'never the family’s own storage',
  );
  const gone = good.ran.filter((r) => r.startsWith('r2 object delete'));
  assert.equal(gone.length, 4);
  assert.ok(gone.every((r) => r.includes('/0.0.1/')));
  for (const f of lists()) assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).currentRelease, version);
});

test('setting up the update address: a dry run changes nothing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-dry-'));
  const file = path.join(dir, 'account.json');
  fs.writeFileSync(file, JSON.stringify({ signedIn: false, ran: [] }));
  const r = spawnSync(process.execPath, ['scripts/updates-setup.mjs', '--dry-run'], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      PETSITS_WRANGLER: path.join(import.meta.dirname, 'fake-wrangler.mjs'),
      FAKE_ACCOUNT: file,
    },
  });
  const { ran, deploys } = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.rmSync(dir, { recursive: true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Nothing has been changed/);
  assert.equal(ran.length, 1);
  assert.match(ran[0], /--dry-run$/);
  assert.equal(deploys, undefined);
});
