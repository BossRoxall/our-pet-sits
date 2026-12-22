// Puts the web site for friends on Cloudflare, or brings it up to date. Safe to run again:
// what is already there stays, and so does the publish key.
//
//   npm run site:setup                 everything
//   npm run site:setup -- --new-key    the same, with a new publish key; the old one stops working
//
// It signs in through the browser if nobody is signed in. See docs/publishing.md.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const config = path.join(root, 'site', 'wrangler.jsonc');
const BUCKET = 'our-pet-sits';
const SECRET = 'PUBLISH_KEY_HASH';
// PETSITS_WRANGLER is for the test, which must never reach the internet.
const wrangler =
  process.env.PETSITS_WRANGLER ||
  path.join(path.dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };

function run(args, { show = false, input, more = {} } = {}) {
  const r = spawnSync(process.execPath, [wrangler, ...args], {
    cwd: root,
    env: { ...env, ...more },
    encoding: 'utf8',
    input,
    stdio: show ? 'inherit' : [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  return { ok: r.status === 0, text: `${r.stdout || ''}${r.stderr || ''}`, out: r.stdout || '' };
}
function stop(...lines) {
  console.error(`\n${lines.join('\n')}\n`);
  process.exit(1);
}
const step = (text) => console.log(`\n- ${text}`);
const newKey = process.argv.includes('--new-key');

step('Signing in to Cloudflare');
if (!run(['whoami', '--json']).ok) {
  console.log('  Your browser will open. Sign in, and press Allow.');
  if (!run(['login', '--use-keyring'], { show: true }).ok || !run(['whoami', '--json']).ok)
    stop('That didn’t sign in. Nothing has been changed. Run this again when you are ready.');
}

step('Looking for the private storage');
const info = run(['r2', 'bucket', 'info', BUCKET, '--json']);
if (!info.ok) {
  const made = run(['r2', 'bucket', 'create', BUCKET]);
  if (/10042|not entitled|enable R2/i.test(made.text))
    stop(
      'R2, the storage, isn’t turned on for this account yet.',
      'Open https://dash.cloudflare.com, choose R2, and follow the steps there. It asks for a way to pay,',
      'even though this site is meant to stay inside the free amount. Then run this again.',
    );
  // It may have been there all along, with the question about it going wrong.
  if (!made.ok && !/10073|already exists|BucketConflict/i.test(made.text))
    stop('The storage couldn’t be made. Cloudflare said:', made.text.trim());
  console.log('  Ready.');
} else console.log('  Already there.');

step('Putting up the site');
console.log(
  '  If it asks to register a workers.dev subdomain, say yes. The name you choose becomes part of the address.',
);
const report = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'petsits-setup-')), 'report');
const up = run(['deploy', '-c', config], { show: true, more: { WRANGLER_OUTPUT_FILE_PATH: report } });
if (!up.ok) stop('The site couldn’t be put up. The reason is just above. It is safe to run this again.');
const lines = fs.existsSync(report) ? fs.readFileSync(report, 'utf8').split('\n').filter(Boolean) : [];
fs.rmSync(path.dirname(report), { recursive: true });
const targets = lines.map((l) => JSON.parse(l)).find((l) => l.type === 'deploy')?.targets || [];
// An address of one's own comes before the one Cloudflare gives.
const address = targets
  .map((t) => /(?:https:\/\/)?([\w.-]+\.[a-z]+)/i.exec(t)?.[1])
  .filter(Boolean)
  .sort((a, b) => Number(a.endsWith('.workers.dev')) - Number(b.endsWith('.workers.dev')))[0];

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
console.log(`The site is up.\n\n  Address:      ${address ? `https://${address}` : 'see the lines above'}`);
if (key) {
  console.log(`  Publish key:  ${key}`);
  console.log('\nThis is the only time the key is shown. In Our Pet Sits, open Publish and paste both in.');
  if (newKey && has) console.log('The key before it has stopped working.');
} else {
  console.log('  Publish key:  the same as before');
  console.log('\nIf nobody has it any more, make a new one: npm run site:setup -- --new-key');
}
console.log('='.repeat(64));
