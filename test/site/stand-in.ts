// The web site, running on this computer only. No account, and nothing leaves the machine.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { DurableObjectNamespace, R2Bucket } from '@cloudflare/workers-types';
import { createTestHarness } from 'wrangler';
import type { Manifest, SiteStatus, Stored } from '../../src/shared/site.ts';

interface Env {
  FILES: R2Bucket;
  GUESSES: DurableObjectNamespace;
}
const root = path.join(import.meta.dirname, '..', '..');
export const KEY = 'test-key-that-only-works-on-this-computer';
export const PHRASE = 'copper lantern window otter';
export const sha = (b: string | Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

export async function standIn() {
  const server = createTestHarness({
    root,
    workers: [{ configPath: path.join(root, 'site/wrangler.jsonc'), secrets: { PUBLISH_KEY_HASH: sha(KEY) } }],
  });
  const { url } = await server.listen();
  assert.match(url.hostname, /^(localhost|127\.0\.0\.1)$/, 'tests must stay on this computer');
  const env = await server.getWorker<Env>().getEnv();
  return { env, at: url.origin, stop: () => server.close() };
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
    const headers = { ...(o.ip && { 'cf-connecting-ip': o.ip }), ...o.headers };
    const r = http.request(new URL(at), { method: o.method || 'GET', path: to, headers }, (a) => {
      const parts: Buffer[] = [];
      a.on('data', (b) => parts.push(b));
      a.on('error', no);
      a.on('end', () => {
        const body = Buffer.concat(parts);
        ok({ status: a.statusCode!, headers: a.headers, body, text: body.toString() });
      });
    });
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
