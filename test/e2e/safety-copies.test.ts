// Safety copies as the app makes them, puts them in iCloud Drive and restores them across a restart. Every launch
// makes its copy at once and quits instead of relaunching, so a test launches again itself. That takes the test-only
// env, so none of these run against a packaged app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { type TestContext, test } from 'node:test';
import { CLOUD_FOLDER, cloudName, leftOut } from '../../src/main/store/cloud-copies.ts';
import { listCopies, makeCopy } from '../../src/main/store/copies.ts';
import { openReadOnly } from '../../src/main/store/db.ts';
import { NEWER, NOT_OPENED } from '../../src/main/store/restore.ts';
import type { CopyListed, LoadResult, OwnedEntry } from '../../src/shared/types.ts';
import { longDayAt, longDayOf } from '../../src/ui/core/words.ts';
import { tempDir } from '../tmp.ts';
import { editCopy } from '../unit/copy-fixture.ts';
import { F1, FIXTURES, fakePhotos, launch, type Prepared, prepare, type Running, runToEnd, unpackaged } from './app.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');
const ENV = { PETSITS_COPY_SOON_MS: '0', PETSITS_RESTART: 'exit' };
const HOUR = 3600_000;
const WAIT = 20_000;
const CHANGED = 'Pip ate the post.';

const settingsOf = (p: Prepared) => JSON.parse(fs.readFileSync(path.join(p.userData, 'settings.json'), 'utf8'));
/** The app's log line, or a failure once it has been too long. */
const heard = (r: Running, line: RegExp) =>
  Promise.race([
    r.said(line),
    new Promise<never>((_ok, no) => setTimeout(() => no(new Error(`never said ${line}`)), WAIT)),
  ]);
/** Waits for what the app does in its own time. */
async function until(what: string, yes: () => boolean | Promise<boolean>) {
  const by = Date.now() + WAIT;
  while (!(await yes())) {
    if (Date.now() > by) throw new Error(`never ${what}`);
    await new Promise((ok) => setTimeout(ok, 100));
  }
}
const loaded = async (r: Running) => {
  const l = (await r.page.evaluate(() => window.petsits!.load())) as LoadResult;
  assert.ok(l.ok, 'it loads');
  return l;
};
const entry = async (r: Running) => (await loaded(r)).entries.find((e) => e.folder === F1) as OwnedEntry | undefined;
const storyOf = async (r: Running) => (await entry(r))!.story;
async function changeStory(r: Running, story: string) {
  const e = (await entry(r))!;
  const was = { folder: e.folder, row: e.row, storyHash: e.storyHash };
  await r.page.evaluate(([w, s]) => window.petsits!.saveEntry({ was: w, fields: {}, story: s }), [was, story] as const);
  assert.match(await storyOf(r), /Pip ate the post/);
}
const listed = (r: Running) => r.page.evaluate(() => window.petsits!.listCopies());
async function daily(r: Running): Promise<CopyListed> {
  const c = (await listed(r)).copies.find((x) => x.where === 'here' && x.why === 'daily');
  assert.ok(c, 'a daily copy is listed');
  return c;
}
const restored = (r: Running) => r.page.evaluate(() => window.petsits!.restored());
const OK = (made: string) =>
  `Your sits are back to how they were on ${longDayAt(made)}. What you had before is in a safety copy made just now.`;
/** What the notice after a restart says. The window asks the app for it itself, once, after it loads. */
async function said(r: Running) {
  const d = r.page.locator('dialog:not(.settings)', { hasText: 'Restore to a previous version' });
  await d.waitFor();
  return d.locator('p').first().textContent();
}
/** Restores a copy, which says it is restarting, and waits for the app to quit. `answered` runs before it has. */
async function restore(r: Running, name: string, where: 'here' | 'icloud' = 'here', answered = () => {}) {
  const gone = new Promise<void>((ok) => r.app.once('close', () => ok()));
  const answer = await r.page.evaluate(([n, w]) => window.petsits!.restoreCopy(n, w), [name, where] as const);
  assert.deepEqual(answer, { ok: true });
  answered();
  await gone;
}
/** A store, launched, with its first daily copy made. */
async function withCopy(t: TestContext, o: { env?: Record<string, string> } = {}) {
  const p = await prepare(t, { store: true });
  const r = await launch(t, p, { env: { ...ENV, ...o.env } });
  await heard(r, /^copies: made /);
  return { p, r };
}
/** The copy folders in iCloud Drive. */
const inCloud = (p: Prepared) =>
  new Set(
    (fs.existsSync(path.join(p.icloud, CLOUD_FOLDER, 'copies'))
      ? fs.readdirSync(path.join(p.icloud, CLOUD_FOLDER, 'copies'))
      : []
    ).filter((n) => !n.startsWith('.')),
  );
