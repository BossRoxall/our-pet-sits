// Pictures for the window that have to come from the Photos library, and why one couldn't.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Fetched, LinkBook } from './data/backend.ts';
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

/** The size of a small picture that is kept. */
const SMALL_EDGE = 560;
/** How many small pictures fillSmalls fetches at once. */
const AT_ONCE = 3;

export class FromPhotos {
  readonly photos: Photos | null;
  private readonly cache: string;
  private readonly fetched: () => void;
  private readonly toJpeg: (from: string, to: string) => Promise<void>;
  /** What this Mac calls the ones that were looked up. */
  private local = new Map<string, string>();
  /** Fetches on their way, by what and the cloud id they are for, never by name: a photo may be relinked meanwhile. */
  private coming = new Map<string, Promise<Fetched>>();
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

  /** This Mac's id for a photo's cloud id. `fresh` is that Photos was asked for it just now. */
  private async idOf(book: LinkBook, folder: string, cloud: string) {
    if (!this.local.has(cloud)) await this.stored(book, folder);
    let fresh = false;
    if (!this.local.has(cloud)) {
      // The whole entry at once: Apple says that asking is slow, however few it is for.
      const links = await book.links(folder);
      const others = [...links.values()].flatMap((l) => (l.cloud && !this.local.has(l.cloud) ? [l.cloud] : []));
      await this.ask(book, [...new Set([cloud, ...others])]);
      fresh = true;
    }
    const id = this.local.get(cloud);
    if (!id) throw new PhotosError('gone');
    return { id, cloud, fresh };
  }
  /** The ids the book remembers for an entry, for any cloud id this doesn't know yet. */
  private async stored(book: LinkBook, folder: string) {
    if (book.localIds) for (const [c, id] of await book.localIds(folder)) if (!this.local.has(c)) this.local.set(c, id);
  }
  /** Asks Photos what this Mac calls some, and has the book remember them. */
  private async ask(book: LinkBook, clouds: string[]) {
    const { ids } = await this.photos!.here(clouds);
    for (const [c, id] of Object.entries(ids)) this.local.set(c, id);
    if (book.rememberLocal && Object.keys(ids).length) await book.rememberLocal(Object.entries(ids));
  }
  /**
   * Does `use` with a photo's id. An id the book remembered may have stopped working, as after a restore: then it is
   * forgotten, Photos is asked once more, and `use` is tried once again before giving up.
   */
  private async withId<T>(
    book: LinkBook,
    folder: string,
    cloud: string,
    use: (found: { id: string; cloud: string }) => Promise<T>,
  ): Promise<T> {
    const found = await this.idOf(book, folder, cloud);
    try {
      return await use(found);
    } catch (e) {
      if (!(e instanceof PhotosError && e.why === 'gone') || found.fresh || !book.forgetLocal) throw e;
      this.local.delete(found.cloud);
      await book.forgetLocal(found.cloud);
      await this.ask(book, [found.cloud]);
      const id = this.local.get(found.cloud);
      if (!id) throw e;
      return use({ id, cloud: found.cloud });
    }
  }

  /** The full photo as it looks in Photos, with any edits, from this app's cache or from there. */
  async original(book: LinkBook, folder: string, name: string): Promise<string> {
    return (await this.originalOf(book, folder, name)).file;
  }
  /**
   * The same, with the cloud id it was fetched for: by the time it is here, the photo may have been put to another
   * one in Photos, so whatever keeps it checks that first.
   */
  originalOf(book: LinkBook, folder: string, name: string): Promise<Fetched> {
    const ext = path.extname(name).toLowerCase();
    return this.get(
      book,
      folder,
      name,
      (cloud) => `full${ext} ${cloud}`,
      (cloud) =>
        this.withId(book, folder, cloud, async (found) => {
          const out = this.place(found.cloud, 'edited', ext);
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
          return { file: out, cloud: found.cloud };
        }),
    );
  }
  /**
   * A small picture: the one kept in the folder or the store, or else one from Photos. One from Photos is given to
   * the book to keep as well, without waiting for it, for the cloud id it was fetched for.
   */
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
    const got = await this.get(
      book,
      folder,
      name,
      (cloud) => `small-${edge} ${cloud}`,
      (cloud) => this.smallOf(book, folder, cloud, edge),
    );
    if (book.keepSmall) book.keepSmall(folder, name, got.cloud, got.file).catch(() => {});
    return got.file;
  }
  private smallOf(book: LinkBook, folder: string, cloud: string, edge: number, signal?: AbortSignal) {
    return this.withId(book, folder, cloud, async ({ id, cloud }) => {
      const file = this.place(cloud, `small-${edge}`, '.jpg');
      if (!(await L.exists(file))) await this.fetch(file, (to) => this.photos!.small(id, edge, to, true, signal));
      return { file, cloud };
    });
  }

  /**
   * Fetches and keeps a small picture of every photo the book is missing one for, a few at a time, so that new
   * links have one before they are ever shown. One that can't be had now is tried again next time.
   */
  async fillSmalls(book: LinkBook, signal?: AbortSignal, edge = SMALL_EDGE) {
    if (!this.photos || !book.missingSmalls || !book.keepSmall) return;
    const keep = book.keepSmall.bind(book);
    const missing = await book.missingSmalls();
    if (!missing.length) return;
    // What this Mac calls them, asked all at once rather than one entry at a time. One that isn't on this Mac yet
    // waits for the next run.
    for (const folder of new Set(missing.map((m) => m.folder))) await this.stored(book, folder);
    const unknown = [...new Set(missing.map((m) => m.cloud))].filter((c) => !this.local.has(c));
    if (unknown.length) await this.ask(book, unknown);
    const todo = missing.filter((m) => this.local.has(m.cloud));
    let next = 0;
    const worker = async () => {
      while (next < todo.length && !signal?.aborted) {
        const { folder, name, cloud } = todo[next++];
        try {
          const got = await this.smallOf(book, folder, cloud, edge, signal);
          await keep(folder, name, got.cloud, got.file);
        } catch {}
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, todo.length) }, worker));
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
  /**
   * Fetches for a photo's cloud id as it is now, joining a fetch already on its way for that same cloud id. One for
   * the id it had before is never joined: it would bring the other photo.
   */
  private async get(
    book: LinkBook,
    folder: string,
    name: string,
    keyOf: (cloud: string) => string,
    how: (cloud: string) => Promise<Fetched>,
  ): Promise<Fetched> {
    const key = `${folder}/${name}`;
    try {
      if (!this.photos) throw new PhotosError('failed');
      const cloud = (await book.links(folder)).get(name)?.cloud;
      if (!cloud) {
        this.troubles.set(key, 'unmatched');
        throw new Error('unmatched');
      }
      const coming = keyOf(cloud);
      let one = this.coming.get(coming);
      if (!one) {
        one = how(cloud).finally(() => this.coming.delete(coming));
        this.coming.set(coming, one);
      }
      const got = await one;
      this.troubles.delete(key);
      return got;
    } catch (e) {
      if (e instanceof PhotosError) this.troubles.set(key, e.why);
      throw e;
    }
  }
}
