// Stands in for photos/helper.swift, with a library made of invented pictures. The folder it is given has
// library.json: { may, afterAsking, offline, unsure, prints, sizes, durations, addFails, addLost, addNoCloud, addTaken,
// addDelay, items: [{ id, cloud, name, kind, taken, size, at, duration, file, away, print, hidden, unreadable }] }.
// A cloud id with no item is missing, unless it is in `unsure`: those Photos gives no clear answer for.
// `prints`, `sizes` and `durations` are keyed by the SHA-256 of a file's bytes, and a print is base64.
// It writes down everything it is asked in asked.txt, and it reads library.json again each time.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const dir = process.argv[2];
const file = path.join(dir, 'library.json');
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const stopped = new Set();
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
/** The print in `prints`, or one made from the sum, so the same bytes always give the same print. */
function printOf(lib, sum) {
  if (lib.prints?.[sum]) return lib.prints[sum];
  const parts = Array.from({ length: (17 * 16 * 4) / 32 }, (_, i) =>
    crypto.createHash('sha256').update(`${sum}${i}`).digest(),
  );
  return Buffer.concat(parts).toString('base64');
}
const isVideo = (name) => /\.(mov|mp4|m4v)$/i.test(name);
/** What the helper says about a file it is given by path. */
function fileFacts(lib, file) {
  const sum = sha(fs.readFileSync(file));
  const size = lib.sizes?.[sum] || [40, 30];
  if (isVideo(file)) return { duration: lib.durations?.[sum] ?? 3, size };
  return { rgba: printOf(lib, sum), size, animated: /\.gif$/i.test(file) };
}
/** As the helper's list: a time, a size either way up, or a length, with hidden ones only for `all`. */
function fits(q, i) {
  if (q.from !== undefined && q.until !== undefined && !(i.taken >= q.from && i.taken <= q.until)) return false;
  if (q.w !== undefined && q.h !== undefined) {
    const [w, h] = i.size || [];
    if (!((w === q.w && h === q.h) || (w === q.h && h === q.w))) return false;
  }
  if (q.dmin !== undefined && !(i.kind === 'video' && i.duration >= q.dmin && i.duration <= q.dmax)) return false;
  return !i.hidden || !!q.all;
}
readline
  .createInterface({ input: process.stdin })
  .on('line', async (line) => {
    const q = JSON.parse(line);
    fs.appendFileSync(path.join(dir, 'asked.txt'), `${line}\n`);
    const lib = read();
    const { n } = q;
    if (q.do === 'cancel') return stopped.add(q.which);
    if (q.do === 'crash') process.exit(1);
    if (q.do === 'may') return say({ n, done: true, may: lib.may });
    if (q.do === 'ask') {
      if (lib.may === 'ask') fs.writeFileSync(file, JSON.stringify({ ...lib, may: lib.afterAsking || 'yes' }));
      return say({ n, done: true, may: read().may });
    }
    // iCloud Drive: `cloud` is whether the folder is in it, and `hollow` the ends of the names that aren't here yet.
    if (q.do === 'cloud') return say({ n, done: true, cloud: !!lib.cloud, waiting: lib.waiting || 0 });
    if (q.do === 'fetched') return say({ n, done: true, here: !(lib.hollow || []).some((h) => q.path.endsWith(h)) });
    if (q.do === 'print' && q.path !== undefined) {
      try {
        return say({ n, done: true, ...fileFacts(lib, q.path) });
      } catch {
        return say({ n, error: 'failed' });
      }
    }
    // Adding, and the lists that look everywhere, need full access.
    if (q.do === 'add' && lib.may !== 'yes') return say({ n, error: 'denied', sure: true });
    if (lib.may !== 'yes' && lib.may !== 'some') return say({ n, error: 'denied' });
    if (q.all && lib.may !== 'yes') return say({ n, error: 'denied' });
    if (lib.silent) return;
    if (q.do === 'list') {
      const some = lib.items.filter((i) => fits(q, i)).slice(0, q.limit);
      for (let at = 0; at < some.length; at += 200) {
        await new Promise((r) => setTimeout(r, lib.slow || 0));
        if (stopped.has(n)) return say({ n, error: 'cancelled' });
        const items = some
          .slice(at, at + 200)
          .map(({ file: _f, away: _a, print: _p, hidden: _h, unreadable: _u, ...i }) => i);
        say({ n, of: some.length, items });
      }
      return say({ n, done: true, of: some.length });
    }
    if (q.do === 'clouds') {
      const ids = {};
      for (const i of lib.items) if (q.local.includes(i.id) && i.cloud) ids[i.id] = i.cloud;
      return say({ n, done: true, ids });
    }
    if (q.do === 'add') {
      // An add that takes this many ms.
      if (lib.addDelay) await new Promise((r) => setTimeout(r, lib.addDelay));
      if (lib.addFails) return say({ n, error: 'failed', sure: true });
      const k = lib.items.filter((i) => i.id.startsWith('added-')).length + 1;
      const copy = `added-${k}${path.extname(q.path)}`;
      fs.copyFileSync(q.path, path.join(dir, copy));
      const { size } = fileFacts(lib, q.path);
      const item = {
        id: `added-${k}`,
        cloud: `added-cloud-${k}`,
        name: q.name,
        kind: q.kind,
        size,
        taken: lib.addTaken ?? 0,
        file: copy,
      };
      fs.writeFileSync(file, JSON.stringify({ ...lib, items: [...lib.items, item] }));
      if (lib.addLost) return;
      return say({ n, done: true, local: item.id, ...(!lib.addNoCloud && { cloudId: item.cloud }) });
    }
    if (q.do === 'here') {
      const ids = {};
      const several = [];
      const missing = [];
      for (const c of q.cloud) {
        const all = lib.items.filter((i) => i.cloud === c);
        if (all.length === 1) ids[c] = all[0].id;
        if (all.length > 1) several.push(c);
        if (!all.length && !(lib.unsure || []).includes(c)) missing.push(c);
      }
      return say({ n, done: true, ids, several, missing });
    }
    const item = lib.items.find((i) => i.id === q.id);
    if (!item) return say({ n, error: 'gone' });
    if (q.do === 'print') {
      if (item.unreadable) return say({ n, error: 'failed' });
      return say({ n, done: true, rgba: item.print || printOf(lib, sha(fs.readFileSync(path.join(dir, item.file)))) });
    }
    if (item.away && q.do === 'original') {
      if (!q.net) return say({ n, error: 'away' });
      if (lib.offline) return say({ n, error: 'offline' });
      say({ n, part: 0.5 });
      await new Promise((r) => setTimeout(r, lib.slow || 0));
      if (stopped.has(n)) return say({ n, error: 'cancelled' });
    }
    fs.copyFileSync(path.join(dir, q.do === 'small' ? item.small || item.file : item.file), q.to);
    say({ n, done: true });
  })
  .on('close', () => process.exit(0));
