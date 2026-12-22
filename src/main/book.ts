// Prints the book: a few pages at a time in a window nobody sees, joined straight onto the disk.
import { constants } from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, powerSaveBlocker } from 'electron';
import { joiner } from './pdf.ts';

interface Job {
  to: string;
  tmp: string;
  file: fsp.FileHandle;
  pdf: ReturnType<typeof joiner>;
  win: BrowserWindow;
  photos: Map<string, Uint8Array>;
  awake: number;
}
let job: Job | null = null;
const now = () => {
  if (!job) throw new Error('No book is being made.');
  return job;
};
/** A photo for the pages being printed. */
export const photo = (id: string) => job?.photos.get(id);
export const addPhoto = (id: string, bytes: Uint8Array) => {
  now().photos.set(id, bytes);
};

async function press() {
  const win = new BrowserWindow({ show: false, webPreferences: { spellcheck: false, backgroundThrottling: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  await win.loadURL('petsits://app/book.html');
  return win;
}
export async function start(to: string, bleed: number) {
  await cancel();
  // In the app's own folder, so if the power goes there is nothing half made beside someone's files.
  const tmp = path.join(app.getPath('userData'), 'Unfinished book.pdf');
  const file = await fsp.open(tmp, 'w');
  // Making a long book shouldn't slow to a crawl because someone looks at another window.
  const awake = powerSaveBlocker.start('prevent-app-suspension');
  job = {
    to,
    tmp,
    file,
    win: await press(),
    awake,
    photos: new Map(),
    pdf: joiner((b) => file.writeFile(b), { bleed }),
  };
}
/** `size` is the whole sheet, in inches. */
export async function addPages(html: string[], size: { w: number; h: number }) {
  const { win, pdf, photos } = now();
  const run = (js: string) => win.webContents.executeJavaScript(js);
  const size_ = `${size.w}in ${size.h}in`;
  await run(`(async () => {
    document.body.innerHTML = ${JSON.stringify(`<style>@page{size:${size_};margin:0}</style>${html.join('')}`)};
    document.body.getBoundingClientRect();
    await document.fonts.ready;
    await Promise.all([...document.images].map((i) => i.complete || new Promise((ok) => { i.onload = i.onerror = ok; })));
    if ([...document.images].some((i) => !i.naturalWidth)) throw new Error('A photo could not be printed.');
  })()`);
  const made = await win.webContents.printToPDF({
    printBackground: true,
    preferCSSPageSize: true,
    pageSize: { width: size.w, height: size.h },
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
  });
  const pages = await pdf.add(made);
  photos.clear();
  // Chromium holds on to every photo it has printed until its window goes.
  const next = await press();
  if (job?.pdf === pdf) {
    job.win = next;
    win.destroy();
  } else next.destroy();
  if (pages !== html.length) throw new Error('A page of the book came out the wrong size.');
}
export async function finish(title: string, chapters: { title: string; page: number }[]) {
  const { to, tmp, file, pdf } = now();
  await pdf.finish(title, chapters);
  await file.sync();
  await file.close();
  // By way of a file beside it, so what was there stays whole until the new one is.
  const beside = path.join(path.dirname(to), `.${path.basename(to)}.${process.pid}-${Date.now()}.tmp`);
  try {
    await fsp.copyFile(tmp, beside, constants.COPYFILE_FICLONE);
    await fsp.rename(beside, to);
  } finally {
    await fsp.rm(beside, { force: true });
  }
  await cancel();
  return to;
}
/** Only ever removes the unfinished file that this run made. */
export async function cancel() {
  const j = job;
  if (!j) return;
  job = null;
  powerSaveBlocker.stop(j.awake);
  if (!j.win.isDestroyed()) j.win.destroy();
  await j.file.close().catch(() => {});
  await fsp.rm(j.tmp, { force: true });
}
