// What Apple looks at before it approves an app, looked at here first.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MACHO = new Set(['cffaedfe', 'cefaedfe', 'cafebabe', 'cafebabf', 'feedfacf', 'feedface']);
function programs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true, recursive: true }).flatMap((d) => {
    if (!d.isFile()) return [];
    const file = path.join(d.parentPath, d.name);
    const fd = fs.openSync(file);
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    return MACHO.has(head.toString('hex')) ? [file] : [];
  });
}
const say = (...args) => {
  const r = spawnSync('codesign', args, { encoding: 'utf8' });
  return { ok: r.status === 0, text: `${r.stdout}${r.stderr}` };
};

/** Everything wrong with the signatures in an app, and how many programs it has. */
export function lookAtSignatures(app) {
  const wrong = [];
  const files = programs(app);
  const whole = say('--verify', '--deep', '--strict', '--verbose=2', app);
  if (!whole.ok) wrong.push(`the app: ${whole.text.trim()}`);
  for (const file of files) {
    const name = path.relative(app, file);
    const { text } = say('--display', '--verbose=4', file);
    if (!say('--verify', '--strict', file).ok) wrong.push(`${name}: its signature isn’t valid`);
    if (!/^Authority=Developer ID Application/m.test(text)) wrong.push(`${name}: not signed with a Developer ID`);
    if (!/^Timestamp=/m.test(text)) wrong.push(`${name}: no secure timestamp`);
    if (!/flags=0x\w+\([^)]*runtime/.test(text)) wrong.push(`${name}: not hardened`);
    const { text: may } = say('--display', '--entitlements', '-', '--xml', file);
    if (path.basename(file) === 'photos-helper' && !may.includes('personal-information.photos-library'))
      wrong.push(`${name}: may not ask for Photos`);
    if (/get-task-allow|disable-library-validation|allow-dyld|disable-executable-page/.test(may))
      wrong.push(`${name}: may do more than it should`);
  }
  return { wrong, count: files.length };
}