/** Makes every folder under `dir` read-only, or writable again. */
function readOnly(dir: string, on: boolean) {
  fs.chmodSync(dir, on ? 0o555 : 0o755);
  for (const d of fs.readdirSync(dir, { withFileTypes: true }))
    if (d.isDirectory()) readOnly(path.join(dir, d.name), on);
}
const sitsNamed = (file: string, key: string) => {
  const db = new DatabaseSync(file);
  try {
    return (db.prepare('SELECT count(*) AS n FROM sits WHERE key = ?').get(key) as { n: number }).n;
  } finally {
    db.close();
  }
};

test('a copy is made soon after the store opens, and once a day', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const copies = await listCopies(p.copies);
  assert.equal(copies.length, 1, 'the copy is in its folder');
  assert.equal(copies[0].note.why, 'daily');
  assert.deepEqual(await r.page.evaluate(() => window.petsits!.copiesState()), {
    last: copies[0].note.made,
    cloudLast: null,
    keep: 7,
    cloud: 'off',
    missing: 0,
    stale: false,
  });
  await r.quit();

  const again = await launch(t, p, { env: ENV });
  assert.equal(await heard(again, /^copies: /), 'copies: none due');
  assert.equal((await listCopies(p.copies)).length, 1);
});

test('iCloud Drive gets every copy, and an outage loses none', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const state = await r.page.evaluate(() => window.petsits!.setCloudCopies(true));
  assert.equal(state.cloud, 'on');
  const [first] = await listCopies(p.copies);
  await until('put the copy in iCloud Drive', () => inCloud(p).has(cloudName(first)));
  await until(
    'said when',
    async () => (await r.page.evaluate(() => window.petsits!.copiesState())).cloudLast === first.note.made,
  );
  await r.quit();

  // While iCloud Drive can't be written to, the copies are still made here.
  readOnly(p.icloud, true);
  try {
    const out = await launch(t, p, {
      env: { ...ENV, PETSITS_COPY_EVERY_MS: '300', PETSITS_NOW_STEP_MS: String(21 * HOUR) },
    });
    await until('made two more copies', async () => (await listCopies(p.copies)).length >= 3);
    assert.match(await heard(out, /^copies: EACCES/), /permission denied/);
    await out.quit();
    assert.deepEqual([...inCloud(p)], [cloudName(first)], 'none of them went');
  } finally {
    readOnly(p.icloud, false);
  }

  const back = await launch(t, p, { env: ENV });
  const local = await listCopies(p.copies);
  assert.ok(local.length >= 3);
  await until('put every copy in iCloud Drive', () => local.every((c) => inCloud(p).has(cloudName(c))));
  await back.quit();

  p.icloud = path.join(tempDir(t, 'pets-no-drive-'), 'iCloud Drive');
  const none = await launch(t, p, { env: ENV });
  assert.equal((await none.page.evaluate(() => window.petsits!.copiesState())).cloud, 'no-drive');
  await assert.rejects(
    none.page.evaluate(() => window.petsits!.setCloudCopies(true)),
    /iCloud Drive/,
  );
  assert.equal(fs.existsSync(p.icloud), false, 'no iCloud Drive is made');
});

