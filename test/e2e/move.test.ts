// The page the move is offered on: what it says, what the buttons do, and how it ends. Then the move end to end:
// restarts, kills at each step, a focus during it, the publish record, and fresh installs.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { Page } from 'playwright-core';
import * as D from '../../src/main/details.ts';
import { stored } from '../site/stand-in.ts';
import {
  connected,
  F1,
  faults,
  launch,
  openStory,
  type Prepared,
  prepare,
  prepareLight,
  type Running,
  siteFaults,
  unpackaged,
} from './app.ts';

const OFFERED = 'main.welcome';

test('the move page says what will happen, and Not now opens the folder', async (t) => {
  const r = await launch(t, await prepareLight(t), { expect: OFFERED });
  const { page } = r;
  await page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  const text = (await page.locator('main.welcome').innerText()).replace(/\s+/g, ' ');
  assert.match(
    text,
    /safe place of its own on this Mac, so you won’t need to look after the PetSits folder any more\./,
  );
  assert.match(
    text,
    /Your PetSits folder won’t be changed or deleted\. It stays as it is, as a copy to fall back on\./,
  );
  assert.match(text, /It will move \d+ sits, \d+ stories and \d+ photos\. It should take about \d+ minutes?\./);
  assert.match(text, /The app opens the folder as before\. It will ask again next time\./);
  assert.equal(await r.button('Move my sits').isEnabled(), true);
  await r.button('Not now').click();
  await page.waitForSelector('main.globe-page');
  assert.equal(await page.locator('main.welcome').count(), 0);
});

test('oddities are listed, and the button still works', async (t) => {
  const r = await launch(
    t,
    await prepareLight(t, {
      family: (f) => {
        fs.writeFileSync(
          path.join(f.root, D.PETS),
          JSON.stringify({
            format: 1,
            pets: [
              { id: 'pet-a', type: 'Dog', name: 'Pip' },
              { id: 'pet-c', type: 'Cat', name: 'Tom', sameAs: 'pet-zz' },
            ],
          }),
        );
      },
    }),
    { expect: OFFERED },
  );
  const { page } = r;
  await page.getByText('A few things looked odd, and they’ll be moved as they are:').waitFor();
  assert.ok((await page.locator('main.welcome li').count()) >= 1, 'each oddity is listed');
  await r.button('Move my sits').click();
  await page
    .getByText('All done! Your sits are in the app.')
    .waitFor()
    .catch(async (e) => {
      throw new Error(`${e}\n${await page.locator('body').innerText()}`);
    });
  await r.button('Carry on').click();
  await page.waitForSelector('main.globe-page');
});

test('a count that arrives after the answer never draws Looking over it', async (t) => {
  const r = await launch(t, await prepareLight(t), { expect: OFFERED });
  const { page } = r;
  await r.button('Move my sits').waitFor();
  await r.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send('move-progress', { step: 'looking', done: 1, of: 2 }),
  );
  await page.waitForTimeout(500);
  assert.equal(await page.locator('main.looking').count(), 0, 'Looking isn’t drawn');
  assert.equal(await r.button('Move my sits').count(), 1, 'the answer stays');
});

test('the page has no accessibility faults', async (t) => {
  const r = await launch(t, await prepareLight(t), { expect: OFFERED });
  await r.page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  assert.deepEqual(await faults(r.page), []);
});

test('a folder that can’t be read blocks the move, and says why', async (t) => {
  const r = await launch(
    t,
    await prepareLight(t, {
      family: (f) => {
        const story = path.join(f.timeline, F1, 'Our story.txt');
        fs.chmodSync(story, 0o000);
        t.after(() => {
          try {
            fs.chmodSync(story, 0o644);
          } catch {}
        });
      },
    }),
    { expect: OFFERED },
  );
  const { page } = r;
  await page.getByText('The move can’t start yet:').waitFor();
  assert.match(await page.locator('main.welcome li').first().innerText(), /can’t be read/);
  assert.equal(await r.button('Move my sits').isDisabled(), true);
  assert.equal(await r.button('Try again').count(), 1);
});

