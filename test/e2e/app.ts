// Runs the built app on an invented family in a temporary folder.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from 'node:sqlite';
import type { TestContext } from 'node:test';
import type { AxeResults, RunOptions } from 'axe-core';
import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { LINKS } from '../../src/main/links.ts';
import type { LoadResult, OwnedEntry } from '../../src/shared/types.ts';
import type { StandIn } from '../site/stand-in.ts';
import { checkAtEnd, stopAtEnd, tempDir } from '../tmp.ts';
import { F1, makeFamily } from '../unit/family.ts';

const project = path.join(import.meta.dirname, '..', '..');
export const FIXTURES = path.join(project, 'test', 'fixtures');
const require = createRequire(import.meta.url);
/** On a Mac, a copy of Electron that never has a Dock icon. Made once for each version and kind of chip, as a clone, so it costs no space. */
function dockless() {
  const electron = require('electron') as unknown as string;
  if (process.platform !== 'darwin') return electron;
  const bundle = path.resolve(electron, '..', '..', '..');
  const { version } = require('electron/package.json') as { version: string };
  const dir = path.join(os.tmpdir(), `pets-electron-${version}-${process.arch}`);
  const copy = path.join(dir, 'Electron.app', path.relative(bundle, electron));
  if (!fs.existsSync(copy)) {
    fs.rmSync(dir, { recursive: true, force: true }); // what is left of one that was partly deleted
    const making = `${dir}.${process.pid}`;
    fs.mkdirSync(making);
    try {
      execFileSync('cp', ['-cR', bundle, making]);
      const plist = path.join(making, 'Electron.app/Contents/Info.plist');
      execFileSync('plutil', ['-replace', 'LSUIElement', '-bool', 'YES', plist]);
      try {
        fs.renameSync(making, dir);
      } catch {
        // another test made it first
      }
    } finally {
      fs.rmSync(making, { recursive: true, force: true }); // all that is left of a copy that did not finish
    }
  }
  return copy;
}
/** Set PETSITS_APP to a packaged app's program file to test that instead. */
const packaged = process.env.PETSITS_APP;
/** The options of a test that needs the test-only env, which a packaged app ignores: it is skipped against one. */
export const unpackaged = { skip: packaged ? 'a packaged app ignores the test-only env' : false };
/** PETSITS_PHOTOS_GUARD=1 guards an unpackaged run as a packaged one is, to find the tests that need `fakePhotos`. */
const guarded = !!packaged || !!process.env.PETSITS_PHOTOS_GUARD;
/**
 * The options of a test that asks Photos about its photos. A packaged app always has the real helper, so against one
 * it would ask the computer's own Photos library: it is skipped.
 */
export const fakePhotos = { skip: guarded ? 'a packaged app asks the real Photos library' : false };
/**
 * Why a launch on `p` would have a packaged app ask the computer's own Photos library, or null: the test names the
 * stand-in, or its folder or store has a photo linked from Photos, which every launch checks.
 */
function realPhotos(p: Prepared, env: Record<string, string>): string | null {
  if (env.PETSITS_PHOTOS) return 'it needs the stand-in for Photos';
  const root = env.PETSITS_DIR ?? p.family.root;
  const records = fs.existsSync(root)
    ? fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => path.basename(f) === LINKS)
    : [];
  if (records.some((f) => /"cloud":/.test(fs.readFileSync(path.join(root, f), 'utf8'))))
    return 'its folder has photos linked from Photos';
  const file = path.join(p.store, 'pets.db');
  if (!fs.existsSync(file)) return null;
  // A store that can't be read can't have its links checked by the app either.
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    if (db.prepare('SELECT 1 FROM photos WHERE cloud IS NOT NULL LIMIT 1').get())
      return 'its store has photos linked from Photos';
  } catch {
    return null;
  } finally {
    db?.close();
  }
  return null;
}
const program = packaged || dockless();

