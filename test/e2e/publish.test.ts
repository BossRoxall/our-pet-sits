// The Publish button from beginning to end, against the site running on this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { ask, KEY, order, stored } from '../site/stand-in.ts';
import {
  connected,
  faults,
  openStory,
  type Prepared,
  prepare,
  prepareFolder,
  type Running,
  siteFaults,
} from './app.ts';

const CANARY = 'zebraquartz';
/** Leaves room for the site to notice, which it does within two seconds. */
const settle = (r: Running) => r.page.waitForTimeout(2100);

test('publishing, changing, going back and taking it offline', async (t) => {
  const { site, r, page, bar, dialog, inside, title, connect } = await connected(t);
  await openStory(r);
  for (const n of [5, 4, 3]) await page.locator('.tile .tick').nth(n).click(); // the video, the HEIC and one JPEG
  await page.getByText('Shared (3)').waitFor();

  await bar.click();
  await connect('not-the-key-but-long-enough');
  await dialog.getByText('The site doesn’t know that key').waitFor();
  assert.ok(!fs.existsSync(path.join(r.userData, 'site.json')), 'a key that doesn’t work isn’t kept');
  await connect();
  await title('A password for your friends');
  assert.deepEqual(await faults(page), []);
  const phrase = dialog.getByLabel('Password', { exact: true });
  assert.match(await phrase.inputValue(), /^[a-z]+( [a-z]+){3}$/);
  await phrase.fill('Pip and Little Marrow please');
  await inside('Use this password').click();
  await dialog.getByText('names of pets or places').waitFor();
  await phrase.fill('copper lantern window otter');
  await inside('Use this password').click();

  // The invented family lives in the future, so everything is held back.
  await dialog.getByText('There is nothing to publish.').waitFor();
  assert.ok(await dialog.locator('.main').isDisabled());
  await dialog.getByText(/not over yet: .*Little Marrow/).waitFor();
  await dialog.getByLabel(/isn’t over yet/).uncheck();
  // The first publish says what it will add in a sentence, then lists the sits.
  const adds = 'Publishing now will add 1 entry with 2 photos and 1 video:';
  await dialog.getByRole('heading', { name: adds, exact: true }).waitFor();
  assert.equal(await dialog.getByRole('heading', { name: 'Add', exact: true }).count(), 0);
  assert.equal(await dialog.getByText('Publishing now will:').count(), 0);
  assert.match(await dialog.locator('.changes ul').innerText(), /Little Marrow/);
  assert.equal(await dialog.getByText('Changes since you last published').count(), 0);

  // The preview is the very same pages.
  const [preview] = await Promise.all([r.app.waitForEvent('window'), inside('Preview').click()]);
  await preview.waitForSelector('main.globe-page .maplibregl-canvas');
  assert.equal(await preview.evaluate(() => 'petsits' in window), false, 'the preview can’t ask the app for anything');
  await preview.getByRole('button', { name: 'Timeline', exact: true }).click();
  await preview.locator('button.row').click();
  await preview.waitForFunction(() => document.querySelector<HTMLImageElement>('.tile img')?.naturalWidth);
  await preview.getByRole('button', { name: 'Larger map' }).waitFor();
  assert.equal(await preview.getByRole('button', { name: /Edit|Publish/ }).count(), 0);
  await preview.close();

  await inside('Publish now').click();
  await title('Published');
  await dialog.getByText('copper lantern window otter').waitFor();
  assert.deepEqual(await faults(page), []);
  // Both buttons copy and say so. When the clipboard won't take it, that is said instead.
  const at = await dialog.locator('.link-box .address').innerText();
  const [linkLine, bothLine] = [0, 1].map((n) => dialog.locator('.link-box p').nth(n));
  await linkLine.getByRole('button', { name: 'Copy link' }).click();
  await linkLine.getByRole('button', { name: 'Copied' }).waitFor();
  await bothLine.getByRole('button', { name: 'Copy both' }).click();
  await bothLine.getByRole('button', { name: 'Copied' }).waitFor();
  assert.deepEqual(await r.copied(), [at, `Our Pet Sits: ${at}\nPassword: copper lantern window otter`]);
  await r.app.evaluate(() => {
    (globalThis as unknown as { refuse: boolean }).refuse = true;
  });
  await bothLine.getByRole('button', { name: 'Copy both' }).click();
  await dialog.getByRole('status').filter({ hasText: 'couldn’t be copied' }).waitFor();
  assert.equal(await bothLine.getByRole('button').innerText(), 'Copy both');
  assert.equal((await r.copied()).length, 2);
  await r.app.evaluate(() => {
    (globalThis as unknown as { refuse: boolean }).refuse = false;
  });
  const first = await stored(site.at);
  assert.deepEqual(
    [
      first.filter((f) => /^photos\/.*-small\.jpg$/.test(f)).length,
      first.filter((f) => /^photos\/.*\.mp4$/.test(f)).length,
    ],
    [3, 1],
  );
  await inside('Done').click();
  await page.locator('.bar .since', { hasText: 'Published today, no changes since' }).waitFor({ state: 'attached' });
  // Straight afterwards there is nothing to say it will do.
  await bar.click();
  await dialog.getByText('Your friends already see everything as it is now.').waitFor();
  assert.equal(await dialog.getByText('Publishing now will:').count(), 0);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });

  // As a friend, on a telephone.
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const phone = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  const friend = await phone.newPage();
  friend.setDefaultTimeout(8000);
  const errors: string[] = [];
  friend.on('pageerror', (e) => errors.push(String(e)));
  friend.on('console', (m) => m.type() === 'error' && !/401/.test(m.text()) && errors.push(m.text()));
  await settle(r);
  await friend.goto(site.at);
  assert.deepEqual(await faults(friend), []);
  await friend.getByLabel('Password').fill('wrong wrong wrong');
  await friend.keyboard.press('Enter');
  await friend.getByText(/isn’t (right|the password)|didn’t match|not right/i).waitFor();
  await friend.getByLabel('Password').fill('Copper lantern WINDOW otter');
  await friend.keyboard.press('Enter');
  await friend.waitForSelector('main.globe-page .maplibregl-canvas');
  assert.deepEqual(await faults(friend), []);
  await friend.getByRole('button', { name: 'Timeline', exact: true }).click();
  await friend.locator('button.row').click();
  assert.match(await friend.locator('main').innerText(), /Pip dug a hole/);
  await friend.waitForFunction(() => document.querySelector<HTMLImageElement>('.tile img')?.naturalWidth);
  await friend.locator('.tile .open').first().click();
  // A finger across the photo turns to the next one. Up and down, or the other way at the first, does nothing.
  const swipe = (x: number, y: number) =>
    friend.locator('.viewer .stage').evaluate(
      (stage, [x, y]) => {
        const at = (clientX: number, clientY: number) => [
          new Touch({ identifier: 1, target: stage, clientX, clientY }),
        ];
        stage.dispatchEvent(new TouchEvent('touchstart', { touches: at(180, 300), changedTouches: at(180, 300) }));
        stage.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: at(180 + x, 300 + y) }));
      },
      [x, y],
    );
  await swipe(20, -200);
  await swipe(120, 10);
  await friend.locator('.viewer').getByText('1 of 3').waitFor();
  await swipe(-120, 10);
  await friend.locator('.viewer').getByText('2 of 3').waitFor();
  await swipe(-120, 10);
  await friend.waitForFunction(() => (document.querySelector('.viewer video') as HTMLVideoElement)?.readyState > 1);
  assert.deepEqual(errors, []);

  // Private words, a new photo and a whole private entry.
  await openStory(r);
  await page.locator('.tile .tick').nth(3).click();
  await r.button('Edit').click();
  await page.locator('.ProseMirror').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Pip dug a hole and slept.');
  await page.keyboard.press('Enter');
  await r.button('Just for us').click();
  await page.keyboard.type(`${CANARY} was candid`);
  await r.button('Save').click();
  await page.locator('main.story-page mark.ours').first().waitFor();
  await page.locator('.bar .since', { hasText: '1 change since' }).waitFor({ state: 'attached' });
  assert.deepEqual(await faults(page), []);
  await bar.click();
  await dialog.getByText(': story, 1 photo taken out').waitFor();
  await dialog.getByRole('heading', { name: 'Publishing now will:', exact: true }).waitFor();
  await dialog.getByRole('heading', { name: 'Update', exact: true }).waitFor();
  assert.equal(await dialog.getByRole('heading', { name: 'Add', exact: true }).count(), 0);
  assert.equal(await dialog.getByText('Changes since you last published').count(), 0);
  assert.deepEqual(await faults(page), []);
  await inside('Publish 1 change').click();
  await title('Published');
  await inside('Done').click();
  await settle(r);
  await friend.goto(site.at);
  await friend.getByRole('button', { name: 'Timeline', exact: true }).click();
  await friend.locator('button.row').click();
  assert.match(await friend.locator('main').innerText(), /dug a hole and slept/);
  assert.equal(await friend.locator('.tile').count(), 2);

  // Every byte on the site, unpacked: nothing private, and nothing about where a photo was taken.
  const { env } = site;
  const list = await env.FILES.list({ limit: 1000 });
  assert.ok(list.objects.length > 20);
  for (const { key } of list.objects) {
    const o = await env.FILES.get(key);
    let bytes = Buffer.from(await o!.arrayBuffer());
    if (o!.httpMetadata?.contentEncoding === 'gzip') bytes = gunzipSync(bytes);
    for (const word of [CANARY, 'Quillfeather', r.family.root, 'All images', 'Just for us:', KEY, 'lantern window'])
      assert.ok(!bytes.includes(word), `${word} in ${key}`);
    if (/\.(jpg|mp4)$/.test(key)) assert.ok(!bytes.includes('Exif') && !bytes.includes('ISO6709'), key);
  }

  // Back to the version before, and forward again.
  await bar.click();
  await dialog.locator('summary', { hasText: 'More' }).click();
  await inside('Go back to the version before').click();
  await page.locator('dialog[open]').last().getByRole('button', { name: 'Go back', exact: true }).click();
  await dialog.getByText('The site is back to the version before.').waitFor();
  await dialog.getByText(': story, 1 photo taken out').waitFor();
  await settle(r);
  await friend.goto(site.at);
  await friend.getByRole('button', { name: 'Timeline', exact: true }).click();
  await friend.locator('button.row').click();
  assert.equal(await friend.locator('.tile').count(), 3);

  // Changing the password signs the friend out.
  await dialog.locator('summary', { hasText: 'More' }).click();
  await inside('Change the password').click();
  await inside('Use this password').click();
  await dialog.getByText('The password has been changed.').waitFor();
  await settle(r);
  await friend.goto(site.at);
  await friend.getByLabel('Password').waitFor();

  await dialog.locator('summary', { hasText: 'More' }).click();
  await inside('Take the site offline').click();
  await page.locator('dialog[open]').last().getByRole('button', { name: 'Take it offline' }).click();
  await title('The site is offline');
  assert.deepEqual(await stored(site.at), []);
  assert.equal((await ask(site.at, '/')).status, 503);
  await inside('Done').click();

  // What is kept about the site on this computer.
  const kept = fs.readFileSync(path.join(r.userData, 'site.json'), 'utf8');
  for (const word of [KEY, 'otter', Buffer.from(KEY).toString('base64')]) assert.ok(!kept.includes(word));
});

