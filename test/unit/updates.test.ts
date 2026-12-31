import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { createPackage } from '@electron/asar';
import { checkSums, manifest, old, rollback, strays, sums } from '../../scripts/lib/release.ts';
import { findRoot, missingDrive, onOtherDrive } from '../../src/main/library.ts';
import { type Feed, feedFor, newer, newest, nextState } from '../../src/shared/updates.ts';
import { tempDir } from '../tmp.ts';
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

test('a finished check says when', () => {
  const was = { is: 'latest', checked: '2026-12-01T10:00:00.000Z' } as const;
  const now = '2026-12-24T09:00:00.000Z';
  for (const next of [{ is: 'latest' }, { is: 'getting', version: '9.9.9' }, { is: 'failed' }] as const)
    assert.equal(nextState(was, next, now).checked, now, next.is);
  for (const next of [{ is: 'checking' }, { is: 'ready', version: '9.9.9' }] as const)
    assert.equal(nextState(was, next, now).checked, was.checked, next.is);
  assert.equal(nextState({ is: 'idle' }, { is: 'checking' }, now).checked, undefined);
  assert.equal(nextState(was, { is: 'getting', version: '9.9.9' }, now).version, '9.9.9');
});

test('the list of versions: made for an app, and refused if it is odd', (t) => {
  const dir = tempDir(t, 'pets-feed-');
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

test('the fingerprints of a release: written once, and checked against the files', (t) => {
  const dir = tempDir(t, 'pets-sums-');
  const names = ['a.zip', 'b.dmg'];
  for (const n of names) fs.writeFileSync(path.join(dir, n), n);
  const text = sums(dir, names);
  assert.match(text, /^[0-9a-f]{64} {2}a\.zip\n[0-9a-f]{64} {2}b\.dmg\n$/);
  assert.deepEqual(checkSums(dir, text), []);
  fs.writeFileSync(path.join(dir, 'b.dmg'), 'changed');
  assert.deepEqual(checkSums(dir, text), ['b.dmg']);
  assert.deepEqual(checkSums(dir, `${text}${'0'.repeat(64)}  gone.zip\n`), ['b.dmg', 'gone.zip']);
});

test('a rollback goes back one version, keeps both, and only once', () => {
  const e = (version: string) => ({
    version,
    updateTo: { version, name: version, pub_date: '', url: '', sha256: '', size: 1 },
  });
  const back = rollback({ currentRelease: '0.11.0', releases: [e('0.11.0'), e('0.10.0')] });
  assert.ok(!('stop' in back));
  assert.equal(back.from, '0.11.0');
  assert.equal(back.to, '0.10.0');
  assert.equal(back.list.currentRelease, '0.10.0');
  assert.deepEqual(
    back.list.releases.map((r) => r.version),
    ['0.11.0', '0.10.0'],
  );
  // The highest one below, whatever order the list is in.
  const mixed = rollback({ currentRelease: '0.11.0', releases: [e('0.9.0'), e('0.11.0'), e('0.10.0')] });
  assert.equal('to' in mixed && mixed.to, '0.10.0');
  const again = rollback(back.list);
  assert.ok('stop' in again && again.stop);
});

test('the PetSits folder is found from what someone is likely to pick', (t) => {
  const f = makeFamily(t);
  const drive = tempDir(t, 'pets-drive-');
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

test('a folder is on another drive only where its links lead there', () => {
  const links: Record<string, string> = {
    '/Users/ann/PetSits': '/Volumes/Photos drive/PetSits',
    '/Volumes/Macintosh HD/Users/ann/PetSits': '/Users/ann/PetSits',
  };
  const real = (p: string) => links[p] ?? p;
  assert.equal(onOtherDrive('/Users/ann/PetSits', real), true, 'a home folder that points at a drive');
  assert.equal(onOtherDrive('/Volumes/Macintosh HD/Users/ann/PetSits', real), false, 'the Mac’s own disk');
  assert.equal(onOtherDrive('/Volumes/Photos drive/PetSits', real), true);
  assert.equal(onOtherDrive('/Users/bob/PetSits', real), false);
  const gone = () => {
    throw new Error('ENOENT');
  };
  assert.equal(onOtherDrive('/Volumes/Unplugged/PetSits', gone), true, 'a drive that isn’t connected');
});

test('strays looks for the home path, not the bare user name', async (t) => {
  const build = async (text: string) => {
    const src = tempDir(t, 'strays-src-');
    fs.mkdirSync(path.join(src, 'dist'));
    fs.writeFileSync(path.join(src, 'package.json'), '{}');
    fs.writeFileSync(path.join(src, 'dist/main.js'), text);
    const app = path.join(tempDir(t, 'strays-app-'), 'X.app');
    fs.mkdirSync(path.join(app, 'Contents/Resources'), { recursive: true });
    await createPackage(src, path.join(app, 'Contents/Resources/app.asar'));
    return app;
  };
  assert.deepEqual(strays(await build('a pragma the runner owns'), '/Users/runner'), []);
  const found = strays(await build('/Users/runner/work/x'), '/Users/runner');
  assert.equal(found.length, 1);
  assert.ok(found[0].endsWith('names this computer or its user'));
});
