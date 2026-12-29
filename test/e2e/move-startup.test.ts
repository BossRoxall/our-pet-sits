// The move as main runs it, before the move has a page of its own: what load() answers, and what is refused.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { Page } from 'playwright-core';
import { launch, makeStore, type Prepared, prepare, prepareLight, unpackaged } from './app.ts';

/** Until the move has a page of its own, its result is drawn as a line. */
const OFFERED = 'main.welcome';
const load = (page: Page) => page.evaluate(() => window.petsits!.load());
const settingsOf = (p: Prepared) => JSON.parse(fs.readFileSync(path.join(p.userData, 'settings.json'), 'utf8'));

test('after a move that worked, its page stays until it has been seen', async (t) => {
  const r = await launch(t, await prepareLight(t), { expect: OFFERED });
  const first = await load(r.page);
  assert.ok(!first.ok && first.reason === 'move' && !first.result);
  const { sits, stories, photos } = first.plan;
  const done = { ok: true, moved: { sits, stories, photos } };
  assert.deepEqual(await r.page.evaluate(() => window.petsits!.moveStart()), done, 'it says what moved');
  // A focus reload before Carry on still draws the move's page, with how it ended.
  for (let n = 0; n < 2; n++) {
    const again = await load(r.page);
    assert.ok(!again.ok && again.reason === 'move', 'the move page');
    assert.deepEqual(again.result, done);
    assert.equal('manifest' in again.plan, false, 'the page never gets the manifest');
  }
  const seen = await r.page.evaluate(() => window.petsits!.moveSeen());
  assert.equal(seen.ok && seen.where, 'store');
  const after = await load(r.page);
  assert.equal(after.ok && after.where, 'store');
  // The handoff written down before the rename is over once the store is marked as the one in use.
  const saved = settingsOf(r);
  assert.equal(saved.storeActive, true);
  assert.equal('handoff' in saved, false);
});

test('a first launch writes down that it found a folder', async (t) => {
  const p = await prepare(t);
  assert.equal(fs.existsSync(path.join(p.userData, 'settings.json')), false, 'a first launch');
  await launch(t, p);
  assert.equal(settingsOf(p).seen, true);
  assert.equal('fresh' in settingsOf(p), false);
});

test('a folder chosen while a move starts is refused', unpackaged, async (t) => {
  // The move waits at its second copy until the app is closed.
  const r = await launch(t, await prepareLight(t), { expect: OFFERED, env: { PETSITS_MOVE_HOLD: 'copying:2' } });
  // The picker answers only when told to.
  await r.app.evaluate(({ dialog }, root) => {
    const g = globalThis as unknown as { pick: () => void };
    dialog.showOpenDialog = (() =>
      new Promise((ok) => {
        g.pick = () => ok({ canceled: false, filePaths: [root] });
      })) as typeof dialog.showOpenDialog;
  }, r.family.root);
  await r.page.evaluate(() => {
    const w = window as unknown as { chose: Promise<string> };
    w.chose = window.petsits!.chooseFolder().then(
      () => 'chosen',
      (e) => String(e),
    );
    window.petsits!.moveStart();
  });
  await r.page.waitForFunction(async () => {
    const now = await window.petsits!.load();
    return !now.ok && now.reason === 'move' && !!now.moving;
  });
  await r.app.evaluate(() => (globalThis as unknown as { pick: () => void }).pick());
  const chose = await r.page.evaluate(() => (window as unknown as { chose: Promise<string> }).chose);
  assert.match(chose, /Your sits are being moved/);
  const now = await load(r.page);
  assert.ok(!now.ok && now.reason === 'move' && now.moving, 'the move carries on');
});

test('a first launch’s problem with the store is looked at again, but something else in its place is not', async (t) => {
  const p = await prepare(t);
  fs.mkdirSync(p.store, { recursive: true });
  fs.writeFileSync(path.join(p.store, 'pets.db'), 'these are not the bytes of a database at all, only junk');
  const r = await launch(t, p, { expect: 'main.welcome' });
  const damaged = await load(r.page);
  assert.ok(!damaged.ok && damaged.reason === 'store' && damaged.problem === 'damaged');
  // Put right, Try again opens it.
  fs.rmSync(p.store, { recursive: true });
  await makeStore(p);
  const fixed = await load(r.page);
  assert.equal(fixed.ok && fixed.where, 'store');

  // With nothing found, something that isn't a store where the store goes asks for help, for as long as it is there.
  const q = await prepare(t);
  fs.mkdirSync(q.store, { recursive: true });
  fs.writeFileSync(path.join(q.store, 'notes.txt'), 'someone’s');
  const nowhere = path.join(q.userData, 'no such folder');
  const s = await launch(t, q, { expect: 'main.welcome', env: { PETSITS_DIR: nowhere } });
  const asked = await load(s.page);
  assert.ok(!asked.ok && asked.reason === 'store' && /ask for help/.test(asked.message ?? ''));
  const still = await load(s.page);
  assert.ok(!still.ok && still.reason === 'store' && /ask for help/.test(still.message ?? ''));
  // Once it has gone, Try again carries on as any later launch: today's page for a folder that isn't there.
  fs.rmSync(path.join(q.store, 'notes.txt'));
  await s.button('Try again').click();
  await s.page.getByRole('heading', { name: 'Where is the PetSits folder?' }).waitFor();
  const gone = await load(s.page);
  assert.ok(!gone.ok && gone.reason === 'missing', 'the folder’s page');
  assert.deepEqual(fs.readdirSync(q.store), [], 'nothing was made');
});

test('a light folder chosen on the folder pages is offered the move', async (t) => {
  const p = await prepareLight(t);
  // An earlier launch chose a folder that has gone since.
  fs.writeFileSync(path.join(p.userData, 'settings.json'), JSON.stringify({ root: path.join(p.userData, 'gone') }));
  const r = await launch(t, p, { expect: 'main.welcome', env: { PETSITS_DIR: '' } });
  await r.page.getByRole('heading', { name: 'The PetSits folder has moved' }).waitFor();
  await r.app.evaluate(({ dialog }, root) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] });
  }, p.family.root);
  await r.button('Choose the folder').click();
  await r.page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  assert.equal(await r.button('Move my sits').isEnabled(), true);
  const l = await load(r.page);
  assert.ok(!l.ok && l.reason === 'move', 'the move is offered');
});

test(
  'a first launch that can’t look for the folder still writes down that it looked, and settings still save',
  unpackaged,
  async (t) => {
    const p = await prepare(t);
    // Looking for the folder throws, as it does when the Mac won't let the app look in Documents.
    const r = await launch(t, p, { expect: 'main.welcome', env: { PETSITS_ROOT_TRAP: '1' } });
    const now = await load(r.page);
    assert.ok(!now.ok && now.reason === 'error', 'today’s page for a folder that can’t be read');
    assert.equal(settingsOf(p).seen, true);
    // So the way out, such as choosing the folder, can write settings.
    const prefs = await r.page.evaluate(() => window.petsits!.getPrefs());
    await r.page.evaluate((x) => window.petsits!.setPrefs(x as never), { ...prefs, theme: 'harbour' });
    assert.equal(settingsOf(p).prefs?.theme, 'harbour');
  },
);
