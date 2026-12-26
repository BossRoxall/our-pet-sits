// The move as main runs it, before the move has a page of its own: what load() answers, and what is refused.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { Page } from 'playwright-core';
import { launch, type Prepared, prepare, prepareLight } from './app.ts';

/** Until the move has a page of its own, its result is drawn as a line. */
const OFFERED = 'main.welcome';
const load = (page: Page) => page.evaluate(() => window.petsits!.load());
const settingsOf = (p: Prepared) => JSON.parse(fs.readFileSync(path.join(p.userData, 'settings.json'), 'utf8'));

test('after a move that worked, its page stays until it has been seen', async (t) => {
  const r = await launch(t, await prepareLight(t), { expect: OFFERED });
  const first = await load(r.page);
  assert.equal(first.ok === false && first.reason, 'move');
  assert.deepEqual(await r.page.evaluate(() => window.petsits!.moveStart()), { ok: true });
  // A focus reload before Carry on still draws the move's page, with how it ended.
  for (let n = 0; n < 2; n++) {
    const again = await load(r.page);
    assert.ok(!again.ok && again.reason === 'move', 'the move page');
    assert.deepEqual(again.result, { ok: true });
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

test('a folder chosen while a move starts is refused', async (t) => {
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
