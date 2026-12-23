// Browsers can't show iPhone HEIC photos. They are converted to JPEG in the app's
// own cache the first time they are needed; the photo in the folder is never changed.
// macOS does it, quickly and with the right colours. libheif is there for when it can't.
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { nativeImage } from 'electron';

let worker: Worker | null = null;
let quiet: NodeJS.Timeout;
let n = 0;
const waiting = new Map<number, { ok: (r: Decoded) => void; no: (e: Error) => void }>();
interface Decoded {
  width: number;
  height: number;
  bgra: Uint8Array;
}

function stop() {
  worker?.terminate();
  worker = null;
}
function start() {
  const w = new Worker(path.join(import.meta.dirname, 'heic-worker.cjs'));
  w.on('message', ({ id, error, ...r }: { id: number; error?: string } & Decoded) => {
    const job = waiting.get(id);
    waiting.delete(id);
    if (error) job?.no(new Error(error));
    else job?.ok(r);
    clearTimeout(quiet);
    // The converter holds on to a lot of memory, so close it when it has nothing to do.
    if (!waiting.size) quiet = setTimeout(stop, 5000);
  });
  w.on('error', (e) => {
    for (const job of waiting.values()) job.no(e as Error);
    waiting.clear();
    worker = null;
  });
  return w;
}

const SIPS = '/usr/bin/sips'; // part of macOS
const run = (args: string[]) =>
  new Promise<void>((ok, no) => {
    execFile(SIPS, args, { timeout: 60_000 }, (e) => (e ? no(e) : ok()));
  });
/** Makes a JPEG of a HEIC at `to`, which is somewhere of the app's own. */
export async function heicToJpeg(from: string, to: string): Promise<void> {
  try {
    if (process.platform !== 'darwin') throw new Error('not a Mac');
    await run(['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', from, '--out', to]);
    if (!(await fsp.stat(to)).size) throw new Error('nothing was made');
  } catch {
    await fsp.writeFile(to, await decode(await fsp.readFile(from)));
  }
}
async function decode(data: Uint8Array): Promise<Buffer> {
  clearTimeout(quiet);
  worker ||= start();
  const id = ++n;
  const { width, height, bgra } = await new Promise<Decoded>((ok, no) => {
    waiting.set(id, { ok, no });
    worker!.postMessage({ id, data });
  });
  return nativeImage
    .createFromBitmap(Buffer.from(bgra.buffer, bgra.byteOffset, bgra.byteLength), { width, height })
    .toJPEG(90);
}
