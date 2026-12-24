// What a stand-in can't prove about Cloudflare itself. Run by scripts/live-test.mjs, on a temporary
// site with invented data. Without that it runs against the stand-in, as a rehearsal.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { Site } from '../../src/main/site.ts';
import { ask, DATA, enter, KEY, live, order, PHOTO, PHRASE, publish, put, sha, standIn } from '../site/stand-in.ts';

const settle = () => new Promise((ok) => setTimeout(ok, 2500));

test('the temporary site does on Cloudflare what it does here', { timeout: 300_000 }, async (t) => {
  const { at, stop } = await standIn();
  t.after(stop);
  const site = () => new Site(at, KEY, fetch, 'test');
  await site().password(PHRASE);

  await t.test('publishes, and lets in only those with the password', async () => {
    const was = (await site().status()).current?.id ?? null;
    const { r } = await publish(at, 'one', ['pip', 'moss'], was);
    assert.equal(r.status, 200, r.text);
    await settle();
    for (const to of [`/${PHOTO('pip')}`, `/${DATA('one')}`, '/state.json', '/files/state.json', '/versions/'])
      assert.deepEqual([(await ask(at, to)).status, (await ask(at, to)).text], [401, ''], to);
    const door = await ask(at, '/');
    assert.equal(door.status, 200);
    assert.match(door.text, /<meta property="og:image" content="https?:[^"]+\/card\.png">/);
    assert.match(String(door.headers['x-robots-tag']), /noindex/);
    const card = await ask(at, '/card.png');
    assert.deepEqual([card.status, card.headers['content-type']], [200, 'image/png']);
    assert.equal((await enter(at, 'wrong wrong wrong')).r.status, 401);
  });

  await t.test('a signed-in friend gets whole files, and parts of them', async () => {
    const { r, cookie } = await enter(at);
    assert.equal(r.status, 303);
    assert.match(String(r.headers['set-cookie']), /^__Host-petsits=.*HttpOnly; Secure; SameSite=Lax/);
    const get = (to: string, headers = {}, method = 'GET') => ask(at, to, { method, headers: { cookie, ...headers } });
    const whole = await get(`/${PHOTO('pip')}`);
    assert.deepEqual([whole.status, whole.text], [200, 'picture of pip']);
    assert.match(String(whole.headers['cache-control']), /private/);
    // Twice: Cloudflare must not have kept a copy for people without the cookie.
    assert.equal((await ask(at, `/${PHOTO('pip')}`)).status, 401);
    const part = await get(`/${PHOTO('pip')}`, { range: 'bytes=0-6' });
    assert.deepEqual([part.status, part.text], [206, 'picture']);
    assert.equal(part.headers['content-range'], 'bytes 0-6/14');
    assert.equal((await get(`/${PHOTO('pip')}`, { range: 'bytes=99-' })).status, 416);
    assert.equal((await get(`/${PHOTO('pip')}`, { 'if-none-match': String(whole.headers.etag) })).status, 304);
    assert.equal((await get(`/${PHOTO('pip')}`, {}, 'HEAD')).status, 200);
    // Kept squeezed. Cloudflare may unpack it on the way for someone who can't, and must not squeeze it twice.
    const words = await get(`/${DATA('one')}`, { 'accept-encoding': 'gzip' });
    assert.equal(words.headers['content-encoding'], 'gzip');
    assert.equal(gunzipSync(words.body).toString(), 'window.x="one"');
  });

  await t.test('a large file goes in parts, and a damaged one is refused', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-live-'));
    try {
      const file = path.join(dir, 'large');
      const bytes = crypto.randomBytes(70 * 1024 * 1024);
      fs.writeFileSync(file, bytes);
      const name = `photos/${sha('large').slice(0, 40)}.mp4`;
      assert.equal(await site().putFile(name, file, () => {}), bytes.length);
      assert.equal((await site().files()).get(name), bytes.length);
      assert.equal(sha(await site().read(name)), sha(bytes));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    assert.equal((await put(at, PHOTO('bad'), 'not this', { sum: sha('this') })).status, 422);
  });

  await t.test('two changes at once: one wins and the other is told', async () => {
    const id = (await site().status()).current!.id;
    const both = await Promise.all(['two', 'three'].map((n) => publish(at, n, ['pip'], id)));
    assert.deepEqual(both.map((x) => x.r.status).sort(), [200, 409]);
  });

  await t.test('the slowest request fits in the time the free plan gives', async () => {
    // Working out the password is the most that is ever asked of it. Error 1102 would be a 503.
    for (let i = 0; i < 5; i++) assert.equal((await enter(at)).r.status, 303);
  });

  await t.test('guesses run out', async () => {
    const all: number[] = [];
    for (let i = 0; i < 12; i++) all.push((await enter(at, `wrong wrong wrong ${i}`)).r.status);
    assert.equal(all[0], 401);
    assert.equal(all.at(-1), 429);
    assert.equal((await enter(at)).r.status, 429, 'not even with the right one');
  });

  await t.test('taken offline, nothing is left to see', async () => {
    assert.equal((await order(at, 'POST /offline')).status, 200);
    await settle();
    assert.equal((await ask(at, '/')).status, 503);
    assert.equal((await ask(at, `/${PHOTO('pip')}`)).status, 401);
    await site().remove([...(await site().files()).keys()]);
    assert.equal((await site().files()).size, 0);
  });
  if (!live) t.diagnostic('This was a rehearsal, on this computer.');
});