test('a restore restarts with the story back, and the store before is a copy of its own', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const was = await storyOf(r);
  await changeStory(r, CHANGED);
  const c = await daily(r);
  await restore(r, c.name);
  assert.equal(settingsOf(p).restore.phase, 'prepared', 'the restore is written down');

  const back = await launch(t, p, { env: ENV });
  assert.equal(await storyOf(back), was);
  assert.equal(await said(back), OK(c.made));
  assert.equal(await restored(back), null, 'it is said once, and the window has asked');
  assert.ok(
    fs.readdirSync(p.trash).some((n) => n.startsWith(`${path.basename(p.store)}.aside-`)),
    'the store before went to the Trash',
  );
  const before = (await listed(back)).copies.find((x) => x.why === 'before restore');
  assert.ok(before, 'the store before is a copy');
  await restore(back, before.name);

  const again = await launch(t, p, { env: ENV });
  assert.match(await storyOf(again), /Pip ate the post/);
  assert.equal('restore' in settingsOf(p), false);
});

test('a delete waiting for Undo is finished before the restart', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const c = await daily(r);
  const e = (await entry(r))!;
  await r.page.evaluate((was) => window.petsits!.deleteEntry(was), {
    folder: e.folder,
    row: e.row,
    storyHash: e.storyHash,
  });
  assert.equal(await entry(r), undefined, 'it is gone, for now');
  // Before the app has quit, which would finish it too.
  await restore(r, c.name, 'here', () =>
    assert.equal(sitsNamed(path.join(p.store, 'pets.db'), F1), 0, 'the delete was finished first'),
  );

  const back = await launch(t, p, { env: ENV });
  assert.ok(await entry(back), 'the entry is back');
  const before = (await listCopies(p.copies)).find((x) => x.note.why === 'before restore');
  assert.ok(before);
  assert.equal(sitsNamed(path.join(before.dir, 'pets.db'), F1), 0, 'the copy before the restore doesn’t have it');
});

test('a launch after a stop between the renames opens a store', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const was = await storyOf(r);
  await changeStory(r, CHANGED);
  await restore(r, (await daily(r)).name);

  runToEnd(p, { ...ENV, PETSITS_RESTORE_STOP: 'after-first-rename' });
  const record = settingsOf(p).restore;
  assert.equal(record.phase, 'swapping');
  assert.equal(fs.existsSync(p.store), false, 'it stopped between the renames');
  assert.ok(fs.existsSync(record.aside) && fs.existsSync(record.staging));

  const back = await launch(t, p, { env: ENV });
  assert.equal(await storyOf(back), was);
  assert.equal('restore' in settingsOf(p), false);
});

test('a restore being undone at a launch is finished, and its Trash is the test’s', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  await changeStory(r, CHANGED);
  const c = await daily(r);
  await restore(r, c.name);
  // As a stop part way through putting the store before back would leave it: swapped, and the record undoing.
  const settings = settingsOf(p);
  const record = settings.restore;
  fs.renameSync(record.store, record.aside);
  fs.renameSync(record.staging, record.store);
  fs.writeFileSync(
    path.join(p.userData, 'settings.json'),
    JSON.stringify({ ...settings, restore: { ...record, phase: 'undoing' } }),
  );

  const back = await launch(t, p, { env: ENV });
  assert.match(await storyOf(back), /Pip ate the post/);
  assert.equal(await said(back), NOT_OPENED);
  assert.deepEqual(
    fs.readdirSync(p.trash).filter((n) => n.includes('.failed-')),
    [path.basename(record.failed)],
    'the restored store went to the test’s Trash, before any window',
  );
  assert.equal('restore' in settingsOf(p), false);
});

test('a restore while something is being edited is refused', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const c = await daily(r);
  let closed = false;
  r.app.once('close', () => {
    closed = true;
  });
  for (const busy of [
    () => window.petsits!.setUnsaved(true),
    () => {
      window.petsits!.setUnsaved(false);
      window.petsits!.setMarked(2);
    },
  ]) {
    await r.page.evaluate(busy);
    assert.deepEqual(await r.page.evaluate((n) => window.petsits!.restoreCopy(n, 'here'), c.name), {
      ok: false,
      why: 'Please finish what you’re editing first, then try again.',
    });
  }
  await new Promise((ok) => setTimeout(ok, 1000));
  assert.equal(closed, false, 'the app is still open');
  assert.equal('restore' in settingsOf(p), false);
});

test('a restored store that won’t open puts the old one back', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  await changeStory(r, CHANGED);
  const c = await daily(r);
  await restore(r, c.name);

  const back = await launch(t, p, { env: { ...ENV, PETSITS_FAIL_OPEN: '1' } });
  assert.match(await storyOf(back), /Pip ate the post/);
  assert.equal(await said(back), NOT_OPENED);
  assert.equal('restore' in settingsOf(p), false);
});

