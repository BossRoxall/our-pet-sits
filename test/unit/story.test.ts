import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decodeText } from '../../src/main/library.ts';
import { type Block, isFormatted, MARK, plainStory, readStory, writeStory } from '../../src/shared/story.ts';

const p = (text: string): Block => ({ kind: 'p', lines: [[{ text }]] });
/** How stories were split up before there was any formatting. */
const before = (s: string) =>
  s
    .split(/\n+/)
    .map((x) => x.trim())
    .filter(Boolean);

const LOOKS = '# 1 dog\n* two* **cats**\n1. fish\n> [see](https://example.com) \\* a_b_c\n- and -';

test('a plain story is shown as it was typed, even where it looks like Markdown', () => {
  assert.deepEqual(readStory(LOOKS), LOOKS.split('\n').map(p));
  assert.equal(plainStory(LOOKS), LOOKS);
});

test('paragraphs alone are written as plain words, with nothing added', () => {
  const text = writeStory([p('One * star'), p('- a dash'), p('  '), p(' 3. three ')]);
  assert.equal(text, 'One * star\n\n- a dash\n\n3. three');
  assert.ok(!isFormatted(text));
  assert.deepEqual(readStory(text), [p('One * star'), p('- a dash'), p('3. three')]);
});

const RICH: Block[] = [
  { kind: 'h', lines: [[{ text: 'Day 1' }]] },
  {
    kind: 'p',
    lines: [
      [
        { text: 'A ' },
        { text: 'bold ', bold: true },
        { text: 'both', bold: true, italic: true },
        { text: ' thin', italic: true },
        { text: ' and a ' },
        { text: 'link [1]', href: 'https://example.com/a_(b)*?x=1' },
        { text: '.' },
      ],
    ],
  },
  ...[
    '# not a heading',
    '- not a list',
    '12. nor this',
    '> nor this',
    '+ or this',
    'C:\\pets\\* [x](y)',
    '** * ***',
  ].map(p),
  { kind: 'ul', lines: [[{ text: 'Pip' }], [{ text: 'Moss', bold: true }]] },
  { kind: 'ol', lines: [[{ text: '1. first' }], [{ text: 'second' }]] },
  { kind: 'quote', lines: [[{ text: 'Home at last' }], [{ text: '> said Pip' }]] },
];

test('formatting is written and read back the same', () => {
  const text = writeStory(RICH);
  assert.ok(text.startsWith(MARK));
  const back = readStory(text);
  assert.equal(writeStory(back), text, 'a second save changes nothing');
  assert.equal(
    plainStory(text),
    [
      'Day 1',
      'A bold both thin and a link [1].',
      '# not a heading',
      '- not a list',
      '12. nor this',
      '> nor this',
      '+ or this',
      'C:\\pets\\* [x](y)',
      '** * ***',
      'Pip',
      'Moss',
      '1. first',
      'second',
      'Home at last',
      '> said Pip',
    ].join('\n'),
  );
  assert.deepEqual(back[1].lines[0].find((s) => s.href)?.href, 'https://example.com/a_(b)*?x=1');
  assert.deepEqual(back.slice(2, 9), RICH.slice(2, 9));
  assert.deepEqual(back.slice(9), RICH.slice(9));
});

test('any mixture of bold, italic and awkward characters survives', () => {
  const bits = ['a', ' ', '*', '**', '\\', '[', '](', ')', '#', '1.', '-', '>', 'dog', '_'];
  let seed = 7;
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * n);
  };
  for (let n = 0; n < 4000; n++) {
    const line = Array.from({ length: 1 + next(6) }, () => ({
      text: Array.from({ length: 1 + next(4) }, () => bits[next(bits.length)]).join(''),
      ...(next(3) === 0 && { bold: true }),
      ...(next(3) === 0 && { italic: true }),
      ...(next(6) === 0 && { href: 'https://example.com/(x)' }),
    }));
    const blocks: Block[] = [
      { kind: 'h', lines: [[{ text: 'x' }]] },
      { kind: 'p', lines: [line] },
    ];
    const text = writeStory(blocks);
    const said = line
      .map((s) => s.text)
      .join('')
      .trim();
    assert.equal(plainStory(text), said ? `x\n${said}` : 'x', JSON.stringify(line));
    assert.equal(writeStory(readStory(text)), text, JSON.stringify(line));
  }
});

test('only safe addresses become links', () => {
  const s = `${MARK}[a](javascript:alert(1)) [b](https://example.com)`;
  assert.deepEqual(readStory(s)[0].lines[0], [
    { text: '[a](javascript:alert(1)) ' },
    { text: 'b', href: 'https://example.com' },
  ]);
});

/** Run with PETSITS_STORIES set to a Timeline folder to check a real set of stories. It only reads. */
test('every story in a folder reads exactly as before', { skip: !process.env.PETSITS_STORIES }, () => {
  const dir = process.env.PETSITS_STORIES!;
  let n = 0;
  for (const d of fs.readdirSync(dir)) {
    const file = path.join(dir, d, 'Our story.txt');
    if (!fs.existsSync(file)) continue;
    const text = decodeText(fs.readFileSync(file));
    const want = before(text);
    const got = readStory(text);
    assert.deepEqual(
      got.map((b) => b.lines[0].map((s) => s.text).join('')),
      want,
    );
    assert.ok(got.every((b) => b.kind === 'p'));
    assert.equal(plainStory(text), text);
    n++;
  }
  assert.ok(n > 0);
  console.log(`${n} stories checked`);
});