export const F_USA = '2030-06-10 to 2030-06-20 - USA - Dusty Creek, Nevada';
const PHOTOS = {
  '2030-02-02 10.00.00 ONE.jpg': 'picture-1.jpg',
  '2030-02-02 10.00.00 ONE copy.jpg': 'picture-1.jpg',
  '2030-02-02 10.00.05 ONE again.jpg': 'picture-1-smaller.jpg',
  '2030-02-03 09.15.00 TWO.jpg': 'picture-2.jpg',
  '2030-02-04 17.30.00 PHONE.heic': 'picture-5.heic',
  '2030-02-05 12.00.00 CLIP.mp4': 'clip.mp4',
};

export function makePictures(t: Pick<TestContext, 'after'>) {
  const f = makeFamily(t);
  const all = path.join(f.dir, 'All images');
  fs.rmSync(path.join(all, '2030-02-02 10.58.21 A.JPG'));
  for (const [name, from] of Object.entries(PHOTOS)) fs.copyFileSync(path.join(FIXTURES, from), path.join(all, name));
  const usa = path.join(f.timeline, F_USA);
  fs.mkdirSync(path.join(usa, 'All images'), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, 'picture-3.jpg'), path.join(usa, 'All images', '2030-06-11 08.00.00 DESERT.jpg'));
  fs.writeFileSync(path.join(usa, 'Our story.txt'), 'Biscuit the tortoise walked very slowly.\r\n');
  fs.appendFileSync(
    path.join(f.root, 'timeline.csv'),
    `4,Sit,2030-06-10,2030-06-20,"Dusty Creek, Nevada",USA,Tortoise (Biscuit),,2,Yes,,"${F_USA}"\r\n`,
  );
  fs.writeFileSync(
    path.join(f.root, 'places.json'),
    JSON.stringify({
      'Little Marrow': [52.31, -0.62],
      'North Coast, Denbury': [51.37, 1.1],
      'Dusty Creek, Nevada': [39.51, -117.08],
    }),
  );
  return { ...f, usa, all };
}

/** What a test runs the app on, made once and launched on as many times as it likes. */
export interface Prepared {
  family: ReturnType<typeof makePictures>;
  userData: string;
  /** `<userData>/store`, whether or not there is a store in it yet. */
  store: string;
  /** Where the app's "deleted" files go, kept across launches. */
  trash: string;
  /** The app's safety copies, in a folder of the test's own. */
  copies: string;
  /** Stands in for iCloud Drive. A test that wants none sets it to a path that isn't there. */
  icloud: string;
  /** Each launch on a light folder answers the move page with Not now, so the app opens the folder as before. */
  notNow?: boolean;
}
/**
 * The invented family, the app's own folder and, with `store`, a ready store imported from the family's folder.
 * `family` shapes the folder first, so the store has it too.
 */
export async function prepare(
  t: TestContext,
  o: { store?: boolean; family?: (f: ReturnType<typeof makePictures>) => void | Promise<void> } = {},
): Promise<Prepared> {
  const family = makePictures(t);
  // Never the real folder: only ever one this test has just made.
  assert.ok(family.root.startsWith(os.tmpdir()), 'tests must run in a temporary folder');
  await o.family?.(family);
  const userData = tempDir(t, 'pets-app-');
  const p = {
    family,
    userData,
    store: path.join(userData, 'store'),
    trash: path.join(family.root, 'Trash'),
    copies: tempDir(t, 'pets-copies-'),
    icloud: tempDir(t, 'pets-icloud-'),
  };
  if (o.store) await makeStore(p);
  // The computer's own Trash is left alone: "deleted" files land in a folder here.
  fs.mkdirSync(p.trash, { recursive: true });
  return p;
}
/** As `prepare`, for a test of folder mode: a launch on a light folder says Not now to the move. */
export async function prepareFolder(t: TestContext, o: Parameters<typeof prepare>[1] = {}): Promise<Prepared> {
  return { ...(await prepare(t, o)), notNow: true };
}
/**
 * As `prepare`, with the family's folder made a light folder, so a launch is offered the move. Its "Trash" is outside
 * the folder, so nothing the app throws away changes the folder. `full` shapes the folder before it is made light,
 * and `family` after.
 */
