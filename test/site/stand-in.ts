// The web site, running on this computer only. No account, and nothing leaves the machine.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { DurableObjectNamespace, R2Bucket } from '@cloudflare/workers-types';
import { createTestHarness } from 'wrangler';
import { type Manifest, type SiteStatus, type Stored, squeezed } from '../../src/shared/site.ts';

interface Env {
  FILES: R2Bucket;
  GUESSES: DurableObjectNamespace;
}
const root = path.join(import.meta.dirname, '..', '..');
/**
 * scripts/live-test.mjs sets these, to try the same things on Cloudflare itself. Only ever on the
 * temporary site that it makes: any other address is refused.
 */
const LIVE = process.env.PETSITS_LIVE_SITE || '';
assert.ok(!LIVE || /^https:\/\/our-pet-sits-test\.[\w-]+\.workers\.dev$/.test(LIVE), 'only the temporary test site');
export const live = !!LIVE;
export const KEY = (live && process.env.PETSITS_LIVE_KEY) || 'test-key-that-only-works-on-this-computer';
export const PHRASE = 'copper lantern window otter';
export const sha = (b: string | Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

export async function standIn() {
  if (live) return onCloudflare();
  const server = createTestHarness({
    root,
    workers: [{ configPath: path.join(root, 'site/wrangler.jsonc'), secrets: { PUBLISH_KEY_HASH: sha(KEY) } }],
  });
  const { url } = await server.listen();
  assert.match(url.hostname, /^(localhost|127\.0\.0\.1)$/, 'tests must stay on this computer');
  const env = await server.getWorker<Env>().getEnv();
  const front = await counting(url);
  return {
    env,
    at: front.at,
    /** How many photo and video files the site has been sent, whole or as the start of one in parts. */
    get uploads() {
      return front.uploads;
    },
    stop: async () => {
      await front.close();
      await server.close();
    },
  };
}
/**
 * Passes every request on to the stand-in untouched, as bytes, and counts the photos and videos sent to it. Photos
 * and videos are both under photos/ on the site.
 */
async function counting(to: URL) {
  let uploads = 0;
  const answering = new WeakMap<object, http.ServerResponse>();
  const front = http.createServer((req, res) => {
    answering.set(req.socket, res);
    res.on('finish', () => answering.delete(req.socket));
    const u = new URL(req.url || '/', 'http://here');
    const sending =
      (req.method === 'PUT' && u.pathname === '/_publish/file') ||
      (req.method === 'POST' && u.pathname === '/_publish/parts');
    if (sending && u.searchParams.get('path')?.startsWith('photos/')) uploads++;
    const on = http.request(
      { host: to.hostname, port: to.port, method: req.method, path: req.url, headers: req.headers },
      (a) => {
        res.writeHead(a.statusCode!, a.rawHeaders);
        a.pipe(res);
      },
    );
    on.on('error', () => res.destroy());
    req.pipe(on);
  });
  // Bytes after a request that it doesn't frame (a DELETE with a body has no length) don't make a request. The
  // stand-in answers the one before them, so this does too, then lets the connection go.
  front.on('clientError', (_e, socket) => {
    const res = answering.get(socket);
    if (res) res.on('finish', () => socket.destroy());
    else socket.destroy();
  });
  await new Promise<void>((ok) => front.listen(0, to.hostname, ok));
  const { port } = front.address() as { port: number };
  return {
    at: `http://${to.hostname}:${port}`,
    get uploads() {
      return uploads;
    },
    close: () =>
      new Promise<void>((ok) => {
        front.closeAllConnections();
        front.close(() => ok());
      }),
  };
}
/** The same, for the temporary site. What is stored can only be read through the publish orders there. */
function onCloudflare() {
  const FILES = {
    list: async () => ({ objects: (await stored(LIVE)).map((f) => ({ key: `files/${f}` })) }),
    get: async (key: string) => {
      const file = key.slice('files/'.length);
      const { status, body } = await order(LIVE, `GET /file?path=${encodeURIComponent(file)}`);
      assert.equal(status, 200, key);
      return { arrayBuffer: async () => body, httpMetadata: { contentEncoding: squeezed(file) ? 'gzip' : undefined } };
    },
  };
  return {
    env: { FILES } as unknown as Env,
    at: LIVE,
    get uploads(): number {
      throw new Error('Uploads are only counted on the stand-in on this computer.');
    },
    stop: async () => {},
  };
}
export type StandIn = Awaited<ReturnType<typeof standIn>>;

export interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
}
/** A plain request, with nothing followed, unpacked or remembered for us. */
export function ask(
  at: string,
  to: string,
  o: { method?: string; headers?: Record<string, string>; body?: string | Uint8Array; ip?: string } = {},
): Promise<Answer> {
  return new Promise((ok, no) => {
    // Cloudflare says itself where a request comes from, and turns away anyone who says it for them.
    const headers = {
      'user-agent': 'OurPetSits/test',
      ...(o.ip && !live && { 'cf-connecting-ip': o.ip }),
      ...o.headers,
    };
    // A DELETE with a body has no length, so the stand-in lets its connection go once it has answered. Kept out of
    // the pool, that connection is never the one the next request is sent on while it closes.
    const alone = !live && o.method === 'DELETE' && o.body !== undefined;
    const r = (at.startsWith('https:') ? https : http).request(
      new URL(at),
      { method: o.method || 'GET', path: to, headers, ...(alone && { agent: false }) },
      (a) => {
        const parts: Buffer[] = [];
        a.on('data', (b) => parts.push(b));
        a.on('error', no);
        a.on('end', () => {
          const body = Buffer.concat(parts);
          ok({ status: a.statusCode!, headers: a.headers, body, text: body.toString() });
        });
      },
    );
    r.on('error', no);
    r.end(o.body);
  });
}
export const order = (at: string, what: string, body?: unknown, key = KEY) => {
  const [method, to] = what.split(' ');
  return ask(at, `/_publish${to}`, {
    method,
    headers: { authorization: `Bearer ${key}` },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
};
export async function put(at: string, file: string, data: string | Uint8Array, { sum = '', key = KEY } = {}) {
  const body = /\.(jpg|mp4|woff2)$/.test(file) ? Buffer.from(data) : gzipSync(data);
  return ask(at, `/_publish/file?path=${encodeURIComponent(file)}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${key}`, 'x-sha256': sum || sha(body), 'content-length': String(body.length) },
    body,
  });
}
const name = (s: string) => sha(s).slice(0, 40);
export const PAGE = (n: string) => `pages/${name(`page ${n}`)}.html`;
export const DATA = (n: string) => `data/${name(`data ${n}`)}.js`;
export const PHOTO = (n: string) => `photos/${name(`photo ${n}`)}.jpg`;
/** Puts up a tiny site with a page, its data and some photos. */
export async function publish(at: string, n: string, photos: string[], was: string | null) {
  const files = [PAGE(n), DATA(n), ...photos.map(PHOTO)];
  await put(at, PAGE(n), `<!doctype html><title>${n}</title>`);
  await put(at, DATA(n), `window.x="${n}"`);
  for (const p of photos) await put(at, PHOTO(p), `picture of ${p}`);
  const m: Manifest & { was: string | null } = {
    id: name(`version ${n}`).slice(0, 16),
    made: '2030-01-01T00:00:00Z',
    entries: 1,
    photos: photos.length,
    bytes: 1000,
    page: PAGE(n),
    files,
    was,
  };
  const r = await order(at, 'POST /publish', m);
  return { r, id: m.id, files, status: (r.status === 200 ? JSON.parse(r.text) : null) as SiteStatus | null };
}
export const stored = async (at: string) =>
  (JSON.parse((await order(at, 'GET /files')).text) as { files: Stored[] }).files.map((f) => f.path).sort();
export async function enter(at: string, password = PHRASE, ip = '192.0.2.1', headers: Record<string, string> = {}) {
  const r = await ask(at, '/enter', {
    method: 'POST',
    ip,
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams({ password }).toString(),
  });
  return { r, cookie: r.headers['set-cookie']?.[0].split(';')[0] || '' };
}
