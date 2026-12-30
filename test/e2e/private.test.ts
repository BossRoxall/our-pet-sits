import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { tempDir } from '../tmp.ts';
import { F1, offlineCopy, openStory, savedEntry, start } from './app.ts';

const CANARY = 'zebraquartz';
/** Every byte of every file, and whatever a PDF has squeezed inside it. */
export function has(dir: string, word: string): string[] {
  const found: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const at = path.join(d, f.name);
      if (f.isDirectory()) walk(at);
      else {
        const b = fs.readFileSync(at);
        const parts = [b];
        for (let i = b.indexOf('stream'); i >= 0; i = b.indexOf('stream', i + 6))
          try {
            parts.push(zlib.inflateSync(b.subarray(b[i + 6] === 13 ? i + 8 : i + 7), { finishFlush: 2 }));
          } catch {
            /* not squeezed, or the word "endstream" */
          }
        const wide = Buffer.from(word, 'utf16le');
        if (at.includes(word) || parts.some((p) => p.includes(word) || p.includes(wide))) found.push(at);
      }
    }
  };
  walk(dir);
  return found;
}

/** A PDF keeps its letters as numbers of shapes, so a Mac is asked to read it. */
const pdfWords = (file: string) =>
  execFileSync('osascript', [
    '-l',
    'JavaScript',
    '-e',
    `ObjC.import('PDFKit'); $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(${JSON.stringify(file)})).string.js`,
  ])
    .toString()
    .replace(/\s+/g, ' ');

test('words and entries that are just for us stay in the app', async (t) => {
  const box = tempDir(t, 'pets-private-');
  const copy = path.join(box, 'copy');
  const pdf = path.join(box, 'book', 'book.pdf');
  fs.mkdirSync(path.dirname(pdf));
  const r = await start(t, { PETSITS_SHARE_TO: copy, PETSITS_BOOK_TO: pdf });
  const { page, button } = r;
  const edit = page.locator('#story');
  const ours = page.getByRole('button', { name: 'Just for us', exact: true });

  // A few words in a sentence, then a whole paragraph and the one after it.
  await openStory(r);
  await button('Edit').click();
  await edit.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Pip dug a hole. ');
  await ours.click();
  await page.keyboard.type(`Too deep, ${CANARY}.`);
  await page.keyboard.press('Enter');
  await page.keyboard.type(`${CANARY} again`);
  assert.equal(await ours.getAttribute('aria-pressed'), 'true', 'a new paragraph is still private');
  await page.keyboard.press('Enter');
  await ours.click();
  await page.keyboard.type('Then we went home.');
  assert.equal(await edit.locator('mark.ours').count(), 2, 'two private passages');
  await button('Save').click();
  await page.locator('main.story-page mark.ours').first().waitFor();
  assert.match((await savedEntry(r)).story, /\[\[Just for us: zebraquartz again\]\]/);

  // Nothing on the other pages shows them, though a search still finds them.
  await page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();
  await page.locator('button.row').first().waitFor();
  assert.ok(!(await page.locator('main').innerText()).includes(CANARY));
  await page.getByRole('searchbox').fill(CANARY);
  await page.getByText('Found in words that are just for us.').waitFor();
  await page.getByRole('searchbox').fill('');
  await page.locator('button.row').nth(2).waitFor();

  // A whole entry.
  await openStory(r, 'Dusty Creek');
  await button('Edit').click();
  await edit.fill(`Biscuit ${CANARY}`);
  await page.getByLabel(/^Keep this whole entry just for us/).check();
  await button('Save').click();
  await page.locator('.ours-badge').waitFor();
  assert.equal((await savedEntry(r, 'Dusty Creek, Nevada')).ours, true);

  const makeCopy = async () => {
    await offlineCopy(r);
    if (await page.getByLabel('Only include entries').isEnabled())
      await page.getByLabel('Only include entries').uncheck();
    await page.getByLabel(/isn’t over yet/).uncheck();
    await button('Make the copy').click();
  };
  await makeCopy();
  await page.getByText('Your copy is ready').waitFor();
  await button(/^Done$/).click();
  for (const word of [CANARY, 'Biscuit', 'Dusty', 'Just for us:'])
    assert.deepEqual(has(copy, word), [], `"${word}" in the copy`);
  assert.equal(has(copy, 'Then we went home').length, 1);

  await button('Make a book').click();
  await button('See the pages').click();
  await page.locator('.leaf').first().waitFor();
  let pages = '';
  for (;;) {
    pages += await page.locator('.book-spread').innerHTML();
    const next = page.locator('.book-turn').getByRole('button', { name: 'Next' });
    if (await next.isDisabled()) break;
    await next.click();
  }
  await button('Save the book').click();
  await page.getByText('The book is saved').waitFor({ timeout: 60000 });
  assert.ok(fs.statSync(pdf).size > 5000);
  const words = pdfWords(pdf);
  assert.ok(pages.includes('Then we went home') && words.includes('Then we went home'), 'the rest is in the book');
  for (const word of [CANARY, 'Biscuit', 'Dusty']) {
    assert.deepEqual(has(path.dirname(pdf), word), [], word);
    assert.ok(!pages.includes(word) && !words.includes(word), `"${word}" in the book`);
  }

  // A mark that lost a bracket before it came to the store stops both, and says where.
  fs.rmSync(copy, { recursive: true });
  const db = new DatabaseSync(path.join(r.store, 'pets.db'));
  try {
    const sit = 'SELECT id FROM sits WHERE key = ?';
    const { body } = db.prepare(`SELECT body FROM stories WHERE sit_id = (${sit})`).get(F1) as { body: string };
    db.prepare(`UPDATE stories SET body = ? WHERE sit_id = (${sit})`).run(body.replace(/\]\]/, ']'), F1);
  } finally {
    db.close();
  }
  await page.reload();
  await page.waitForSelector('main.globe-page');
  await makeCopy();
  await page.getByRole('heading', { name: 'A “Just for us” mark is damaged' }).waitFor();
  assert.ok(!fs.existsSync(copy));
  await button('Close').last().click();
  await page.keyboard.press('Escape');
  await button('Make a book').click();
  await page.locator('dialog .names', { hasText: 'Little Marrow' }).waitFor();
  await button('Open Little Marrow').click();
  await page.locator('.broken-marks li').first().waitFor();
});
