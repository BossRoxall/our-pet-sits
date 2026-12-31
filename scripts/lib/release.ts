// The parts of a release that can be tried without one.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractFile, listPackage } from '@electron/asar';
import { type Feed, feedFor, newer, newest } from '../../src/shared/updates.ts';

export const BUCKET = 'pet-sits-updates';
export const ARCHES = ['arm64', 'x64'];
/** What each kind of Mac is called, in what people read. */
export const KIND: Record<string, string> = { arm64: 'Macs with an Apple chip', x64: 'Macs with an Intel processor' };
export const zipName = (v: string, arch: string) => `Our-Pet-Sits-${v}-mac-${arch}.zip`;
export const dmgName = (v: string, arch: string) => `Our-Pet-Sits-${v}-mac-${arch}.dmg`;
/** Where a version's files go in the storage. */
export const keysOf = (v: string, arch: string) =>
  [zipName, dmgName].map((name) => `mac/${arch}/${v}/${name(v, arch)}`);

/** The list of versions an app reads. The one before is kept as well, for a download that is still going. */
export function manifest(o: {
  feed: string;
  arch: string;
  version: string;
  zip: string;
  before?: Feed;
  date?: Date;
}): Feed {
  const { feed, arch, version, zip, before, date = new Date() } = o;
  const bytes = fs.readFileSync(zip);
  const entry = {
    version,
    updateTo: {
      version,
      name: version,
      pub_date: date.toISOString(),
      url: `${feed}/${keysOf(version, arch)[0]}`,
      sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
      size: bytes.length,
    },
  };
  const last = before?.releases.find((r) => r.version === before.currentRelease && r.version !== version);
  const made = { currentRelease: version, releases: last ? [entry, last] : [entry] };
  newest(made, feedFor(feed, arch)); // what the app itself will ask of it
  return made;
}
/** Versions that nobody needs any more once `made` is out. */
export const old = (before: Feed | undefined, made: Feed) =>
  (before?.releases || []).map((r) => r.version).filter((v) => !made.releases.some((r) => r.version === v));

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
/** The fingerprint of each file, the way `shasum -a 256` writes them. */
export const sums = (dir: string, names: string[]) =>
  names.map((name) => `${sha256(path.join(dir, name))}  ${name}\n`).join('');
/** The files in `text` that are missing from `dir` or aren't what it says. None when all is well. */
export function checkSums(dir: string, text: string): string[] {
  return text
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      const [, sum, name] = /^([0-9a-f]{64}) {2}(.+)$/.exec(line) || ['', '', line];
      const file = path.join(dir, name);
      return fs.existsSync(file) && sha256(file) === sum ? [] : [name];
    });
}

/** The list with the version before the current one made current again. Nothing is taken out of it. */
export function rollback(feed: Feed): { list: Feed; from: string; to: string } | { stop: string } {
  const from = feed.currentRelease;
  const to = feed.releases
    .map((r) => r.version)
    .filter((v) => newer(from, v))
    .reduce<string | undefined>((best, v) => (!best || newer(v, best) ? v : best), undefined);
  if (!to) return { stop: `There is no version before ${from} to go back to.` };
  return { list: { ...feed, currentRelease: to }, from, to };
}

/** Looks through a finished app for anything that has no business in it. Gives what it found. */
export function strays(app: string, home = os.homedir()): string[] {
  const asar = path.join(app, 'Contents/Resources/app.asar');
  const found: string[] = [];
  const me = [home];
  for (const f of listPackage(asar, { isPack: false })) {
    if (!/^\/(package\.json|dist(\/.*)?)$/.test(f)) found.push(`${f}: only dist/ belongs in the app`);
    if (/\.(jpe?g|png|heic|mp4|mov|csv|env|pem|p8|p12|cer|key)$|\/\.env|timeline|places\.json/i.test(f))
      found.push(`${f}: looks like someone's own file`);
    if (!/\.\w+$/.test(f)) continue;
    const text = extractFile(asar, f.slice(1)).toString('latin1');
    if (me.some((m) => text.includes(m))) found.push(`${f}: names this computer or its user`);
    if (/petsits_[\w-]{43}|-----BEGIN [A-Z ]*PRIVATE KEY/.test(text)) found.push(`${f}: has a key in it`);
  }
  return found;
}