test('when publishing goes wrong, it says so, loses nothing and picks up again', async (t) => {
  const { site, r, page, bar, dialog, inside, title, connect } = await connected(t);
  await openStory(r);
  for (const n of [5, 4, 3]) await page.locator('.tile .tick').nth(n).click();
  await bar.click();
  await connect();
  await inside('Use this password').click();
  await dialog.getByLabel(/isn’t over yet/).uncheck();

  // Stopped halfway: the first photo gets through, and the rest wait.
  const { mode } = await siteFaults(r);
  await mode('hold');
  await inside('Publish now').click();
  await title('Publishing');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await page.getByRole('heading', { name: 'Stop publishing?' }).waitFor();
  await page.getByRole('button', { name: 'Stop', exact: true }).last().click();
  await title('Stopped');
  const kept = (await stored(site.at)).length;
  assert.equal(kept, 2);
  assert.equal(JSON.parse((await order(site.at, 'GET /status')).text).online, false);

  await mode('offline');
  await inside('Look again').click();
  await title('The site can’t be reached');
  await mode('key');
  await inside('Try again').click();
  await title('The app needs to be connected again');
  assert.equal(await dialog.getByLabel('Address of the site').inputValue(), site.at);
  await mode('');
  await connect();
  await inside('Publish now').click();
  await title('Published');
  assert.ok((await stored(site.at)).length > kept);
});

