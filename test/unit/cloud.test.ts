import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Cloud, mayBeInCloud } from '../../src/main/cloud.ts';
import { Photos } from '../../src/main/photos.ts';
import { stopAtEnd, tempDir } from '../tmp.ts';

const FAKE = path.join(import.meta.dirname, '..', 'fake-photos.mjs');

test('only some places can be in iCloud Drive', () => {
  const is = (p: string) => mayBeInCloud(path.join('/Users/someone', p), '/Users/someone');
  assert.ok(is('Documents/PetSits'));
  assert.ok(is('Desktop/OurPetSits'));
  assert.ok(is('Library/Mobile Documents/com~apple~CloudDocs/PetSits'));
  assert.ok(!is('OurPetSits'));
  assert.ok(!is('DocumentsOld/PetSits'));
  assert.ok(!mayBeInCloud('/Volumes/Red drive/PetSits', '/Users/someone'));
});

test('files that aren’t here yet are waited for, but not for ever', async (t) => {
  const home = tempDir(t, 'pets-cloud-');
  const was = process.env.HOME;
  stopAtEnd(t, () => {
    if (was === undefined) delete process.env.HOME;
    else process.env.HOME = was;
  });
  process.env.HOME = home;
  const root = path.join(home, 'Documents', 'OurPetSits');
  fs.mkdirSync(root, { recursive: true });
  const set = (o: object) => fs.writeFileSync(path.join(home, 'library.json'), JSON.stringify({ may: 'no', ...o }));
  const photos = new Photos([process.execPath, FAKE, home]);
  stopAtEnd(t, () => photos.stop());
  const cloud = new Cloud(photos, 600);
  set({ cloud: false, waiting: 3 });
  assert.equal(await cloud.open(root), 0);
  assert.equal(cloud.is, false);
  await cloud.ready('/anything'); // nothing to wait for
  set({ cloud: true, waiting: 3, hollow: ['a.jpg', 'never.jpg'] });
  assert.equal(await cloud.open(root, 100), 3);
  assert.equal(cloud.is, true);
  setTimeout(() => set({ cloud: true, waiting: 0, hollow: ['never.jpg'] }), 200);
  await cloud.ready(path.join(root, 'a.jpg'));
  assert.equal(await cloud.open(root), 0);
  await assert.rejects(cloud.ready(path.join(root, 'never.jpg')), /still in iCloud/);
  // Without the helper, as on Windows, everything goes on as usual.
  assert.equal(await new Cloud(null).open(root), 0);
});
