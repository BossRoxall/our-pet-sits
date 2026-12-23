// What the family's app may tell the site to do. All of it needs the publish key.
import {
  goodPath,
  type Manifest,
  MOST_BYTES,
  ORDERS,
  SITE_API,
  type SiteStatus,
  type Stored,
  squeezed,
  type Version,
  weakPhrase,
} from '../../src/shared/site.ts';
import { newPassword } from './door.ts';
import { type Env, random, same, sha256 } from './env.ts';
import { Busy, changeState, fileKey, filesOf, readState, type State, versionFile } from './state.ts';

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  txt: 'text/plain; charset=utf-8',
  jpg: 'image/jpeg',
  mp4: 'video/mp4',
  woff2: 'font/woff2',
};
/** How a file is kept, and so how it is sent. */
const kept = (p: string) => ({ contentType: typeOf(p), ...(squeezed(p) && { contentEncoding: 'gzip' }) });
export const typeOf = (path: string) => TYPES[path.split('.').at(-1)!];

class No extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
const say = (what: unknown, status = 200) => Response.json(what, { status, headers: { 'cache-control': 'no-store' } });
const status = (s: State): SiteStatus => ({
  api: SITE_API,
  online: s.online,
  hasPassword: !!s.password,
  passwordId: s.password?.salt.slice(0, 16) ?? '',
  current: s.current,
  previous: s.previous,
});
const path = (p: string | null) => {
  if (!p || !goodPath(p)) throw new No(400, 'path');
  return p;
};

export async function orders(r: Request, url: URL, env: Env): Promise<Response> {
  const key = /^Bearer (\S{20,200})$/.exec(r.headers.get('authorization') || '')?.[1];
  // Without its half of the key the site takes no orders at all.
  if (
    !key ||
    !/^[0-9a-f]{64}$/.test(env.PUBLISH_KEY_HASH || '') ||
    !(await same(await sha256(key), env.PUBLISH_KEY_HASH))
  )
    return say({ error: 'key' }, 401);
  try {
    return await obey(r, `${r.method} ${url.pathname.slice(ORDERS.length)}`, url.searchParams, env);
  } catch (e) {
    if (e instanceof No) return say({ error: e.code }, e.status);
    if (e instanceof Busy) return say({ error: 'busy' }, 409);
    console.error('order failed', url.pathname.slice(ORDERS.length), (e as Error).message);
    return say({ error: 'server' }, 500);
  }
}

