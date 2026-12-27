// Compiles photos/helper.swift, the small program that can look at the Photos library.
// It needs Xcode's command line tools. docs/photos-library.md says what it's for.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const HELPER = 'photos-helper';
export const WHY =
  'Our Pet Sits shows your photos beside your stories. It adds a photo to Photos only when you ask, and never changes or deletes anything there.';

/** `id` is the app's own. Its name and reason are built in, because macOS asks for them. It goes in `to`. */
export function makePhotosHelper(arch, id, to = path.join('dist-photos', arch)) {
  const dir = path.resolve(to);
  fs.mkdirSync(dir, { recursive: true });
  const plist = path.join(dir, 'Info.plist');
  fs.writeFileSync(plist, fs.readFileSync('photos/Info.plist', 'utf8').replace('@ID@', id).replace('@WHY@', WHY));
  const out = path.join(dir, HELPER);
  const cpu = arch === 'x64' ? 'x86_64' : 'arm64';
  const info = ['-sectcreate', '__TEXT', '__info_plist', plist].flatMap((x) => ['-Xlinker', x]);
  execFileSync(
    'xcrun',
    ['swiftc', '-O', '-target', `${cpu}-apple-macos13.0`, 'photos/helper.swift', '-o', out, ...info],
    { stdio: 'inherit' },
  );
  return out;
}