test('an entry whose shared photos are all taken back is listed as leaving the site', async (t) => {
  const { r, page, bar, dialog, inside, title, connect } = await connected(t);
  await openStory(r);
  await page.locator('.tile .tick').nth(3).click();
  await openStory(r, 'Dusty Creek');
  await page.locator('.tile .tick').first().click();
  await bar.click();
  await connect();
  await inside('Use this password').click();
  await dialog.getByLabel(/isn’t over yet/).uncheck();
  assert.ok(await dialog.getByLabel('Only entries with shared photos').isChecked());
  await inside('Publish now').click();
  await title('Published');
  await inside('Done').click();

  await openStory(r, 'Dusty Creek');
  await page.locator('.tile .tick').first().click();
  await bar.click();
  await dialog.getByRole('heading', { name: 'Publishing now will:', exact: true }).waitFor();
  await dialog.getByRole('heading', { name: 'Take off the site', exact: true }).waitFor();
  assert.match(await dialog.locator('.changes ul').innerText(), /Dusty Creek/);
  assert.equal(await dialog.getByText('Taken off the site').count(), 0);
  assert.equal(await dialog.getByText('Changes since you last published').count(), 0);
});

/** More sits in the test's own family folder, so that a list is long. */
/** Sits added to the family's folder, for a store made from it or a launch in folder mode. */
function crowdFolder({ timeline, root }: Prepared['family'], n: number, from = 1) {
  for (let i = from; i < from + n; i++) {
    const day = `2030-07-${String(i).padStart(2, '0')}`;
    const folder = `${day} to ${day} - England - Crowd Lane ${i}`;
    fs.mkdirSync(path.join(timeline, folder), { recursive: true });
    fs.appendFileSync(
      path.join(root, 'timeline.csv'),
      `${10 + i},Sit,${day},${day},Crowd Lane ${i},England,Cats (Tom),,${10 + i},No,,"${folder}"\r\n`,
    );
  }
}
/** As `crowdFolder`, in folder mode, read again. */
async function crowd(r: Running, n: number, from = 1) {
  crowdFolder(r.family, n, from);
  // The app read the folder when it started.
  await r.page.reload();
  await r.page.waitForSelector('main.globe-page');
}
/** Past the first password, on to the list of what will be published, with the two filters off. */
async function toTheList({ bar, dialog, inside, connect }: Awaited<ReturnType<typeof connected>>) {
  await bar.click();
  await connect();
  await inside('Use this password').click();
  await dialog.getByLabel(/isn’t over yet/).uncheck();
  await dialog.getByLabel('Only entries with shared photos').uncheck();
  await dialog.locator('.changes').waitFor();
}

