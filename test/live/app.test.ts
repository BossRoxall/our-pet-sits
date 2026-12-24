// The app and a friend's browser, on the temporary site that scripts/live-test.mjs makes. Invented data only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { localDay } from '../../src/shared/sharing.ts';
import { FIXTURES, fakeKeychain, start } from '../e2e/app.ts';
import { ask, KEY, live, PHRASE, standIn } from '../site/stand-in.ts';

const day = (n: number) => localDay(new Date(Date.now() + n * 86_400_000));
const SECRET = 'zebraquartz';

test('what is held back, what is sent again, the maps, and how fast it opens', { timeout: 300_000 }, async (t) => {
  const site = await standIn();
  t.after(site.stop);
  const r = await start(t);
  await fakeKeychain(r);
  const { page, family } = r;

  // One sit that is over, with private words in it, and one that is still going on.
  const add = (folder: string, story: string, photos: string[]) => {
    const dir = path.join(family.timeline, folder);
    for (const [n, p] of photos.entries())
      for (const where of ['All images', 'Selected images']) {
        fs.mkdirSync(path.join(dir, where), { recursive: true });
        fs.copyFileSync(path.join(FIXTURES, p), path.join(dir, where, `2020-05-02 10.00.0${n}${path.extname(p)}`));
      }
    fs.writeFileSync(path.join(dir, 'Our story.txt'), story);
  };
  const over = '2020-05-01 to 2020-05-06 - England - Fern Hollow';
  const now = `${day(-2)} to ${day(3)} - England - Quagmire Bay`;
  const video = fs.readdirSync(FIXTURES).find((f) => /\.(mov|mp4)$/i.test(f))!;
  add(over, `Moss swam. [[Just for us: ${SECRET}]]\r\n`, ['picture-1.jpg', 'picture-2.jpg', video]);
  add(now, 'Nobody is at home.\r\n', ['picture-3.jpg']);
  fs.appendFileSync(
    path.join(family.root, 'timeline.csv'),
    `5,Sit,2020-05-01,2020-05-06,Fern Hollow,England,Dog (Moss),Quillfeather,3,Yes,,"${over}"\r\n` +
      `6,Sit,${day(-2)},${day(3)},Quagmire Bay,England,Dog (Moss),Quillfeather,4,Yes,,"${now}"\r\n`,
  );
  await page.reload();
  await page.waitForSelector('main.globe-page');
  await r.app.evaluate(({ net }) => {
    const real = net.fetch;
    const g = globalThis as unknown as { sent: string[] };
    g.sent = [];
    net.fetch = (async (to: string, o: RequestInit) => {
      if (o.method === 'PUT' && String(to).includes('path=')) g.sent.push(decodeURIComponent(to.split('path=')[1]));
      return real(to, o);
    }) as typeof net.fetch;
  });
  const sent = () => r.app.evaluate(() => (globalThis as unknown as { sent: string[] }).sent.splice(0));

  const d = page.locator('dialog.publish-dialog');
  const press = (name: string | RegExp) => d.getByRole('button', { name }).click();
  const published = () => d.getByRole('heading', { name: 'Published', exact: true }).waitFor({ timeout: 60_000 });
  await page.locator('.bar .publish').click();
  await d.getByLabel('Address of the site').fill(site.at);
  await d.getByLabel('Publish key').fill(KEY);
  await press('Connect');
  await d.getByLabel('Password', { exact: true }).fill(PHRASE);
  await press('Use this password');
  await d.getByRole('heading', { name: 'Publishing now will:', exact: true }).waitFor();
  await d.getByText('1 entry with 2 photos and 1 video.').waitFor();
  await d.getByText(/not over yet: .*Quagmire Bay/).waitFor();
  await press('Publish now');
  await published();
  assert.ok((await sent()).length > 8);
  await press('Done');

  const list = await site.env.FILES.list({ limit: 1000 });
  for (const { key } of list.objects) {
    const o = await site.env.FILES.get(key);
    let bytes = Buffer.from(await o!.arrayBuffer());
    if (o!.httpMetadata?.contentEncoding === 'gzip') bytes = gunzipSync(bytes);
    for (const word of [SECRET, 'Just for us:', 'Quagmire', 'Nobody is at home', 'Quillfeather', family.root, KEY])
      assert.ok(!bytes.includes(word), `${word} in ${key}`);
  }

  await page.waitForTimeout(2500);
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const wide = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const friend = await wide.newPage();
  const errors: string[] = [];
  const tiles = new Set<string>();
  const parts: number[] = [];
  friend.on('pageerror', (e) => errors.push(String(e)));
  friend.on('console', (m) => m.type() === 'error' && !/401/.test(m.text()) && errors.push(m.text()));
  friend.on('response', (a) => {
    const { host, pathname } = new URL(a.url());
    if (a.ok() && !site.at.includes(host)) tiles.add(host);
    if (pathname.endsWith('.mp4')) parts.push(a.status());
  });
  await friend.goto(site.at);
  await friend.getByLabel('Password').fill(PHRASE);
  await friend.keyboard.press('Enter');
  await friend.waitForSelector('main.globe-page .maplibregl-canvas');
  for (const [name, host] of [
    ['Street', 'tiles.openfreemap.org'],
    ['Satellite', 'tiles.maps.eox.at'],
  ]) {
    await friend.locator('.map-types').getByRole('button', { name }).click();
    for (let i = 0; i < 40 && !tiles.has(host); i++) await friend.waitForTimeout(250);
    assert.ok(tiles.has(host), `${name} map`);
    await friend.waitForTimeout(1500);
  }
  await friend.locator('.map-types').getByRole('button', { name: 'Simple' }).click();
  await friend.getByRole('button', { name: 'Timeline', exact: true }).click();
  await friend.locator('button.row').click();
  await friend.locator('.tile .open').nth(2).click();
  await friend.waitForFunction(() => (document.querySelector('.viewer video') as HTMLVideoElement)?.readyState > 1);
  const there = await friend.locator('.viewer video').evaluate(async (v: HTMLVideoElement) => {
    const done = new Promise((ok) => v.addEventListener('seeked', ok, { once: true }));
    v.currentTime = v.duration / 2;
    await done;
    return Math.abs(v.currentTime - v.duration / 2) < 0.2;
  });
  assert.ok(there, 'a video can be wound on');
  assert.ok(parts.includes(206), `parts of a video: ${parts}`);
  assert.deepEqual(errors, []);

  // A telephone on a slow line, opening the link for the first time.
  const cookies = await wide.cookies();
  for (const [name, rate, wait] of [
    ['this line, unhindered', 0, 0],
    ['slow 4G', 1600, 150],
  ] as const) {
    const phone = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    await phone.addCookies(cookies);
    const p = await phone.newPage();
    if (rate) {
      const c = await phone.newCDPSession(p);
      await c.send('Network.enable');
      const bytes = rate * 125;
      await c.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: wait,
        downloadThroughput: bytes,
        uploadThroughput: bytes / 2,
      });
    }
    const began = Date.now();
    await p.goto(site.at, { waitUntil: 'commit' });
    await p.locator('.card button').first().waitFor();
    t.diagnostic(`first page on ${name}: ${((Date.now() - began) / 1000).toFixed(1)} s`);
    await phone.close();
  }

  // A photo is taken out. Only the words and the page are sent, and its address stops working.
  const pictures = await friend.evaluate(() =>
    (
      window as unknown as { PETSITS_SHARE: { entries: { media: { file: string }[] }[] } }
    ).PETSITS_SHARE.entries.flatMap((e) => e.media.map((m) => m.file)),
  );
  const look = async (f: string) => (await wide.request.get(`${site.at}/photos/${f}`)).status();
  assert.equal(pictures.length, 3);
  assert.deepEqual(await Promise.all(pictures.map(look)), [200, 200, 200]);
  await page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
  await page.locator('button.row', { hasText: 'Fern Hollow' }).click();
  await page.locator('.tile .tick').first().click();
  await page.locator('.bar .since', { hasText: '1 change since' }).waitFor({ state: 'attached' });
  await page.locator('.bar .publish').click();
  await press('Publish 1 change');
  await published();
  assert.deepEqual(
    (await sent()).map((f) => f.split('/')[0]),
    ['data', 'pages'],
  );
  await page.waitForTimeout(2500);
  assert.deepEqual((await Promise.all(pictures.map(look))).sort(), [200, 200, 404]);
  assert.equal((await ask(site.at, `/photos/${pictures[1]}`)).status, 401);
  if (!live) t.diagnostic('This was a rehearsal, on this computer.');
});