test('a restore from iCloud Drive makes the small pictures again', fakePhotos, async (t) => {
  // Two photos of F1 linked to Photos, as link-checks.test.ts has them.
  const lib = tempDir(t, 'pets-library-');
  for (const f of ['picture-2.jpg', 'picture-3.jpg']) fs.copyFileSync(path.join(FIXTURES, f), path.join(lib, f));
  const names = { c1: '2030-02-03 11.00.00 IMG_0101.JPG', c2: '2030-02-03 11.05.00 IMG_0102.JPG' };
  const items = Object.entries(names).map(([cloud, name]) => ({
    id: `h${cloud}`,
    cloud,
    name: name.slice(20),
    kind: 'photo',
    taken: Date.parse(`${name.slice(0, 10)}T${name.slice(11, 19).replaceAll('.', ':')}Z`) / 1000,
    size: [40, 30],
    file: 'picture-3.jpg',
    small: 'picture-2.jpg',
  }));
  fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items }));
  const photos = { PETSITS_PHOTOS: JSON.stringify([process.execPath, FAKE, lib]) };
  const p = await prepare(t, {
    store: true,
    family: (f) =>
      fs.writeFileSync(
        path.join(f.dir, 'Photos library.json'),
        JSON.stringify({ format: 1, photos: { [names.c1]: { cloud: 'c1' }, [names.c2]: { cloud: 'c2' } } }),
      ),
  });
  // Their small pictures come from Photos first, before any copy is made.
  const fill = await launch(t, p, { env: { ...photos, PETSITS_RESTART: 'exit' } });
  await heard(fill, /^small pictures: done/);
  await fill.quit();

  const r = await launch(t, p, { env: { ...ENV, ...photos } });
  await heard(r, /^copies: made /);
  const [local] = await listCopies(p.copies);
  const ro = openReadOnly(path.join(local.dir, 'pets.db'), 'node', { immutable: true });
  let out: { id: number; small: string }[];
  try {
    const smalls = [...leftOut(ro)];
    out = ro.all<{ id: number; small: string }>(
      `SELECT id, small FROM photos WHERE small IN (${smalls.map(() => '?').join(', ')})`,
      smalls,
    );
  } finally {
    ro.close();
  }
  assert.equal(out.length, 2, 'both small pictures are left out of iCloud Drive');
  await r.page.evaluate(() => window.petsits!.setCloudCopies(true));
  await until('put the copy in iCloud Drive', () => inCloud(p).has(cloudName(local)));
  // Listed with the setting off too: on a new Mac, they are the way back.
  await r.page.evaluate(() => window.petsits!.setCloudCopies(false));
  const there = (await listed(r)).copies.find((x) => x.where === 'icloud');
  assert.ok(there, 'the iCloud copy is listed');
  await restore(r, there.name, 'icloud');

  const back = await launch(t, p, { env: { ...ENV, ...photos } });
  assert.equal(await said(back), OK(local.note.made));
  await heard(back, /^small pictures: done/);
  await back.quit();
  const db = new DatabaseSync(path.join(p.store, 'pets.db'), { readOnly: true });
  try {
    for (const { id } of out) {
      const { small } = db.prepare('SELECT small FROM photos WHERE id = ?').get(id) as { small: string | null };
      assert.ok(small && fs.statSync(path.join(p.store, small)).isFile(), `photo ${id} has its small picture again`);
    }
  } finally {
    db.close();
  }
});

test('a copy from a newer app is refused, and nothing changes', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const [c] = await listCopies(p.copies);
  await editCopy(c, (db) => db.exec('PRAGMA user_version = 99'));
  const before = await loaded(r);
  let closed = false;
  r.app.once('close', () => {
    closed = true;
  });
  assert.deepEqual(await r.page.evaluate((n) => window.petsits!.restoreCopy(n, 'here'), c.name), {
    ok: false,
    why: NEWER,
  });
  await new Promise((ok) => setTimeout(ok, 1000));
  assert.equal(closed, false, 'the app is still open');
  assert.deepEqual(await loaded(r), before);
  assert.equal('restore' in settingsOf(p), false);
});