test('a long list of oddities is folded away until asked for', async (t) => {
  const r = await launch(
    t,
    await prepareLight(t, {
      family: (f) => {
        fs.writeFileSync(
          path.join(f.root, D.PETS),
          JSON.stringify({
            format: 1,
            pets: [
              { id: 'pet-a', type: 'Dog', name: 'Pip', sameAs: 'pet-q1' },
              { id: 'pet-b', type: 'Dog', name: 'Pop', sameAs: 'pet-q2' },
              { id: 'pet-c', type: 'Cat', name: 'Tom', sameAs: 'pet-q3' },
              { id: 'pet-d', type: 'Cat', name: 'Tim', sameAs: 'pet-q4' },
              { id: 'pet-d', type: 'Cat', name: 'Tam' },
            ],
          }),
        );
        fs.writeFileSync(path.join(f.root, 'places.json'), JSON.stringify({ Millbrook: ['north', 1] }));
      },
    }),
    { expect: OFFERED },
  );
  const { page } = r;
  await page.getByText('A few things looked odd').waitFor();
  const wanted = await page.evaluate(async () => {
    const x = await window.petsits!.load();
    return !x.ok && x.reason === 'move' ? x.plan.noticed.map((n) => n.what) : [];
  });
  assert.ok(wanted.length > 3, 'more than three notes');
  const summary = page.getByText('Show them');
  await summary.waitFor();
  assert.equal(await page.locator('main.welcome details').evaluate((d) => (d as HTMLDetailsElement).open), false);
  await summary.click();
  const shown = await page.locator('main.welcome details li').allInnerTexts();
  assert.deepEqual(shown, wanted);
});

test('a page drawn again while the move runs shows it running, and ends with it', unpackaged, async (t) => {
  const r = await launch(t, await prepareLight(t), {
    expect: OFFERED,
    hold: { step: 'copying', at: 2, ms: 2500 },
  });
  const { page } = r;
  await r.button('Move my sits').click();
  await r.held;
  await page.reload();
  const main = page.locator('main.welcome');
  await main.waitFor();
  await page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  assert.equal(await main.getAttribute('aria-busy'), 'true');
  assert.equal(await r.button('Move my sits').count(), 0);
  assert.equal(await page.getByRole('heading').evaluate((e) => e === document.activeElement), true, 'focus is on it');
  await page.getByText('All done! Your sits are in the app.').waitFor();
  assert.equal(await page.getByRole('heading').evaluate((e) => e === document.activeElement), true, 'and on the end');
});

test('a folder that changes during the move stops it, and nothing has changed', unpackaged, async (t) => {
  const p = await prepareLight(t);
  const r = await launch(t, p, { expect: OFFERED, hold: { step: 'checking', ms: 2500 } });
  const { page } = r;
  await r.button('Move my sits').click();
  await r.held;
  fs.writeFileSync(path.join(p.family.timeline, F1, 'Our story.txt'), 'Changed while it moved.\r\n');
  await page.getByText('The move didn’t finish, so nothing has changed.').waitFor();
  await page.getByText('The PetSits folder changed during the move, so the app didn’t switch.').waitFor();
  assert.equal(await r.button('Try again').count(), 1);
  assert.equal(await r.button('Not now').count(), 1);
  assert.equal(fs.existsSync(p.store), false, 'no store');
});

// ---------- the move end to end ----------

/** Every name under the folder, with each file's bytes, each link's target, and every folder. */
function snapshot(root: string) {
  return fs
    .readdirSync(root, { recursive: true, encoding: 'utf8' })
    .sort()
    .map((rel) => {
      const file = path.join(root, rel);
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink()) return [rel, `-> ${fs.readlinkSync(file)}`];
      if (st.isDirectory()) return [rel, 'dir'];
      return [rel, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')];
    });
}
/** The move's staging folders beside the store. */
const stagings = (p: Prepared) => fs.readdirSync(p.userData).filter((n) => /^store\.moving-\d+-\d+$/.test(n));
const load = (page: Page) => page.evaluate(() => window.petsits!.load());
const where = async (page: Page) => {
  const l = await load(page);
  return l.ok ? l.where : `not open: ${l.reason}`;
};
/** The move page, offered and ready to start. */
async function offered(r: Running) {
  await r.page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  await r.button('Move my sits').waitFor();
  assert.equal(await r.button('Move my sits').isEnabled(), true);
}
/** Presses Move my sits, and Carry on once it says the sits have moved. */
async function move(r: Running) {
  await offered(r);
  const counts = /It will move (.+)\. It should/.exec(await r.page.locator('main.welcome').innerText())?.[1];
  assert.ok(counts, 'the page says what will move');
  await r.button('Move my sits').click();
  await r.page
    .getByText('All done! Your sits are in the app.')
    .waitFor({ timeout: 30_000 })
    .catch(async (e) => {
      throw new Error(`${e}\n${await r.page.locator('body').innerText()}`);
    });
  const done = await r.page.locator('main.welcome').innerText();
  assert.ok(done.includes(`All ${counts} have moved, and the app checked every one.`), done);
  assert.ok(done.includes('You can find it in Settings, under Advanced.'), done);
  await r.button('Carry on').click();
  await r.page.waitForSelector('main.globe-page');
  assert.equal(await where(r.page), 'store');
}
/** Kills the app, as a crash would, and waits until it has gone. */
async function kill(r: Running) {
  const proc = r.app.process();
  const gone = new Promise<void>((ok) => {
    if (proc.exitCode !== null || proc.signalCode !== null) ok();
    else proc.once('exit', () => ok());
  });
  proc.kill('SIGKILL');
  await gone;
}

