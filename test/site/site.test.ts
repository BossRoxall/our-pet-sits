import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { goodPath, plainPhrase, weakPhrase } from '../../src/shared/site.ts';
import {
  ask,
  DATA,
  enter,
  KEY,
  order,
  PAGE,
  PHOTO,
  PHRASE,
  publish,
  put,
  type StandIn,
  sha,
  standIn,
  stored,
} from './stand-in.ts';

const FRESH = 2100; // the site looks at what it knows about itself again after two seconds
const pause = (ms = FRESH) => new Promise((r) => setTimeout(r, ms));
async function site(t: TestContext, { open = true } = {}): Promise<StandIn> {
  const s = await standIn();
  t.after(s.stop);
  if (open) {
    assert.equal((await order(s.at, 'PUT /password', { phrase: PHRASE })).status, 200);
    assert.equal((await publish(s.at, 'one', ['pip', 'moss'], null)).r.status, 200);
    await pause();
  }
  return s;
}

test('phrases: easy to say, hard to guess', () => {
  assert.equal(plainPhrase('  Copper-Lantern,  WINDOW Ótter '), PHRASE);
  assert.equal(weakPhrase(PHRASE), '');
  for (const bad of [
    '',
    'password',
    'pet sits',
    'dogs and cats please welcome',
    'aaaa aaaa aaaa',
    'a b c d',
    '1234 5678 9012 3456',
  ])
    assert.notEqual(weakPhrase(bad), '', bad);
});
test('file names can’t wander off', () => {
  for (const good of [
    PAGE('a'),
    DATA('a'),
    PHOTO('a'),
    'app/0123456789abcdef/app.js',
    'app/0123456789abcdef/fonts/cabin-400.woff2',
  ])
    assert.ok(goodPath(good), good);
  for (const bad of [
    '',
    'state.json',
    '../state.json',
    'versions/0123456789abcdef.json',
    'photos/../../state.json',
    'photos/abc.jpg',
    `${PHOTO('a')}\n`,
    `/${PHOTO('a')}`,
    'app/0123456789abcdef/../../state.json',
    'app/0123456789abcdef/a/b/c.js',
    'photos/0123456789012345678901234567890123456789.svg',
  ])
    assert.ok(!goodPath(bad), bad);
});

test('nobody reads anything without the password', async (t) => {
  const { at, env } = await site(t);
  const paths = [
    PAGE('one'),
    DATA('one'),
    PHOTO('pip'),
    'state.json',
    'files/state.json',
    `files/${PHOTO('pip')}`,
    '%2e%2e/state.json',
    `//${PHOTO('pip')}`,
    `photos/%2e%2e/${PHOTO('pip')}`,
    'index.html',
    '.git/config',
  ];
  const forged = [
    '',
    '__Host-petsits=',
    '__Host-petsits=yes',
    `__Host-petsits=9999999999.${'0'.repeat(64)}`,
    `__Host-petsits=9999999999.${sha('friend 9999999999')}`,
    `petsits=9999999999.${'a'.repeat(64)}`,
  ];
  const secrets = /picture of|window\.x|<title>one|signKey|salt/;
  for (const p of paths)
    for (const cookie of forged)
      for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS']) {
        const r = await ask(at, `/${p}`, { method, headers: { ...(cookie && { cookie }), range: 'bytes=0-3' } });
        assert.ok([401, 405].includes(r.status), `${method} ${p}: ${r.status}`);
        assert.doesNotMatch(r.text, secrets);
        assert.ok(!/^(2|304)/.test(String(r.status)));
      }
  // Nor from how it answers: a photo that is there and one that isn't look the same.
  const [a, b] = await Promise.all([ask(at, `/${PHOTO('pip')}`), ask(at, `/${PHOTO('nobody')}`)]);
  assert.deepEqual([a.status, a.text], [b.status, b.text]);
  assert.equal(a.headers.etag, undefined);

  const front = await ask(at, '/');
  assert.equal(front.status, 200);
  assert.match(front.text, /This site is for our friends/);
  assert.doesNotMatch(front.text, secrets);
  assert.match((await ask(at, '/robots.txt')).text, /Disallow: \//);
  for (const p of ['/', '/robots.txt', `/${PHOTO('pip')}`, '/_publish/status']) {
    const { headers } = await ask(at, p);
    assert.match(String(headers['x-robots-tag']), /noindex/);
    assert.equal(headers['referrer-policy'], 'no-referrer');
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.match(String(headers['content-security-policy']), /default-src 'none'/);
    assert.match(String(headers['content-security-policy']), /frame-ancestors 'none'/);
  }
  // A cookie that ran out, signed with the right key.
  const state = JSON.parse(await (await env.FILES.get('state.json'))!.text());
  const { createHmac } = await import('node:crypto');
  const make = (until: number) =>
    `__Host-petsits=${until}.${createHmac('sha256', state.signKey).update(`friend ${until}`).digest('hex')}`;
  const now = Math.floor(Date.now() / 1000);
  assert.equal((await ask(at, `/${PHOTO('pip')}`, { headers: { cookie: make(now - 5) } })).status, 401);
  assert.equal((await ask(at, `/${PHOTO('pip')}`, { headers: { cookie: make(now + 500) } })).status, 200);
  // Halfway through its time it is changed for a new one.
  assert.ok((await ask(at, '/', { headers: { cookie: make(now + 500) } })).headers['set-cookie']);
  assert.ok(!JSON.stringify(state).includes('otter'), 'the phrase itself isn’t kept');
});

