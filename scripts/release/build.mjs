// Builds both Mac apps and their checksums, ready for deploy.mjs. The Release workflow runs it.
//
//   node scripts/release/build.mjs --version 0.11.1 --out out/release --dry-run    ad-hoc build that never updates, never reaches Apple
//   node scripts/release/build.mjs --version 0.11.1 --out out/release              signed and notarized build
//
// A real build needs MAC_SIGN_IDENTITY, APPLE_API_KEY (with APPLE_API_KEY_ID and APPLE_API_ISSUER)
// and PETSITS_BUILD_FEED. It writes the version into package.json and package-lock.json.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { root, step, stop } from '../lib/cloudflare.mjs';
import { ARCHES, dmgName, strays, sums, zipName } from '../lib/release.ts';

process.chdir(root);
const { values: how } = parseArgs({
  options: { version: { type: 'string' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' } },
});
const version = how.version || '';
if (!/^\d+\.\d+\.\d+$/.test(version)) stop('Say which version to build, such as --version 0.11.1.');
if (!how.out) stop('Say which folder to put it in, such as --out out/release.');
const out = path.resolve(how.out);

const env = { ...process.env };
if (how['dry-run']) {
  for (const k of [
    'MAC_SIGN_IDENTITY',
    'MAC_NOTARY_PROFILE',
    'APPLE_API_KEY',
    'APPLE_API_KEY_ID',
    'APPLE_API_ISSUER',
    'PETSITS_BUILD_FEED',
  ])
    delete env[k];
} else {
  const missing = ['MAC_SIGN_IDENTITY', 'APPLE_API_KEY', 'PETSITS_BUILD_FEED'].filter((k) => !env[k]);
  if (missing.length) stop(`These aren’t set, so nothing was built: ${missing.join(', ')}`);
}

step(`Setting the version to ${version}`);
const set = ['version', version, '--no-git-tag-version', '--allow-same-version'];
// A status of null means npm didn't start, or was stopped by a signal: that is a failure too.
if (spawnSync('npm', set, { stdio: 'inherit' }).status !== 0) stop('The version couldn’t be set.');

step('Building the apps');
const args = ['scripts/package.mjs', ...ARCHES.map((a) => `darwin-${a}`), '--dmg', '--out', out];
if (spawnSync(process.execPath, args, { stdio: 'inherit', env }).status !== 0) stop('It couldn’t be built.');

step('Looking through it for anything private');
for (const arch of ARCHES) {
  const odd = strays(path.join(out, `Our Pet Sits-darwin-${arch}`, 'Our Pet Sits.app'));
  if (odd.length) stop('This doesn’t belong in the app:', ...odd);
}
console.log('  Nothing.');

step('Writing the checksums');
const names = ARCHES.flatMap((arch) => [zipName(version, arch), dmgName(version, arch)]);
fs.writeFileSync(path.join(out, 'SHA256SUMS'), sums(out, names));
console.log(`  ${path.join(out, 'SHA256SUMS')}`);
