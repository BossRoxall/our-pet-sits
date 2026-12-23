// Publishing: what to send, sending it, and the change over at the end. Until that last step
// friends see the site as it was, and whatever has arrived by then needn't be sent again.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { type Manifest, MOST_BYTES, type SiteStatus } from '../shared/site.ts';
import type { ShareData } from '../shared/types.ts';
import { type Site, SiteError, sha256 } from './site.ts';
import { stripVideo } from './strip-video.ts';

/** Goes up when photos or videos are made differently, so that the ones on the site are made again. */
const RECIPE = 'v1';

// ---------- names ----------
type Sums = Record<string, string>;
/** Reading hundreds of photos takes a while, so what was found is kept with the file's size and date. */
export class Names {
  private file: string;
  private sums: Sums | null = null;
  private changed = false;
  constructor(file: string) {
    this.file = file;
  }
  private load(): Sums {
    if (!this.sums) {
      try {
        this.sums = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Sums;
      } catch {
        this.sums = {};
      }
    }
    return this.sums;
  }
  /** The name a photo or video has on the site. The same picture always gets the same one. */
  async of(file: string): Promise<string> {
    const sums = this.load();
    const s = await fsp.stat(file);
    const key = crypto.createHash('sha1').update(`${file}|${s.size}|${s.mtimeMs}`).digest('hex');
    if (!sums[key]) {
      const hash = crypto.createHash('sha256');
      for await (const part of fs.createReadStream(file, { highWaterMark: 1 << 20 })) hash.update(part);
      sums[key] = hash.digest('hex');
      this.changed = true;
    }
    return sha256(`${RECIPE} ${sums[key]}`).slice(0, 40);
  }
  async save() {
    if (!this.changed) return;
    this.changed = false;
    await fsp.mkdir(path.dirname(this.file), { recursive: true });
    await fsp.writeFile(this.file, JSON.stringify(this.sums));
  }
}

// ---------- the pages ----------
/** The viewer's own files, and the folder on the site that they go in. */
export async function viewerFiles(dir: string) {
  const files = new Map<string, Buffer>();
  for (const f of (await fsp.readdir(dir, { recursive: true, withFileTypes: true })).filter((d) => d.isFile())) {
    const p = path.join(f.parentPath, f.name);
    files.set(path.relative(dir, p).split(path.sep).join('/'), await fsp.readFile(p));
  }
  const page = files.get('index.html')!.toString();
  files.delete('index.html');
  const all = [...files].sort(([a], [b]) => (a < b ? -1 : 1));
  const hash = sha256(all.map(([name, data]) => `${name} ${sha256(data)}`).join('\n')).slice(0, 16);
  return { page, folder: `app/${hash}`, files };
}
/** Everything but the photos: the exact bytes that friends get. */
export async function pages(viewer: string, data: ShareData) {
  const { page, folder, files } = await viewerFiles(viewer);
  const js = `window.PETSITS_SHARE=${JSON.stringify(data).replace(/</g, '\\u003c')};`;
  const dataPath = `data/${sha256(js).slice(0, 40)}.js`;
  const html = page.replaceAll('{app}', folder).replace('{data}', dataPath);
  const front = `pages/${sha256(html).slice(0, 40)}.html`;
  const out = new Map<string, string | Buffer>([...files].map(([name, b]) => [`${folder}/${name}`, b]));
  out.set(dataPath, js);
  out.set(front, html);
  return { front, files: out };
}
export const readData = (js: string): ShareData => JSON.parse(js.slice(js.indexOf('=') + 1).replace(/;\s*$/, ''));

