// Browsers can't show iPhone HEIC photos. They are converted to JPEG in the app's
// own cache the first time they are needed; the photo in the folder is never changed.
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

export async function heicToJpeg(data: Uint8Array): Promise<Buffer> {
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