test('a link sent in a message gets a card, and the card says nothing about the family', async (t) => {
  const { at } = await site(t);
  const agents = [
    // Apple's LinkPresentation, which iMessage uses, as seen on macOS 26.
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
    'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    'WhatsApp/2.23.20.0',
    'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    'OurPetSits/test',
  ];
  const seen = new Set<string>();
  for (const agent of agents) {
    // Slack and Facebook ask for the start of the page only.
    const r = await ask(at, '/', { headers: { 'user-agent': agent, range: 'bytes=0-524288' } });
    assert.equal(r.status, 200, agent);
    assert.equal(r.headers['set-cookie'], undefined);
    assert.equal(r.headers['cache-control'], 'no-store');
    assert.equal(r.headers.vary, 'cookie');
    seen.add(r.text.replace(/nonce="[0-9a-f]+"/, ''));
  }
  assert.equal(seen.size, 1, 'the same for everyone');
  const page = [...seen][0];
  const meta = (k: string) => new RegExp(`<meta (?:property|name)="${k}" content="([^"]*)">`).exec(page)?.[1];
  assert.equal(meta('og:title'), 'Our Pet Sits');
  assert.match(meta('og:description')!, /password/);
  assert.equal(meta('og:image'), `${at}/card.png`);
  assert.equal(meta('og:url'), `${at}/`);
  assert.equal(meta('twitter:card'), 'summary_large_image');
  assert.equal(meta('robots'), 'noindex,nofollow');
  assert.match(page, /<link rel="apple-touch-icon" href="\/apple-touch-icon.png">/);
  assert.doesNotMatch(page, /pip|moss|picture of|window\.x|<title>one/);

  const robots = (await ask(at, '/robots.txt')).text;
  assert.match(robots, /^User-agent: \*\nDisallow: \/\n/);
  assert.match(robots, /\nUser-agent: facebookexternalhit\n(User-agent: .+\n)*Allow: \/\n$/);
  assert.match(robots, /\nUser-agent: Twitterbot\n/);
  assert.match(robots, /\nUser-agent: Slackbot-LinkExpanding\n/);

  const size = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)];
  const pictures = {
    '/card.png': ['image/png', 'card.png', [1200, 630]],
    '/apple-touch-icon.png': ['image/png', 'apple-touch-icon.png', [180, 180]],
    '/apple-touch-icon-precomposed.png': ['image/png', 'apple-touch-icon.png', [180, 180]],
    '/favicon.ico': ['image/x-icon', 'favicon.ico', null],
  } as const;
  const look = async () => {
    for (const [to, [type, file, wh]] of Object.entries(pictures)) {
      const r = await ask(at, to);
      assert.equal(r.status, 200, to);
      assert.equal(r.headers['content-type'], type);
      assert.ok(r.body.equals(await readFile(path.join(import.meta.dirname, '../../site/pictures', file))), to);
      if (wh) assert.deepEqual(size(r.body), wh, to);
      assert.equal(r.headers['cross-origin-resource-policy'], 'cross-origin');
      assert.match(String(r.headers['cache-control']), /^public/);
      assert.match(String(r.headers['x-robots-tag']), /noindex/);
      assert.equal(r.headers['x-content-type-options'], 'nosniff');
      const head = await ask(at, to, { method: 'HEAD' });
      assert.deepEqual([head.status, head.headers['content-length'], head.text], [200, String(r.body.length), '']);
    }
  };
  await look();
  assert.equal((await ask(at, '/card.png', { method: 'POST' })).status, 405);
  // Everything else keeps to its own site.
  assert.equal((await ask(at, '/')).headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal((await ask(at, `/${PHOTO('pip')}`)).headers['cross-origin-resource-policy'], 'same-origin');
  // There before anything is published, and after the site is taken offline.
  await order(at, 'POST /offline');
  await pause();
  assert.equal((await ask(at, '/')).status, 503);
  await look();
});