test('what publishing will do has a summary line, once there is something online', async (t) => {
  const c = await connected(t);
  const { r, page, dialog, inside, title, bar } = c;
  await openStory(r, 'Dusty Creek');
  await page.locator('.tile .tick').first().click();
  await bar.click();
  await c.connect();
  await inside('Use this password').click();
  await dialog.getByLabel(/isn’t over yet/).uncheck();
  // The first publish has its total in the heading, so no summary.
  await dialog.getByRole('heading', { name: /^Publishing now will add 1 entry/ }).waitFor();
  assert.equal(await dialog.locator('.changes .summary').count(), 0);
  await inside('Publish now').click();
  await title('Published');
  await inside('Done').click();

  // One thing added and one taken off the site.
  await openStory(r, 'Dusty Creek');
  await page.locator('.tile .tick').first().click();
  await openStory(r);
  await page.locator('.tile .tick').nth(3).click();
  await bar.click();
  const summary = dialog.locator('.changes .summary');
  await summary.waitFor();
  assert.equal(await summary.innerText(), 'Add 1 and take 1 off the site.');
  // It comes before any group.
  assert.equal(await dialog.locator('.changes > :nth-child(2)').getAttribute('class'), 'summary');
});

test('with a site online, what goes on it stays open while its boxes are changed', async (t) => {
  const c = await connected(t);
  const { r, page, dialog, inside, title, bar } = c;
  await openStory(r, 'Dusty Creek');
  await page.locator('.tile .tick').first().click();
  await bar.click();
  await c.connect();
  await inside('Use this password').click();
  await dialog.getByLabel(/isn’t over yet/).uncheck();
  await inside('Publish now').click();
  await title('Published');
  await inside('Done').click();

  // Once something is online it starts folded away.
  await bar.click();
  const goes = dialog.locator('details.goes');
  await goes.waitFor({ state: 'attached' });
  assert.equal(await goes.evaluate((el: HTMLDetailsElement) => el.open), false);
  await goes.locator('summary').click();
  // The box itself, to see it go, while the locator finds the new one: the list can be drawn again before uncheck
  // looks at the box it clicked.
  const onlyBox = dialog.getByLabel('Only entries with shared photos');
  const only = await onlyBox.elementHandle();
  await onlyBox.uncheck();
  // Drawn again, with a new box in place of the old one.
  await page.waitForFunction((old) => !old.isConnected && !!document.querySelector('[data-choice="only"]'), only);
  assert.equal(await goes.evaluate((el: HTMLDetailsElement) => el.open), true, 'it is still open');
  assert.ok(await dialog.getByLabel('Only entries with shared photos').isVisible());
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-choice') === 'only');
});

