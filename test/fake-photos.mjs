// Stands in for photos/helper.swift, with a library made of invented pictures. The folder it is given has
// library.json: { may, afterAsking, offline, unsure, items: [{ id, cloud, name, kind, taken, size, at, file, away }] }.
// A cloud id with no item is missing, unless it is in `unsure`: those Photos gives no clear answer for.
// It writes down everything it is asked in asked.txt, and it reads library.json again each time.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const dir = process.argv[2];
const file = path.join(dir, 'library.json');
const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const stopped = new Set();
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
    if (lib.may !== 'yes' && lib.may !== 'some') return say({ n, error: 'denied' });
    if (lib.silent) return;
    if (q.do === 'list') {
      const some = lib.items.filter((i) => i.taken >= q.from && i.taken <= q.until);
      for (let at = 0; at < some.length; at += 200) {
        await new Promise((r) => setTimeout(r, lib.slow || 0));
        if (stopped.has(n)) return say({ n, error: 'cancelled' });
        say({ n, of: some.length, items: some.slice(at, at + 200).map(({ file: _f, away: _a, ...i }) => i) });
      }
      return say({ n, done: true, of: some.length });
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
