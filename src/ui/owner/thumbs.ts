// Redraws photos and video frames at a smaller size. A redrawn picture carries no location tag.
import workerText from 'jpeg-worker';
import type { Entry, MediaItem } from '../../shared/types.ts';
import { app } from '../core/state.ts';
import { api, own } from './owner.ts';
import { isAway } from './photos-library.ts';

export const THUMB = { edge: 560, quality: 0.82 };

async function videoFrame(url: string) {
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.src = url;
  await new Promise((ok, no) => {
    v.onloadeddata = ok;
    v.onerror = () => no(new Error('This video could not be read.'));
  });
  await new Promise((ok) => {
    v.onseeked = ok;
    v.currentTime = Math.min(1, (v.duration || 0) / 2);
  });
  return v;
}
let worker: Worker | null = null;
let last = 0;
const waiting = new Map<number, { ok(b: Uint8Array<ArrayBuffer>): void; no(e: Error): void }>();
function start() {
  const url = URL.createObjectURL(new Blob([workerText], { type: 'text/javascript' }));
  const w = new Worker(url);
  w.onmessage = ({ data }: MessageEvent<{ id: number; jpeg?: ArrayBuffer; problem?: string }>) => {
    const job = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.jpeg) job?.ok(new Uint8Array(data.jpeg));
    else job?.no(new Error(data.problem));
  };
  w.onerror = () => {
    worker = null; // the next photo starts a new one
    w.terminate();
    for (const job of waiting.values()) job.no(new Error('This photo could not be made smaller.'));
    waiting.clear();
  };
  return w;
}
/** Takes the picture: it can't be used again afterwards. */
const encode = (src: ImageBitmap, edge: number, quality: number) =>
  new Promise<Uint8Array<ArrayBuffer>>((ok, no) => {
    worker ??= start();
    waiting.set(++last, { ok, no });
    worker.postMessage({ id: last, src, edge, quality }, [src]);
  });
export const shrinkBlob = async (blob: Blob, edge: number, quality: number) =>
  encode(await createImageBitmap(blob), edge, quality);
export async function shrink(e: Entry, m: MediaItem, { edge, quality } = THUMB) {
  const url = app.mediaUrl(e, m);
  if (m.kind === 'video') {
    const v = await videoFrame(url);
    try {
      return await encode(await createImageBitmap(v), edge, quality);
    } finally {
      v.removeAttribute('src');
      v.load();
    }
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error('This photo could not be read.');
  return shrinkBlob(await r.blob(), edge, quality);
}

const queue: { img: HTMLImageElement; run: () => Promise<void> }[] = [];
let busy = 0;
async function work() {
  if (busy >= 2) return;
  const job = queue.pop(); // newest first: what is on screen now
  if (!job) return;
  busy++;
  try {
    if (job.img.isConnected) await job.run();
  } catch {
    job.img.closest('.ph')?.classList.add('unreadable');
    job.img.remove();
  }
  busy--;
  work();
}
export function makeThumb(img: HTMLImageElement, e: Entry, m: MediaItem) {
  // Photos was asked already. Making one here would fetch the whole photo.
  if (isAway(m)) {
    img.closest('.ph')?.classList.add('unreadable');
    img.remove();
    return;
  }
  queue.push({
    img,
    run: async () => {
      await saveThumb(e, m);
      if (img.getAttribute('src')) img.src = app.thumbUrl(e, m);
    },
  });
  work();
}
export async function saveThumb(e: Entry, m: MediaItem) {
  const bytes = await shrink(e, m);
  await api.saveThumb(own(e).folder!, m.from, m.name, bytes);
}
