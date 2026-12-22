// Redraws photos and video frames at a smaller size. A redrawn picture carries no location tag.
import type { Entry, MediaItem } from '../../shared/types.ts';
import { app } from '../core/state.ts';
import { api, own } from './owner.ts';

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
async function encode(src: ImageBitmap | HTMLVideoElement, w: number, h: number, edge: number, quality: number) {
  const k = Math.min(1, edge / Math.max(w, h));
  const cv = new OffscreenCanvas(Math.round(w * k), Math.round(h * k));
  const ctx = cv.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, cv.width, cv.height);
  const jpeg = await cv.convertToBlob({ type: 'image/jpeg', quality });
  // Otherwise its memory stays until some later tidy-up, which hundreds of photos don't wait for.
  cv.width = 0;
  cv.height = 0;
  return new Uint8Array(await jpeg.arrayBuffer());
}
export async function shrinkBlob(blob: Blob, edge: number, quality: number) {
  const src = await createImageBitmap(blob);
  try {
    return await encode(src, src.width, src.height, edge, quality);
  } finally {
    src.close();
  }
}
export async function shrink(e: Entry, m: MediaItem, { edge, quality } = THUMB) {
  const url = app.mediaUrl(e, m);
  if (m.kind === 'video') {
    const v = await videoFrame(url);
    try {
      return await encode(v, v.videoWidth, v.videoHeight, edge, quality);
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
