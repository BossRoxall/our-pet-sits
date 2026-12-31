// Has Cloudflare serve the version before the current one again, so Macs that haven't updated yet don't.
// The Rollback workflow runs it. It deletes nothing.
//
//   node scripts/release/rollback.mjs --dry-run    says what it would do, and changes nothing
//   node scripts/release/rollback.mjs              does it
//
// PETSITS_RELEASE_FEED says where the apps look.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { feedFor, newest } from '../../src/shared/updates.ts';
import { run, signIn, step, stop } from '../lib/cloudflare.mjs';
import { ARCHES, BUCKET, KIND, rollback } from '../lib/release.ts';

const { values: how } = parseArgs({ options: { 'dry-run': { type: 'boolean' } } });
const feed = (process.env.PETSITS_RELEASE_FEED || '').replace(/\/+$/, '');
if (!feed) stop('PETSITS_RELEASE_FEED isn’t set, so there is nothing to go back on.');
const sum = (b) => crypto.createHash('sha256').update(b).digest('hex');
const get = (url) => fetch(url, { cache: 'no-store' }).catch((e) => ({ ok: false, status: e.message }));

step('Reading what is out now');
const now = {};
for (const arch of ARCHES) {
  const r = await get(feedFor(feed, arch));
  if (r.status === 404) stop(`There is no list of versions for ${arch} yet. Nothing has been changed.`);
  if (!r.ok) stop(`${feed} didn’t answer as it should (${r.status}). Nothing has been changed.`);
  now[arch] = await r.json().catch(() => stop(`The list for ${arch} is damaged. Nothing has been changed.`));
  if (!Array.isArray(now[arch]?.releases)) stop(`The list for ${arch} is damaged. Nothing has been changed.`);
  console.log(`  ${arch}: ${now[arch].currentRelease}`);
}
const versions = ARCHES.map((arch) => now[arch].currentRelease);
if (versions.some((v) => v !== versions[0]))
  stop(
    `The two kinds of Mac aren’t on the same version: ${ARCHES.map((a, i) => `${a}${i ? '' : ' is'} on ${versions[i]}`).join(', ')}.`,
    'Nothing has been changed.',
  );

step('Checking the version before is still there');
const lists = [];
for (const arch of ARCHES) {
  const back = rollback(now[arch]);
  if ('stop' in back) stop(back.stop, 'Nothing has been changed.');
  let to;
  try {
    newest(back.list, feedFor(feed, arch)); // what the app itself will ask of it
    to = back.list.releases.find((r) => r.version === back.to).updateTo;
  } catch (e) {
    stop(`The list for ${arch} can’t go back to ${back.to}: ${e.message} Nothing has been changed.`);
  }
  const r = await get(to.url);
  if (!r.ok || sum(new Uint8Array(await r.arrayBuffer())) !== to.sha256)
    stop(`${to.url} isn’t the ${back.to} that was sent out, or is gone. Nothing has been changed.`);
  console.log(`  ${arch}: ${back.to} is there`);
  lists.push({ arch, key: `mac/${arch}/releases.json`, ...back });
}
const { from } = lists[0];
// Each kind of Mac goes back to its own version before. They differ when one kind skipped a release.
const same = lists.every((l) => l.to === lists[0].to);
const to = same ? lists[0].to : '';
const serves = same
  ? `${to} again`
  : lists.map((l, i) => `${l.to}${i ? '' : ' again'} to ${KIND[l.arch]}`).join(', and ');
const said = `Cloudflare serves ${serves}. Macs already on ${from} stay on it until the next release. A Mac that downloaded ${from} but hasn’t restarted will still install it.`;
if (how['dry-run']) {
  console.log(`\nA real rollback would now send ${lists.map((l) => l.key).join(' and ')}, and then:\n${said}`);
  console.log('\nNothing has been changed.');
  process.exit();
}

signIn();
step(`Going back to ${lists.map((l) => `${l.to} for ${l.arch}`).join(' and ')}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petsits-rollback-'));
/** Sends a list and reads it back the way an app would. Says what went wrong, and whether it was sent, if anything did. */
const send = async (arch, key, list) => {
  const file = path.join(dir, `releases-${arch}.json`);
  fs.writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
  const r = run([
    'r2',
    'object',
    'put',
    `${BUCKET}/${key}`,
    '--file',
    file,
    '--content-type',
    'application/json',
    '--remote',
  ]);
  if (!r.ok) return { wrong: `${key} couldn’t be sent. Cloudflare said: ${r.text.trim()}` };
  const back = await get(`${feed}/${key}`);
  if (!back.ok || sum(new Uint8Array(await back.arrayBuffer())) !== sum(fs.readFileSync(file)))
    return { wrong: `${key} didn’t come back the way it was sent.`, sent: true };
};
for (const [i, { arch, key, list }] of lists.entries()) {
  const { wrong, sent } = (await send(arch, key, list)) || {};
  if (!wrong) {
    console.log(`  ${key}`);
    continue;
  }
  // So the two kinds of Mac don't stay on different versions.
  const undo = [];
  for (const done of lists.slice(0, sent ? i + 1 : i))
    undo.push((await send(done.arch, done.key, now[done.arch]))?.wrong);
  if (undo.some(Boolean))
    stop(
      wrong,
      ...undo.filter(Boolean),
      `The two kinds of Mac may now be on different versions. Look at ${feed} before running this again.`,
    );
  stop(
    wrong,
    `${undo.length ? 'What was sent has been put back as it was' : 'Nothing has been changed'}. It is safe to run this again.`,
  );
}
fs.rmSync(dir, { recursive: true });

console.log(`\n${said}\n`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${said}\n`);
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `from=${from}\nto=${to}\n`);
