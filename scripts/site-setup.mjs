// Puts the web site for friends on Cloudflare, or brings it up to date. Safe to run again:
// what is already there stays, and so does the publish key.
//
//   npm run site:setup                 everything
//   npm run site:setup -- --new-key    the same, with a new publish key; the old one stops working
//
// It signs in through the browser if nobody is signed in. See docs/publishing.md.
import crypto from 'node:crypto';
import path from 'node:path';
import { deploy, root, run, signIn, step, stop, storage } from './lib/cloudflare.mjs';

const config = path.join(root, 'site', 'wrangler.jsonc');
const SECRET = 'PUBLISH_KEY_HASH';
const newKey = process.argv.includes('--new-key');

signIn();
step('Looking for the private storage');
storage('our-pet-sits');
step('Putting up the site');
const address = deploy(config);

step('Looking for the publish key');
const list = run(['secret', 'list', '-c', config, '--format', 'json']);
if (!list.ok)
  stop('Cloudflare didn’t say whether there is a key already, so nothing was changed. Run this again.', list.text);
const has = JSON.parse(list.out.slice(list.out.indexOf('['))).some((s) => s.name === SECRET);
let key = '';
if (!has || newKey) {
  // Cloudflare gets only a fingerprint, which can check the key and can't be turned back into it.
  key = `petsits_${crypto.randomBytes(32).toString('base64url')}`;
  const hash = crypto.createHash('sha256').update(key).digest('hex');
  const put = run(['secret', 'put', SECRET, '-c', config], { input: hash });
  if (!put.ok) stop('The key couldn’t be set. Cloudflare said:', put.text.trim());
}

console.log(`\n${'='.repeat(64)}`);
console.log(`The site is up.\n\n  Address:      ${address || 'see the lines above'}`);
if (key) {
  console.log(`  Publish key:  ${key}`);
  console.log('\nThis is the only time the key is shown. In Our Pet Sits, open Publish and paste both in.');
  if (newKey && has) console.log('The key before it has stopped working.');
} else {
  console.log('  Publish key:  the same as before');
  console.log('\nIf nobody has it any more, make a new one: npm run site:setup -- --new-key');
}
console.log('='.repeat(64));
