// Builds the Mac app into out/.
//
//   node scripts/package.mjs [darwin-arm64] [darwin-x64] [--dmg] [--out <folder>]
//
// Without a kind it is this computer's own. --dmg also makes the disk image to install from.
//
// A Mac app is signed and notarized when the environment says how; see docs/releasing.md:
//   MAC_SIGN_IDENTITY     name of a "Developer ID Application" certificate in the keychain
//   MAC_NOTARY_PROFILE    a profile saved with "xcrun notarytool store-credentials", or
//   APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER     an App Store Connect key
//   PETSITS_BUILD_FEED    where it gets new versions from. Only a signed app may have one
// Without them it gets an ad-hoc signature, which is enough on the computer that built it.
//
// PETSITS_TRIAL is for scripts/try-update.mjs: a folder for an app with another identity, that keeps
// everything in there and only asks this computer for updates. Never hand one out.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { packager } from '@electron/packager';
import { makeDmg } from './lib/dmg.mjs';
import { HELPER, makePhotosHelper, WHY } from './lib/photos-helper.mjs';
import { lookAtSignatures } from './lib/signed.mjs';

process.chdir(path.join(import.meta.dirname, '..'));
const { version, productName } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const { MAC_SIGN_IDENTITY, MAC_NOTARY_PROFILE, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER } = process.env;
const { values: how, positionals: targets } = parseArgs({
  allowPositionals: true,
  options: { dmg: { type: 'boolean' }, out: { type: 'string', default: 'out' } },
});
if (!targets.length) targets.push(`darwin-${process.arch}`);

const notary = !!(MAC_NOTARY_PROFILE || APPLE_API_KEY);
if (notary && !MAC_SIGN_IDENTITY) throw new Error('Notarizing needs MAC_SIGN_IDENTITY as well.');

const feed = process.env.PETSITS_BUILD_FEED || '';
const trial = !!process.env.PETSITS_TRIAL;
if (trial && !/^http:\/\/localhost:\d+$/.test(feed)) throw new Error('A trial only asks http://localhost.');
if (feed && !trial && !(MAC_SIGN_IDENTITY && feed.startsWith('https://')))
  throw new Error('Only a signed app can update itself, and only over https.');
const id = `com.boxall.ourpetsits${trial ? '.trial' : ''}`;

execFileSync(process.execPath, ['scripts/build.mjs'], {
  stdio: 'inherit',
  env: { ...process.env, PETSITS_BUILD_FEED: feed },
});
/** Sends a file to Apple, waits for the answer, and attaches it to `to`. */
function notarize(file, to = file) {
  const as = MAC_NOTARY_PROFILE
    ? ['--keychain-profile', MAC_NOTARY_PROFILE]
    : ['--key', APPLE_API_KEY, '--key-id', APPLE_API_KEY_ID, '--issuer', APPLE_API_ISSUER];
  execFileSync('xcrun', ['notarytool', 'submit', file, ...as, '--wait'], { stdio: 'inherit' });
  execFileSync('xcrun', ['stapler', 'staple', to], { stdio: 'inherit' });
}

for (const target of targets) {
  const [platform, arch] = target.split('-');
  if (platform !== 'darwin') throw new Error(`Only Mac builds are set up, not ${target}.`);
  const photosHelper = makePhotosHelper(arch, id);
  const [dir] = await packager({
    dir: '.',
    out: how.out,
    overwrite: true,
    platform,
    arch,
    asar: true,
    extraResource: photosHelper,
    prune: false,
    // Everything the app needs is in dist/.
    ignore: (file) => file !== '' && !/^\/(dist($|\/)|package\.json$)/.test(file),
    icon: 'build/icon.icns',
    appBundleId: id,
    appCategoryType: 'public.app-category.lifestyle',
    extendInfo: {
      NSPhotoLibraryUsageDescription: WHY,
      NSDocumentsFolderUsageDescription: 'Our Pet Sits reads and saves the stories and photos in your PetSits folder.',
      NSDesktopFolderUsageDescription: 'Our Pet Sits can save an offline copy on your Desktop.',
      NSDownloadsFolderUsageDescription: 'Our Pet Sits can add photos you choose from your Downloads.',
    },
    osxSign: MAC_SIGN_IDENTITY
      ? {
          identity: MAC_SIGN_IDENTITY,
          // The app itself asks for no camera, microphone or anything else that it doesn't use.
          optionsForFile: (file) => ({
            hardenedRuntime: true,
            ...(file.endsWith(`${productName}.app`) && { entitlements: 'build/entitlements.plist' }),
            ...(path.basename(file) === HELPER && { entitlements: 'build/entitlements.photos.plist' }),
            ...(file.endsWith('(Plugin).app') && { entitlements: 'build/entitlements.helper.plist' }),
          }),
        }
      : { identity: '-', identityValidation: false, optionsForFile: () => ({ hardenedRuntime: false }) },
  });
  const app = path.join(dir, `${productName}.app`);
  // With no certificate, any version with the same name will do.
  if (trial && !MAC_SIGN_IDENTITY)
    execFileSync('codesign', ['--force', '--sign', '-', `-r=designated => identifier "${id}"`, app]);
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  if (MAC_SIGN_IDENTITY) {
    const { wrong, count } = lookAtSignatures(app);
    if (wrong.length) throw new Error(`Apple would turn this down, so it wasn’t sent:\n${wrong.join('\n')}`);
    console.log(`All ${count} programs in the ${arch} app are signed, hardened and timestamped.`);
  }
  if (notary) {
    const sent = path.join(how.out, `to-apple-${arch}.zip`);
    execFileSync('ditto', ['-c', '-k', '--keepParent', app, sent]);
    notarize(sent, app);
    fs.rmSync(sent);
  }
  // Gatekeeper's own opinion, so a release that people can't open is caught here.
  if (notary) execFileSync('spctl', ['--assess', '--type', 'execute', '--verbose', app], { stdio: 'inherit' });
  const name = path.join(how.out, `Our-Pet-Sits-${version}-mac-${arch}`);
  fs.rmSync(`${name}.zip`, { force: true });
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, `${name}.zip`]);
  if (how.dmg) {
    makeDmg(app, `${name}.dmg`);
    if (MAC_SIGN_IDENTITY)
      execFileSync('codesign', ['--sign', MAC_SIGN_IDENTITY, '--timestamp', `${name}.dmg`], { stdio: 'inherit' });
    if (notary) {
      notarize(`${name}.dmg`);
      const asked = [
        '--assess',
        '--type',
        'open',
        '--context',
        'context:primary-signature',
        '--verbose',
        `${name}.dmg`,
      ];
      execFileSync('spctl', asked, { stdio: 'inherit' });
    }
  }
  const signed = notary ? 'signed and notarized' : MAC_SIGN_IDENTITY ? 'signed' : 'ad-hoc signature';
  console.log(`${dir} (${signed})`);
}