export async function prepareLight(
  t: TestContext,
  o: Parameters<typeof prepare>[1] & { full?: (f: ReturnType<typeof makePictures>) => void } = {},
): Promise<Prepared> {
  const { light } = await import('../unit/backends.ts');
  const p = await prepare(t, {
    ...o,
    family: async (f) => {
      o.full?.(f);
      await light(f);
      await o.family?.(f);
    },
  });
  fs.rmdirSync(p.trash);
  return { ...p, trash: tempDir(t, 'pets-trash-') };
}
/** As `start`, in folder mode: on a light folder, the move page is answered with Not now. */
export async function startFolder(
  t: TestContext,
  env: Record<string, string> = {},
  flags: string[] = [],
): Promise<Running> {
  return launch(t, await prepareFolder(t), { env, flags });
}
/**
 * Imports the family's folder into `p.store` and marks it ready, so the next launch opens the store. Every photo in it
 * is kept in this app only, so nothing is waiting to be looked for in Photos: a test that wants some makes them.
 */
export async function makeStore(p: Prepared) {
  const { importFolder } = await import('../../src/main/store/import.ts');
  await importFolder(p.family.root, p.store, { ready: true });
  const db = new DatabaseSync(path.join(p.store, 'pets.db'));
  try {
    db.exec('UPDATE photos SET app_only = 1');
  } finally {
    db.close();
  }
}

export interface Running extends Prepared {
  app: ElectronApplication;
  page: Page;
  problems: string[];
  button: (name: string | RegExp) => ReturnType<Page['getByRole']>;
  /** Settles when the move has stopped at `hold`. */
  held: Promise<void>;
  /** Settles with the first line the app has printed that matches `pattern`, including one printed before this call. */
  said: (pattern: RegExp) => Promise<string>;
  /** Everything put on the clipboard so far. */
  copied: () => Promise<string[]>;
  /** Closes the app, as the end of the test would, so another launch can have the same `Prepared`. */
  quit: () => Promise<void>;
}
export async function start(t: TestContext, env: Record<string, string> = {}, flags: string[] = []): Promise<Running> {
  return launch(t, await prepare(t, { store: true }), { env, flags });
}
/**
 * What the app is launched with: the test's own folders, and `env`. A packaged app is never launched where it would
 * ask the real Photos library: such a test fails here, before the app starts, until it has `fakePhotos`.
 */
function envFor(p: Prepared, env: Record<string, string> = {}): Record<string, string> {
  const why = guarded ? realPhotos(p, env) : null;
  if (why) throw new Error(`This test can’t run against a packaged app: ${why}. Give it the fakePhotos option.`);
  return {
    ...(process.env as Record<string, string>),
    PETSITS_DIR: p.family.root,
    PETSITS_HIDDEN: '1',
    ...env,
    // Last, so neither a store, copies, an iCloud Drive or a Trash exported where the tests run, nor a test's own
    // env, can point the app at real ones.
    PETSITS_STORE: p.store,
    PETSITS_COPIES: p.copies,
    PETSITS_ICLOUD: p.icloud,
    PETSITS_TRASH: p.trash,
  };
}
/**
 * Runs the app on `p`, without Playwright, until it quits by itself before it has a window, and gives what it
 * printed. For a launch that a test stops part way.
 */
