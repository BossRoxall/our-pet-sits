// Copies the points in places.json into the Latitude and Longitude columns of timeline.csv.
//
//   node scripts/migrate-places.ts <PetSits folder>           says what it would do
//   node scripts/migrate-places.ts <PetSits folder> --write   does it, after a backup
//
// Rows that already have a point are left alone. Nothing else in the file changes.
import path from 'node:path';
import { fillPoints } from '../src/main/save.ts';

const [root, flag] = process.argv.slice(2);
if (!root || (flag && flag !== '--write')) {
  console.error('Usage: node scripts/migrate-places.ts <PetSits folder> [--write]');
  process.exit(1);
}
const r = await fillPoints(path.resolve(root), flag === '--write');
console.log(`${r.filled} rows ${flag ? 'now have' : 'would get'} a point. ${r.had} already had one.`);
if (r.missing.length) console.log(`No point known for: ${[...new Set(r.missing)].join(', ')}`);
if (r.backup) console.log(`The list as it was is in ${r.backup}`);
