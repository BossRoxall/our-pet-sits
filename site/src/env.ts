import type { Guesses } from './guesses.ts';

export interface Env {
  /** Private: nothing in it has an address of its own. */
  FILES: R2Bucket;
  GUESSES: DurableObjectNamespace<Guesses>;
  /** SHA-256 of the publish key, in hex. The key itself is never here. */
  PUBLISH_KEY_HASH: string;
}

const bytes = (s: string) => new TextEncoder().encode(s);
export const hex = (b: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s: string) => hex(await crypto.subtle.digest('SHA-256', bytes(s)));
export const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));
/** Compares two secrets in the same time wherever they differ. */
export async function same(a: string, b: string) {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', bytes(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}
export async function sign(key: string, text: string) {
  const k = await crypto.subtle.importKey('raw', bytes(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, bytes(text)));
}