export function runToEnd(p: Prepared, env: Record<string, string> = {}): string {
  // A packaged app would stop only by the test-only env, and has no Trash of the test's but the computer's own.
  if (packaged) throw new Error('runToEnd needs the test-only env, which a packaged app ignores.');
  return execFileSync(program, [project, `--user-data-dir=${p.userData}`], {
    env: envFor(p, env),
    encoding: 'utf8',
    timeout: 60_000,
  });
}
/** Launches the app on `p` and waits for `expect`, the globe unless a test expects another page. */
export async function launch(
  t: TestContext,
  p: Prepared,
  o: {
    env?: Record<string, string>;
    flags?: string[];
    expect?: string;
    /**
     * The move waits once at this step (once `at` of them are done), for `ms`, or until the app is killed, and `held`
     * says when it has. A fresh store's creation waits at `before-rename` too.
     */
    hold?: { step: 'looking' | 'copying' | 'checking' | 'before-rename' | 'after-rename'; at?: number; ms?: number };
  } = {},
): Promise<Running> {
  const problems: string[] = [];
  // When the test ends, the app closes first, then every temporary folder of the test goes (see tmp.ts), then the
  // page's errors are checked. A step that fails does not stop the others.
  const app = await _electron.launch({
    executablePath: program,
    args: [...(packaged ? [] : [project]), `--user-data-dir=${p.userData}`, ...(o.flags ?? [])],
    env: envFor(p, {
      ...(o.hold && { PETSITS_MOVE_HOLD: `${o.hold.step}${o.hold.at ? `:${o.hold.at}` : ''}` }),
      ...(o.hold?.ms && { PETSITS_MOVE_HOLD_MS: String(o.hold.ms) }),
      ...o.env,
    }),
  });
  // Everything the app prints from the moment it starts, for `held` and `said`.
  let out = '';
  const listening = new Set<() => void>();
  app.process().stdout?.on('data', (d) => {
    out += String(d);
    for (const l of [...listening]) l();
  });
  const held = new Promise<void>((ok) => {
    listening.add(() => {
      if (/^held$/m.test(out)) ok();
    });
  });
  const said = (pattern: RegExp) =>
    new Promise<string>((ok) => {
      const look = () => {
        // Whole lines only: the last piece may be the start of one still coming.
        const line = out
          .split('\n')
          .slice(0, -1)
          .find((l) => pattern.test(l));
        if (line === undefined) return;
        listening.delete(look);
        ok(line);
      };
      listening.add(look);
      look();
    });
  let closed = false;
  app.on('close', () => {
    closed = true;
  });
  const quit = async () => {
    if (closed) return;
    await app
      .windows()[0]
      ?.evaluate(() => {
        window.petsits?.setUnsaved(false);
        window.petsits?.setMarked(0);
      })
      .catch(() => {});
    await app.close();
  };
  stopAtEnd(t, quit);
  checkAtEnd(t, () => assert.deepEqual(problems, [], 'nothing went wrong inside the page'));
  const page = await app.firstWindow();
  // The size the window opens at. On a smaller screen macOS makes it smaller, and then
  // the name in the bar has no room and photos further down the page wait to be scrolled to.
  await page.setViewportSize({ width: 1360, height: 848 });
  page.setDefaultTimeout(Number(process.env.PETSITS_WAIT || 8) * 1000);
  page.on('pageerror', (e) => problems.push(String(e.stack || e)));
  // Every file is kept: one with a name that is there already gets " (2)", " (3)" and so on. PETSITS_TRASH does this
  // from the start, before any window; this is a second guard.
  await app.evaluate(({ shell }, dir) => {
    shell.trashItem = async (file) => {
      const { existsSync, renameSync } = process.getBuiltinModule('node:fs');
      const { extname, join } = process.getBuiltinModule('node:path');
      const name = file.split(/[\\/]/).pop()!;
      const ext = extname(name);
      let to = join(dir, name);
      for (let n = 2; existsSync(to); n++) to = join(dir, `${name.slice(0, name.length - ext.length)} (${n})${ext}`);
      renameSync(file, to);
    };
  }, p.trash);
  // And so is its clipboard: what is copied is kept here. Set `refuse` to have it fail.
  await app.evaluate(({ clipboard }) => {
    const g = globalThis as unknown as { copied: string[]; refuse: boolean };
    Object.assign(g, { copied: [], refuse: false });
    clipboard.writeText = async (text) => {
      if (g.refuse) throw new Error('The clipboard is busy');
      g.copied.push(text);
    };
  });
  const root = o.env?.PETSITS_DIR ?? p.family.root;
  if (p.notNow && fs.existsSync(path.join(root, 'Light folder.json'))) {
    // The move is offered first. Not now, then the page looks again as it does when the window is focused.
    await page.getByRole('button', { name: 'Not now' }).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('focus'));
  }
  await page.waitForSelector(o.expect ?? 'main.globe-page');
  return {
    ...p,
    app,
    page,
    problems,
    button: (name) => page.getByRole('button', { name }),
    held,
    said,
    copied: () => app.evaluate(() => (globalThis as unknown as { copied: string[] }).copied),
    quit,
  };
}
/**
 * Closes the window as its red button would, and says what it asked. Playwright can't press a native
 * message box, so this one presses the first button (Keep editing, Keep them marked) by itself, and the
 * window stays open either way.
 */
