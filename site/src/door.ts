// The password, and the cookie that shows someone has given it.
import { plainPhrase } from '../../src/shared/site.ts';
import { type Env, hex, random, same, sha256, sign } from './env.ts';
import type { State } from './state.ts';

const DAY = 86_400;
const DAYS = 90;
const COOKIE = '__Host-petsits';

/**
 * The free plan gives a request about 10 ms, so this can't be slow enough to protect a weak
 * password. Weak ones are refused instead, and tries are counted; this keeps the phrase itself
 * out of the bucket.
 */
async function stretch(phrase: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(plainPhrase(phrase)), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const how = { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 10_000 };
  return hex(await crypto.subtle.deriveBits(how, key, 256));
}
export async function newPassword(phrase: string): Promise<State['password']> {
  const salt = random();
  return { salt, hash: await stretch(phrase, salt) };
}

export async function cookieFor(state: State) {
  const until = Math.floor(Date.now() / 1000) + DAYS * DAY;
  const value = `${until}.${await sign(state.signKey, `friend ${until}`)}`;
  return `${COOKIE}=${value}; Max-Age=${DAYS * DAY}; Path=/; HttpOnly; Secure; SameSite=Lax`;
}
export const noCookie = `${COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`;
export const cookieOf = (r: Request) =>
  new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`).exec(r.headers.get('cookie') || '')?.[1] ?? null;

/** 'no', 'yes', or 'soon' when it is time for a new one. */
export async function known(r: Request, state: State): Promise<'no' | 'yes' | 'soon'> {
  const m = /^(\d{10})\.([0-9a-f]{64})$/.exec(cookieOf(r) || '');
  if (!m) return 'no';
  const left = Number(m[1]) - Date.now() / 1000;
  if (left <= 0 || !(await same(m[2], await sign(state.signKey, `friend ${m[1]}`)))) return 'no';
  return left < (DAYS / 2) * DAY ? 'soon' : 'yes';
}

/** One home, not one computer: a whole IPv6 network belongs to one customer. */
export function network(ip: string, wide = false) {
  if (!ip.includes(':')) return wide ? ip.split('.').slice(0, 3).join('.') : ip;
  const [head, tail = ''] = ip.split('::');
  const a = head.split(':').filter(Boolean);
  const b = tail.split(':').filter(Boolean);
  const all = ip.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return all
    .slice(0, wide ? 3 : 4)
    .map((x) => parseInt(x, 16).toString(16))
    .join(':');
}
/** 'late' when there have been too many tries. Errors count as that too: nobody gets in while tries can't be counted. */
export async function knock(r: Request, env: Env, state: State): Promise<'right' | 'wrong' | 'late'> {
  if (!state.password) return 'wrong';
  // A browser always says how long it is. Anything longer isn't a password, and isn't read.
  const length = Number(r.headers.get('content-length') || Number.NaN);
  if (!(length <= 2000)) return 'wrong';
  const phrase = new URLSearchParams(await r.text()).get('password') || '';
  if (!phrase.trim() || phrase.length > 200) return 'wrong';
  const ip = r.headers.get('cf-connecting-ip') || '';
  const [who, near] = await Promise.all(
    [network(ip), network(ip, true)].map(async (x) => (await sha256(`${state.signKey} ${x}`)).slice(0, 32)),
  );
  const counter = env.GUESSES.get(env.GUESSES.idFromName('door'));
  try {
    if (!(await counter.attempt(who, near))) return 'late';
  } catch {
    return 'late';
  }
  if (!(await same(await stretch(phrase, state.password.salt), state.password.hash))) return 'wrong';
  await counter.right(who).catch(() => {});
  return 'right';
}