// ---------- videos ----------
const CONVERT = '/usr/bin/avconvert'; // part of macOS
/** A video that any browser plays, at most 720 lines high, with nothing in it about where it was taken. */
export async function smallVideo(from: string, dir: string, stop: AbortSignal): Promise<string> {
  await fsp.mkdir(dir, { recursive: true });
  const out = path.join(dir, `${crypto.randomUUID()}.mp4`);
  if (fs.existsSync(CONVERT)) {
    await new Promise<void>((ok) => {
      const p = spawn(CONVERT, ['--preset', 'Preset1280x720', '--source', from, '--output', out], {
        stdio: 'ignore',
        signal: stop,
      });
      p.on('error', () => ok());
      p.on('close', () => ok());
    });
    if (stop.aborted) {
      await fsp.rm(out, { force: true });
      throw new SiteError('stopped');
    }
  }
  const made = await fsp.stat(out).catch(() => null);
  // One that is small already, or that couldn't be converted, goes as it is.
  const useOld = !made?.size || (/\.mp4$/i.test(from) && made.size > (await fsp.stat(from)).size);
  await fsp.writeFile(out, stripVideo(await fsp.readFile(useOld ? from : out)));
  return out;
}

// ---------- one round of publishing ----------
export class Publishing {
  private site: Site;
  private stored: Map<string, number>;
  private was: SiteStatus;
  private work: string;
  readonly spare: number;
  constructor(site: Site, was: SiteStatus, stored: Map<string, number>, work: string) {
    this.site = site;
    this.was = was;
    this.stored = stored;
    this.work = work;
    this.spare = MOST_BYTES - this.total();
  }
  private total = () => [...this.stored.values()].reduce((a, b) => a + b, 0);
  has = (path: string) => this.stored.has(path);
  private room(bytes: number) {
    if (this.total() + bytes > MOST_BYTES) throw new SiteError('full');
  }
  async photo(name: string, bytes: Uint8Array) {
    const p = `photos/${name}.jpg`;
    if (this.has(p)) return;
    this.room(bytes.length);
    this.stored.set(p, await this.site.put(p, bytes));
  }
  async video(name: string, from: string, sent: (bytes: number, of: number) => void) {
    const p = `photos/${name}.mp4`;
    if (this.has(p)) return;
    const small = await smallVideo(from, this.work, this.site.stop.signal);
    try {
      this.room((await fsp.stat(small)).size);
      this.stored.set(p, await this.site.putFile(p, small, sent));
    } finally {
      await fsp.rm(small, { force: true });
    }
  }
  async finish(viewer: string, data: ShareData): Promise<{ status: SiteStatus; manifest: Manifest }> {
    const { front, files } = await pages(viewer, data);
    // Looked at again: something else may have been clearing up since this began.
    this.stored = await this.site.files();
    for (const [p, body] of files) if (!this.has(p)) this.stored.set(p, await this.site.put(p, body));
    const photos = data.entries.flatMap((e) => e.media).flatMap((m) => [`photos/${m.file}`, `photos/${m.thumb}`]);
    const used = [...new Set([...files.keys(), ...photos])];
    const missing = used.find((p) => !this.has(p));
    if (missing) throw new SiteError('missing', missing);
    const manifest: Manifest = {
      id: crypto.randomBytes(8).toString('hex'),
      made: new Date().toISOString(),
      entries: data.entries.length,
      photos: data.entries.reduce((n, e) => n + e.media.length, 0),
      bytes: used.reduce((n, p) => n + this.stored.get(p)!, 0),
      page: front,
      files: used,
    };
    const status = await this.site.publish(manifest, this.was.current?.id ?? null);
    return { status, manifest };
  }
  /** What neither this version nor the one before it needs. */
  async tidy(now: SiteStatus, manifest: Manifest) {
    const keep = new Set(manifest.files);
    if (now.previous) for (const f of (await this.site.version(now.previous.id)).files) keep.add(f);
    await this.site.remove([...this.stored.keys()].filter((p) => !keep.has(p)));
  }
}
/** Takes everything off the site. It is out of sight at once; the rest is clearing up. */
export async function takeOffline(site: Site, done: (n: number, of: number) => void): Promise<SiteStatus> {
  const status = await site.offline();
  const all = [...(await site.files()).keys()];
  await site.remove(all, (n) => done(n, all.length));
  return status;
}