test('pressing Move my sits moves them, and the timeline then comes from the store', async (t) => {
  const p = await prepareLight(t);
  const before = snapshot(p.family.root);
  const r = await launch(t, p, { expect: OFFERED });
  await move(r);
  assert.ok(await r.page.locator('.bar').count(), 'the timeline is shown');
  assert.deepEqual(snapshot(p.family.root), before, 'her folder is unchanged');
  assert.deepEqual(stagings(p), [], 'no staging folder is left');
  await r.quit();

  // The next launch opens the store, and the move isn't offered again.
  const again = await launch(t, p);
  assert.equal(await again.page.locator('main.welcome').count(), 0);
  assert.equal(await where(again.page), 'store');
  assert.deepEqual(snapshot(p.family.root), before, 'and it is still unchanged');
});

test('killed while copying, while checking, or just before the handoff, the page comes back', unpackaged, async (t) => {
  for (const [step, at] of [
    ['copying', 2],
    ['checking', 2],
    ['before-rename', undefined],
  ] as const) {
    await t.test(`${step}${at ? `:${at}` : ''}`, async (t) => {
      const p = await prepareLight(t);
      const before = snapshot(p.family.root);
      const r = await launch(t, p, { expect: OFFERED, hold: { step, at } });
      await r.button('Move my sits').click();
      await r.held;
      await kill(r);
      assert.equal(stagings(p).length, 1, 'it was killed part way, with its staging folder there');
      assert.equal(fs.existsSync(p.store), false, 'no store');

      const again = await launch(t, p, { expect: OFFERED });
      await offered(again);
      assert.deepEqual(snapshot(p.family.root), before, 'her folder is unchanged');
      assert.equal(fs.existsSync(p.store), false, 'still no store');
      await move(again);
      assert.deepEqual(snapshot(p.family.root), before, 'and unchanged after the move');
      assert.deepEqual(stagings(p), [], 'the killed move’s staging folder is gone');
    });
  }
});

test('killed just after the handoff, the next launch opens the store', unpackaged, async (t) => {
  const p = await prepareLight(t);
  const before = snapshot(p.family.root);
  const r = await launch(t, p, { expect: OFFERED, hold: { step: 'after-rename' } });
  await r.button('Move my sits').click();
  await r.held;
  await kill(r);
  assert.equal(fs.existsSync(path.join(p.store, 'pets.db')), true, 'the store is in place');
  const saved = JSON.parse(fs.readFileSync(path.join(p.userData, 'settings.json'), 'utf8'));
  assert.equal(saved.storeActive, undefined, 'but not yet marked as the one in use');
  // Looking for the folder throws, so a launch that opens has never looked.
  const again = await launch(t, p, { env: { PETSITS_ROOT_TRAP: '1' } });
  assert.equal(await again.page.locator('main.welcome').count(), 0);
  assert.equal(await where(again.page), 'store');
  assert.deepEqual(snapshot(p.family.root), before, 'her folder is unchanged');
});