async function obey(r: Request, order: string, q: URLSearchParams, env: Env): Promise<Response> {
  const length = Number(r.headers.get('content-length'));
  switch (order) {
    case 'GET /status':
      return say(status((await readState(env)).state));

    // One page of what is stored. The app puts the pages together, since a request has little time.
    case 'GET /files': {
      const l = await env.FILES.list({ prefix: 'files/', cursor: q.get('cursor') || undefined });
      const files: Stored[] = l.objects.map((o) => ({ path: o.key.slice('files/'.length), size: o.size }));
      return say({ files, cursor: l.truncated ? l.cursor : null });
    }
    // The list of files of a version, and one of those files: how another Mac finds out what friends see now.
    case 'GET /version': {
      const o = await env.FILES.get(versionFile((q.get('id') || '').replace(/[^0-9a-f]/g, '')));
      if (!o) throw new No(404, 'missing');
      return new Response(o.body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    case 'GET /file': {
      const p = path(q.get('path'));
      const o = await env.FILES.get(fileKey(p));
      if (!o) throw new No(404, 'missing');
      // As it is stored: words are squeezed, and the app knows.
      return new Response(o.body, {
        headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' },
      });
    }
    case 'PUT /file': {
      const p = path(q.get('path'));
      const sum = r.headers.get('x-sha256') || '';
      if (!r.body || !length || !/^[0-9a-f]{64}$/.test(sum)) throw new No(400, 'file');
      try {
        // Stored only if it arrived whole.
        await env.FILES.put(fileKey(p), r.body, { sha256: sum, httpMetadata: kept(p) });
      } catch (e) {
        if (/sha-?256|checksum|digest|10037/i.test((e as Error).message)) throw new No(422, 'damaged');
        throw e;
      }
      return say({ ok: true });
    }

    // A large file, in parts.
    case 'POST /parts': {
      const p = path(q.get('path'));
      const up = await env.FILES.createMultipartUpload(fileKey(p), { httpMetadata: kept(p) });
      return say({ upload: up.uploadId });
    }
    case 'PUT /parts': {
      const n = Number(q.get('part'));
      if (!r.body || !length || !Number.isInteger(n) || n < 1 || n > 1000) throw new No(400, 'part');
      const up = env.FILES.resumeMultipartUpload(fileKey(path(q.get('path'))), q.get('upload') || '');
      return say(await up.uploadPart(n, r.body));
    }
    case 'POST /parts/done': {
      const p = path(q.get('path'));
      const { parts, size } = await r.json<{ parts: R2UploadedPart[]; size: number }>();
      const o = await env.FILES.resumeMultipartUpload(fileKey(p), q.get('upload') || '').complete(parts);
      if (o.size !== size) {
        await env.FILES.delete(fileKey(p));
        throw new No(422, 'damaged');
      }
      return say({ ok: true });
    }
    case 'DELETE /parts':
      await env.FILES.resumeMultipartUpload(fileKey(path(q.get('path'))), q.get('upload') || '').abort();
      return say({ ok: true });

    case 'PUT /password': {
      const { phrase } = await r.json<{ phrase: string }>();
      if (typeof phrase !== 'string' || phrase.length > 200 || weakPhrase(phrase)) throw new No(400, 'weak');
      const password = await newPassword(phrase);
      return say(status(await changeState(env, (s) => ({ ...s, password, signKey: random() }))));
    }

    // Everything is in place: from here on, friends see the new one.
    case 'POST /publish': {
      const { was, ...m } = await r.json<Manifest & { was: string | null }>();
      if (!/^[0-9a-f]{16}$/.test(m.id) || !Array.isArray(m.files) || !m.files.every(goodPath))
        throw new No(400, 'list');
      if (!m.files.includes(m.page) || !m.page.startsWith('pages/')) throw new No(400, 'list');
      if (!(m.bytes < MOST_BYTES)) throw new No(507, 'full');
      if (!(await env.FILES.head(fileKey(m.page)))) throw new No(409, 'missing');
      const { id, made, entries, photos, bytes } = m;
      const now: Version = { id, made: String(made), entries: Number(entries), photos: Number(photos), bytes };
      await env.FILES.put(versionFile(id), JSON.stringify({ ...now, page: m.page, files: m.files }));
      let old: string | undefined;
      const next = await changeState(env, (s) => {
        if (!s.password) throw new No(409, 'password');
        // Asked again because the first answer got lost on its way.
        if (s.current?.id === id) return { ...s, online: true };
        // Another computer has published since this one looked.
        if ((s.current?.id ?? null) !== was) throw new Busy();
        old = s.previous?.id;
        return { ...s, online: true, current: now, previous: s.current };
      }).catch(async (e) => {
        // The list just written belongs to nothing, unless the same order got through a moment ago.
        const { state } = await readState(env);
        if (![state.current?.id, state.previous?.id].includes(id)) await env.FILES.delete(versionFile(id));
        throw e;
      });
      if (old && old !== id && old !== next.previous?.id) await env.FILES.delete(versionFile(old));
      return say(status(next));
    }
    case 'POST /undo': {
      return say(
        status(
          await changeState(env, (s) => {
            if (!s.previous) throw new No(409, 'nothing');
            return { ...s, current: s.previous, previous: s.current };
          }),
        ),
      );
    }
    // At once. The files go afterwards, a page at a time.
    case 'POST /offline': {
      const ids: string[] = [];
      const next = await changeState(env, (s) => {
        ids.push(...[s.current, s.previous].flatMap((v) => (v ? [v.id] : [])));
        return { ...s, online: false, current: null, previous: null, signKey: random() };
      });
      if (ids.length) await env.FILES.delete(ids.map(versionFile));
      return say(status(next));
    }
    case 'POST /delete': {
      const { files } = await r.json<{ files: string[] }>();
      if (!Array.isArray(files) || files.length > 500 || !files.every(goodPath)) throw new No(400, 'list');
      const { state } = await readState(env);
      for (const v of [state.current, state.previous]) {
        if (!v) continue;
        const { paths } = await filesOf(env, v.id);
        if (files.some((f) => paths.has(f))) throw new No(409, 'used');
      }
      if (files.length) await env.FILES.delete(files.map(fileKey));
      return say({ ok: true });
    }
  }
  throw new No(404, 'order');
}
