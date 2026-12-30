// Sends a version that has been built to everyone who has the app. The Release workflow runs it.
//
//   node scripts/release/deploy.mjs --version 0.11.1 --dir out/release --dry-run    says what it would send, and sends nothing
//   node scripts/release/deploy.mjs --version 0.11.1 --dir out/release              sends it
//   ... --keep-old                                                                  leaves every older version where it is
//
// The folder holds the four files and their SHA256SUMS. PETSITS_RELEASE_FEED says where the apps look.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { newer } from '../../src/shared/updates.ts';
import { run, signIn, step, stop } from '../lib/cloudflare.mjs';
import { ARCHES, BUCKET, checkSums, dmgName, KIND, keysOf, manifest, old, zipName } from '../lib/release.ts';

const { values: how } = parseArgs({
  options: {
    version: { type: 'string' },
    dir: { type: 'string' },
    'dry-run': { type: 'boolean' },
    'keep-old': { type: 'boolean' },
  },
});
const dry = how['dry-run'];
const version = how.version || '';
if (!/^\d+\.\d+\.\d+$/.test(version)) stop('Say which version to send, such as --version 0.11.1.');
if (!how.dir) stop('Say which folder it is in, such as --dir out/release.');
const out = path.resolve(how.dir);
const feed = (process.env.PETSITS_RELEASE_FEED || '').replace(/\/+$/, '');
if (!feed) stop('PETSITS_RELEASE_FEED isn’t set, so there is nowhere to send it.');

step(`Checking the files for ${version}`);
const names = ARCHES.flatMap((arch) => [zipName(version, arch), dmgName(version, arch)]);
const listed = path.join(out, 'SHA256SUMS');
if (!fs.existsSync(listed)) stop(`There is no SHA256SUMS in ${out}, so nothing was sent out.`);
const text = fs.readFileSync(listed, 'utf8');
const unlisted = names.filter((n) => !text.split('\n').some((l) => l.endsWith(`  ${n}`)));
const wrong = [...unlisted, ...checkSums(out, text)];
if (wrong.length) stop('These aren’t the files that were built, so nothing was sent out:', ...wrong);
console.log('  They are the ones that were built.');

step('Reading what is out now');
const sum = (b) => crypto.createHash('sha256').update(b).digest('hex');
const before = {};
/** Kinds of Mac whose list already says this version. */
const told = [];
for (const arch of ARCHES) {
  const r = await fetch(`${feed}/mac/${arch}/releases.json`, { cache: 'no-store' }).catch((e) => ({
    status: e.message,
  }));
  if (r.ok) before[arch] = await r.json();
  else if (r.status !== 404) stop(`${feed} didn’t answer as it should (${r.status}). Nothing was sent out.`);
  const now = before[arch]?.currentRelease;
  if (now === version) {
    // A run before this one stopped part way. Finish it, but only if this is what it sent.
    const entry = before[arch].releases?.find((e) => e.version === version);
    if (entry?.updateTo?.sha256 !== sum(fs.readFileSync(path.join(out, zipName(version, arch)))))
      stop(`${KIND[arch]} already get a different ${version}. Nothing was sent out.`);
    told.push(arch);
    console.log(`  ${arch}: ${version} already, so it is left as it is`);
    continue;
  }
  if (now && !newer(version, now)) stop(`${now} is already out, and ${version} isn’t newer.`);
  console.log(`  ${arch}: ${now || 'nothing yet'}`);
}
const arches = ARCHES.filter((arch) => !told.includes(arch));
if (!arches.length) {
  console.log(`\n${version} is already out, so nothing was sent.\n`);
  process.exit();
}
/** Who has what, for when it stops. */
const where = () => {
  const others = ARCHES.filter((a) => !told.includes(a));
  if (!told.length) return 'Everyone still has the version before.';
  if (!others.length) return `Everyone gets ${version}.`;
  const names = (list) => list.map((a) => KIND[a]).join(' and ');
  return `${names(told)} now get ${version}, and ${names(others)} still have the version before. Running this again finishes it.`;
};

const files = [];
for (const arch of arches)
  for (const [i, name] of [zipName(version, arch), dmgName(version, arch)].entries())
    files.push({
      file: path.join(out, name),
      key: keysOf(version, arch)[i],
      type: ['application/zip', 'application/x-apple-diskimage'][i],
    });
const lists = arches.map((arch) => {
  const made = manifest({ feed, arch, version, zip: path.join(out, zipName(version, arch)), before: before[arch] });
  const file = path.join(out, `releases-${arch}.json`);
  fs.writeFileSync(file, `${JSON.stringify(made, null, 2)}\n`);
  return { file, key: `mac/${arch}/releases.json`, type: 'application/json', arch, made };
});
const gone = how['keep-old']
  ? []
  : lists.flatMap(({ arch, made }) => old(before[arch], made).flatMap((v) => keysOf(v, arch)));

step(dry ? 'A real release would now send these, in this order' : 'Ready to send');
for (const f of [...files, ...lists])
  console.log(`  ${(fs.statSync(f.file).size / 1e6).toFixed(1).padStart(6)} MB  ${f.key}`);
if (gone.length) console.log(`  and then delete ${gone.length} files of older versions: ${gone.join(', ')}`);
if (dry) {
  console.log(`\nNothing has been sent anywhere. The lists it would send are in ${out}.`);
  process.exit();
}
signIn();
const put = ({ file, key, type }) => {
  const r = run(['r2', 'object', 'put', `${BUCKET}/${key}`, '--file', file, '--content-type', type, '--remote']);
  if (!r.ok) stop(`${key} couldn’t be sent. ${where()} Cloudflare said:`, r.text.trim());
};
/** Reads it back the way an app would. */
const check = async ({ file, key }) => {
  const r = await fetch(`${feed}/${key}`, { cache: 'no-store' });
  if (!r.ok || sum(new Uint8Array(await r.arrayBuffer())) !== sum(fs.readFileSync(file)))
    stop(`${key} didn’t come back the way it was sent. Run this again before relying on it.`);
};
step('Sending the app');
for (const f of files) {
  put(f);
  await check(f);
  console.log(`  ${f.key}`);
}
// Only now does any app hear about it, so a release that stops half way changes nothing for anyone.
step('Telling the apps about it');
for (const f of lists) {
  put(f);
  told.push(f.arch);
  await check(f);
}
for (const key of gone)
  if (!run(['r2', 'object', 'delete', `${BUCKET}/${key}`, '--remote']).ok)
    console.log(`  ${key} is still there; that does no harm.`);
console.log(`\n${version} is out. A first copy can be had from ${feed}\n`);
