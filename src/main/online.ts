// The web site, as the window may use it: the connection kept safely, a preview, publishing, taking it back.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, net, powerSaveBlocker, safeStorage } from 'electron';
import {
  CSP,
  type Online,
  type PublishChoices,
  type Result,
  type SiteInfo,
  type SiteStatus,
  type Source,
  WARN_BYTES,
} from '../shared/site.ts';
import type { ShareData } from '../shared/types.ts';
import { Names, Publishing, pages, readData, takeOffline } from './publish.ts';
import { writeSafely } from './safely.ts';
import { cleanAddress, Site, SiteError } from './site.ts';

interface Saved {
  at?: string;
  /** Locked with a key that the Mac's own keychain keeps. Neither is ever written down as it is. */
  key?: string;
  phrase?: string;
  /** Which password that is, so that an old one is never handed out. */
  phraseId?: string;
  choices?: PublishChoices;
}
interface Seen {
  id: string;
  made: string;
  data: ShareData;
}
const inApp = (name: string) => path.join(app.getPath('userData'), name);
function readJson<T>(name: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(inApp(name), 'utf8')) as T;
  } catch {
    return null;
  }
}
async function writeJson(name: string, what: unknown) {
  await fsp.mkdir(app.getPath('userData'), { recursive: true });
  await writeSafely(inApp(name), JSON.stringify(what));
}
const saved = () => readJson<Saved>('site.json') || {};
const save = (part: Saved) => writeJson('site.json', { ...saved(), ...part });

async function lock(text: string) {
  try {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('no keychain');
    return (await safeStorage.encryptStringAsync(text)).toString('base64');
  } catch {
    throw new SiteError('keychain');
  }
}
async function unlock(text: string) {
  try {
    return (await safeStorage.decryptStringAsync(Buffer.from(text, 'base64'))).result;
  } catch {
    throw new SiteError('keychain');
  }
}
const fetcher: typeof fetch = (to, init) => net.fetch(to as string, init as RequestInit);
async function site(): Promise<Site> {
  const { at, key } = saved();
  if (!at || !key) throw new SiteError('none');
  return new Site(at, await unlock(key), fetcher, app.getVersion());
}
/** What friends see now. Kept here too, so that the changes since can be counted without the internet. */
async function seen(s: Site, status: SiteStatus): Promise<ShareData | null> {
  const now = status.current;
  if (!now) return null;
  const have = readJson<Seen>('published.json');
  if (have?.id === now.id) return have.data;
  // Published from another Mac, or brought back with Undo.
  const { files } = await s.version(now.id);
  const data = readData((await s.read(files.find((f) => f.startsWith('data/'))!)).toString());
  await writeJson('published.json', { id: now.id, made: now.made, data } satisfies Seen);
  return data;
}

export interface Tools {
  /** dist/site */
  viewer: string;
  /** The file itself, wherever the window says it is. */
  find: (s: Source) => Promise<string | null>;
  serve: (file: string, request: Request) => Promise<Response>;
  viewable: (file: string) => Promise<string>;
  thumb: (file: string) => Promise<string>;
  tell: (sent: number, of: number) => void;
}
/** Tests: windows are never shown, and never slowed for being out of sight. */
const HIDDEN = !!process.env.PETSITS_HIDDEN;
let preview: { window: BrowserWindow; files: Map<string, string | Buffer>; photos: Map<string, Source> } | null = null;
const TYPES: Record<string, string> = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  json: 'application/json',
  woff2: 'font/woff2',
  txt: 'text/plain',
};

/** The pages of the preview: the very ones that would be sent, with the photos straight from the folder. */
export async function previewFile(url: URL, request: Request, tools: Tools): Promise<Response> {
  const p = url.pathname.slice(1);
  const page = [...(preview?.files.keys() || [])].find((f) => f.startsWith('pages/'));
  const name = p || page;
  const body = name && preview?.files.get(name);
  if (body)
    return new Response(body as BodyInit, {
      headers: { 'content-type': `${TYPES[name.split('.').at(-1)!]}; charset=utf-8`, 'content-security-policy': CSP },
    });
  const m = /^photos\/([0-9a-f]{40})(-small)?\.(jpg|mp4)$/.exec(p);
  const from = m && preview?.photos.get(m[1]);
  if (!from) return new Response(null, { status: 404 });
  const file = await tools.find(from);
  if (!file) return new Response(null, { status: 404 });
  return tools.serve(m[2] ? await tools.thumb(file) : await tools.viewable(file), request);
}

