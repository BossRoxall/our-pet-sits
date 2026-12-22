// What the site knows about itself: a small file beside the photos, in the private bucket.
import type { Manifest, Version } from '../../src/shared/site.ts';
import type { Env } from './env.ts';
import { random } from './env.ts';

export interface State {
  online: boolean;
  password: { salt: string; hash: string } | null;
  /** Signs the cookies. A new one signs everyone out. */
  signKey: string;
  current: Version | null;
  previous: Version | null;
}
const FILE = 'state.json';
export const versionFile = (id: string) => `versions/${id}.json`;
export const fileKey = (path: string) => `files/${path}`;

export async function readState(env: Env): Promise<{ state: State; etag: string | null }> {
  const o = await env.FILES.get(FILE);
  if (o) return { state: await o.json<State>(), etag: o.etag };
  return { state: { online: false, password: null, signKey: random(), current: null, previous: null }, etag: null };
}

// Many photos are asked for at once, and they needn't each read it again.
let seen: { at: number; state: State; env: Env } | null = null;
const KEEP = 2000;
export async function stateNow(env: Env): Promise<State> {
  if (seen?.env !== env || Date.now() - seen.at > KEEP)
    seen = { at: Date.now(), state: (await readState(env)).state, env };
  return seen.state;
}
export class Busy extends Error {}
/** Changes it in one step, or not at all if someone else changed it in the meantime. */
export async function changeState(env: Env, change: (s: State) => State): Promise<State> {
  const { state, etag } = await readState(env);
  const next = change(state);
  const done = await env.FILES.put(FILE, JSON.stringify(next), {
    onlyIf: etag ? { etagMatches: etag } : new Headers({ 'if-none-match': '*' }),
    httpMetadata: { contentType: 'application/json' },
  });
  if (!done) throw new Busy();
  seen = null;
  return next;
}

let files: { id: string; page: string; paths: Set<string> } | null = null;
/** The files of one version. Only what is in the current one can be read, so what is taken out is gone. */
export async function filesOf(env: Env, id: string) {
  if (files?.id !== id) {
    const o = await env.FILES.get(versionFile(id));
    if (!o) throw new Error('The list of files is missing.');
    const m = await o.json<Manifest>();
    files = { id, page: m.page, paths: new Set(m.files) };
  }
  return files;
}
