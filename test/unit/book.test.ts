import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joiner, readPdf } from '../../src/main/pdf.ts';
import { gallery, type Shape, widest } from '../../src/shared/book.ts';

const none = () => 0;
test('photos fill pages in order, whole, and none runs off the paper', () => {
  const shapes: Shape[] = Array.from({ length: 23 }, (_, i) => ({
    ratio: [1.5, 0.75, 1.33, 0.56, 2.2, 1][i % 6],
    px: 4000,
  }));
  for (const [w, h] of [
    [6.9, 9.45],
    [6.67, 10.14],
    [6.9, 6.95],
  ])
    for (const cap of [none, (i: number) => (i % 3 ? 0 : 0.5)]) {
      const pages = gallery(shapes, w, h, cap);
      assert.deepEqual(
        pages.flat(2).flatMap((r) => r.photos.map((p) => p.i)),
        shapes.map((_, i) => i),
      );
      for (const rows of pages) {
        assert.ok(rows.reduce((n, r) => n + r.h, 0.14 * (rows.length - 1)) <= h + 0.01);
        for (const r of rows) {
          assert.ok(r.photos.reduce((n, p) => n + p.w, 0.14 * (r.photos.length - 1)) <= w + 0.01);
          for (const p of r.photos) {
            assert.ok(Math.abs(p.w / p.h - shapes[p.i].ratio) < 1e-9, 'nothing is cut off or stretched');
            assert.ok(p.w * p.h > 2.5, `photo ${p.i} is ${p.w.toFixed(1)} by ${p.h.toFixed(1)}`);
          }
        }
      }
    }
});
test('a small file is kept small enough to stay sharp', () => {
  const [[only]] = gallery([{ ratio: 4 / 3, px: 480 }], 6.9, 9, none);
  assert.ok(only.photos[0].w <= 3.21);
  assert.equal(widest({ ratio: 1, px: 0 }), Infinity);
});
test('a caption as long as the page can’t lose the photo', () => {
  assert.equal(gallery([{ ratio: 1, px: 3000 }], 6.9, 9, () => 20).flat().length, 1);
});

/** A PDF of the kind Chromium writes. */
function made(texts: string[]) {
  const objs = [
    '<</Title (Part)>>',
    `<</Type /Catalog /Pages 3 0 R>>`,
    `<</Type /Pages /Count ${texts.length} /Kids [4 0 R]>>`,
    `<</Type /Pages /Parent 3 0 R /Count ${texts.length} /Kids [${texts.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}]>>`,
    ...texts.flatMap((t, i) => [
      `<</Type /Page\n/Resources <</Font <<>>>>\n/MediaBox [0 0 630 810]\n/Annots [<</A <</URI (${t} 3 0 R \\) x)>>>>]\n/Contents ${6 + i * 2} 0 R\n/StructParents 0\n/Parent 4 0 R>>`,
      `<</Length ${t.length}>> stream\n${t}\nendstream`,
    ]),
  ];
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => {
    const here = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return here;
  });
  const table = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objs.length + 1}\n/Root 2 0 R\n/Info 1 0 R>>\nstartxref\n${table}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
test('parts of a book are joined into one PDF', async () => {
  const out: Buffer[] = [];
  const j = joiner(async (b) => out.push(b), { bleed: 0.125 });
  assert.equal(await j.add(made(['one', 'two'])), 2);
  assert.equal(await j.add(made(['three'])), 1);
  await j.finish('Our Pet Sits: Łódź', [
    { title: 'Ash', page: 1 },
    { title: 'Denbury', page: 3 },
  ]);
  const { objects, pages } = readPdf(Buffer.concat(out));
  assert.equal(pages.length, 3);
  const words = pages.map((p) => {
    const { head } = objects.get(p)!;
    assert.match(head, /\/TrimBox \[9 9 621 801\]/);
    assert.match(head, /\/Parent 2 0 R/);
    assert.match(head, /3 0 R \\\) x\)/, 'words that look like a reference are left alone');
    return objects
      .get(Number(/\/Contents (\d+) 0 R/.exec(head)![1]))!
      .body!.toString()
      .split('\n')[1];
  });
  assert.deepEqual(words, ['one', 'two', 'three']);
  assert.doesNotMatch(Buffer.concat(out).toString('latin1'), /\(Part\)/);
  await assert.rejects(joiner(async () => {}).add(Buffer.from('not a pdf')), /expected/);
});
