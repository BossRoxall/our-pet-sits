// A small invented PetSits folder, made fresh for each test and removed when that test finishes.
import fs from 'node:fs';
import path from 'node:path';
import type { TestContext } from 'node:test';
import { tempDir } from '../tmp.ts';

export const F1 = '2030-02-01 to 2030-02-06 - England - Little Marrow';
export const F2 = '2030-03-01 to 2030-03-09 - Between sits - North Coast, Denbury';
export const CSV = `\uFEFFOrder,Type,Start,End,Place,Country,Pets,Host,Sit number,Has text,Notes,Folder\r
1,Sit,2030-02-01,2030-02-06,Little Marrow,England,"Dogs (Pip and Moss, dachshunds)",Quillfeather,1,Yes,,${F1}\r
2,Between,2030-03-01,2030-03-09,"North Coast, Denbury",,,,,No,"said ""hello""","${F2}"\r
something odd,"left, by hand"\r
3,Home,2030-04-01,2030-05-04,Millbrook,,,,,No,,\r
`;

export function makeFamily(t: Pick<TestContext, 'after'>) {
  const root = tempDir(t, 'pets-');
  const timeline = path.join(root, 'Timeline');
  const dir = path.join(timeline, F1);
  fs.mkdirSync(path.join(dir, 'All images'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'Selected images'));
  fs.mkdirSync(path.join(timeline, F2));
  fs.writeFileSync(path.join(dir, 'All images', '2030-02-02 10.58.21 A.JPG'), 'a');
  fs.writeFileSync(path.join(dir, 'All images', '.DS_Store'), 'x');
  fs.writeFileSync(path.join(dir, 'Our story.txt'), '\uFEFFHello\r\n\r\nPip dug a hole.\r\n');
  fs.writeFileSync(path.join(root, 'timeline.csv'), CSV);
  fs.writeFileSync(path.join(root, 'places.json'), JSON.stringify({ 'Little Marrow': [52.31, -0.62] }));
  const csv = () => fs.readFileSync(path.join(root, 'timeline.csv'), 'utf8');
  const story = (folder = F1) => fs.readFileSync(path.join(timeline, folder, 'Our story.txt'), 'utf8');
  return { library: { root, timeline }, root, timeline, dir, csv, story };
}
