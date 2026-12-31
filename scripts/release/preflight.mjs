// Works out what the Release workflow makes, before anything is built, and stops it if it can't or shouldn't.
// Its first job runs it.
//
//   node scripts/release/preflight.mjs --dry-run    on a Mac: says what it would make from this checkout, and writes nothing
//   node scripts/release/preflight.mjs              in the workflow
//
// PETSITS_RELEASE_FEED says where the apps look. PETSITS_MISSING names the secrets that aren't set, with spaces
// between; the workflow works it out. GH_TOKEN lets gh read CI and the Releases. On a Mac, gh uses its own sign-in.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { feedFor } from '../../src/shared/updates.ts';
import { root, run, step, stop } from '../lib/cloudflare.mjs';
import { commitsBetween, isAncestor, versionTags } from '../lib/git.ts';
import { decide } from '../lib/preflight.ts';
import { ARCHES, BUCKET } from '../lib/release.ts';

const { values: how } = parseArgs({ options: { 'dry-run': { type: 'boolean' } } });
const dry = how['dry-run'];
const feed = (process.env.PETSITS_RELEASE_FEED || '').replace(/\/+$/, '');
if (!feed) stop('PETSITS_RELEASE_FEED isn’t set, so there is no telling what is out.');

const git = (args) => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) stop(`git ${args.join(' ')} failed:`, (r.stderr || '').trim());
  return r.stdout.trim();
};
const summary = (text) => {
  if (!dry && process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
};
/** Stops, and says why in the run's summary too. */
const halt = (...lines) => {
  summary(lines.join('\n'));
  stop(...lines);
};
// On a Mac, anything gh can't answer, signed in or not, is taken as the worst case.
const gh = (args) => {
  const r = spawnSync('gh', args, { cwd: root, encoding: 'utf8' });
  return {
    ok: r.status === 0,
    out: r.stdout || '',
    text: `${r.stdout || ''}${r.stderr || ''}${r.error?.message || ''}`,
  };
};
/** What to do when gh couldn't answer: stop in the workflow, or say so on a Mac. */
const unanswered = (what, r, worst) => {
  if (!dry) stop(`gh couldn’t read ${what}. It said:`, r.text.trim());
  console.log(`  gh couldn’t read ${what}, so this takes it as ${worst}.`);
};

step('Reading where main is');
let ref = process.env.GITHUB_REF;
let sha = process.env.GITHUB_SHA;
let tip;
if (dry) {
  sha = git(['rev-parse', 'HEAD']);
  ref = 'refs/heads/main';
  tip = sha;
} else {
  if (!ref || !sha) stop('This runs in the Release workflow. On a Mac, run it with --dry-run.');
  const r = gh(['api', 'repos/{owner}/{repo}/branches/main', '--jq', '.commit.sha']);
  if (!r.ok) unanswered('main’s tip', r);
  tip = r.out.trim();
}
console.log(
  `  ${ref} at ${sha.slice(0, 7)}${dry ? ' (a dry run counts this as main’s tip)' : `, main at ${tip.slice(0, 7)}`}`,
);

step('Reading the version tags');
let tags;
try {
  tags = versionTags(root).map((t) => ({ ...t, ancestor: isAncestor(t.sha, sha, root) }));
} catch (e) {
  halt('git couldn’t read the version tags, so nothing was worked out. It said:', e.message);
}
console.log(`  ${tags.length ? `newest v${tags[0].version}` : 'none'}`);
const seen = new Map();
const commits = (v) => {
  const key = v ?? '';
  if (!seen.has(key)) seen.set(key, commitsBetween(v ? `v${v}` : null, sha, root));
  return seen.get(key);
};

step('Reading what CI made of it');
let ci = 'none';
const checks = gh(['api', `repos/{owner}/{repo}/commits/${sha}/check-runs?check_name=check&per_page=100`]);
if (checks.ok) {
  const runs = (JSON.parse(checks.out).check_runs || []).filter((c) => c.name === 'check');
  // The latest run counts, so a re-run that passed makes up for one that failed.
  const last = runs.sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0];
  ci = !last ? 'none' : last.status === 'completed' && last.conclusion === 'success' ? 'success' : 'other';
} else if (/No commit found/i.test(checks.text)) ci = 'none';
else unanswered(`CI’s check on ${sha.slice(0, 7)}`, checks, 'not run');
console.log(`  check: ${ci === 'none' ? 'not run' : ci === 'success' ? 'passed' : 'not passed'}`);