test('a restore while Photos is being added to is refused', fakePhotos, async (t) => {
  const lib = tempDir(t, 'pets-library-');
  fs.writeFileSync(path.join(lib, 'library.json'), JSON.stringify({ may: 'yes', items: [], addDelay: 10_000 }));
  const p = await prepare(t, { store: true });
  // One photo of F1 is waiting to be looked for in Photos, as one added from outside is.
  const db = new DatabaseSync(path.join(p.store, 'pets.db'));
  try {
    db.prepare(
      `UPDATE photos SET app_only = 0 WHERE id = (SELECT p.id FROM photos p JOIN sits s ON s.id = p.sit_id
       WHERE s.key = ? AND p.own IS NOT NULL AND p.kind = 'photo' ORDER BY p.id LIMIT 1)`,
    ).run(F1);
  } finally {
    db.close();
  }
  const r = await launch(t, p, { env: { ...ENV, PETSITS_PHOTOS: JSON.stringify([process.execPath, FAKE, lib]) } });
  await heard(r, /^copies: made /);
  const c = await daily(r);
  const answer = await r.page.evaluate(async (name) => {
    const look = await window.petsits!.uploadsLook('waiting');
    if (!('left' in look) || !look.left.length) throw new Error(`nothing to add: ${JSON.stringify(look)}`);
    window.petsits!.uploadsAdd(look.left).catch(() => {});
    return window.petsits!.restoreCopy(name, 'here');
  }, c.name);
  assert.equal(answer.ok, false);
  assert.match(!answer.ok ? answer.why : '', /Photos is still being added to/);
  assert.equal('restore' in settingsOf(p), false);
});

test('an unknown copy name is refused', unpackaged, async (t) => {
  const { r } = await withCopy(t);
  await assert.rejects(
    r.page.evaluate(() => window.petsits!.restoreCopy('../x', 'here')),
    /no safety copy/,
  );
});

/** Settings, opened afresh with Advanced showing. */
async function advanced(r: Running) {
  const open = r.page.locator('dialog.settings');
  if (await open.count()) {
    await r.page.keyboard.press('Escape');
    await open.waitFor({ state: 'detached' });
  }
  await r.button('Settings').click();
  await open.locator('summary').filter({ hasText: 'Advanced' }).click();
  return open;
}
/** The restore dialog, opened from Advanced. */
async function restoring(r: Running) {
  const open = await advanced(r);
  await open.getByRole('button', { name: 'Restore to a previous version', exact: true }).click();
  return r.page.locator('dialog:not(.settings)', { hasText: 'Restore to a previous version' });
}

test('Settings shows the last copy and the iCloud Drive setting', unpackaged, async (t) => {
  const { r } = await withCopy(t);
  const open = await advanced(r);
  await open.getByText('The last one was made', { exact: false }).waitFor();
  assert.equal(await open.getByText('None is in iCloud Drive yet.').isVisible(), false);
  const box = open.getByRole('checkbox', { name: 'Also keep them in iCloud Drive' });
  assert.equal(await box.isChecked(), false);
  await box.check();
  await open.getByText('None is in iCloud Drive yet.').waitFor();
  await until(
    'put a copy in iCloud Drive',
    async () => !!(await r.page.evaluate(() => window.petsits!.copiesState())).cloudLast,
  );
  const again = await advanced(r);
  await again.getByText('The last one put in iCloud Drive is from', { exact: false }).waitFor();
  assert.equal(await again.getByRole('checkbox', { name: 'Also keep them in iCloud Drive' }).isChecked(), true);
});

test('restoring from Settings', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const was = await storyOf(r);
  await changeStory(r, CHANGED);
  const d = await restoring(r);
  const restore = d.getByRole('button', { name: 'Restore', exact: true });
  assert.equal(await restore.isDisabled(), true, 'nothing is chosen yet');
  await d.getByText('Daily', { exact: true }).waitFor();
  await d.getByRole('radio').first().check();
  await d.getByText('Everything goes back to how it was on', { exact: false }).waitFor();
  const gone = new Promise<void>((ok) => r.app.once('close', () => ok()));
  await restore.click();
  await gone;

  const back = await launch(t, p, { env: ENV });
  assert.equal(await storyOf(back), was);
  const notice = back.page.locator('dialog', { hasText: 'Your sits are back to how they were on' });
  await notice.waitFor();
  await notice.getByRole('button', { name: 'OK', exact: true }).click();
  await notice.waitFor({ state: 'detached' });
  const again = await restoring(back);
  await again.getByText('What you had just before a restore').waitFor();
  await again.getByText('Before a restore', { exact: true }).waitFor();
});

