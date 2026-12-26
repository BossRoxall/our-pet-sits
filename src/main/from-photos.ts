// Pictures for the window that have to come from the Photos library, and why one couldn't.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LinkBook } from './data/backend.ts';
import * as L from './library.ts';
import { Photos, PhotosError, type Trouble } from './photos.ts';

async function isHeic(file: string) {
  const h = await fsp.open(file);
  try {
    const { buffer } = await h.read(Buffer.alloc(12), 0, 12, 0);
    return /^ftyp(hei|hev|mif|msf)/.test(buffer.toString('latin1', 4, 12));
  } finally {
    await h.close();
  }
}

export class FromPhotos {
  readonly photos: Photos | null;
  private readonly cache: string;
  private readonly fetched: () => void;
  private readonly toJpeg: (from: string, to: string) => Promise<void>;
  /** What this Mac calls the ones that were looked up. */
  private local = new Map<string, string>();
  private coming = new Map<string, Promise<string>>();
  private troubles = new Map<string, Trouble | 'unmatched'>();
  constructor(
    command: string[] | null,
    cache: string,
    fetched = () => {},
    toJpeg: (from: string, to: string) => Promise<void> = (from, to) => fsp.copyFile(from, to),
  ) {
    this.photos = command && new Photos(command);
    this.cache = cache;
    this.fetched = fetched;
    this.toJpeg = toJpeg;
  }

  /** Another folder is open now. What went wrong in the last one says nothing about it. */
  forget() {
    this.troubles.clear();
    this.local.clear();
  }

  why(folder: string, name: string) {
    return this.troubles.get(`${folder}/${name}`) || null;
  }

  private async idOf(book: LinkBook, folder: string, name: string) {
    const links = await book.links(folder);
    const cloud = links.get(name)?.cloud;
    if (!cloud) return null;
    if (!this.local.has(cloud) && book.localIds)
      for (const [c, id] of await book.localIds(folder)) if (!this.local.has(c)) this.local.set(c, id);
    if (!this.local.has(cloud)) {
      // The whole entry at once: Apple says that asking is slow, however few it is for.
      const all = [...links.values()].flatMap((l) => (l.cloud && !this.local.has(l.cloud) ? [l.cloud] : []));
      const { ids } = await this.photos!.here(all);
      for (const [c, id] of Object.entries(ids)) this.local.set(c, id);
      if (book.rememberLocal && Object.keys(ids).length) await book.rememberLocal(Object.entries(ids));
    }
    const id = this.local.get(cloud);
    if (!id) throw new PhotosError('gone');
    return { id, cloud };
  }

  /** The full photo as it looks in Photos, with any edits, from this app's cache or from there. */
  async original(book: LinkBook, folder: string, name: string): Promise<string> {
    return this.get(folder, name, 'full', async () => {
      const found = await this.idOf(book, folder, name);
      if (!found) return null;
      const out = this.place(found.cloud, 'edited', path.extname(name));
      if (!(await L.exists(out)))
        await this.fetch(out, async (to) => {
          await this.photos!.original(found.id, to, true);
          // A file that came as a JPG may be a HEIC in Photos, which the window can't show under that name.
          if (/\.jpe?g$/i.test(name) && (await isHeic(to))) {
            const heic = `${to}.heic`;
            await fsp.rename(to, heic);
            try {
              await this.toJpeg(heic, to);
            } finally {
              await fsp.rm(heic, { force: true });
            }
          }
        });
      return out;
    });
  }
  /** A small picture: the one in the folder, or else one from Photos. */
  async small(
    book: LinkBook,
    folder: string,
    name: string,
    edge: number,
    ready = async (_file: string) => {},
  ): Promise<string> {
    const kept = await book.smallFile(folder, name);
    if (kept) {
      await ready(kept);
      return kept;
    }
    return this.get(folder, name, 'small', async () => {
      const found = await this.idOf(book, folder, name);
      if (!found) return null;
      const out = this.place(found.cloud, `small-${edge}`, '.jpg');
      if (!(await L.exists(out))) await this.fetch(out, (to) => this.photos!.small(found.id, edge, to, true));
      return out;
    });
  }

  /** A small picture of anything in the library, for choosing between likely ones. */
  async smallById(id: string, edge: number) {
    if (!this.photos) throw new PhotosError('failed');
    const out = this.place(id, `here-${edge}`, '.jpg');
    if (!(await L.exists(out))) await this.fetch(out, (to) => this.photos!.small(id, edge, to, true));
    return out;
  }

  private place(cloud: string, what: string, ext: string) {
    const key = crypto.createHash('sha1').update(`${cloud}|${what}`).digest('hex');
    return path.join(this.cache, key + ext.toLowerCase());
  }
  private async fetch(out: string, into: (to: string) => Promise<void>) {
    await fsp.mkdir(this.cache, { recursive: true });
    const making = `${out}.${crypto.randomUUID()}.tmp`;
    try {
      await into(making);
      await fsp.rename(making, out);
    } finally {
      await fsp.rm(making, { force: true });
    }
    this.fetched();
  }
  private get(folder: string, name: string, what: string, how: () => Promise<string | null>) {
    const key = `${folder}/${name}`;
    let one = this.coming.get(`${what} ${key}`);
    if (!one) {
      one = (async () => {
        try {
          if (!this.photos) throw new PhotosError('failed');
          const file = await how();
          if (!file) {
            this.troubles.set(key, 'unmatched');
            throw new Error('unmatched');
          }
          this.troubles.delete(key);
          return file;
        } catch (e) {
          if (e instanceof PhotosError) this.troubles.set(key, e.why);
          throw e;
        }
      })().finally(() => this.coming.delete(`${what} ${key}`));
      this.coming.set(`${what} ${key}`, one);
    }
    return one;
  }
}