step('Reading the newest tag’s Release');
const releases = {};
if (!tags.length) console.log('  There is no tag to read.');
else {
  const v = tags[0].version;
  const r = gh(['release', 'view', `v${v}`, '--json', 'isDraft,isPrerelease,assets']);
  if (r.ok) {
    const got = JSON.parse(r.out);
    releases[v] = { draft: got.isDraft, prerelease: got.isPrerelease, assets: got.assets.map((a) => a.name) };
  } else if (!/release not found/i.test(r.text)) unanswered(`the Release for v${v}`, r, 'missing');
  const it = releases[v];
  console.log(
    `  v${v}: ${!it ? 'no Release' : it.draft ? `a draft with ${it.assets.length} files` : it.prerelease ? 'a pre-release' : 'published'}`,
  );
}

step('Reading what is out now');
const out = {};
for (const arch of ARCHES) {
  const r = await fetch(feedFor(feed, arch), { cache: 'no-store' }).catch((e) => ({ status: e.message }));
  if (r.status === 404) out[arch] = null;
  else if (!r.ok) stop(`${feed} didn’t answer as it should (${r.status}).`);
  else {
    const list = await r.json().catch(() => stop(`The list for ${arch} is damaged.`));
    if (typeof list?.currentRelease !== 'string') stop(`The list for ${arch} is damaged.`);
    out[arch] = list.currentRelease;
  }
  console.log(`  ${arch}: ${out[arch] || 'nothing yet'}`);
}

let missing = [];
let cloudflare = true;
if (!dry) {
  missing = (process.env.PETSITS_MISSING || '').split(/\s+/).filter(Boolean);
  step('Checking Cloudflare');
  // Never a browser sign-in: a runner has no one to press Allow.
  for (const args of [
    ['whoami', '--json'],
    ['r2', 'bucket', 'info', BUCKET, '--json'],
  ]) {
    const r = run(args);
    if (r.ok) continue;
    cloudflare = false;
    console.log(`  wrangler ${args.join(' ')} failed. Cloudflare said:\n${r.text.trim()}`);
    break;
  }
  if (cloudflare) console.log(`  The token can see ${BUCKET}.`);
}

// The commits are only read from git as decide asks for them, so git failing shows up here.
let plan;
try {
  plan = decide({ ref, sha, tip, ci, tags, commits, releases, feed: out, missing, cloudflare });
} catch (e) {
  halt('git couldn’t read the commits since the version tags, so nothing was worked out. It said:', e.message);
}
if ('stop' in plan) halt(plan.stop);

const waiting =
  plan.waiting === 1
    ? ` The change merged since v${plan.version} goes out in the next run.`
    : plan.waiting
      ? ` The ${plan.waiting} changes merged since v${plan.version} go out in the next run.`
      : '';
const said =
  plan.mode === 'new'
    ? `This makes ${plan.version} from ${plan.sha.slice(0, 7)}.`
    : `v${plan.version} is unfinished, so this run finishes it, at ${plan.sha.slice(0, 7)}. ${plan.build ? 'It is built again, as its draft Release doesn’t have every file.' : 'Its draft Release has every file, so it isn’t built again.'}${waiting}`;
const left = plan.ignored.map((c) => `- ${c.sha.slice(0, 7)} ${c.subject}`).join('\n');
console.log(`\n${said}\n\n${plan.notes || 'There is nothing for the notes.\n'}`);
if (left) console.log(`These commits aren’t in the notes, as their titles aren’t conventional:\n${left}\n`);
// The notes bring their own headings.
summary(
  [
    `${said}\n`,
    plan.notes || 'There is nothing for the notes.\n',
    left && `## Not in the notes\n\nThese titles aren’t conventional:\n\n${left}\n`,
  ]
    .filter(Boolean)
    .join('\n'),
);
if (dry) console.log('This was a dry run. Nothing has been written.');
else if (process.env.GITHUB_OUTPUT) {
  const end = `NOTES_${crypto.randomBytes(16).toString('hex')}`;
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `mode=${plan.mode}\nversion=${plan.version}\nsha=${plan.sha}\nbuild=${plan.build}\nnotes<<${end}\n${plan.notes.trimEnd()}\n${end}\n`,
  );
}
