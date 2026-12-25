import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { readPdf } from '../../src/main/pdf.ts';
import { tempDir } from '../tmp.ts';
import { openStory, start } from './app.ts';

test('a book: choose, look, save, and change your mind', async (t) => {
  const box = tempDir(t, 'pets-book-');
  const to = path.join(box, 'Book.pdf');
  const r = await start(t, { PETSITS_BOOK_TO: to });
  const { page, family } = r;
  const button = (name: string) => page.locator('dialog').getByRole('button', { name, exact: true });
  const open = () => page.getByRole('button', { name: 'Make a book', exact: true }).click();
  const files = () => fs.readdirSync(family.root, { recursive: true }).sort();

  // With nothing shared there is still a book, and it says why it has no photos.
  await open();
  await page.locator('dialog').getByText('No photos are shared yet').waitFor();
  assert.match((await page.locator('dialog .count-line').textContent())!, /^4 entries with 0/);
  await page.keyboard.press('Escape');

  await openStory(r);
  for (const n of [5, 4, 3, 0]) await page.locator('.tile .tick').nth(n).click(); // the video, the HEIC and two JPEGs
  await page.getByText('Shared (4)').waitFor();
  await page.evaluate(async (folder) => {
    const [e] = ((await window.petsits!.load()) as { entries: { media: { name: string; selected: boolean }[] }[] })
      .entries;
    const m = e.media.find((x) => x.selected && x.name.endsWith('.jpg'))!;
    await window.petsits!.changePhotos(folder, [m.name], { caption: 'A very good dog' });
  }, path.basename(family.dir));
  await page.reload();
  await page.waitForSelector('main.globe-page');
  const before = files();

  await open();
  await page.locator('dialog .count-line', { hasText: '1 entry with 3 shared photos' }).waitFor();
  await button('I’ll choose').click();
  await button('Tick all').click();
  await page.locator('dialog .count-line', { hasText: '4 entries with 3 shared photos' }).waitFor();
  await page.getByLabel('Title').fill('Pips (and Moss) Łódź');
  await page.locator('.cover-choices button').nth(1).click();
  await button('Square').click();
  await page.getByLabel('Add an edge for a print service').check();
  await button('See the pages').click();
  await page.locator('.leaf').waitFor({ timeout: 20_000 });
  assert.match((await page.locator('dialog .count-line').textContent())!, /^The cover, of \d+$/);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('.leaf').count(), 2);
  // Going back keeps every choice.
  await button('Change something').click();
  assert.equal(await page.getByLabel('Title').inputValue(), 'Pips (and Moss) Łódź');
  assert.equal(await button('Square').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.cover-choices button').nth(1).getAttribute('aria-pressed'), 'true');
  await button('See the pages').click();
  await page.locator('.leaf').waitFor({ timeout: 20_000 });

  // Every page: nothing runs off it, and no photo is cut or stretched.
  const pages = Number((await page.locator('dialog .count-line').textContent())!.split(' ').at(-1));
  assert.equal(pages % 2, 0);
  const wrong: string[] = [];
  let words = '';
  for (let i = 0; i <= pages / 2; i++) {
    wrong.push(
      ...(await page.evaluate(async () => {
        const bad: string[] = [];
        await Promise.all([...document.querySelectorAll<HTMLImageElement>('.leaf img')].map((x) => x.decode()));
        for (const body of document.querySelectorAll('.leaf .book-body')) {
          const box = body.getBoundingClientRect();
          for (const el of body.querySelectorAll('*')) {
            const b = el.getBoundingClientRect();
            if (!el.closest('svg') && (b.bottom > box.bottom + 1 || b.right > box.right + 1))
              bad.push(`${el.className || el.tagName} runs off`);
          }
        }
        for (const x of document.querySelectorAll<HTMLImageElement>('.leaf img'))
          if (Math.abs(x.width / x.height / (x.naturalWidth / x.naturalHeight) - 1) > 0.02)
            bad.push('a stretched photo');
        return bad;
      })),
    );
    words += await page.locator('.book-spread').innerText();
    if (i < pages / 2) await button('Next').click();
  }
  assert.deepEqual(wrong, []);
  for (const w of ['Little Marrow', 'Pip dug a hole.', 'A very good dog', 'The pets', '1 to 6 February 2030'])
    assert.ok(words.includes(w), w);
  assert.ok(!words.includes('Quillfeather'), 'the owner’s name stays out');

  // A page that is busy drawing has no idle time, and Chromium makes a JPEG wait a second for some.
  await page.evaluate(() => {
    const draw = () => {
      const end = performance.now() + 12;
      while (performance.now() < end);
      if (!document.querySelector('.note')) requestAnimationFrame(draw);
    };
    draw();
  });
  const began = Date.now();
  await button('Save the book').click();
  await page.locator('.note', { hasText: `It has ${pages} pages` }).waitFor({ timeout: 30_000 });
  const took = Date.now() - began;
  // Waiting for idle time would add about a second a photo. GitHub's Mac runners are slower to begin with, so they
  // get more room, still well short of the four seconds that would mean the wait is back.
  const allowed = process.env.CI ? 6000 : 3500;
  assert.ok(took < allowed, `four photos took ${took} ms, more than ${allowed}`);
  const pdf = fs.readFileSync(to);
  const book = readPdf(pdf);
  assert.equal(book.pages.length, pages);
  const heads = [...book.objects.values()].map((o) => o.head);
  assert.equal(
    heads.filter((x) => /\/MediaBox \[0 0 630 630\]/.test(x) && /\/TrimBox \[9 9 621 621\]/.test(x)).length,
    pages,
  );
  const fonts = heads.filter((x) => x.includes('/FontDescriptor') && x.includes('/FontName'));
  assert.ok(fonts.length && fonts.every((x) => /\/FontFile\d? \d+ 0 R/.test(x)), 'every font is inside the file');
  assert.ok(!heads.some((x) => x.includes('/Type3')), 'and none is stored as drawings');
  assert.ok(!heads.some((x) => /\/(ca|CA) (0|\.)/.test(x) || x.includes('/SMask')), 'nothing is see-through');
  const pictures = [...book.objects.values()].filter((o) => o.head.includes('/DCTDecode'));
  assert.equal(pictures.length, 4, 'three photos and the cover');
  for (const p of pictures)
    assert.ok(!p.body!.includes('Exif') && !p.body!.includes('GPS'), 'nothing is said about where');
  const all = [...book.objects.values()]
    .map((o) => {
      if (!o.body || !o.head.includes('/FlateDecode')) return o.head;
      try {
        return o.head + inflateSync(o.body.subarray(o.body.indexOf('\n') + 1)).toString('latin1');
      } catch {
        return o.head;
      }
    })
    .join('\n');
  assert.ok(!all.includes('Quillfeather') && !all.includes(family.root));
  assert.deepEqual(files(), before, 'nothing in the family’s folder changed');

  // Stopping leaves the last book as it was, and nothing half made beside it.
  await open();
  await button('See the pages').click();
  await page.locator('.leaf').waitFor({ timeout: 20_000 });
  await page.evaluate(() => {
    const seen = new MutationObserver(() => {
      const stop = [...document.querySelectorAll<HTMLButtonElement>('dialog .btn')].find(
        (b) => b.textContent === 'Stop',
      );
      if (stop) {
        seen.disconnect();
        stop.click();
      }
    });
    seen.observe(document.body, { childList: true, subtree: true });
  });
  await button('Save the book').click();
  await button('Save the book').waitFor();
  assert.deepEqual(fs.readdirSync(box), ['Book.pdf']);
  assert.ok(fs.readFileSync(to).equals(pdf));
  assert.equal(r.app.windows().length, 1);
});