test('with the password: the page, its files, and parts of them', async (t) => {
  const { at } = await site(t);
  assert.equal((await enter(at, 'copper lantern window badger')).r.status, 401);
  assert.equal((await enter(at, PHRASE, '192.0.2.1', { origin: 'https://example.com' })).r.status, 403);
  assert.equal(
    (await enter(at, PHRASE, '192.0.2.1', { origin: 'null', 'sec-fetch-site': 'cross-site' })).r.status,
    403,
  );
  assert.equal(
    (await enter(at, PHRASE, '192.0.2.1', { origin: 'null', 'sec-fetch-site': 'same-origin' })).r.status,
    303,
  );
  const { r, cookie } = await enter(at, 'Copper Lantern-window  OTTER');
  assert.equal(r.status, 303);
  assert.match(
    r.headers['set-cookie']![0],
    /^__Host-petsits=\d{10}\.[0-9a-f]{64}; Max-Age=7776000; Path=\/; HttpOnly; Secure; SameSite=Lax$/,
  );
  const get = (p: string, headers = {}) => ask(at, p, { headers: { cookie, ...headers } });
  const front = await get('/');
  assert.equal(front.status, 200);
  assert.equal(front.headers['content-encoding'], 'gzip');
  assert.match(gunzipSync(front.body).toString(), /<title>one/);
  assert.equal(front.headers['cache-control'], 'private, no-cache');
  assert.deepEqual([front.headers.vary, front.headers['cross-origin-resource-policy']], ['cookie', 'same-origin']);
  assert.equal((await get('/', { 'if-none-match': String(front.headers.etag) })).status, 304);

  const photo = await get(`/${PHOTO('pip')}`);
  assert.deepEqual([photo.status, photo.text, photo.headers['content-type']], [200, 'picture of pip', 'image/jpeg']);
  assert.equal(photo.headers['cache-control'], 'private, max-age=31536000, immutable');
  assert.equal(photo.headers['cross-origin-resource-policy'], 'same-origin');
  for (const [range, status, text, says] of [
    ['bytes=0-6', 206, 'picture', 'bytes 0-6/14'],
    ['bytes=11-', 206, 'pip', 'bytes 11-13/14'],
    ['bytes=-3', 206, 'pip', 'bytes 11-13/14'],
    ['bytes=8-999', 206, 'of pip', 'bytes 8-13/14'],
    ['bytes=99-', 416, '', 'bytes */14'],
    ['bytes=0-1,3-4', 200, 'picture of pip', undefined],
    ['lines=1', 200, 'picture of pip', undefined],
  ] as const) {
    const part = await get(`/${PHOTO('pip')}`, { range });
    assert.deepEqual([part.status, part.text, part.headers['content-range']], [status, text, says], range);
  }
  const head = await ask(at, `/${PHOTO('pip')}`, { method: 'HEAD', headers: { cookie } });
  assert.deepEqual([head.status, head.headers['content-length'], head.text], [200, '14', '']);
  for (const p of ['/state.json', `/${PHOTO('nobody')}`, `/${PAGE('one')}`, '/files/state.json'])
    assert.equal((await get(p)).status, 404, p);
});

