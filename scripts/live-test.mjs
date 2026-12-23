// Tries the web site on Cloudflare itself, on a temporary site with invented data, then deletes it.
// It never touches the real one: every name here ends in -test, and it stops if they are taken.
//
//   node scripts/live-test.mjs              says what it would do
//   node scripts/live-test.mjs --rehearse   runs the tests against the stand-in on this computer
//   node scripts/live-test.mjs --go         does it, on the account that wrangler is signed in to
//   node scripts/live-test.mjs --clean      only deletes what an earlier one left behind
//
// Set PETSITS_APP to test a packaged app.
import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const NAME = 'our-pet-sits-test';
const root = path.join(import.meta.dirname, '..');
const wrangler = path.join(
  path.dirname(createRequire(import.meta.url).resolve('wrangler/package.json')),
  'bin',
  'wrangler.js',
);
const env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' };
const say = (s) => console.log(s);
function run(args, { input, more = {} } = {}) {
  const r = spawnSync(process.execPath, [wrangler, ...args], {
    cwd: root,
    env: { ...env, ...more },
    encoding: 'utf8',
    input,
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  return { ok: r.status === 0, text: `${r.stdout || ''}${r.stderr || ''}` };
}
function must(what, args, o) {
  const r = run(args, o);
  if (!r.ok) throw new Error(`${what}: ${r.text.trim().slice(-1500)}`);
  say(`- ${what}`);
  return r;
}
const mine = (name) => {
  if (name !== NAME) throw new Error(`Refusing to touch ${name}`);
  return name;
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-live-test-')); // only its owner can read it
const config = path.join(work, 'wrangler.jsonc');
function writeConfig() {
  let s = fs.readFileSync(path.join(root, 'site', 'wrangler.jsonc'), 'utf8');
  for (const [from, to] of [
    ['"name": "our-pet-sits"', `"name": "${NAME}"`],
    ['"bucket_name": "our-pet-sits"', `"bucket_name": "${NAME}"`],
    ['"src/worker.ts"', JSON.stringify(path.join(root, 'site', 'src', 'worker.ts'))],
    ['"../node_modules/wrangler/config-schema.json"', '""'],
  ]) {
    if (s.split(from).length !== 2) throw new Error(`site/wrangler.jsonc has changed: ${from}`);
    s = s.replace(from, to);
  }
  if (s.includes('"our-pet-sits"')) throw new Error('The real name is still in there.');
  fs.writeFileSync(config, s, { mode: 0o600 });
}
const bucketThere = () => {
  const r = run(['r2', 'bucket', 'list']);
  if (!r.ok) throw new Error(`Couldn't list the buckets: ${r.text}`);
  return new RegExp(`^name:\\s+${NAME}\\s*$`, 'm').test(r.text);
};
const workerThere = () => {
  const r = run(['deployments', 'list', '--name', NAME]);
  if (r.ok) return true;
  if (/10007|does not exist|not found/i.test(r.text)) return false;
  throw new Error(`Couldn't ask about the Worker: ${r.text}`);
};

let at = '';
let key = '';
async function order(what, body) {
  const [method, to] = what.split(' ');
  const r = await fetch(`${at}/_publish${to}`, {
    method,
    headers: { authorization: `Bearer ${key}`, 'user-agent': 'OurPetSits/test' },
    body: body && JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${what}: ${r.status}`);
  return r.json();
}
/** As it was when it was new. */
async function wipe() {
  await order('POST /offline');
  for (;;) {
    const { files } = await order('GET /files');
    if (!files.length) break;
    await order('POST /delete', { files: files.slice(0, 500).map((f) => f.path) });
  }
  // The site's memory of itself is the one thing it never deletes.
  must('emptied the test storage', ['r2', 'object', 'delete', `${mine(NAME)}/state.json`, '--remote']);
  await new Promise((ok) => setTimeout(ok, 3000));
}
async function clean() {
  const wrong = [];
  const attempt = async (f) => {
    try {
      await f();
    } catch (e) {
      wrong.push(e.message);
    }
  };
  if (at && key) await attempt(wipe);
  if (workerThere())
    await attempt(() =>
      must('deleted the test Worker, its secret and its counter', ['delete', '--name', mine(NAME), '--force']),
    );
  if (bucketThere()) await attempt(() => must('deleted the test storage', ['r2', 'bucket', 'delete', mine(NAME)]));
  const left = [workerThere() && 'Worker', bucketThere() && 'bucket'].filter(Boolean);
  if (left.length) say(`STILL THERE: the ${left.join(' and the ')} called ${NAME}.\n${wrong.join('\n')}`);
  else say(`Nothing called ${NAME} is left.`);
  return !left.length;
}
const tests = (file, only, more = {}) =>
  new Promise((ok) => {
    const args = ['--test', '--test-reporter=spec', ...(only ? [`--test-name-pattern=${only}`] : []), file];
    const p = spawn(process.execPath, args, { cwd: root, env: { ...env, ...more }, stdio: 'inherit' });
    p.on('close', (code) => ok(code === 0));
  });
const STEPS = [
  ['test/e2e/publish.test.ts', 'when publishing goes wrong'],
  ['test/e2e/publish.test.ts', 'publishing, changing'],
  ['test/live/app.test.ts', ''],
  ['test/live/live.test.ts', ''],
];

/** What Cloudflare says each request took, against the 10 ms that the free plan gives. */
function times(file) {
  const text = fs.readFileSync(file, 'utf8');
  const all = text
    .split(/\n(?=\{)/)
    .flatMap((s) => {
      try {
        return [JSON.parse(s)];
      } catch {
        return [];
      }
    })
    .filter((x) => x.event?.request);
  const cpu = all.map((x) => x.cpuTime ?? 0).sort((a, b) => a - b);
  const bad = all.filter((x) => !['ok', 'canceled', 'responseStreamDisconnected'].includes(x.outcome));
  say(
    `\nRequests seen: ${all.length}. CPU ms: middle ${cpu[cpu.length >> 1]}, 99 in 100 under ${cpu[Math.floor(cpu.length * 0.99)]}, most ${cpu.at(-1)}. Stopped or failed: ${bad.length}`,
  );
  const by = new Map();
  for (const x of all) {
    const p = new URL(x.event.request.url).pathname;
    const what = `${x.event.request.method} ${p.startsWith('/_publish') ? p : p === '/' || p === '/enter' ? p : `/${p.split('/')[1]}/...`}`;
    by.set(what, [...(by.get(what) || []), x.cpuTime ?? 0]);
  }
  for (const [what, ms] of [...by].sort((a, b) => Math.max(...b[1]) - Math.max(...a[1])).slice(0, 8))
    say(`  ${what}: ${ms.length} times, most ${Math.max(...ms)} ms`);
  for (const x of bad.slice(0, 5))
    say(`  ${x.outcome}: ${x.event.request.method} ${new URL(x.event.request.url).pathname}`);
}

async function go() {
  if (workerThere() || bucketThere())
    throw new Error(`There is already something called ${NAME}. Look at it, then use --clean.`);
  let good = true;
  let tail;
  try {
    must('made the test storage', ['r2', 'bucket', 'create', mine(NAME)]);
    const report = path.join(work, 'report');
    must('put up the test site', ['deploy', '-c', config], { more: { WRANGLER_OUTPUT_FILE_PATH: report } });
    const host = /our-pet-sits-test\.[\w-]+\.workers\.dev/.exec(fs.readFileSync(report, 'utf8'))?.[0];
    if (!host) throw new Error('It has no address.');
    const secret = `petsits_${crypto.randomBytes(32).toString('base64url')}`;
    must('gave it a key of its own', ['secret', 'put', 'PUBLISH_KEY_HASH', '-c', config], {
      input: crypto.createHash('sha256').update(secret).digest('hex'),
    });
    at = `https://${host}`;
    key = secret;
    say(`- it is at ${at}`);
    // A new address takes a moment to work everywhere.
    let ready = 0;
    for (let i = 0; i < 60 && ready < 5; i++) {
      ready = await order('GET /status').then(
        () => ready + 1,
        () => 0,
      );
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    if (ready < 5) throw new Error('It never answered.');
    const log = path.join(work, 'tail');
    tail = spawn(process.execPath, [wrangler, 'tail', NAME, '--format', 'json'], {
      cwd: root,
      env,
      stdio: ['ignore', fs.openSync(log, 'w', 0o600), 'ignore'],
    });
    await new Promise((ok) => setTimeout(ok, 5000));
    for (const [n, [file, only]] of STEPS.entries()) {
      if (n) await wipe();
      say(`\n== ${file} ${only}`);
      const ok = await tests(file, only, { PETSITS_LIVE_SITE: at, PETSITS_LIVE_KEY: key, PETSITS_WAIT: '25' });
      good &&= ok;
    }
    await new Promise((ok) => setTimeout(ok, 5000));
    tail.kill('SIGINT');
    times(log);
  } catch (e) {
    good = false;
    say(`\nStopped: ${e.message}`);
  } finally {
    tail?.kill('SIGINT');
    say('\nClearing up');
    good = (await clean()) && good;
  }
  return good;
}

let good = true;
try {
  writeConfig();
  if (process.argv.includes('--go')) good = await go();
  else if (process.argv.includes('--clean')) good = await clean();
  else if (process.argv.includes('--rehearse')) {
    for (const [file, only] of STEPS) good = (await tests(file, only)) && good;
  } else
    say(
      `It would make a Worker and an R2 bucket, both called ${NAME}, with a key of their own that is never shown.\nThen it would run these on them, with invented data, and delete both:\n${STEPS.map((s) => `  ${s.join(' ')}`).join('\n')}\nTo do it: node scripts/live-test.mjs --go`,
    );
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
process.exitCode = good ? 0 : 1;
