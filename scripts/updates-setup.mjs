// Makes the place on Cloudflare that the app gets its new versions from. It is public and holds only
// the app, in storage of its own: nothing here can reach the family's site or its photos.
//
//   npm run updates:setup -- --dry-run    says what it would do, and changes nothing
//   npm run updates:setup                 does it. Safe to run again
//
// See docs/releasing.md.
import fs from 'node:fs';
import path from 'node:path';
import { deploy, root, run, signIn, step, stop, storage } from './lib/cloudflare.mjs';

const config = path.join(root, 'updates', 'wrangler.jsonc');
const BUCKET = 'pet-sits-updates';

if (process.argv.includes('--dry-run')) {
  step('Checking what would be put up');
  const r = run(['deploy', '-c', config, '--dry-run']);
  if (!r.ok) stop('It isn’t ready:', r.text.trim());
  console.log(`  Fine. Run without --dry-run, this would:
    1. sign in to Cloudflare in your browser, if you aren’t already
    2. make storage called ${BUCKET}
    3. put up a small Worker called pet-sits-updates, which can only read from it
    4. write its address in .release.json, which git leaves out
  Nothing has been changed.`);
  process.exit();
}
signIn();
step('Looking for the storage for app versions');
storage(BUCKET);
step('Putting up the page they come from');
const feed = deploy(config);
if (!feed) stop('Cloudflare didn’t say what the address is. Look above for it, and put it in .release.json as "feed".');
fs.writeFileSync(path.join(root, '.release.json'), `${JSON.stringify({ feed }, null, 2)}\n`);
console.log(
  `\n${'='.repeat(64)}\nReady: ${feed}\n\nIt is empty until the first release, from the Release workflow in GitHub Actions.\n${'='.repeat(64)}`,
);