test('guessing is counted, for one place and for everyone', async (t) => {
  const { at, env } = await site(t);
  // Many at once, so that they can't slip through between the counting and the looking.
  const tries = await Promise.all(
    Array.from({ length: 30 }, (_, i) => enter(at, `wrong wrong wrong ${i}`, '192.0.2.7')),
  );
  assert.equal(tries.filter((x) => x.r.status === 401).length, 10);
  assert.equal(tries.filter((x) => x.r.status === 429).length, 20);
  const late = await enter(at, PHRASE, '192.0.2.7');
  assert.equal(late.r.status, 429, 'not even with the right one');
  assert.equal(late.cookie, '');
  assert.equal((await enter(at, PHRASE, '192.0.2.8')).r.status, 303, 'others still get in');
  // One home with many addresses is one place.
  const six = await Promise.all(
    Array.from({ length: 12 }, (_, i) => enter(at, `wrong wrong wrong ${i}`, `2001:db8:1:2:${i + 1}::1`)),
  );
  assert.equal(six.filter((x) => x.r.status === 429).length, 2);
  // Getting it right again and again is never a problem.
  for (let i = 0; i < 14; i++) assert.equal((await enter(at, PHRASE, '192.0.2.9')).r.status, 303);
  // One person with thousands of addresses close together uses up their own neighbourhood and no more.
  const many = await Promise.all(
    Array.from({ length: 80 }, (_, i) => enter(at, `wrong wrong wrong ${i}`, `2001:db8:9:${(i % 40) + 1}::1`)),
  );
  assert.equal(many.filter((x) => x.r.status === 401).length, 60);
  assert.equal((await enter(at, PHRASE, '2001:db8:a:1::1')).r.status, 303, 'others still get in');
  // Something huge isn't a password, and isn't read.
  assert.equal((await enter(at, `${PHRASE}${' '.repeat(5000)}`, '192.0.2.10')).r.status, 401);
  // From everywhere at once.
  const counter = env.GUESSES;
  const door = counter.get(counter.idFromName('door')) as unknown as {
    attempt(who: string, near: string): Promise<boolean>;
  };
  for (let i = 0; i < 700; i++) await door.attempt(`someone ${i}`, `somewhere ${i}`);
  assert.equal((await enter(at, PHRASE, '198.51.100.1')).r.status, 429);
});

test('only the publish key gives orders, and not over the same door', async (t) => {
  const { at } = await site(t);
  const { cookie } = await enter(at);
  const before = await stored(at);
  for (const what of [
    'GET /status',
    'GET /files',
    'PUT /password',
    'POST /publish',
    'POST /undo',
    'POST /offline',
    'POST /delete',
    'POST /parts',
    'PUT /parts',
    'POST /parts/done',
    'DELETE /parts',
    'GET /nothing',
  ])
    for (const headers of [
      {},
      { cookie },
      { authorization: 'Bearer ' },
      { authorization: `Bearer ${KEY.slice(0, -1)}x` },
      { authorization: `Basic ${KEY}` },
      { authorization: `Bearer ${sha(KEY)}` },
      { authorization: PHRASE },
    ] as Record<string, string>[]) {
      const [method, to] = what.split(' ');
      const r = await ask(at, `/_publish${to}`, { method, headers, ...(method !== 'GET' && { body: '{}' }) });
      assert.deepEqual([r.status, r.text], [401, '{"error":"key"}'], what);
    }
  assert.equal((await put(at, PHOTO('new'), 'x', { key: `${KEY}x` })).status, 401);
  assert.deepEqual(await stored(at), before);
  // With no half of the key set up, no key fits.
  assert.equal((await order(at, 'GET /nothing')).status, 404);
  for (const bad of ['state.json', '../state.json', 'versions/x.json'])
    assert.equal((await put(at, bad, 'x')).status, 400, bad);
  assert.equal((await put(at, PHOTO('new'), 'x', { sum: sha('y') })).status, 422, 'what arrives damaged isn’t kept');
  assert.deepEqual(await stored(at), before);
  assert.equal((await order(at, 'PUT /password', { phrase: 'pets' })).status, 400);
});

