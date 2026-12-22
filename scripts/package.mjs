// Builds the Mac app into out/.
//
//   node scripts/package.mjs [darwin-arm64] [darwin-x64]     (default: this computer's kind)
//
// A Mac app is signed and notarized when the environment says how; see "Releasing" in README.md:
//   MAC_SIGN_IDENTITY     name of a "Developer ID Application" certificate in the keychain
//   MAC_NOTARY_PROFILE    a profile saved with "xcrun notarytool store-credentials", or
//   APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER     an App Store Connect key
// Without them it gets an ad-hoc signature, which is enough on the computer that built it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { packager } from '@electron/packager';

process.chdir(path.join(import.meta.dirname, '..'));
const { version, productName } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const { MAC_SIGN_IDENTITY, MAC_NOTARY_PROFILE, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER } = process.env;
const targets = process.argv.slice(2);
if (!targets.length) targets.push(`darwin-${process.arch}`);

const notary = MAC_NOTARY_PROFILE
  ? { keychainProfile: MAC_NOTARY_PROFILE }
  : APPLE_API_KEY && { appleApiKey: APPLE_API_KEY, appleApiKeyId: APPLE_API_KEY_ID, appleApiIssuer: APPLE_API_ISSUER };
if (notary && !MAC_SIGN_IDENTITY) throw new Error('Notarizing needs MAC_SIGN_IDENTITY as well.');

execFileSync(process.execPath, ['scripts/build.mjs'], { stdio: 'inherit' });

for (const target of targets) {
  const [platform, arch] = target.split('-');
  if (platform !== 'darwin') throw new Error(`Only Mac builds are set up, not ${target}.`);
  const [dir] = await packager({
    dir: '.',
    out: 'out',
    overwrite: true,
    platform,
    arch,
    asar: true,
    prune: false,
    // Everything the app needs is in dist/.
    ignore: (file) => file !== '' && !/^\/(dist($|\/)|package\.json$)/.test(file),
    icon: 'build/icon.icns',
    appBundleId: 'com.boxall.ourpetsits',
    appCategoryType: 'public.app-category.lifestyle',
    extendInfo: {
      NSDocumentsFolderUsageDescription: 'Our Pet Sits reads and saves the stories and photos in your PetSits folder.',
      NSDesktopFolderUsageDescription: 'Our Pet Sits can save a copy to share on your Desktop.',
      NSDownloadsFolderUsageDescription: 'Our Pet Sits can add photos you choose from your Downloads.',
    },
    osxSign: MAC_SIGN_IDENTITY
      ? { identity: MAC_SIGN_IDENTITY, optionsForFile: () => ({ hardenedRuntime: true }) }
      : { identity: '-', identityValidation: false, optionsForFile: () => ({ hardenedRuntime: false }) },
    ...(notary && { osxNotarize: notary }),
  });
  const app = path.join(dir, `${productName}.app`);
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
  // Gatekeeper's own opinion, so a release that people can't open is caught here.
  if (notary) execFileSync('spctl', ['--assess', '--type', 'execute', '--verbose', app], { stdio: 'inherit' });
  const zip = path.join('out', `Our-Pet-Sits-${version}-mac-${arch}.zip`);
  fs.rmSync(zip, { force: true });
  execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
  const how = notary ? 'signed and notarized' : MAC_SIGN_IDENTITY ? 'signed' : 'ad-hoc signature';
  console.log(`${dir} (${how})`);
}
