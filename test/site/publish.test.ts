import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { Names, Publishing, takeOffline } from '../../src/main/publish.ts';
import { cleanAddress, Site, type SiteError } from '../../src/main/site.ts';
import type { ShareData } from '../../src/shared/types.ts';
import { ask, enter, KEY, PHRASE, sha, standIn } from './stand-in.ts';

const VIEWER = path.join(import.meta.dirname, '..', 'fixtures');
function box(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-publish-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const viewer = path.join(dir, 'viewer');
  fs.mkdirSync(path.join(viewer, 'map'), { recursive: true });
  fs.writeFileSync(
    path.join(viewer, 'index.html'),
    '<script src="/{data}"></script><script src="/{app}/app.js"></script>',
  );
  fs.writeFileSync(path.join(viewer, 'app.js'), 'look()');
  fs.writeFileSync(path.join(viewer, 'map', 'land.json'), '{}');
  return { dir, viewer };
}
const id = (s: string) => sha(s).slice(0, 40);
const data = (story: string, photos: string[]): ShareData => ({
  made: '2030-01-01',
  entries: [
    {
      id: '1',
      type: 'Sit',
      start: '2029-01-01',
      end: '2029-01-05',
      place: 'Hidden Coast',
      country: 'England',
      pets: '',
      arrived: '',
      at: null,
      who: [],
      story,
      media: photos.map((p) => ({
        name: `${id(p)}.jpg`,
        kind: 'photo',
        day: null,
        time: null,
        selected: true,
        from: 'Selected images',
        file: `${id(p)}.jpg`,
        thumb: `${id(p)}-small.jpg`,
      })),
    },
  ],
});
const code = (want: string) => (e: SiteError) => {
  assert.equal(e.code, want, e.message);
  return true;
};

test('addresses: only ones that a key can safely be sent to', () => {
  assert.equal(cleanAddress(' our-pet-sits.example.workers.dev/ '), 'https://our-pet-sits.example.workers.dev');
  assert.equal(cleanAddress('https://sits.example.org/path?x'), 'https://sits.example.org');
  assert.equal(cleanAddress('http://127.0.0.1:8787'), 'http://127.0.0.1:8787');
  for (const bad of ['', 'hello', 'http://sits.example.org', 'https://a:b@example.org', 'file:///etc', 'javascript:1'])
    assert.equal(cleanAddress(bad), '', bad);
});

test('names follow what is in a photo, not what it is called', async (t) => {
  const { dir } = box(t);
  const a = path.join(dir, 'a.jpg');
  const b = path.join(dir, 'b.jpg');
  fs.copyFileSync(path.join(VIEWER, 'picture-1.jpg'), a);
  fs.copyFileSync(a, b);
  const names = new Names(path.join(dir, 'sums.json'));
  assert.equal(await names.of(a), await names.of(b));
  assert.match(await names.of(a), /^[0-9a-f]{40}$/);
  await names.save();
  const before = await names.of(a);
  assert.equal(await new Names(path.join(dir, 'sums.json')).of(a), before);
  fs.copyFileSync(path.join(VIEWER, 'picture-2.jpg'), a);
  assert.notEqual(await names.of(a), before);
  assert.ok(!fs.readFileSync(path.join(dir, 'sums.json'), 'utf8').includes('a.jpg'), 'it holds no names of files');
});