test('friends see the old site until the new one is whole; then undo and unpublish', async (t) => {
  const { at, env } = await site(t);
  const { cookie } = await enter(at);
  const get = async (p: string) => (await ask(at, p, { headers: { cookie } })).status;
  const title = async () => {
    const r = await ask(at, '/', { headers: { cookie } });
    return r.status === 200 ? /<title>(\w+)/.exec(gunzipSync(r.body).toString())![1] : r.status;
  };
  const one = (await publish(at, 'one', ['pip', 'moss'], null)).id;
  // The same again is an answer that got lost. A different one that knows of none before it isn't.
  assert.equal((await publish(at, 'other', ['pip'], null)).r.status, 409, 'someone else published first');

  await put(at, PAGE('two'), '<!doctype html><title>two</title>');
  await put(at, PHOTO('juniper'), 'picture of juniper');
  await pause();
  assert.equal(await title(), 'one');
  assert.equal(await get(`/${PHOTO('juniper')}`), 404, 'nothing of the new one shows early');

  const two = await publish(at, 'two', ['pip', 'juniper'], one);
  assert.deepEqual([two.status!.current!.id, two.status!.previous!.id], [two.id, one]);
  await pause();
  assert.equal(await title(), 'two');
  assert.deepEqual([await get(`/${PHOTO('moss')}`), await get(`/${PHOTO('pip')}`)], [404, 200], 'taken out is gone');
  // What an undo needs can't be cleaned away by mistake.
  assert.equal((await order(at, 'POST /delete', { files: [PHOTO('moss')] })).status, 409);
  assert.equal((await order(at, 'POST /undo')).status, 200);
  await pause();
  assert.equal(await title(), 'one');
  assert.equal(await get(`/${PHOTO('moss')}`), 200);
  await order(at, 'POST /undo');

  const three = await publish(at, 'three', ['pip'], two.id);
  assert.equal(three.r.status, 200);
  assert.equal((await order(at, 'POST /delete', { files: [PHOTO('moss'), PAGE('one'), DATA('one')] })).status, 200);
  assert.ok(!(await stored(at)).includes(PHOTO('moss')));
  const bucket = env.FILES;
  assert.equal((await bucket.list({ prefix: 'versions/' })).objects.length, 2, 'only this version and the one before');

  // A new password signs everyone out, and tells their browser to forget the photos.
  await order(at, 'PUT /password', { phrase: 'marble teapot harbour finch' });
  await pause();
  const out = await ask(at, '/', { headers: { cookie } });
  assert.equal(out.status, 200);
  assert.match(out.text, /Type the password/);
  assert.equal(out.headers['clear-site-data'], '"cache"');
  assert.equal(await get(`/${PHOTO('pip')}`), 401);
  assert.equal((await enter(at, PHRASE, '192.0.2.20')).r.status, 401);
  const { cookie: again } = await enter(at, 'marble teapot harbour finch', '192.0.2.21');
  assert.equal((await ask(at, '/', { headers: { cookie: again } })).status, 200);

  const off = JSON.parse((await order(at, 'POST /offline')).text);
  assert.deepEqual([off.online, off.current, off.previous, off.hasPassword], [false, null, null, true]);
  await pause();
  assert.equal((await ask(at, '/', { headers: { cookie: again } })).status, 503);
  assert.equal((await ask(at, `/${PHOTO('pip')}`, { headers: { cookie: again } })).status, 401);
  assert.equal((await enter(at, 'marble teapot harbour finch', '192.0.2.22')).r.status, 503);
  assert.equal((await order(at, 'POST /delete', { files: await stored(at) })).status, 200);
  assert.deepEqual(await stored(at), []);
  assert.deepEqual(
    (await bucket.list()).objects.map((o) => o.key),
    ['state.json'],
  );
});

test('nothing goes online without a password, and a large file goes in parts', async (t) => {
  const { at } = await site(t, { open: false });
  assert.equal((await ask(at, '/')).status, 503);
  assert.equal((await publish(at, 'one', ['pip'], null)).r.status, 409);
  await order(at, 'PUT /password', { phrase: PHRASE });
  const film = PHOTO('film').replace('.jpg', '.mp4');
  const q = `?path=${film}`;
  const { upload } = JSON.parse((await order(at, `POST /parts${q}`)).text);
  const size = 5 * 1024 * 1024; // the smallest that R2 takes for all but the last
  const bits = [Buffer.alloc(size, 'a'), Buffer.from('the end')];
  const parts = [];
  for (const [i, body] of bits.entries()) {
    const r = await ask(at, `/_publish/parts${q}&upload=${encodeURIComponent(upload)}&part=${i + 1}`, {
      method: 'PUT',
      headers: { authorization: `Bearer ${KEY}`, 'content-length': String(body.length) },
      body,
    });
    parts.push(JSON.parse(r.text));
  }
  const done = `POST /parts/done${q}&upload=${encodeURIComponent(upload)}`;
  assert.equal((await order(at, done, { parts, size: size + 7 })).status, 200);
  assert.deepEqual(await stored(at), [DATA('one'), film, PAGE('one'), PHOTO('pip')].sort());
});
