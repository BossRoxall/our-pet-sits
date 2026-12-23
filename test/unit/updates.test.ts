import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { manifest, old } from '../../scripts/lib/release.ts';
import { findRoot, missingDrive } from '../../src/main/library.ts';
import { type Feed, feedFor, newer, newest } from '../../src/shared/updates.ts';
import { makeFamily } from './family.ts';

test('a version is newer only when it comes later', () => {
  for (const [a, b] of [
    ['0.8.1', '0.8.0'],
    ['0.10.0', '0.9.9'],
    ['1.0.0', '0.99.99'],
  ]) {
    assert.ok(newer(a, b), `${a} after ${b}`);
    assert.ok(!newer(b, a), `${b} not after ${a}`);
  }
  assert.ok(!newer('0.8.0', '0.8.0'));
  assert.ok(!newer('nonsense', '0.8.0'));
  assert.ok(!newer('9.0.0-beta', '0.8.0'));
});

test('the list of versions: made for an app, and refused if it is odd', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-feed-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const zip = path.join(dir, 'a.zip');
  fs.writeFileSync(zip, 'the app');
  const feed = 'https://updates.example';
  const from = feedFor(feed, 'arm64');
  assert.equal(from, 'https://updates.example/mac/arm64/releases.json');
  const make = (version: string, before?: Feed) => manifest({ feed, arch: 'arm64', version, zip, before });
  const one = make('1.0.0');
  const two = make('1.1.0', one);
  const three = make('1.2.0', two);
  assert.equal(newest(three, from), '1.2.0');
  assert.deepEqual(
    three.releases.map((r) => r.version),
    ['1.2.0', '1.1.0'],
  );
  assert.deepEqual(old(two, three), ['1.0.0']);
  assert.equal(three.releases[0].updateTo.size, 7);

  const change = (part: object) => ({
    ...one,
    releases: [{ version: '1.0.0', updateTo: { ...one.releases[0].updateTo, ...part } }],
  });
  assert.throws(() => newest(change({ url: 'https://elsewhere.example/a.zip' }), from), /unexpected/);
  assert.throws(() => newest(change({ sha256: '' }), from), /fingerprint/);
  assert.throws(() => newest(change({ version: '2.0.0' }), from), /damaged/);
  for (const bad of [null, {}, [], 'x', { currentRelease: '1.0.0' }]) assert.throws(() => newest(bad, from));
});

test('the PetSits folder is found from what someone is likely to pick', (t) => {
  const f = makeFamily();
  const drive = fs.mkdtempSync(path.join(os.tmpdir(), 'pets-drive-'));
  t.after(() => [f.root, drive].forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  assert.equal(findRoot(f.root), f.root);
  assert.equal(findRoot(f.timeline), f.root);
  assert.equal(findRoot(drive), null);
  fs.cpSync(f.root, path.join(drive, 'PetSits'), { recursive: true });
  assert.equal(findRoot(drive), path.join(drive, 'PetSits'));
  fs.renameSync(path.join(drive, 'PetSits'), path.join(drive, 'OurPetSits'));
  assert.equal(findRoot(drive), path.join(drive, 'OurPetSits'));
  assert.equal(missingDrive('/Volumes/No such drive 4711/PetSits'), 'No such drive 4711');
  assert.equal(missingDrive(f.root), undefined);
});