export const closing = async (r: Running) => {
  // A round trip after what the page last told the app, so that it has arrived.
  await r.page.evaluate(() => window.petsits!.versionSince());
  return r.app.evaluate(({ BrowserWindow, dialog }) => {
    const asked: { message: string; detail?: string; buttons?: string[] }[] = [];
    const was = dialog.showMessageBoxSync;
    dialog.showMessageBoxSync = ((_w: unknown, o: Electron.MessageBoxSyncOptions) => {
      asked.push({ message: o.message, detail: o.detail, buttons: o.buttons });
      return o.cancelId ?? 0;
    }) as typeof dialog.showMessageBoxSync;
    const w = BrowserWindow.getAllWindows()[0];
    const stay = (e: Electron.Event) => e.preventDefault();
    w.on('close', stay);
    try {
      w.close();
    } finally {
      w.off('close', stay);
      dialog.showMessageBoxSync = was;
    }
    return asked;
  });
};
/** Types in one of the app's lists and takes the first match. */
export async function pick(page: Page, name: string, text: string) {
  await page.getByRole('combobox', { name }).fill(text);
  await page.keyboard.press('Enter');
}
export async function openStory(r: Running, place = 'Little Marrow') {
  await r.page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
  await r.page.locator('button.row', { hasText: place }).click();
  await r.page.waitForSelector('main.story-page');
}
export { F1 };
/** What the app has saved, as it reads it, from the store or the folder, whichever it opened. */
export async function saved(r: Running) {
  const l = (await r.page.evaluate(() => window.petsits!.load())) as LoadResult;
  assert.ok(l.ok, 'it loads');
  return l;
}
/** Rows from the test's store, read while the app has it open, as plain objects. */
export function fromStore<T = Record<string, SQLOutputValue>>(p: Prepared, sql: string, ...args: SQLInputValue[]): T[] {
  const db = new DatabaseSync(path.join(p.store, 'pets.db'), { readOnly: true });
  try {
    return db
      .prepare(sql)
      .all(...args)
      .map((row) => ({ ...row })) as T[];
  } finally {
    db.close();
  }
}
/** One entry as saved: the first one, unless `place` names another. */
export async function savedEntry(r: Running, place = 'Little Marrow'): Promise<OwnedEntry> {
  const e = (await saved(r)).entries.find((e) => e.place === place);
  assert.ok(e, `${place} is saved`);
  return e;
}

/** The keychain of whoever runs the tests is left alone: this one only turns the letters round. */
export const fakeKeychain = ({ app }: Running) =>
  app.evaluate(({ safeStorage }) => {
    const turn = (b: Uint8Array) => Buffer.from(b.map((x) => x ^ 90));
    Object.assign(safeStorage, {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (s: string) => turn(Buffer.from(s)),
      decryptStringAsync: async (b: Buffer) => ({ result: turn(b).toString(), shouldReEncrypt: false }),
    });
  });
/**
 * The app, with the stand-in site running and the Publish window's parts to hand. Two launches share one site and
 * one userData when the second is given the first's `site` and `prepared`. A site passed in is stopped by whoever made it.
 * `expect` is the page it waits for, as for `launch`.
 */