test('a book of the done sits', async (t) => {
  const r = await start(t, { PETSITS_BOOK_TO: path.join(tempDir(t, 'pets-book-'), 'Book.pdf') });
  const { page, button: plain } = r;
  const button = (name: string) => page.locator('dialog').getByRole('button', { name, exact: true });
  await openStory(r);
  await plain('Mark as done').click();
  await page.locator('.status-bar').getByText('Done on').waitFor();
  await page.getByRole('navigation').getByRole('button', { name: 'Timeline', exact: true }).click();
  await plain('Filters').click();
  await page
    .getByRole('group', { name: 'Status', exact: true })
    .getByRole('button', { name: /^Done \(\d+\)$/ })
    .click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Make a book', exact: true }).click();
  await button('What Timeline shows').click();
  await page.locator('dialog .count-line', { hasText: /^1 entry/ }).waitFor();
  await button('See the pages').click();
  await page.locator('.leaf').waitFor({ timeout: 20_000 });
  const pages = Number((await page.locator('dialog .count-line').textContent())!.split(' ').at(-1));
  let words = '';
  for (let i = 0; i <= pages / 2; i++) {
    words += await page.locator('.book-spread').innerText();
    if (i < pages / 2) await button('Next').click();
  }
  assert.ok(words.includes('Little Marrow'));
  assert.ok(!words.includes('Dusty Creek'));
  assert.doesNotMatch(words, /\bDone\b/);
});
