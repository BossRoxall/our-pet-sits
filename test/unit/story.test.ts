import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decodeText } from '../../src/main/library.ts';
import {
  type Block,
  brokenMarks,
  isFormatted,
  MARK,
  openWords,
  plainStory,
  publicStory,
  readStory,
  writeStory,
} from '../../src/shared/story.ts';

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

// ---------- just for us ----------
const CANARY = 'zebra-quartz';
const PRIVATE: Block[] = [
  { kind: 'h', lines: [[{ text: `Heading ${CANARY}`, ours: true }]] },
  { kind: 'h', lines: [[{ text: 'Day 1' }]] },
  {
    kind: 'p',
    lines: [
      [
        { text: 'The house was ' },
        { text: `cold ${CANARY} [and] damp* `, ours: true },
        { text: CANARY, bold: true, italic: true, ours: true },
        { text: ` see ${CANARY}`, href: 'https://example.com/a]](b)[c', ours: true },
        { text: ', and ' },
        { text: 'lovely', bold: true },
        { text: '.' },
      ],
    ],
  },
  { kind: 'p', lines: [[{ text: `All of this. ${CANARY}`, ours: true }]] },
  { kind: 'ul', lines: [[{ text: 'Pip' }], [{ text: CANARY, ours: true }], [{ text: 'Moss' }]] },
  { kind: 'quote', lines: [[{ text: CANARY, ours: true }]] },
];

test('private words are stored in plain sight and read back the same', () => {
  const text = writeStory(PRIVATE);
  assert.match(text, /\n\n\[\[Just for us: All of this\. zebra-quartz\]\]\n\n/);
  assert.match(text, /^- \[\[Just for us: zebra-quartz\]\]$/m);
  assert.equal(writeStory(readStory(text)), text);
  assert.deepEqual(brokenMarks(text), []);
});
test('private words never leave, and leave nothing to show where they were', () => {
  const text = writeStory(PRIVATE);
  for (const s of [text, text.replaceAll(MARK, ''), text.replaceAll('\n', '\r\n')]) {
    assert.doesNotMatch(publicStory(s), /zebra|quartz|us:|\[\[|example/i);
    assert.doesNotMatch(openWords(s), /zebra|quartz|us:|\[\[/i);
  }
  assert.equal(publicStory(text), `${MARK}## Day 1\n\nThe house was, and **lovely**.\n\n- Pip\n- Moss`);
  assert.equal(publicStory('One [[Just for us: two]] three.\n[[just  for us :four]]'), 'One three.');
  assert.equal(publicStory('[[Just for us: only this]]'), '');
  assert.equal(publicStory('Nothing hidden.  '), 'Nothing hidden.  ', 'other stories are not touched');
});
test('a damaged mark stops everything and is pointed to', () => {
  const good = `${MARK}A walk.\n\n[[Just for us: ${CANARY} was rude.]]\n\nHome.`;
  assert.equal(publicStory(good), 'A walk.\n\nHome.');
  const at = good.indexOf('[[');
  // Every single character of the marks, taken away or changed one at a time.
  for (const [from, to] of [
    [at, at + '[[Just for us:'.length],
    [good.indexOf(']]'), good.indexOf(']]') + 2],
  ])
    for (let i = from; i < to; i++)
      for (const instead of ['', 'x', '\n', '\\', '*']) {
        const bad = good.slice(0, i) + instead + good.slice(i + 1);
        let out = '';
        try {
          out = publicStory(bad);
        } catch {
          assert.ok(brokenMarks(bad).length, JSON.stringify(bad));
        }
        assert.ok(!out.includes(CANARY), JSON.stringify(bad));
      }
  for (const bad of [
    good.replace('was rude', 'was\n\nrude'),
    good.replace('[[Just for us: ', ''),
    good.replace(']]', ''),
    // As an older version of the app writes it, after not knowing what it was.
    good.replace('[[', '\\[\\[').replace(']]', '\\]\\]'),
    `[[Just for us: one [[Just for us: ${CANARY}]] two]]`,
    `[[Just for us: one\n${CANARY}\n[[Just for us: two]]`,
  ])
    assert.throws(() => publicStory(bad), /damaged/, JSON.stringify(bad));
  assert.match(brokenMarks(good.replace(']]', ''))[0], /was rude/);
  for (const fine of ['They left a cake (just for us).', 'It was just for us, and [so] on.', 'a [b] [c]'])
    assert.deepEqual(brokenMarks(fine), [], fine);
});
test('any mixture of private, bold and awkward characters keeps its secrets', () => {
  let seed = 7;
  const n = (k: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % k;
  };
  const bits = ['a', ' ', '*', '**', '\\', '[', ']', '(', ')', '_', '#', '1. ', '- ', '> ', 'Just for us', ':', 'é'];
  const words = () => Array.from({ length: 1 + n(6) }, () => bits[n(bits.length)]).join('');
  const kinds: Block['kind'][] = ['p', 'h', 'ul', 'ol', 'quote'];
  let shared = 0;
  for (let i = 0; i < 6000; i++) {
    const story: Block[] = Array.from({ length: 1 + n(3) }, () => ({
      kind: kinds[n(5)],
      lines: [
        Array.from({ length: 1 + n(4) }, () => {
          const ours = n(2) === 0;
          return {
            text: ours ? `${words()}QQ${words()}` : words(),
            ...(n(3) === 0 && { bold: true }),
            ...(n(3) === 0 && { italic: true }),
            ...(n(5) === 0 && { href: 'https://example.com/x' }),
            ...(ours && { ours }),
          };
        }),
      ],
    }));
    const text = writeStory(story);
    const again = writeStory(readStory(text));
    assert.equal(writeStory(readStory(again)), again);
    const secret = (s: string) =>
      readStory(s)
        .flatMap((b) => b.lines.flat())
        .filter((x) => x.ours)
        .map((x) => x.text)
        .join('')
        .replace(/\s/g, '');
    assert.equal(secret(again), secret(text));
    assert.equal(secret(text).split('QQ').length, plainStory(text).split('QQ').length, 'all of it is still private');
    try {
      assert.ok(!publicStory(text).includes('QQ'), JSON.stringify(text));
      shared++;
    } catch (e) {
      assert.match(String(e), /damaged/);
    }
  }
  assert.ok(shared > 3000, `${shared} of 6000 could be shared`);
});
