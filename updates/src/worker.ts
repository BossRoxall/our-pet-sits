// Hands out new versions of the app, and a page to get the first one from. It only ever reads.
import type { Feed } from '../../src/shared/updates.ts';

interface Env {
  BUILDS: R2Bucket;
}
const FILE = /^mac\/(arm64|x64)\/(releases\.json|\d+\.\d+\.\d+\/Our-Pet-Sits-[\w.-]+\.(zip|dmg))$/;
const SAFE = {
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
};

async function file(key: string, request: Request, env: Env): Promise<Response> {
  const none = () => new Response('Not found', { status: 404, headers: SAFE });
  if (request.method === 'HEAD') {
    const o = await env.BUILDS.head(key);
    if (!o) return none();
    return new Response(null, { headers: { ...SAFE, etag: o.httpEtag, 'content-length': `${o.size}` } });
  }
  let o: R2ObjectBody | null;
  try {
    // A download that broke off carries on from there, unless it might be of something else by now.
    o = await env.BUILDS.get(key, { range: request.headers.has('if-range') ? undefined : request.headers });
  } catch (e) {
    if (!(e as Error).message.endsWith('(10039)')) throw e;
    const size = (await env.BUILDS.head(key))?.size;
    return new Response(null, { status: 416, headers: { ...SAFE, 'content-range': `bytes */${size ?? 0}` } });
  }
  if (!o) return none();
  const headers = new Headers(SAFE);
  o.writeHttpMetadata(headers);
  headers.set('etag', o.httpEtag);
  headers.set('accept-ranges', 'bytes');
  // What is under a version never changes. The list of versions does.
  headers.set('cache-control', key.endsWith('.json') ? 'no-store' : 'public, max-age=31536000, immutable');
  const { offset = 0, length = o.size } = (o.range || {}) as { offset?: number; length?: number };
  headers.set('content-length', `${length}`);
  if (length === o.size) return new Response(o.body, { headers });
  headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${o.size}`);
  return new Response(o.body, { status: 206, headers });
}

async function page(env: Env): Promise<Response> {
  const link = async (arch: string, name: string, how: string) => {
    const feed = await env.BUILDS.get(`mac/${arch}/releases.json`);
    if (!feed) return '';
    const v = (await feed.json<Feed>()).currentRelease;
    if (!/^\d+\.\d+\.\d+$/.test(v)) return '';
    return `<li><a href="/mac/${arch}/${v}/Our-Pet-Sits-${v}-mac-${arch}.dmg">For a Mac with ${name}</a><br>${how}</li>`;
  };
  const links = `${await link('arm64', 'an Apple chip', 'It says “Chip: Apple M…”')}${await link('x64', 'an Intel processor', 'It says “Processor: … Intel”')}`;
  const body = links
    ? `<p>To see which one you need, open the Apple menu in the top left corner and choose About This Mac.</p><ul>${links}</ul>
<p>Open the file when it has arrived, and drag Our Pet Sits onto Applications. After that it keeps itself up to date.</p>`
    : '<p>There is nothing here yet.</p>';
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Our Pet Sits for Mac</title>
<style>body{font:19px/1.6 system-ui;max-width:34rem;margin:12vh auto;padding:0 1.4rem;background:#fbfaf3;color:#22312b}ul{list-style:none;padding:0}li{margin:1.4rem 0}a{display:inline-block;padding:.5rem 1.1rem;border-radius:8px;background:#a60f50;color:#fff;font-weight:600;text-decoration:none}a:focus-visible{outline:3px solid #22312b;outline-offset:3px}</style>
<h1>Our Pet Sits for Mac</h1>${body}</html>`,
    {
      headers: {
        ...SAFE,
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      },
    },
  );
}

export default {
  async fetch(request, env) {
    if (request.method !== 'GET' && request.method !== 'HEAD')
      return new Response('Not allowed', { status: 405, headers: { ...SAFE, allow: 'GET, HEAD' } });
    const p = new URL(request.url).pathname.slice(1);
    if (p === 'robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: SAFE });
    if (!p) return page(env);
    return FILE.test(p) ? file(p, request, env) : new Response('Not found', { status: 404, headers: SAFE });
  },
} satisfies ExportedHandler<Env>;