test('publishing: only what is new, nothing half done, and tidy afterwards', async (t) => {
  const { dir, viewer } = box(t);
  const s = await standIn();
  t.after(s.stop);
  let sent: string[] = [];
  let failAfter = Infinity;
  const net: typeof fetch = async (to, init) => {
    if (init?.method === 'PUT') {
      if (failAfter-- <= 0) throw new TypeError('no internet');
      sent.push(decodeURIComponent(String(to).split('path=')[1] || ''));
    }
    return fetch(to, init);
  };
  const site = () => {
    const x = new Site(s.at, KEY, net, 'test');
    x.patience = 1;
    return x;
  };
  const go = async (d: ShareData, photos: string[]) => {
    const x = site();
    const p = new Publishing(x, await x.status(), await x.files(), dir);
    for (const n of photos) {
      await p.photo(id(n), Buffer.from(`large ${n}`));
      await p.photo(`${id(n)}-small`, Buffer.from(`small ${n}`));
    }
    const { status, manifest } = await p.finish(viewer, d);
    await p.tidy(status, manifest);
    return status;
  };
  await assert.rejects(go(data('One.', ['a']), ['a']), code('password'));
  await site().password(PHRASE);
  await assert.rejects(site().password('pets'), code('weak'));
  await go(data('One.', ['a', 'b']), ['a', 'b']);

  // Only the page and the words change: nothing else is sent.
  sent = [];
  await go(data('Two.', ['a', 'b']), ['a', 'b']);
  assert.deepEqual(
    sent.map((x) => x.split('/')[0]),
    ['data', 'pages'],
  );

  // The internet goes away halfway. Friends notice nothing, and next time picks up from there.
  sent = [];
  failAfter = 3;
  await assert.rejects(go(data('Three.', ['b', 'c', 'd']), ['b', 'c', 'd']), code('offline'));
  assert.equal(sent.length, 3);
  assert.equal((await site().status()).current?.photos, 2);
  failAfter = Infinity;
  sent = [];
  const three = await go(data('Three.', ['b', 'c', 'd']), ['b', 'c', 'd']);
  assert.equal(sent.length, 3, 'the last small photo, the words and the page');
  assert.equal(three.current?.photos, 3);
  const stored = [...(await site().files()).keys()];
  assert.ok(stored.includes(`photos/${id('a')}.jpg`), 'the version before can still be brought back');
  await go(data('Four.', ['b', 'c', 'd']), ['b', 'c', 'd']);

  // Another computer clears a photo away while this one is sending. The site stays as it was.
  const slow = site();
  const late = new Publishing(slow, await slow.status(), await slow.files(), dir);
  await late.photo(id('z'), Buffer.from('large z'));
  await late.photo(`${id('z')}-small`, Buffer.from('small z'));
  await site().remove([`photos/${id('z')}.jpg`]);
  await assert.rejects(late.finish(viewer, data('Five.', ['z'])), code('missing'));
  assert.equal((await site().status()).current?.photos, 3);
  await site().remove([`photos/${id('z')}-small.jpg`]);
  assert.ok(![...(await site().files()).keys()].includes(`photos/${id('a')}.jpg`), 'and then its photos go');

  // Two Macs at once.
  const x = site();
  const p = new Publishing(x, await x.status(), await x.files(), dir);
  await go(data('Five.', ['b']), ['b']);
  await assert.rejects(p.finish(viewer, data('Six.', ['b'])), code('busy'));

  // A photo that never arrived can't be left as a hole in the page.
  const y = site();
  await assert.rejects(
    new Publishing(y, await y.status(), await y.files(), dir).finish(viewer, data('Seven.', ['zz'])),
    code('missing'),
  );

  // Large files go in parts and come back whole.
  const big = path.join(dir, 'big.mp4');
  const film = Buffer.alloc(70e6, 'film ');
  fs.writeFileSync(big, film);
  const steps: number[] = [];
  await site().putFile(`photos/${id('film')}.mp4`, big, (n) => steps.push(n));
  assert.deepEqual(steps, [50e6, 70e6]);
  assert.equal(sha(await site().read(`photos/${id('film')}.mp4`)), sha(film));

  const done: number[] = [];
  const off = await takeOffline(site(), (n) => done.push(n));
  assert.equal(off.online, false);
  assert.deepEqual([...(await site().files()).keys()], []);
  assert.equal((await enter(s.at)).r.status, 503);
  assert.equal((await ask(s.at, '/')).status, 503);
});

test('each thing that can go wrong is told apart', async (t) => {
  let answer: { status: number; body: string; headers?: Record<string, string> } = { status: 200, body: '' };
  let asked = 0;
  let agent = '';
  const server = http.createServer((r, a) => {
    asked++;
    agent = r.headers['user-agent'] || '';
    r.resume();
    a.writeHead(answer.status, answer.headers).end(answer.body);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  t.after(() => server.close());
  const { port } = server.address() as { port: number };
  const site = new Site(`http://127.0.0.1:${port}`, KEY, fetch, '9.9.9');
  site.patience = 1;
  for (const [status, body, want, headers] of [
    [401, '{"error":"key"}', 'key'],
    [200, '<h1>Welcome to nginx</h1>', 'address'],
    [200, '{"hello":1}', 'address'],
    [404, 'Not found', 'address'],
    [302, '', 'address', { location: 'https://example.com/' }],
    [429, '<title>Error 1027</title>', 'limit'],
    [500, '{"error":"server"}', 'server'],
    [502, 'Bad gateway', 'server'],
    [507, '{"error":"full"}', 'full'],
    [200, '{"api":0}', 'old'],
    [200, '{"api":99}', 'newer'],
  ] as [number, string, string, Record<string, string>?][]) {
    answer = { status, body, headers };
    await assert.rejects(site.status(), code(want), `${status} ${body}`);
  }
  assert.match(agent, /^OurPetSits\/9\.9\.9/);
  answer = { status: 503, body: '' };
  asked = 0;
  await assert.rejects(site.files(), code('server'));
  assert.equal(asked, 4, 'a passing problem gets another try');
  asked = 0;
  await assert.rejects(site.undo(), code('server'));
  assert.equal(asked, 1, 'but not where asking twice would do it twice');
  site.stop.abort();
  await assert.rejects(site.files(), code('stopped'));
});
