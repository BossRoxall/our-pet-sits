import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { tempDir } from '../tmp.ts';
import { sha } from './stand-in.ts';

const root = path.join(import.meta.dirname, '..', '..');

test('setting up: stops where a person is needed, and running it again keeps the key', (t) => {
  const dir = tempDir(t, 'pets-setup-');
  const file = path.join(dir, 'account.json');
  const account = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const start = { signedIn: false, r2: false, bucket: false, deploys: 0, secrets: {}, ran: [] };
  fs.writeFileSync(file, JSON.stringify(start));
  // Signing in here is the browser way, which a runner's CI variable turns off.
  const { CI: _, ...outside } = process.env;
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, ['scripts/site-setup.mjs', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {
        ...outside,
        PETSITS_WRANGLER: path.join(import.meta.dirname, 'fake-wrangler.mjs'),
        FAKE_ACCOUNT: file,
      },
    });
    return { code: r.status, text: r.stdout + r.stderr, key: /petsits_[\w-]{43}/.exec(r.stdout)?.[0] };
  };

  const first = run();
  assert.equal(first.code, 1);
  assert.match(first.text, /R2, the storage, isn’t turned on/);
  assert.equal(account().deploys, 0);
  fs.writeFileSync(file, JSON.stringify({ ...account(), r2: true }));

  const second = run();
  assert.equal(second.code, 0, second.text);
  assert.match(second.text, /https:\/\/pet-sits\.example\.workers\.dev/);
  assert.equal(account().secrets.PUBLISH_KEY_HASH, sha(second.key!));
  assert.ok(!JSON.stringify(account()).includes(second.key!), 'the key itself never goes to Cloudflare');

  const again = run();
  assert.equal(again.code, 0);
  assert.equal(again.key, undefined);
  assert.equal(account().secrets.PUBLISH_KEY_HASH, sha(second.key!));

  const changed = run('--new-key');
  assert.notEqual(changed.key, second.key);
  assert.equal(account().secrets.PUBLISH_KEY_HASH, sha(changed.key!));
});