test('a window focus during the move shows progress, and a second start does nothing more', unpackaged, async (t) => {
  const p = await prepareLight(t);
  const before = snapshot(p.family.root);
  // Every staging folder the move makes, as it is made.
  const made = new Set<string>();
  const watcher = fs.watch(p.userData, (_e, name) => {
    if (name && /^store\.moving-\d+-\d+$/.test(String(name))) made.add(String(name));
  });
  t.after(() => watcher.close());
  const r = await launch(t, p, { expect: OFFERED, hold: { step: 'copying', at: 2, ms: 10_000 } });
  const { page } = r;
  await r.button('Move my sits').click();
  await r.held;
  for (const n of stagings(p)) made.add(n);
  // The page is drawn again, as a focus does.
  await page.locator('main.welcome').evaluate((m) => m.setAttribute('data-before', ''));
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('focus'));
  const main = page.locator('main.welcome:not([data-before])');
  await main.waitFor();
  assert.equal(await main.getAttribute('aria-busy'), 'true');
  await main.getByRole('status').waitFor();
  assert.match(await main.innerText(), /Moving|Looking at the PetSits folder|Checking everything arrived/);
  assert.equal(await r.button('Move my sits').count(), 0);

  const second = await page.evaluate(() => window.petsits!.moveStart());
  assert.equal(second?.ok, true);
  await page.getByText('All done! Your sits are in the app.').waitFor();
  const first = await load(page);
  assert.ok(!first.ok && first.reason === 'move', 'the page shows how the move ended');
  assert.deepEqual(first.result, second, 'the same as the move the button started');
  for (const n of stagings(p)) made.add(n);
  assert.equal(made.size, 1, `one staging folder was made: ${[...made]}`);
  await r.button('Carry on').click();
  await page.waitForSelector('main.globe-page');
  assert.equal(await where(page), 'store');
  assert.deepEqual(snapshot(p.family.root), before, 'her folder is unchanged');
});

test('after the move, the publish record carries across, and publishing sends nothing again', async (t) => {
  const { standIn } = await import('../site/stand-in.ts');
  const site = await standIn();
  t.after(site.stop);
  // Three shared photos, the video, the HEIC and one JPEG, kept whole in the light folder.
  const p = await prepareLight(t, {
    full: (f) => {
      for (const name of [
        '2030-02-05 12.00.00 CLIP.mp4',
        '2030-02-04 17.30.00 PHONE.heic',
        '2030-02-03 09.15.00 TWO.jpg',
      ])
        fs.copyFileSync(path.join(f.all, name), path.join(f.dir, 'Selected images', name));
    },
  });
  const onTheSite = async () => (await stored(site.at)).filter((f) => f.startsWith('photos/'));
  const before = snapshot(p.family.root);

  // 1. Published from the folder, in folder mode.
  const folder = await connected(t, { prepared: p, site, expect: OFFERED });
  await folder.r.button('Not now').click();
  await folder.page.waitForSelector('main.globe-page');
  assert.equal(await where(folder.page), 'folder');
  await openStory(folder.r);
  await folder.page.getByText('Shared (3)').waitFor();
  await folder.bar.click();
  await folder.connect();
  await folder.inside('Use this password').click();
  await folder.dialog.getByLabel(/isn’t over yet/).uncheck();
  await folder.inside('Publish now').click();
  await folder.title('Published');
  const names = await onTheSite();
  assert.ok(names.length >= 3, 'the photos and the video are on the site');
  const uploads = site.uploads;
  assert.ok(uploads >= 3);
  await folder.r.quit();

  // 2. The next launch moves her sits.
  const c = await connected(t, { prepared: p, site, expect: OFFERED });
  await move(c.r);
  assert.deepEqual(snapshot(p.family.root), before, 'her folder is unchanged');

  // 3. Out of reach of the site, it still knows what was published, and that nothing has changed since.
  const f = await siteFaults(c.r);
  await f.mode('offline');
  await c.page.locator('.bar .since', { hasText: /^Published .*, no changes since$/ }).waitFor();

  // 4. Back in reach, publishing again sends no photo or video.
  await f.mode('');
  await c.bar.click();
  await c.inside('Publish again').click();
  await c.title('Published');
  assert.deepEqual(await onTheSite(), names, 'the site has the same photo names');
  assert.equal(site.uploads, uploads, 'no photo or video was sent again');
});

test('a fresh install killed after its first settings write still opens an empty store', unpackaged, async (t) => {
  const p = await prepare(t);
  const nowhere = path.join(p.userData, 'no such folder');
  const env = { PETSITS_DIR: nowhere };
  const r = await launch(t, p, { env, expect: 'body', hold: { step: 'before-rename' } });
  await r.held;
  await kill(r);
  const settings = JSON.parse(fs.readFileSync(path.join(p.userData, 'settings.json'), 'utf8'));
  assert.equal(settings.fresh, true, 'the first write said an empty store was being made');
  assert.equal(fs.existsSync(p.store), false, 'and it wasn’t made yet');
  assert.equal(fs.readdirSync(p.userData).filter((n) => /^store\.fresh-/.test(n)).length, 1, 'it was killed part way');

  const again = await launch(t, p, { env });
  assert.equal(await again.page.locator('main.welcome').count(), 0, 'no folder page');
  const l = await load(again.page);
  assert.ok(l.ok && l.where === 'store', 'the store opens');
  assert.equal(l.entries.length, 0, 'and it is empty');
  const now = JSON.parse(fs.readFileSync(path.join(p.userData, 'settings.json'), 'utf8'));
  assert.equal('fresh' in now, false);
  assert.equal(now.storeActive, true);
  assert.deepEqual(
    fs.readdirSync(p.userData).filter((n) => n.startsWith('store.')),
    [],
    'the killed launch’s staging folder is gone',
  );
});

