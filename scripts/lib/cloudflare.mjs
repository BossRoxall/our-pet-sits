// What the setup and release commands share: running Cloudflare's own command, and the steps both setups need.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

export const root = path.join(import.meta.dirname, '..', '..');
// PETSITS_WRANGLER is for the tests, which must never reach the internet.
const wrangler =
  process.env.PETSITS_WRANGLER ||
  path.join(path.dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
// Wrangler has no use for a GitHub token, so it never gets one.
const { GH_TOKEN, GITHUB_TOKEN, ...rest } = process.env;
const env = { ...rest, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };

export function run(args, { show = false, input, more = {} } = {}) {
  const r = spawnSync(process.execPath, [wrangler, ...args], {
    cwd: root,
    env: { ...env, ...more },
    encoding: 'utf8',
    input,
    stdio: show ? 'inherit' : [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  return { ok: r.status === 0, text: `${r.stdout || ''}${r.stderr || ''}`, out: r.stdout || '' };
}
export function stop(...lines) {
  console.error(`\n${lines.join('\n')}\n`);
  process.exit(1);
}
export const step = (text) => console.log(`\n- ${text}`);

export function signIn() {
  step('Signing in to Cloudflare');
  if (run(['whoami', '--json']).ok) return;
  // A runner has no browser, and no person to press Allow.
  if (process.env.CI) stop('Cloudflare didn’t accept CLOUDFLARE_API_TOKEN.');
  console.log('  Your browser will open. Sign in, and press Allow.');
  if (!run(['login', '--use-keyring'], { show: true }).ok || !run(['whoami', '--json']).ok)
    stop('That didn’t sign in. Nothing has been changed. Run this again when you are ready.');
}
export function storage(bucket) {
  if (run(['r2', 'bucket', 'info', bucket, '--json']).ok) return console.log('  Already there.');
  const made = run(['r2', 'bucket', 'create', bucket]);
  if (/10042|not entitled|enable R2/i.test(made.text))
    stop(
      'R2, the storage, isn’t turned on for this account yet.',
      'Open https://dash.cloudflare.com, choose R2, and follow the steps there. It asks for a way to pay,',
      'even though this is meant to stay inside the free amount. Then run this again.',
    );
  // It may have been there all along, with the question about it going wrong.
  if (!made.ok && !/10073|already exists|BucketConflict/i.test(made.text))
    stop('The storage couldn’t be made. Cloudflare said:', made.text.trim());
  console.log('  Ready.');
}
/** Puts a Worker up, and gives its address if Cloudflare said what it is. */
export function deploy(config) {
  console.log(
    '  If it asks to register a workers.dev subdomain, say yes. The name you choose becomes part of the address.',
  );
  const report = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'petsits-setup-')), 'report');
  const up = run(['deploy', '-c', config], { show: true, more: { WRANGLER_OUTPUT_FILE_PATH: report } });
  if (!up.ok) stop('It couldn’t be put up. The reason is just above. It is safe to run this again.');
  const lines = fs.existsSync(report) ? fs.readFileSync(report, 'utf8').split('\n').filter(Boolean) : [];
  fs.rmSync(path.dirname(report), { recursive: true });
  const targets = lines.map((l) => JSON.parse(l)).find((l) => l.type === 'deploy')?.targets || [];
  // An address of one's own comes before the one Cloudflare gives.
  const host = targets
    .map((t) => /(?:https:\/\/)?([\w.-]+\.[a-z]+)/i.exec(t)?.[1])
    .filter(Boolean)
    .sort((a, b) => Number(a.endsWith('.workers.dev')) - Number(b.endsWith('.workers.dev')))[0];
  return host && `https://${host}`;
}
