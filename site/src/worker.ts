// The web site for friends. Every request comes through here, and nothing in the
// bucket behind it has an address of its own.
import { CSP, ORDERS, squeezed } from '../../src/shared/site.ts';
import { cookieFor, cookieOf, knock, known, noCookie } from './door.ts';
import type { Env } from './env.ts';
import { orders, typeOf } from './orders.ts';
import * as pages from './pages.ts';
import { fileKey, filesOf, stateNow } from './state.ts';

export { Guesses } from './guesses.ts';

const ALWAYS = {
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'strict-transport-security': 'max-age=31536000',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), browsing-topics=()',
};
const LOCAL = /^(localhost|127\.0\.0\.1)$/;
// Search engines stay out. What makes the card for a link sent in a message may look, and finds only what anyone can see.
const ROBOTS = `User-agent: *
Disallow: /

User-agent: facebookexternalhit
User-agent: Facebot
User-agent: Twitterbot
User-agent: WhatsApp
User-agent: TelegramBot
User-agent: Discordbot
User-agent: Slackbot-LinkExpanding
Allow: /
`;

export default {
  async fetch(r, env): Promise<Response> {
    let out: Response;
    try {
      out = await answer(r, env);
    } catch (e) {
      console.error('failed', (e as Error).message);
      out = pages.broken();
    }
    const headers = new Headers(out.headers);
    for (const [k, v] of Object.entries(ALWAYS)) headers.set(k, v);
    if (!headers.has('content-security-policy')) headers.set('content-security-policy', CSP);
    if (!headers.has('cross-origin-resource-policy')) headers.set('cross-origin-resource-policy', 'same-origin');
    return new Response(out.body, {
      status: out.status,
      headers,
      encodeBody: headers.has('content-encoding') ? 'manual' : 'automatic',
    });
  },
} satisfies ExportedHandler<Env>;

async function answer(r: Request, env: Env): Promise<Response> {
  const url = new URL(r.url);
  if (url.protocol === 'http:' && !LOCAL.test(url.hostname)) {
    // An order sent in the clear has already given its key away, so it isn't helped along.
    if (url.pathname.startsWith(ORDERS)) return new Response('Use https', { status: 400 });
    return new Response(null, { status: 301, headers: { location: `https://${url.host}${url.pathname}` } });
  }
  if (url.pathname.startsWith(`${ORDERS}/`)) return orders(r, url, env);
  if (url.pathname === '/robots.txt') return new Response(ROBOTS);
  if (Object.hasOwn(pages.PICTURES, url.pathname) && (r.method === 'GET' || r.method === 'HEAD'))
    return pages.picture(r, url.pathname);

  const state = await stateNow(env);
  if (url.pathname === '/enter') {
    if (r.method !== 'POST') return new Response(null, { status: 303, headers: { location: '/' } });
    // Only from the page here. Browsers say Origin: null, because this site never says where someone came from.
    const from = r.headers.get('origin');
    const site = r.headers.get('sec-fetch-site');
    if ((site && site !== 'same-origin') || (from && from !== 'null' && from !== url.origin))
      return new Response('No', { status: 403 });
    if (!state.online) return pages.closed();
    const answer = await knock(r, env, state);
    if (answer === 'late') return pages.tooMany();
    if (answer === 'wrong') return pages.wrongPassword();
    return new Response(null, {
      status: 303,
      headers: { location: '/', 'set-cookie': await cookieFor(state), 'cache-control': 'no-store' },
    });
  }
  if (r.method !== 'GET' && r.method !== 'HEAD')
    return new Response('No', { status: 405, headers: { allow: 'GET, HEAD' } });

  const front = url.pathname === '/';
  // Someone who was let in before the password changed: their browser is told to forget what it kept.
  const forget = cookieOf(r) ? { 'set-cookie': noCookie, 'clear-site-data': '"cache"' } : undefined;
  const who = await known(r, state);
  if (who === 'no')
    return front ? (state.online ? pages.askPassword(url.origin, forget) : pages.closed(forget)) : nothing(401);
  if (!state.online || !state.current) return front ? pages.closed(forget) : nothing(404);

  const { page, paths } = await filesOf(env, state.current.id);
  const path = front ? page : url.pathname.slice(1);
  if (!paths.has(path) || (!front && path.startsWith('pages/'))) return nothing(404);
  const out = await send(r, env, path, front);
  if (front && who === 'soon') out.headers.set('set-cookie', await cookieFor(state));
  return out;
}
const nothing = (status: number) => new Response(null, { status, headers: { 'cache-control': 'no-store' } });

/** One file, or the part of it that a video player asks for. */
async function send(r: Request, env: Env, path: string, front: boolean): Promise<Response> {
  const want = r.headers.get('range');
  // One range of a kind that is understood. Anything else gets the whole file, as the standard allows.
  const ranged =
    r.method === 'GET' &&
    !squeezed(path) &&
    !!want &&
    /^bytes=(\d+-\d*|-\d+)$/.test(want) &&
    !r.headers.has('if-range');
  const key = fileKey(path);
  const headers = new Headers({
    'content-type': typeOf(path),
    'cache-control': front ? 'private, no-cache' : 'private, max-age=31536000, immutable',
    // The same address is the password page for everyone else.
    ...(front && { vary: 'cookie' }),
    ...(squeezed(path) ? { 'content-encoding': 'gzip' } : { 'accept-ranges': 'bytes' }),
  });
  // Already squeezed: to be passed on as it is.
  const encodeBody = squeezed(path) ? 'manual' : 'automatic';
  if (r.method === 'HEAD') {
    const o = await env.FILES.head(key);
    if (!o) return nothing(404);
    headers.set('etag', o.httpEtag);
    headers.set('content-length', String(o.size));
    return new Response(null, { headers, encodeBody });
  }
  // The live service refuses a range that starts past the end. The stand-in sends the whole file.
  const past = (size: number) =>
    new Response(null, {
      status: 416,
      headers: { 'content-range': `bytes */${size}`, 'cache-control': 'no-store' },
    });
  let o: R2Object | R2ObjectBody | null;
  try {
    o = await env.FILES.get(key, { onlyIf: r.headers, ...(ranged && { range: r.headers }) });
  } catch (e) {
    if (!ranged || !/10039|range/i.test((e as Error).message)) throw e;
    return past((await env.FILES.head(key))?.size ?? 0);
  }
  if (!o) return nothing(404);
  headers.set('etag', o.httpEtag);
  if (!('body' in o)) return new Response(null, { status: 304, headers });
  if (ranged && o.range) {
    if (Number(/^bytes=(\d+)/.exec(want)?.[1] ?? 0) >= o.size) return past(o.size);
    const { offset, length } = o.range as { offset?: number; length?: number };
    const from = offset ?? 0;
    const n = length ?? o.size - from;
    headers.set('content-range', `bytes ${from}-${from + n - 1}/${o.size}`);
    headers.set('content-length', String(n));
    return new Response(o.body, { status: 206, headers });
  }
  headers.set('content-length', String(o.size));
  return new Response(o.body, { headers, encodeBody });
}