test('a fresh install with no folder opens an empty store', async (t) => {
  const p = await prepare(t);
  const nowhere = path.join(p.userData, 'no such folder');
  assert.equal(fs.existsSync(nowhere), false, 'no folder');
  assert.equal(fs.existsSync(path.join(p.userData, 'settings.json')), false, 'no settings');
  const r = await launch(t, p, { env: { PETSITS_DIR: nowhere } });
  const l = await load(r.page);
  assert.ok(l.ok && l.where === 'store', 'the store opens');
  assert.equal(l.entries.length, 0, 'with no sits');
  assert.equal(fs.existsSync(nowhere), false, 'and nothing was made where the folder would be');
});

test('an earlier launch with the folder gone never makes an empty store', async (t) => {
  const p = await prepare(t);
  const nowhere = path.join(p.userData, 'no such folder');
  fs.writeFileSync(path.join(p.userData, 'settings.json'), JSON.stringify({ prefs: {} }));
  const r = await launch(t, p, { env: { PETSITS_DIR: nowhere }, expect: 'main.welcome' });
  await r.page.getByRole('heading', { name: 'Where is the PetSits folder?' }).waitFor();
  const l = await load(r.page);
  assert.ok(!l.ok && l.reason === 'missing', 'today’s page for a folder that isn’t there');
  assert.equal(fs.existsSync(p.store), false, 'no store');
});

test('Not now while the folder is looked at opens the folder, and the look ends there too', unpackaged, async (t) => {
  const r = await launch(t, await prepareLight(t), {
    expect: 'main.looking',
    hold: { step: 'looking', at: 1, ms: 2500 },
  });
  const { page } = r;
  await r.held;
  const since = Date.now();
  await page.getByText('Looking at the PetSits folder').waitFor();
  // The colours are there while the first load still waits on the look.
  assert.match(await page.evaluate(() => document.documentElement.style.cssText), /--[a-z-]+:/);
  assert.equal(await page.locator('main.looking progress').count(), 1, 'with a bar');
  const widths = await page.evaluate(() => {
    const main = document.querySelector('main')!;
    const side =
      Number.parseFloat(getComputedStyle(main).paddingLeft) + Number.parseFloat(getComputedStyle(main).paddingRight);
    return [
      document.querySelector('main progress')!.getBoundingClientRect().width,
      main.getBoundingClientRect().width - side,
    ];
  });
  // Both are fractions of a pixel; a bar that follows the line is hundreds narrower.
  assert.ok(Math.abs(widths[0] - widths[1]) < 1, `as wide as the page, whatever the line says: ${widths}`);
  await r.button('Not now').click();
  await page.waitForSelector('main.globe-page');
  // The look that was held then ends, and what it answers is the folder's.
  await page.waitForTimeout(Math.max(0, since + 4000 - Date.now()));
  assert.equal(await page.locator('main.welcome').count(), 0, 'the move page isn’t drawn over the timeline');
  assert.equal(await page.locator('main.globe-page').count(), 1);
  assert.equal(await where(page), 'folder');
});

test(
  'a move found ended when its page is drawn again says so, even if the look after it fails',
  unpackaged,
  async (t) => {
    // The move waits at its second copy until the app is closed.
    const r = await launch(t, await prepareLight(t), { expect: OFFERED, hold: { step: 'copying', at: 2 } });
    const { page } = r;
    await r.button('Move my sits').click();
    await r.held;
    const running = await load(page);
    assert.ok(!running.ok && running.reason === 'move' && running.moving, 'the move runs');
    // As if the move ended just as the page was drawn again, and the look at how it ended failed.
    await r.app.evaluate(({ ipcMain }, answer) => {
      let n = 0;
      ipcMain.removeHandler('load');
      ipcMain.handle('load', () => {
        if (n++ === 0) return answer;
        throw new Error('the look failed');
      });
      ipcMain.removeHandler('move-join');
      ipcMain.handle('move-join', () => null);
    }, running);
    await page.reload();
    await page.getByText('The move didn’t finish, so nothing has changed.').waitFor();
    await page.getByText('The app couldn’t finish the move. Nothing has changed.').waitFor();
  },
);
