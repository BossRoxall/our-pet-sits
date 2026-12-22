// Talks to the web site. It knows the publish key, and nothing about any account.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  type Manifest,
  ORDERS,
  PART,
  SITE_API,
  type SiteProblem,
  type SiteStatus,
  type Stored,
  squeezed,
} from '../shared/site.ts';

export class SiteError extends Error {
  code: SiteProblem;
  constructor(code: SiteProblem, detail = '') {
    super(detail || code);
    this.code = code;
  }
}
export const sha256 = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex');

/** The site's address as someone might type it, or '' if the key can't safely be sent there. */
export function cleanAddress(text: string): string {
  try {
    const t = text.trim();
    const u = new URL(/^\w+:\/\//.test(t) ? t : `https://${t}`);
    const here = ['localhost', '127.0.0.1'].includes(u.hostname);
    if (u.username || (u.protocol !== 'https:' && !(here && u.protocol === 'http:'))) return '';
    return here || u.hostname.includes('.') ? u.origin : '';
  } catch {
    return '';
  }
}

const CODES: Record<string, SiteProblem> = {
  key: 'key',
  busy: 'busy',
  full: 'full',
  weak: 'weak',
  password: 'password',
  missing: 'missing',
  nothing: 'nothing',
  damaged: 'damaged',
};
type Body = Uint8Array | string;
interface Options {
  body?: Body;
  headers?: Record<string, string>;
  /** Asking twice could do it twice. */
  once?: boolean;
}
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export class Site {
  readonly at: string;
  private key: string;
  private fetch: typeof fetch;
  private agent: string;
  /** Stops whatever is under way. */
  stop = new AbortController();
  /** How long to leave it before trying again. */
  patience = 1500;
  constructor(at: string, key: string, fetcher: typeof fetch, version: string) {
    this.at = at;
    this.key = key;
    this.fetch = fetcher;
    this.agent = `OurPetSits/${version} (desktop app)`;
  }

  private async try(order: string, o: Options): Promise<Response> {
    const [method, to] = order.split(' ');
    // Half a minute, and longer for a large file on a slow line.
    const ms = 30_000 + Math.ceil((o.body?.length || 0) / 25);
    let r: Response;
    try {
      r = await this.fetch(`${this.at}${ORDERS}${to}`, {
        method,
        headers: { authorization: `Bearer ${this.key}`, 'user-agent': this.agent, ...o.headers },
        body: o.body as BodyInit | undefined,
        // The key goes to this address and to no other.
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        signal: AbortSignal.any([this.stop.signal, AbortSignal.timeout(ms)]),
      });
    } catch (e) {
      if (this.stop.signal.aborted) throw new SiteError('stopped');
      if (/redirect/i.test(`${e} ${(e as Error).cause}`)) throw new SiteError('address');
      throw new SiteError((e as Error).name === 'TimeoutError' ? 'slow' : 'offline', (e as Error).message);
    }
    if (r.ok) return r;
    const text = await r.text().catch(() => '');
    let said = '';
    try {
      said = JSON.parse(text).error;
    } catch {
      // Not the site itself speaking, but something in front of it.
    }
    if (CODES[said]) throw new SiteError(CODES[said]);
    if (r.status === 429 || /error code: 1027|Error 1027/i.test(text)) throw new SiteError('limit');
    if (r.status === 404 && said !== 'order') throw new SiteError('address');
    if (said === 'order') throw new SiteError('old');
    if (r.status >= 500) throw new SiteError('server', `${r.status}`);
    throw new SiteError(said ? 'server' : 'address', `${r.status} ${said}`);
  }
  private async order(order: string, o: Options = {}): Promise<Response> {
    for (let n = 1; ; n++) {
      try {
        return await this.try(order, o);
      } catch (e) {
        const { code } = e as SiteError;
        if (o.once || n === 4 || !['offline', 'slow', 'server', 'damaged'].includes(code)) throw e;
        await wait(this.patience * n * n);
        if (this.stop.signal.aborted) throw new SiteError('stopped');
      }
    }
  }
  private async json<T>(order: string, o?: Options): Promise<T> {
    const r = await this.order(order, o);
    try {
      return (await r.json()) as T;
    } catch {
      if (this.stop.signal.aborted) throw new SiteError('stopped');
      throw new SiteError('address', 'not the site');
    }
  }

  async status(): Promise<SiteStatus> {
    const s = await this.json<SiteStatus>('GET /status', { once: true });
    if (typeof s?.api !== 'number') throw new SiteError('address');
    if (s.api < SITE_API) throw new SiteError('old');
    if (s.api > SITE_API) throw new SiteError('newer');
    return s;
  }
  async files(): Promise<Map<string, number>> {
    const all = new Map<string, number>();
    let cursor: string | null = '';
    while (cursor !== null) {
      const page: { files: Stored[]; cursor: string | null } = await this.json(
        `GET /files?cursor=${encodeURIComponent(cursor)}`,
      );
      for (const f of page.files) all.set(f.path, f.size);
      cursor = page.cursor;
    }
    return all;
  }
  version = (id: string) => this.json<Manifest>(`GET /version?id=${id}`);
  async read(path: string): Promise<Buffer> {
    const r = await this.order(`GET /file?path=${encodeURIComponent(path)}`);
    const b = Buffer.from(await r.arrayBuffer());
    return squeezed(path) ? gunzipSync(b) : b;
  }
  /** Sends one file, and says how large it is there. */
  async put(path: string, data: Uint8Array | string): Promise<number> {
    const body = squeezed(path) ? gzipSync(data, { level: 9 }) : (data as Uint8Array);
    await this.order(`PUT /file?path=${encodeURIComponent(path)}`, {
      body,
      headers: { 'x-sha256': sha256(body), 'content-type': 'application/octet-stream' },
    });
    return body.length;
  }
  /** The same for a file that may be too large for one request. */
  async putFile(path: string, file: string, sent: (bytes: number, of: number) => void): Promise<number> {
    const h = await fsp.open(file);
    try {
      const { size } = await h.stat();
      if (size <= PART) {
        const n = await this.put(path, await h.readFile());
        sent(n, n);
        return n;
      }
      const q = `path=${encodeURIComponent(path)}`;
      const { upload } = await this.json<{ upload: string }>(`POST /parts?${q}`);
      const to = `${q}&upload=${encodeURIComponent(upload)}`;
      try {
        const parts: unknown[] = [];
        for (let from = 0; from < size; from += PART) {
          const body = Buffer.alloc(Math.min(PART, size - from));
          await h.read(body, 0, body.length, from);
          parts.push(
            await this.json(`PUT /parts?${to}&part=${parts.length + 1}`, {
              body,
              headers: { 'content-type': 'application/octet-stream' },
            }),
          );
          sent(from + body.length, size);
        }
        await this.json(`POST /parts/done?${to}`, { body: JSON.stringify({ parts, size }), once: true });
      } catch (e) {
        // Half a file isn't kept. If this doesn't get through either, the store clears it up after a week.
        this.fetch(`${this.at}${ORDERS}/parts?${to}`, {
          method: 'DELETE',
          headers: { authorization: `Bearer ${this.key}`, 'user-agent': this.agent },
          redirect: 'error',
          credentials: 'omit',
        }).catch(() => {});
        throw e;
      }
      return size;
    } finally {
      await h.close();
    }
  }
  password = (phrase: string) =>
    this.json<SiteStatus>('PUT /password', { body: JSON.stringify({ phrase }), once: true });
  publish = (m: Manifest, was: string | null) =>
    this.json<SiteStatus>('POST /publish', { body: JSON.stringify({ ...m, was }) });
  // Not asked twice: undoing an undo is how to do it again.
  undo = () => this.json<SiteStatus>('POST /undo', { once: true });
  offline = () => this.json<SiteStatus>('POST /offline');
  async remove(paths: string[], done: (n: number) => void = () => {}) {
    for (let i = 0; i < paths.length; i += 500) {
      await this.json('POST /delete', { body: JSON.stringify({ files: paths.slice(i, i + 500) }) });
      done(Math.min(i + 500, paths.length));
    }
  }
}