export function startOnline(tools: Tools) {
  const names = new Names(inApp('sums.json'));
  let round: { site: Site; going: Publishing } | null = null;
  const handle = <A extends unknown[], T>(name: string, fn: (...args: A) => Promise<T>) =>
    ipcMain.handle(name, async (_e, ...args): Promise<Result<T>> => {
      try {
        return { ok: true, value: await fn(...(args as A)) };
      } catch (e) {
        if (e instanceof SiteError) return { ok: false, problem: e.code };
        throw e;
      }
    });
  const online = async (s: Site, status: SiteStatus): Promise<Online> => {
    const { phrase, phraseId } = saved();
    return {
      at: s.at,
      status,
      data: await seen(s, status),
      phrase: phrase && phraseId && phraseId === status.passwordId ? await unlock(phrase) : '',
    };
  };

  ipcMain.handle('site-info', (): SiteInfo => {
    const { at, choices } = saved();
    const last = at ? readJson<Seen>('published.json') : null;
    return { at: at || '', choices: choices || null, last: last && { made: last.made, data: last.data } };
  });
  ipcMain.handle('site-choices', (_e, choices: PublishChoices) => save({ choices }));
  handle('site-connect', async (at: string, key: string) => {
    const to = cleanAddress(at);
    if (!to) throw new SiteError('address');
    // Only what works is kept.
    const s = new Site(to, key.trim(), fetcher, app.getVersion());
    const status = await s.status();
    const locked = await lock(key.trim());
    if (saved().at !== to) {
      await fsp.rm(inApp('published.json'), { force: true });
      await writeJson('site.json', { choices: saved().choices, at: to, key: locked } satisfies Saved);
    } else await save({ key: locked });
    return online(s, status);
  });
  handle('site-status', async () => {
    const s = await site();
    return online(s, await s.status());
  });
  handle('site-password', async (phrase: string) => {
    const s = await site();
    const locked = await lock(phrase);
    const status = await s.password(phrase);
    await save({ phrase: locked, phraseId: status.passwordId });
    return online(s, status);
  });
  /** The name on the site for each photo and video, or null for one that can't be read. */
  ipcMain.handle('site-names', async (_e, list: Source[]) => {
    const out: (string | null)[] = [];
    for (const s of list)
      out.push(
        await tools
          .find(s)
          .then((file) => (file ? names.of(file) : null))
          .catch(() => null),
      );
    await names.save();
    return out;
  });
  ipcMain.handle('site-preview', async (_e, data: ShareData, photos: [string, Source][], phone: boolean) => {
    const { files } = await pages(tools.viewer, data);
    preview?.window.close();
    const window = new BrowserWindow({
      width: phone ? 390 : 1180,
      height: 800,
      minWidth: 340,
      title: 'Preview: what your friends will see',
      show: !process.env.PETSITS_BACKGROUND && !HIDDEN,
      webPreferences: { sandbox: true, backgroundThrottling: !HIDDEN },
    });
    if (process.env.PETSITS_BACKGROUND && !HIDDEN) window.showInactive();
    preview = { window, files, photos: new Map(photos) };
    window.setMenuBarVisibility(false);
    window.on('page-title-updated', (e) => e.preventDefault());
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (e) => e.preventDefault());
    window.on('closed', () => {
      if (preview?.window === window) preview = null;
    });
    await window.loadURL('petsits://preview/');
  });

  /** While something is being sent, the Mac stays awake, and the app keeps its speed behind other windows. */
  let awake: number | null = null;
  const keepGoing = (on: boolean) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.setBackgroundThrottling(!on && !HIDDEN);
    if (awake !== null) powerSaveBlocker.stop(awake);
    awake = on ? powerSaveBlocker.start('prevent-app-suspension') : null;
  };

  /** Clearing up goes on when its window is closed, and mustn't take away what is being sent. */
  let clearing: Promise<unknown> = Promise.resolve();
  let stops = 0;
  handle('publish-start', async (wanted: string[]) => {
    if (round) throw new SiteError('busy');
    const before = stops;
    await clearing.catch(() => {});
    const s = await site();
    const status = await s.status();
    const stored = await s.files();
    const going = new Publishing(s, status, stored, inApp('sending'));
    if (stops !== before) throw new SiteError('stopped');
    round = { site: s, going };
    keepGoing(true);
    return {
      need: wanted.filter((p) => !going.has(p)),
      stored: [...stored.values()].reduce((a, b) => a + b, 0),
      nearlyFull: WARN_BYTES,
    };
  });
  const now = () => {
    if (!round) throw new SiteError('stopped');
    return round;
  };
  handle('publish-photo', async (name: string, bytes: Uint8Array) => {
    if (!/^[0-9a-f]{40}(-small)?$/.test(name)) throw new Error('Not a photo');
    await now().going.photo(name, bytes);
  });
  handle('publish-video', async (name: string, from: Source) => {
    if (!/^[0-9a-f]{40}$/.test(name)) throw new Error('Not a video');
    const file = await tools.find(from);
    if (!file) throw new Error('This video isn’t on this Mac, so it can’t be sent.');
    await now().going.video(name, file, tools.tell);
  });
  handle('publish-finish', async (data: ShareData) => {
    const { site: s, going } = now();
    const { status, manifest } = await going.finish(tools.viewer, data);
    round = null;
    keepGoing(false);
    await writeJson('published.json', { id: manifest.id, made: manifest.made, data } satisfies Seen);
    // It is published. If the clearing up doesn't work now, the next time does it.
    clearing = going.tidy(status, manifest).catch(() => {});
    await clearing;
    return online(s, status);
  });
  ipcMain.handle('publish-stop', () => {
    stops++;
    round?.site.stop.abort();
    round = null;
    keepGoing(false);
  });
  handle('site-undo', async () => {
    const s = await site();
    return online(s, await s.undo());
  });
  handle('site-offline', async () => {
    const s = await site();
    const work = takeOffline(s, tools.tell);
    clearing = work;
    const status = await work;
    await fsp.rm(inApp('published.json'), { force: true });
    return online(s, status);
  });
  /** Closing the window stops what is being sent, and the preview goes with it. */
  return () => {
    round?.site.stop.abort();
    round = null;
    if (awake !== null) powerSaveBlocker.stop(awake);
    awake = null;
    preview?.window.close();
  };
}