export async function connected(t: TestContext, o: { prepared?: Prepared; site?: StandIn; expect?: string } = {}) {
  // Only the files that need the stand-in site load it, and wrangler with it.
  const { KEY, standIn } = await import('../site/stand-in.ts');
  let site = o.site;
  if (!site) {
    const made = await standIn();
    t.after(made.stop);
    site = made;
  }
  const r = await launch(t, o.prepared ?? (await prepare(t, { store: true })), { expect: o.expect });
  await fakeKeychain(r);
  const { page } = r;
  const bar = page.locator('.bar .publish');
  const dialog = page.locator('dialog.publish-dialog');
  const inside = (name: string | RegExp) => dialog.getByRole('button', { name });
  const title = (name: string) =>
    dialog.getByRole('heading', { name, exact: true, level: 2 }).waitFor({ timeout: 40_000 });
  const at = site.at;
  const connect = async (key = KEY) => {
    await dialog.getByLabel('Address of the site').fill(at);
    await dialog.getByLabel('Publish key').fill(key);
    await inside(/^(Rec|C)onnect$/).click();
  };
  return { site, r, page, bar, dialog, inside, title, connect };
}
/**
 * Stands between the app and the site, to make things go wrong there. A mode of '' lets everything through.
 * hold     the third file sent and those after it wait until publishing is stopped
 * wait     every request waits until `release`, which answers that the key is wrong, or lets it through
 * newer    the site says it is newer than the app
 */
export async function siteFaults(r: Running) {
  await r.app.evaluate(({ net }) => {
    const real = net.fetch;
    const g = globalThis as unknown as {
      mode: string;
      sent: number;
      asked: number;
      waiting: ((answer: string) => void)[];
    };
    Object.assign(g, { mode: '', sent: 0, asked: 0, waiting: [] });
    net.fetch = (async (to: string, o: RequestInit) => {
      if (String(to).includes('/status')) g.asked++;
      if (g.mode === 'wait') {
        const answer = await new Promise<string>((ok) => g.waiting.push(ok));
        if (answer === 'key') return new Response('{"error":"key"}', { status: 401 });
        return real(to, o);
      }
      if (g.mode === 'offline') throw new Error('net::ERR_INTERNET_DISCONNECTED');
      if (g.mode === 'key') return new Response('{"error":"key"}', { status: 401 });
      if (g.mode === 'newer' && String(to).includes('/status')) return new Response('{"api":99}');
      if (o.method === 'PUT' && String(to).includes('/file') && g.mode === 'hold' && ++g.sent > 2)
        await new Promise<void>((_ok, no) => o.signal!.addEventListener('abort', () => no(new Error('aborted'))));
      return real(to, o);
    }) as typeof net.fetch;
  });
  return {
    mode: (m: '' | 'offline' | 'key' | 'hold' | 'wait' | 'newer') =>
      r.app.evaluate((_e, to) => {
        (globalThis as unknown as { mode: string }).mode = to;
      }, m),
    release: (answer: 'key' | 'ok') =>
      r.app.evaluate((_e, a) => {
        for (const ok of (globalThis as unknown as { waiting: ((a: string) => void)[] }).waiting.splice(0)) ok(a);
      }, answer),
    /** How many times the app has asked the site how it is. */
    asked: () => r.app.evaluate(() => (globalThis as unknown as { asked: number }).asked),
  };
}
/** To the window that makes a folder for friends without the internet. */
export async function offlineCopy({ page, button }: Running) {
  await button('Publish').click();
  await button('Save an offline copy instead').click();
  await page.getByRole('heading', { name: 'Save an offline copy' }).waitFor();
}

const source = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
declare const axe: { run(where: Document, options: RunOptions): Promise<AxeResults> };
/** What axe-core finds wrong with a page as it is now. */
export async function faults(page: Page) {
  await page.evaluate(source);
  const found = await page.evaluate(() =>
    axe
      .run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] })
      .then((x) =>
        x.violations.flatMap((v) =>
          v.nodes.map((n) => `${v.id}: ${n.target}. ${n.failureSummary?.replace(/\s+/g, ' ')}`),
        ),
      ),
  );
  // A photo half scrolled out of sight is small only until it is scrolled back.
  return found.filter((f) => !/^target-size.*partially obscured/.test(f));
}
