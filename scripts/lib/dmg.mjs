// The disk image that the app is first installed from: a window with the app, an arrow and Applications.
// build/dmg/ holds how Finder should show it. The name of the disk is part of that, so both go together.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const looks = path.join(import.meta.dirname, '..', '..', 'build', 'dmg');

export function makeDmg(app, file) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'petsits-dmg-'));
  try {
    execFileSync('ditto', [app, path.join(dir, path.basename(app))]);
    fs.symlinkSync('/Applications', path.join(dir, 'Applications'));
    fs.mkdirSync(path.join(dir, '.background'));
    fs.copyFileSync(path.join(looks, 'background.tiff'), path.join(dir, '.background', 'background.tiff'));
    fs.copyFileSync(path.join(looks, 'window.ds_store'), path.join(dir, '.DS_Store'));
    fs.rmSync(file, { force: true });
    execFileSync(
      'hdiutil',
      ['create', '-volname', 'Our Pet Sits', '-srcfolder', dir, '-fs', 'HFS+', '-format', 'ULFO', '-quiet', file],
      { stdio: 'inherit' },
    );
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}
