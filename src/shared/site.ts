// What the app and the web site have to agree on. The site is in site/.

import type { ShareData } from './types.ts';

/** Goes up when an older site could no longer do what the app asks of it. */
export const SITE_API = 1;
/** Under this address the site takes orders from the app, and nowhere else. */
export const ORDERS = '/_publish';
/** One request can carry 100 MB on the free plan. Larger files go in parts, which have to be of one size. */
export const PART = 50 * 1000 * 1000;
/** The free plan stores 10 GB. The app warns at the first, and the site refuses past the second. */
export const WARN_BYTES = 8e9;
export const MOST_BYTES = 9.5e9;

/**
 * Every file is named after what is in it, so a name never means two things, a browser can
 * keep it for good, and what is already there needn't be sent again.
 */
export const goodPath = (p: string) =>
  /^(pages\/[0-9a-f]{40}\.html|data\/[0-9a-f]{40}\.js|photos\/[0-9a-f]{40}(-small)?\.(jpg|mp4)|app\/[0-9a-f]{16}(\/[\w-]+){1,2}\.(js|css|json|woff2|txt))$/.test(
    p,
  );

/** Words and code are sent and stored squeezed. Photos and videos already are. */
export const squeezed = (path: string) => !/\.(jpg|mp4|woff2)$/.test(path);

export interface Version {
  id: string;
  /** When it was published, as a time in ISO form. */
  made: string;
  entries: number;
  photos: number;
  bytes: number;
}
/** One published state of the whole site: which files it has, and which of them is the page. */
export interface Manifest extends Version {
  page: string;
  files: string[];
}
export interface SiteStatus {
  api: number;
  online: boolean;
  hasPassword: boolean;
  /** Changes with the password, and says nothing about it. */
  passwordId: string;
  current: Version | null;
  previous: Version | null;
}
/** What can go wrong with the site. The window has the words for each. */
export type SiteProblem =
  | 'offline'
  | 'slow'
  | 'key'
  | 'address'
  | 'busy'
  | 'full'
  | 'limit'
  | 'weak'
  | 'password'
  | 'missing'
  | 'nothing'
  | 'damaged'
  | 'server'
  | 'old'
  | 'newer'
  | 'stopped'
  | 'keychain'
  | 'none';
export type Result<T> = { ok: true; value: T } | { ok: false; problem: SiteProblem };
export interface PublishChoices {
  /** Only entries with selected photos. */
  only: boolean;
  stories: boolean;
  /** Leave out what isn't over yet. */
  over: boolean;
}
/** What the app knows without asking the site. */
export interface SiteInfo {
  at: string;
  choices: PublishChoices | null;
  last: { made: string; data: ShareData } | null;
}
export interface Online {
  at: string;
  status: SiteStatus;
  /** What friends see now. */
  data: ShareData | null;
  /** '' if it was set on another Mac. */
  phrase: string;
}
/** Where a photo or video is, as the window knows it. */
export interface Source {
  folder: string;
  from: string;
  name: string;
}
export interface Stored {
  path: string;
  size: number;
}

/** Capitals, dashes and extra spaces don't matter, so a phrase can be read out over the telephone. */
export const plainPhrase = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Why a password is too easy to guess, or '' if it is good. */
export function weakPhrase(s: string): string {
  const words = new Set(plainPhrase(s).split(' ').filter(Boolean));
  const letters = [...words].join('').length;
  if (words.size < 3) return 'Use at least three different words, with spaces between them.';
  if (letters < 12) return 'That is too short. Use longer words, or one more.';
  if ([...words].every((w) => EASY.has(w) || /^\d+$/.test(w)))
    return 'Those words are the first that anyone would try. Use some that have nothing to do with the site.';
  return '';
}
const EASY = new Set(
  'a and are cat cats dog dogs for friends is let letmein me my of open our password pet pets please secret sit sits site sitting the this travel travels us welcome you'.split(
    ' ',
  ),
);

const MAPS = 'https://tiles.openfreemap.org https://tiles.maps.eox.at';
/** What a page of the site may load, and from where. */
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  `img-src 'self' blob: data: ${MAPS}`,
  "media-src 'self'",
  `connect-src 'self' blob: ${MAPS}`,
  'worker-src blob:',
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join('; ');