const crowded = (t: Parameters<typeof prepare>[0]) => prepare(t, { store: true, family: (f) => crowdFolder(f, 8) });

test('a long group shows five sits and the rest when asked', async (t) => {
  const c = await connected(t, { prepared: await crowded(t) });
  const { page, dialog } = c;
  await toTheList(c);
  const items = dialog.locator('.changes ul.names > li');
  const more = dialog.getByRole('button', { name: /^Show all \d+ to add$/ });
  await more.waitFor();
  assert.equal(await items.count(), 5);
  // No pictures, so no "with ..." in the heading.
  await dialog.getByRole('heading', { name: /^Publishing now will add \d+ entries:$/ }).waitFor();
  assert.equal(await dialog.locator('.changes > h3').getAttribute('aria-label'), null);
  assert.equal(await more.getAttribute('aria-expanded'), 'false');
  const total = Number((await more.innerText()).replace('Show all ', ''));
  assert.ok(total > 5);
  await more.press('Enter');
  assert.equal(await items.count(), total);
  assert.equal(await dialog.getByRole('button', { name: /^Show all/ }).count(), 0);
  // The keyboard is left in the list, on the first sit that wasn't there before.
  const where = await page.evaluate(() => {
    const a = document.activeElement;
    return { inside: !!a?.closest('.changes ul.names'), index: [...(a?.parentElement?.children || [])].indexOf(a!) };
  });
  assert.deepEqual(where, { inside: true, index: 5 });

  // Drawn again for a choice box, it is still shown in full, and where it was scrolled to.
  const area = dialog.locator('.scroll');
  await page.setViewportSize({ width: 1360, height: 620 });
  await area.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const was = await area.evaluate((el) => el.scrollTop);
  assert.ok(was > 0);
  const storiesBox = dialog.getByLabel('The stories.', { exact: false });
  const stories = await storiesBox.elementHandle();
  await storiesBox.uncheck();
  // Drawn again: the box is a new one, and has the keyboard once the list has been drawn. The old one has it until
  // then, so its going is what says the list is drawn.
  await page.waitForFunction(
    (old) => !old.isConnected && document.activeElement?.getAttribute('data-choice') === 'stories',
    stories,
  );
  assert.equal(await items.count(), total);
  assert.equal(await dialog.getByRole('button', { name: /^Show all/ }).count(), 0);
  assert.equal(await area.evaluate((el) => el.scrollTop), was);
});

