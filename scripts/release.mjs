// Makes a new version and sends it to everyone who has the app.
//
//   npm run release -- --dry-run    everything that stays on this computer: nothing goes to Apple or Cloudflare
//   npm run release                 the real thing. It asks once more before anything is sent out
//   ... --keep-old                  leaves every older version where it is
//
// docs/releasing.md says what has to be ready first.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { newer } from '../src/shared/updates.ts';
import { root, run, signIn, step, stop } from './lib/cloudflare.mjs';
import { ARCHES, BUCKET, dmgName, keysOf, manifest, old, strays, zipName } from './lib/release.ts';

process.chdir(root);
const { values: how } = parseArgs({
  options: {
    'dry-run': { type: 'boolean' },
    'keep-old': { type: 'boolean' },
    'apple-chip-only': { type: 'boolean' },
    // Both are for trying this script itself.
    'skip-tests': { type: 'boolean' },
    'only-send': { type: 'boolean' },
  },
});
const dry = how['dry-run'];
const arches = how['apple-chip-only'] ? ['arm64'] : ARCHES;
if (how['only-send'] && !process.env.PETSITS_WRANGLER) stop('--only-send is for the test.');
if (how['skip-tests'] && !dry && !how['only-send']) stop('A real release always runs the tests.');
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const PROFILE = process.env.MAC_NOTARY_PROFILE || 'our-pet-sits';
const out = process.env.PETSITS_RELEASE_OUT || path.join('out', 'release', version);
const text = (cmd, ...args) => spawnSync(cmd, args, { encoding: 'utf8' }).stdout || '';
/** Something a real release can't do without. A dry run says so and carries on. */
const need = (ok, ...lines) => {
  if (ok) return;
  if (!dry) stop(...lines);
  console.log(`  Not ready for a real release: ${lines.join(' ')}`);
};

step(`Getting ready to release ${version}`);
let feed = process.env.PETSITS_RELEASE_FEED || '';
if (!feed && fs.existsSync('.release.json')) feed = JSON.parse(fs.readFileSync('.release.json', 'utf8')).feed;
need(feed, 'there is nowhere to send it yet. Run "npm run updates:setup" first.');
if (!how['only-send']) {
  need(!text('git', 'status', '--porcelain').trim(), 'some changes aren’t committed.');
  need(text('git', 'branch', '--show-current').trim() === 'main', 'this isn’t the main branch.');
}
need(fs.readFileSync('CHANGELOG.md', 'utf8').includes(`## ${version}`), `CHANGELOG.md says nothing about ${version}.`);
const before = {};
if (feed)
  for (const arch of arches) {
    const r = await fetch(`${feed}/mac/${arch}/releases.json`).catch((e) => ({ status: e.message }));
    if (r.ok) before[arch] = await r.json();
    else need(r.status === 404, `${feed} didn’t answer as it should (${r.status}).`);
    const now = before[arch]?.currentRelease;
    need(!now || newer(version, now) || now === version, `${now} is already out, and ${version} isn’t newer.`);
    need(now !== version || how['only-send'], `${version} is already out. Raise "version" in package.json.`);
  }
const found = [
  ...text('security', 'find-identity', '-v', '-p', 'codesigning').matchAll(/"(Developer ID Application: [^"]+)"/g),
];
const identity = process.env.MAC_SIGN_IDENTITY || (found.length === 1 ? found[0][1] : '');
if (!how['only-send'])
  need(
    identity,
    found.length
      ? 'there are several certificates. Say which in MAC_SIGN_IDENTITY.'
      : 'there is no "Developer ID Application" certificate in the keychain.',
  );

if (!how['only-send']) {
  if (how['skip-tests']) console.log('\n- Leaving out the tests');
  else {
    step('Running the tests. The app will open and close by itself for a few minutes; leave the computer alone');
    if (spawnSync('npm', ['run', 'check'], { stdio: 'inherit' }).status) stop('A test failed, so nothing was made.');
  }
  step(
    `Building the app for ${arches.length > 1 ? 'both kinds of Mac' : 'Macs with an Apple chip'}${dry ? '' : ', and having Apple check it. That can take a while'}`,
  );
  const env = { ...process.env, MAC_SIGN_IDENTITY: identity, PETSITS_BUILD_FEED: identity ? feed : '' };
  for (const k of ['MAC_NOTARY_PROFILE', 'APPLE_API_KEY']) if (dry) delete env[k];
  if (!dry && !env.APPLE_API_KEY) env.MAC_NOTARY_PROFILE = PROFILE;
  const args = ['scripts/package.mjs', ...arches.map((a) => `darwin-${a}`), '--dmg', '--out', out];
  if (spawnSync(process.execPath, args, { stdio: 'inherit', env }).status)
    stop('It couldn’t be built. Nothing was sent out.');

  step('Looking through it for anything private');
  for (const arch of arches) {
    const odd = strays(path.join(out, `Our Pet Sits-darwin-${arch}`, 'Our Pet Sits.app'));
    if (odd.length) stop('This doesn’t belong in the app, so nothing was sent out:', ...odd);
  }
  console.log('  Nothing.');
}

const files = [];
for (const arch of arches)
  for (const [i, name] of [zipName(version, arch), dmgName(version, arch)].entries())
    files.push({
      file: path.join(out, name),
      key: keysOf(version, arch)[i],
      type: ['application/zip', 'application/x-apple-diskimage'][i],
    });
const lists = arches.map((arch) => {
  const made = manifest({
    feed: feed || 'https://not-set-up-yet.example',
    arch,
    version,
    zip: path.join(out, zipName(version, arch)),
    before: before[arch],
  });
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
  console.log(`\nNothing has been sent anywhere. What was made is in ${out}.`);
  process.exit();
}
if (!how['only-send']) {
  const ask = readline.createInterface({ input: process.stdin, output: process.stdout });
  const yes = await ask.question(`\nEveryone who has the app will get ${version}. Type yes to send it: `);
  ask.close();
  if (yes.trim().toLowerCase() !== 'yes') stop('Nothing was sent out.');
}
signIn();
const put = ({ file, key, type }) => {
  const r = run(['r2', 'object', 'put', `${BUCKET}/${key}`, '--file', file, '--content-type', type, '--remote']);
  if (!r.ok) stop(`${key} couldn’t be sent. Everyone still has the version before. Cloudflare said:`, r.text.trim());
};
const sum = (b) => crypto.createHash('sha256').update(b).digest('hex');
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
  await check(f);
}
for (const key of gone)
  if (!run(['r2', 'object', 'delete', `${BUCKET}/${key}`, '--remote']).ok)
    console.log(`  ${key} is still there; that does no harm.`);
if (!how['only-send'] && spawnSync('git', ['tag', '-m', version, `v${version}`], { stdio: 'inherit' }).status !== 0)
  console.log(`  It went out, but git didn’t mark it. To do that: git tag -m ${version} v${version}`);
console.log(`\n${version} is out. A first copy can be had from ${feed}\n`);