test('a refused restore says why and changes nothing', unpackaged, async (t) => {
  const { p, r } = await withCopy(t);
  const [c] = await listCopies(r.copies);
  await editCopy(c, (db) => db.exec('PRAGMA user_version = 99'));
  let closed = false;
  r.app.once('close', () => {
    closed = true;
  });
  const d = await restoring(r);
  await d.getByRole('radio').first().check();
  await d.getByRole('button', { name: 'Restore', exact: true }).click();
  await d.getByText(NEWER).waitFor();
  await d.locator('.actions').getByRole('button', { name: 'Close', exact: true }).waitFor();
  assert.equal(closed, false, 'the app is still open');
  assert.equal('restore' in settingsOf(p), false);
});

test('the restore dialog says it is looking until the copies are listed', unpackaged, async (t) => {
  const { r } = await withCopy(t);
  // The list answers only when told to.
  await r.app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { answer: () => void };
    ipcMain.removeHandler('copies-list');
    ipcMain.handle(
      'copies-list',
      () =>
        new Promise((ok) => {
          g.answer = () => ok({ copies: [], unread: 0 });
        }),
    );
  });
  const d = await restoring(r);
  await d.getByText('Looking for safety copies...').waitFor();
  await d.getByRole('button', { name: 'Cancel', exact: true }).click();
  await d.waitFor({ state: 'detached' });
  await r.app.evaluate(() => (globalThis as unknown as { answer: () => void }).answer());

  // Opened again, it says so until the answer comes, and then lists them.
  const again = await restoring(r);
  await again.getByText('Looking for safety copies...').waitFor();
  await r.app.evaluate(() => (globalThis as unknown as { answer: () => void }).answer());
  await again.getByText('There are no safety copies yet.', { exact: false }).waitFor();
  assert.equal(await again.getByText('Looking for safety copies...').count(), 0);
});

test('Settings says when the copies have stopped being made', unpackaged, async (t) => {
  const DAY = 24 * HOUR;
  // A store that began 3 days ago, as its records say, and has no copy.
  const p = await prepare(t, { store: true });
  const db = new DatabaseSync(path.join(p.store, 'pets.db'));
  try {
    db.prepare('UPDATE _migrations SET applied_at = ?').run(new Date(Date.now() - 3 * DAY).toISOString());
  } finally {
    db.close();
  }
  // No copy is looked for while the test runs.
  const env = { PETSITS_COPY_SOON_MS: String(10 * 60_000) };
  const r = await launch(t, p, { env });
  await (await advanced(r)).getByText('The app hasn’t been able to make a safety copy yet.').waitFor();
  await r.quit();

  // Its newest daily copy is 3 days old, and couldn't find one of its files.
  const ro = new DatabaseSync(path.join(p.store, 'pets.db'), { readOnly: true });
  let own: string;
  try {
    ({ own } = ro.prepare('SELECT own FROM photos WHERE own IS NOT NULL LIMIT 1').get() as { own: string });
  } finally {
    ro.close();
  }
  fs.rmSync(path.join(p.store, own));
  const made = new Date(Date.now() - 3 * DAY);
  await makeCopy(p.store, p.copies, { app: '0.10.0', why: 'daily', pin: (fn) => fn(), now: made });
  const later = await launch(t, p, { env });
  const state = await later.page.evaluate(() => window.petsits!.copiesState());
  assert.deepEqual([state.stale, state.missing], [true, 1]);
  const open = await advanced(later);
  await open
    .getByText(`The app hasn’t been able to make a safety copy since ${longDayOf(made.toISOString())}.`)
    .waitFor();
  await open.getByText('The last copy couldn’t find 1 file.').waitFor();
});