test('the buttons stay in view while a long list scrolls, with a fade while there is more below', async (t) => {
  const c = await connected(t, { prepared: await crowded(t) });
  const { page, dialog, inside } = c;
  await page.setViewportSize({ width: 1360, height: 620 });
  await toTheList(c);
  await dialog.getByRole('button', { name: /^Show all/ }).click();
  const publish = inside('Publish now');
  const inView = async () => {
    const [b, h] = [await publish.boundingBox(), page.viewportSize()!.height];
    return !!b && b.y >= 0 && b.y + b.height <= h;
  };
  assert.ok(await inView(), 'Publish is in view before any scrolling');
  const area = dialog.locator('.scroll');
  assert.ok(await area.evaluate((el) => el.scrollHeight > el.clientHeight), 'the content does overflow');
  await page.waitForFunction(() => document.querySelector('dialog.publish-dialog .scroll')?.hasAttribute('data-more'));
  const mask = () => area.evaluate((el) => getComputedStyle(el).maskImage);
  assert.notEqual(await mask(), 'none', 'the fade shows');
  assert.equal(
    await area.evaluate((el) => getComputedStyle(el).pointerEvents),
    'auto',
    'the content still takes clicks',
  );
  await area.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForFunction(() => !document.querySelector('dialog.publish-dialog .scroll')?.hasAttribute('data-more'));
  assert.ok(await inView(), 'and still after scrolling');
  assert.equal(await mask(), 'none', 'the fade is gone at the end');
  await area.evaluate((el) => el.scrollTo(0, 0));
  await page.waitForFunction(() => document.querySelector('dialog.publish-dialog .scroll')?.hasAttribute('data-more'));

  // Nothing to scroll, so nothing to fade.
  await page.setViewportSize({ width: 1360, height: 2400 });
  await page.waitForFunction(() => !document.querySelector('dialog.publish-dialog .scroll')?.hasAttribute('data-more'));
});

test('in folder mode, the summary line names only the groups that have something', async (t) => {
  const c = await connected(t, { prepared: await prepareFolder(t) });
  const { r, page, bar, dialog, inside, title } = c;
  await crowd(r, 2);
  await toTheList(c);
  await inside('Publish now').click();
  await title('Published');
  await inside('Done').click();

  // All three groups: three new sits, one gone, one with a new story.
  const csv = path.join(r.family.root, 'timeline.csv');
  fs.writeFileSync(
    csv,
    fs
      .readFileSync(csv, 'utf8')
      .split('\r\n')
      .filter((l) => !l.includes('Crowd Lane 2,'))
      .join('\r\n'),
  );
  fs.writeFileSync(path.join(r.family.dir, 'Our story.txt'), 'Pip dug a different hole.\r\n');
  await crowd(r, 3, 3);
  await bar.click();
  const summary = dialog.locator('.changes .summary');
  await summary.waitFor();
  assert.equal(await summary.innerText(), 'Add 3, update 1, take 1 off the site.');
  await inside('Publish 5 changes').click();
  await title('Published');
  await inside('Done').click();

  // One group alone.
  fs.writeFileSync(path.join(r.family.dir, 'Our story.txt'), 'Pip dug yet another hole.\r\n');
  await page.reload();
  await page.waitForSelector('main.globe-page');
  await bar.click();
  await summary.waitFor();
  assert.equal(await summary.innerText(), 'Update 1.');
});
