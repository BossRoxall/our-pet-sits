// Measures CPU and memory over all of the app's processes.
// Usage: PETSITS_DIR=<a copy> PERF_PLACE=<place with many photos> \
//   node scripts/perf.mjs <app folder> <new user data folder> [minutes for the long run]

import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { _electron } from 'playwright-core';

const [appDir, userData, long = '10'] = process.argv.slice(2);
if (
  !process.env.PETSITS_DIR ||
  path.resolve(process.env.PETSITS_DIR) === path.join(process.env.HOME, 'Documents', 'PetSits')
)
  throw new Error('Point PETSITS_DIR at a copy');
if (!process.env.PERF_PLACE) throw new Error('Set PERF_PLACE');
const electron = createRequire(path.resolve(appDir, 'package.json'))('electron');
const app = await _electron.launch({
  executablePath: electron,
  args: [path.resolve(appDir), `--user-data-dir=${path.resolve(userData)}`],
  env: { ...process.env, PETSITS_BACKGROUND: '1' },
});
const page = await app.firstWindow();
await page.waitForSelector('main');
const wait = (s) => new Promise((ok) => setTimeout(ok, s * 1000));
const secs = (t) => t.split(':').reduce((a, b) => a * 60 + Number(b), 0);
const mb = (s) => {
  const m = /([\d.]+)([BKMG])/.exec(s);
  return Number(m[1]) * { B: 1e-6, K: 1 / 1024, M: 1, G: 1024 }[m[2]];
};
async function sample() {
  const pids = await app.evaluate(({ app }) => app.getAppMetrics().map((m) => m.pid));
  const cpu = execFileSync('ps', ['-o', 'time=', '-p', pids.join(',')], { encoding: 'utf8' })
    .trim()
    .split('\n')
    .map((s) => secs(s.trim()))
    .reduce((a, b) => a + b, 0);
  const top = execFileSync('top', ['-l', '1', '-stats', 'pid,mem', ...pids.flatMap((p) => ['-pid', String(p)])], {
    encoding: 'utf8',
  });
  const mem = top
    .split('\n')
    .map((l) => /^\s*(\d+)\*?\s+([\d.]+[BKMG])/.exec(l))
    .filter((m) => m && pids.includes(Number(m[1])))
    .reduce((a, m) => a + mb(m[2]), 0);
  return { at: Date.now(), cpu, mem };
}
const rows = [];
async function during(name, seconds, fn = () => wait(seconds)) {
  const a = await sample();
  await fn();
  const b = await sample();
  const row = {
    name,
    seconds: Math.round((b.at - a.at) / 1000),
    cpu: +(((b.cpu - a.cpu) / ((b.at - a.at) / 1000)) * 100).toFixed(1),
    mb: Math.round(b.mem),
  };
  rows.push(row);
  console.log(JSON.stringify(row));
}
const nav = (t) => page.locator('.bar nav button', { hasText: t }).click();
const scrollSit = async () => {
  await nav('Timeline');
  await page.locator('button.row', { hasText: process.env.PERF_PLACE }).first().click();
  await page.waitForSelector('.tile');
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    const done = await page.evaluate(() => {
      const m = document.querySelector('.scroller') || document.querySelector('main');
      const was = m.scrollTop;
      m.scrollBy(0, 260);
      return m.scrollTop === was;
    });
    if (done)
      await page.evaluate(() => {
        (document.querySelector('.scroller') || document.querySelector('main')).scrollTop = 0;
      });
    await wait(0.1);
  }
};
const play = () => page.locator('button', { hasText: 'Play the journey' }).click();
await wait(8);
console.log('visible:', await page.evaluate(() => document.visibilityState));
await during('idle on the globe', 20);
await nav('Timeline');
await wait(8);
await during('idle on the timeline', 20);
await nav('Globe');
await wait(3);
await play();
await during('playing the journey', 40);
await nav('Timeline');
await during('scrolling a big sit, first time', 20, scrollSit);
await during('scrolling a big sit, again', 20, scrollSit);
await wait(5);
await during('idle in the sit', 20);
await nav('Globe');
await wait(6);
const until = Date.now() + Number(long) * 60000;
let n = 0;
while (Date.now() < until) {
  await play();
  await during(`long run ${++n}: journey`, 60);
  await scrollSit();
  await nav('Globe');
  await wait(5);
}
await during('idle on the globe, at the end', 20);
console.log('TOTAL', JSON.stringify(rows));
await app.close();
