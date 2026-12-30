import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, type TestContext, test } from 'node:test';
import type { R2Bucket } from '@cloudflare/workers-types';
import { createTestHarness } from 'wrangler';
import { ARCHES, dmgName, keysOf, manifest, sums, zipName } from '../../scripts/lib/release.ts';
import type { Feed } from '../../src/shared/updates.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';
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

/** A stand-in for the feed, served from a folder the fake Cloudflare command writes to, and a way to run a script against both. */
async function feedFor(t: TestContext) {
  const dir = tempDir(t, 'pets-release-');
  const store = path.join(dir, 'store');
  const web = http.createServer((q, a) => {
    const f = path.join(store, q.url!);
    if (fs.existsSync(f)) a.end(fs.readFileSync(f));
    else a.writeHead(404).end();
  });
  await new Promise<void>((ok) => web.listen(0, 'localhost', ok));
  stopAtEnd(t, () => {
    web.close();
  });
  const feed = `http://localhost:${(web.address() as { port: number }).port}`;
  const account = path.join(dir, 'account.json');
  const github = { GITHUB_OUTPUT: path.join(dir, 'output'), GITHUB_STEP_SUMMARY: path.join(dir, 'summary') };
  const script = (args: string[], part: object = {}, env: object = {}) => {
    fs.writeFileSync(account, JSON.stringify({ signedIn: true, ran: [], store, ...part }));
    for (const f of Object.values(github)) fs.rmSync(f, { force: true });
    // Not spawnSync: the server above has to answer in the meantime.
    return new Promise<{ code: number | null; text: string; ran: string[] }>((ok) => {
      const p = spawn(process.execPath, args, {
        cwd: root,
        env: {
          ...process.env,
          ...github,
          PETSITS_WRANGLER: path.join(import.meta.dirname, 'fake-wrangler.mjs'),
          FAKE_ACCOUNT: account,
          PETSITS_RELEASE_FEED: feed,
          ...env,
        },
      });
      let text = '';
      for (const s of [p.stdout, p.stderr]) s.on('data', (b) => (text += b));
      p.on('close', (code) => ok({ code, text, ran: JSON.parse(fs.readFileSync(account, 'utf8')).ran }));
    });
  };
  const listOf = (arch: string) => path.join(store, 'mac', arch, 'releases.json');
  const read = (arch: string) => JSON.parse(fs.readFileSync(listOf(arch), 'utf8')) as Feed;
  const write = (arch: string, list: object) => {
    fs.mkdirSync(path.dirname(listOf(arch)), { recursive: true });
    fs.writeFileSync(listOf(arch), JSON.stringify(list));
  };
  return { dir, store, feed, github, script, listOf, read, write };
}
const putsIn = (ran: string[]) => ran.filter((r) => r.startsWith('r2 object put'));

