// "Make a copy to share": a plain folder that opens in any web browser.
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { ShareData } from '../shared/types.ts';
import { exists } from './library.ts';
import { stripVideo } from './strip-video.ts';

let dir: string | null = null;

export async function start(to: string) {
  if (await exists(to)) throw new Error('There is already something with that name. Please choose a new name.');
  await fsp.mkdir(path.join(to, 'files', 'photos'), { recursive: true });
  dir = to;
}
const photo = (name: string) => {
  if (!dir || !/^[\w-]+\.(jpg|mp4)$/.test(name)) throw new Error('Not sharing');
  return path.join(dir, 'files', 'photos', name);
};
export const addPhoto = (name: string, bytes: Uint8Array) => fsp.writeFile(photo(name), bytes);
export const addVideo = async (name: string, from: string) =>
  fsp.writeFile(photo(name), stripVideo(await fsp.readFile(from)));

/** `viewer` is dist/shared: the pages for looking, with nothing in them that edits. */
export async function finish(viewer: string, data: ShareData): Promise<string> {
  if (!dir) throw new Error('Not sharing');
  const page = path.join(dir, 'Open me.html');
  for (const name of await fsp.readdir(viewer)) {
    if (name === 'index.html') continue;
    await fsp.cp(path.join(viewer, name), path.join(dir, 'files', name), { recursive: true });
  }
  await fsp.writeFile(
    path.join(dir, 'files', 'data.js'),
    `window.PETSITS_SHARE=${JSON.stringify(data).replace(/</g, '\\u003c')};`,
  );
  await fsp.copyFile(path.join(viewer, 'index.html'), page);
  dir = null;
  return page;
}
export async function cancel() {
  // Only ever removes the new folder this run just made.
  if (dir) await fsp.rm(dir, { recursive: true, force: true });
  dir = null;
}
