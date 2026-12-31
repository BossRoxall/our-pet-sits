// Checks that every commit title in a range reads type(scope): description, so the release notes can use it.
//
//   node scripts/commits.mjs <base> <head>
//
// Merges are left out. Length, case and bodies are not checked here.
import { commitsBetween } from './lib/git.ts';
import { parseTitle, TYPES } from './lib/versions.ts';

const [base, head] = process.argv.slice(2);
if (!base || !head) {
  console.error('Usage: node scripts/commits.mjs <base> <head>');
  process.exit(2);
}

const bad = commitsBetween(base, head).filter((c) => !parseTitle(c.subject));
if (bad.length === 0) process.exit(0);

console.error('These commit titles do not read as a change:');
for (const c of bad) console.error(`  ${c.sha.slice(0, 7)} ${c.subject}`);
console.error(`A title is type(scope): description, with one of: ${TYPES.join(', ')}.`);
process.exit(1);