test('a release sends the list of versions last, and leaves it alone if anything goes wrong', async (t) => {
  const { dir, github, script, listOf, read, write } = await feedFor(t);
  const out = path.join(dir, 'out');
  fs.mkdirSync(out);
  const names = ARCHES.flatMap((a) => [zipName('0.0.3', a), dmgName('0.0.3', a)]);
  for (const n of names) fs.writeFileSync(path.join(out, n), n);
  fs.writeFileSync(path.join(out, 'SHA256SUMS'), sums(out, names));
  const deploy = (part?: object, env?: object) =>
    script(['scripts/release/deploy.mjs', '--version', '0.0.3', '--dir', out], part, env);

  const broken = await deploy({ failOn: '.dmg' });
  assert.equal(broken.code, 1);
  assert.match(broken.text, /Everyone still has the version before/);
  assert.ok(!ARCHES.some((a) => fs.existsSync(listOf(a))));

  const was = (v: string) => ({ version: v, updateTo: {} });
  for (const a of ARCHES) write(a, { currentRelease: '0.0.2', releases: [was('0.0.2'), was('0.0.1')] });

  // A file that isn't what was built.
  const changed = path.join(out, names[1]);
  fs.writeFileSync(changed, 'something else');
  const wrong = await deploy();
  assert.equal(wrong.code, 1);
  assert.match(wrong.text, new RegExp(names[1]));
  assert.deepEqual(putsIn(wrong.ran), []);
  fs.writeFileSync(changed, names[1]);

  // On a runner there is nobody to sign in in a browser.
  const refused = await deploy({ signedIn: false }, { CI: 'true' });
  assert.equal(refused.code, 1);
  assert.match(refused.text, /Cloudflare didn’t accept CLOUDFLARE_API_TOKEN\./);
  assert.ok(!refused.ran.some((r) => r.startsWith('login')));
  assert.deepEqual(putsIn(refused.ran), []);

  const good = await deploy();
  assert.equal(good.code, 0, good.text);
  const puts = putsIn(good.ran);
  assert.equal(puts.length, 6);
  assert.ok(puts.slice(-2).every((r) => r.includes('releases.json')));
  assert.ok(
    good.ran.every((r) => !/our-pet-sits\//.test(r)),
    'never the family’s own storage',
  );
  const gone = good.ran.filter((r) => r.startsWith('r2 object delete'));
  assert.equal(gone.length, 4);
  assert.ok(gone.every((r) => r.includes('/0.0.1/')));
  for (const a of ARCHES) assert.equal(read(a).currentRelease, '0.0.3');
  assert.ok(!Object.values(github).some((f) => fs.existsSync(f)));

  // Once it is out, there is nothing left to send.
  const done = await deploy();
  assert.equal(done.code, 0, done.text);
  assert.deepEqual(putsIn(done.ran), []);

  // A run that stopped after one kind of Mac heard about it is finished by the next.
  for (const a of ARCHES) write(a, { currentRelease: '0.0.2', releases: [was('0.0.2'), was('0.0.1')] });
  const half = await deploy({ failOn: 'x64/releases.json' });
  assert.equal(half.code, 1);
  assert.match(half.text, /Macs with an Apple chip now get 0\.0\.3, and Macs with an Intel processor still have/);
  assert.doesNotMatch(half.text, /Everyone still has/);
  assert.deepEqual([read('arm64').currentRelease, read('x64').currentRelease], ['0.0.3', '0.0.2']);
  const rest = await deploy();
  assert.equal(rest.code, 0, rest.text);
  const sent = putsIn(rest.ran);
  assert.equal(sent.length, 3);
  assert.ok(sent.every((r) => r.includes('mac/x64/')));
  assert.ok(sent.at(-1)?.includes('releases.json'));
  for (const a of ARCHES) assert.equal(read(a).currentRelease, '0.0.3');

  // The same version, but not these files.
  write('x64', { ...read('x64'), releases: [{ ...read('x64').releases[0], updateTo: { sha256: 'other' } }] });
  const other = await deploy();
  assert.equal(other.code, 1);
  assert.match(other.text, /Macs with an Intel processor already get a different 0\.0\.3/);
  assert.deepEqual(putsIn(other.ran), []);
});

test('a rollback serves the version before again, and changes nothing if anything is odd', async (t) => {
  const { dir, store, feed, github, script, read, write } = await feedFor(t);
  const lists: Record<string, Feed> = {};
  const made = (arch: string, v: string, before?: Feed) => {
    const zip = path.join(store, keysOf(v, arch)[0]);
    fs.mkdirSync(path.dirname(zip), { recursive: true });
    fs.writeFileSync(zip, `${v} for ${arch}`);
    return manifest({ feed, arch, version: v, zip, before });
  };
  for (const arch of ARCHES) lists[arch] = made(arch, '0.0.3', made(arch, '0.0.2'));
  const ready = () => {
    for (const a of ARCHES) write(a, lists[a]);
  };
  const rollBack = (...args: string[]) => script(['scripts/release/rollback.mjs', ...args]);

  ready();
  write('x64', { ...lists.x64, currentRelease: '0.0.2' });
  const disagree = await rollBack();
  assert.equal(disagree.code, 1);
  assert.match(disagree.text, /arm64 is on 0\.0\.3, x64 on 0\.0\.2/);
  assert.deepEqual(putsIn(disagree.ran), []);

  ready();
  const earlier = path.join(store, keysOf('0.0.2', 'arm64')[0]);
  fs.renameSync(earlier, path.join(dir, 'aside'));
  const missing = await rollBack();
  assert.equal(missing.code, 1);
  assert.match(missing.text, /isn’t the 0\.0\.2 that was sent out/);
  assert.deepEqual(putsIn(missing.ran), []);
  fs.renameSync(path.join(dir, 'aside'), earlier);

  // Half way, the first list goes back as it was.
  const half = await script(['scripts/release/rollback.mjs'], { failOn: 'x64/releases.json' });
  assert.equal(half.code, 1);
  assert.match(half.text, /put back as it was/);
  assert.equal(putsIn(half.ran).length, 3);
  for (const a of ARCHES) assert.equal(read(a).currentRelease, '0.0.3');

  const dry = await rollBack('--dry-run');
  assert.equal(dry.code, 0, dry.text);
  assert.deepEqual(putsIn(dry.ran), []);
  assert.ok(!Object.values(github).some((f) => fs.existsSync(f)));

  const good = await rollBack();
  assert.equal(good.code, 0, good.text);
  const puts = putsIn(good.ran);
  assert.equal(puts.length, 2);
  assert.ok(puts.every((r) => r.includes('releases.json')));
  assert.ok(!good.ran.some((r) => r.startsWith('r2 object delete')));
  for (const a of ARCHES) {
    assert.equal(read(a).currentRelease, '0.0.2');
    assert.deepEqual(
      read(a).releases.map((r) => r.version),
      ['0.0.3', '0.0.2'],
    );
  }
  const said =
    'Cloudflare serves 0.0.2 again. Macs already on 0.0.3 stay on it until the next release. ' +
    'A Mac that downloaded 0.0.3 but hasn’t restarted will still install it.';
  assert.ok(good.text.includes(said), good.text);
  assert.ok(fs.readFileSync(github.GITHUB_STEP_SUMMARY, 'utf8').includes(said));
  assert.equal(fs.readFileSync(github.GITHUB_OUTPUT, 'utf8'), 'from=0.0.3\nto=0.0.2\n');

  // Only once: the version before 0.0.2 is gone from the list.
  const again = await rollBack();
  assert.equal(again.code, 1);
  assert.match(again.text, /no version before 0\.0\.2/);
  assert.deepEqual(putsIn(again.ran), []);

  // When one kind of Mac skipped a version, each goes back to its own.
  write('arm64', lists.arm64);
  write('x64', made('x64', '0.0.3', made('x64', '0.0.1')));
  const apart = await rollBack();
  assert.equal(apart.code, 0, apart.text);
  assert.equal(putsIn(apart.ran).length, 2);
  assert.deepEqual([read('arm64').currentRelease, read('x64').currentRelease], ['0.0.2', '0.0.1']);
  const each =
    'Cloudflare serves 0.0.2 again to Macs with an Apple chip, and 0.0.1 to Macs with an Intel processor. ' +
    'Macs already on 0.0.3 stay on it until the next release. ' +
    'A Mac that downloaded 0.0.3 but hasn’t restarted will still install it.';
  assert.ok(apart.text.includes(each), apart.text);
  assert.ok(fs.readFileSync(github.GITHUB_STEP_SUMMARY, 'utf8').includes(each));
  assert.equal(fs.readFileSync(github.GITHUB_OUTPUT, 'utf8'), 'from=0.0.3\nto=\n');
});

test('setting up the update address: a dry run changes nothing', (t) => {
  const dir = tempDir(t, 'pets-dry-');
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
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Nothing has been changed/);
  assert.equal(ran.length, 1);
  assert.match(ran[0], /--dry-run$/);
  assert.equal(deploys, undefined);
});
