import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { F1, openStory, type Running, savedEntry, start, startFolder } from './app.ts';

const toTimeline = (r: Running) => r.page.getByRole('navigation').getByRole('button', { name: 'Timeline' }).click();

test('the journey bar is under the map, never on it, and starting moves nothing', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const boxes = () =>
    page.evaluate(() =>
      ['.globe-wrap', '.player', '.card', '.ribbon'].map((s) => {
        const { x, y, width, height } = document.querySelector(s)!.getBoundingClientRect();
        return { x, y, width, height };
      }),
    );
  for (const size of [
    { width: 1360, height: 850 },
    { width: 900, height: 620 },
  ]) {
    await page.setViewportSize(size);
    await button('Start at the first sit').or(button('Read the story')).first().waitFor();
    const before = await boxes();
    const [map, bar] = before;
    assert.equal(bar.y, map.y + map.height, 'directly below the map');
    assert.deepEqual([bar.x, bar.width], [map.x, map.width], 'as wide as the map');
    await button('Play the journey').click();
    await button('Pause').waitFor();
    assert.deepEqual(await boxes(), before);
    const row = await page.locator('.player-row').evaluate((e) => e.scrollWidth <= e.clientWidth);
    assert.ok(row, 'every button fits');
    await page.keyboard.press('Escape');
    await button('Play the journey').waitFor();
    assert.deepEqual(await boxes(), before);
  }
  assert.equal(await page.getByRole('progressbar', { name: /Time at this stop/ }).count(), 1);
});

test('keys on the globe: arrows step, space plays and pauses, Escape stops', async (t) => {
  const { page, button } = await start(t);
  const name = page.locator('.card h2');
  await page.keyboard.press('ArrowRight');
  assert.equal(await name.textContent(), 'Little Marrow');
  await page.keyboard.press('ArrowRight');
  assert.equal(await name.textContent(), 'North Coast, Denbury');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press(' ');
  await button('Pause').waitFor();
  await page.keyboard.press(' ');
  await button('Carry on').waitFor();
  // A mouse press doesn't take the keys away, and nor does clicking the map.
  await page.getByRole('group', { name: 'Journey controls' }).getByRole('button', { name: 'Next stop' }).click();
  assert.equal(await name.textContent(), 'North Coast, Denbury');
  await page.locator('.maplibregl-canvas').focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await name.textContent(), 'Little Marrow');
  await page.keyboard.press('Escape');
  await button('Play the journey').waitFor();
});

test('every dialog and panel closes with Escape, a click outside and its button, and gives the focus back', async (t) => {
  const r = await start(t);
  const { page } = r;
  const outside = () => page.mouse.click(5, 300);
  const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim());
  const check = async (opener: string, box: string) => {
    const b = page.getByRole('button', { name: opener, exact: true });
    for (const close of [
      () => page.keyboard.press('Escape'),
      outside,
      () => page.locator(box).getByRole('button', { name: 'Close' }).click(),
    ]) {
      await b.focus();
      await page.keyboard.press('Enter');
      await page.locator(box).waitFor();
      await close();
      await page.locator(box).waitFor({ state: 'detached' });
      if (close !== outside || box.startsWith('dialog')) assert.equal(await focused(), await b.textContent(), opener);
    }
  };
  await check('Settings', 'dialog[open]');
  await check('Publish', 'dialog[open]');
  await check('Choose dates', '.panel');
  await toTimeline(r);
  await check('Filters', '.panel');
  await openStory(r);
  await check('Find duplicates', 'dialog[open]');
  // The slideshow fills the window, so there is no outside to click.
  for (const close of [() => page.keyboard.press('Escape'), () => r.button('Close').click()]) {
    await r.button('Slideshow').focus();
    await page.keyboard.press('Enter');
    await page.locator('.viewer').waitFor();
    await close();
    await page.locator('.viewer').waitFor({ state: 'detached' });
    assert.equal(await focused(), 'Slideshow');
  }
});

test('slideshow: arrows, space, buttons and Escape', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await openStory(r);
  await button('Slideshow').click();
  const at = (n: number) => page.locator('.viewer .top p', { hasText: `${n} of 6` }).waitFor();
  await at(1);
  await page.keyboard.press('ArrowRight');
  await at(2);
  await page.keyboard.press('ArrowRight');
  await at(3);
  await page.keyboard.press('ArrowLeft');
  await at(2);
  await page.keyboard.press(' ');
  await button('Carry on').waitFor();
  await at(2);
  // After using the mouse on any of the buttons the keys still do the same things.
  await page.locator('.player').getByRole('button', { name: 'Next photo' }).click();
  await at(3);
  await page.keyboard.press(' ');
  await button('Pause').waitFor();
  await at(3);
  await page.locator('.player').getByRole('button', { name: '30s' }).click();
  await page.keyboard.press('ArrowRight');
  await at(4);
  await page.locator('.viewer .stage').click();
  await page.keyboard.press('ArrowLeft');
  await at(3);
  // The list of keys opens on top, and closing it doesn't end the slideshow.
  await page.keyboard.press('?');
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  assert.match((await help.textContent()) || '', /Slideshow.*Previous photo.*Next photo.*Play or pause.*Close/);
  await page.keyboard.press('Escape');
  await help.waitFor({ state: 'detached' });
  await at(3);
  await page.keyboard.press('Escape');
  await page.locator('.viewer').waitFor({ state: 'detached' });
});

test('? lists the keys for this view, and no key acts while typing', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const list = async () => {
    await page.keyboard.press('?');
    const d = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    const text = (await d.textContent()) || '';
    await page.keyboard.press('Escape');
    await d.waitFor({ state: 'detached' });
    return text;
  };
  assert.match(await list(), /Globe.*Next stop.*Zoom in/);
  await toTimeline(r);
  const timeline = await list();
  assert.match(timeline, /Timeline.*Search/);
  assert.doesNotMatch(timeline, /Next stop/);
  await page.keyboard.press('/');
  await page.keyboard.type('a?0+ /');
  assert.equal(await page.locator('#find').inputValue(), 'a?0+ /');
  assert.equal(await page.locator('dialog').count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#find').inputValue(), '');
  await openStory(r);
  await button('Edit').click();
  await page.locator('#story').click();
  await page.keyboard.type('?');
  assert.equal(await page.locator('dialog').count(), 0);
  await button('Keyboard shortcuts').click();
  assert.match((await page.locator('dialog').textContent()) || '', /Editing.*Save.*Bold.*Link.*Redo/);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+z');
  await button('Cancel').click();
  await button('Leave without saving')
    .click({ timeout: 700 })
    .catch(() => {});
  await button('Settings').click();
  await page.getByRole('group', { name: 'Shortcuts of one key' }).getByRole('button', { name: 'Off' }).click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('?');
  assert.equal(await page.locator('dialog').count(), 0, 'single keys are off');
});

test('the story editor formats, saves, and shows no symbols anywhere', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const before = (await savedEntry(r)).story;
  await openStory(r);
  await button('Edit').click();
  const box = page.locator('#story');
  assert.deepEqual(await box.locator('p').allTextContents(), ['Hello', 'Pip dug a hole.']);
  // Typing and taking it back is no change at all.
  await box.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' More');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
  await button('Save').click();
  await page.waitForSelector('main.story-page');
  assert.equal((await savedEntry(r)).story, before, 'letter for letter the same');

  await button('Edit').click();
  await box.click();
  await page.keyboard.press('ControlOrMeta+End');
  const hidden = () =>
    page.evaluate(() => {
      const at = getSelection()!.getRangeAt(0).startContainer;
      const line = (at instanceof Element ? at : at.parentElement!).getBoundingClientRect();
      return line.bottom > document.querySelector('.save-bar')!.getBoundingClientRect().top;
    });
  for (let i = 0; i < 25; i++) await page.keyboard.press('Enter');
  assert.equal(await hidden(), false, 'the line being typed stays above the Save bar');
  for (let i = 0; i < 25; i++) await page.keyboard.press('Backspace');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('Bold');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type(' and * a star');
  await page.keyboard.press('Enter');
  await button('List with dots').click();
  await page.keyboard.type('Bone');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Ball');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await button('Heading').click();
  await page.keyboard.type('The end');
  await page.keyboard.press('Enter');
  await button('Link').click();
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'INPUT', 'ready to type');
  await page.getByLabel('Web address').fill('www.example.com');
  await page.getByLabel('Words to show, if you like').fill('A site');
  await button('Add the link').click();
  assert.equal(await box.locator('a').getAttribute('href'), 'https://www.example.com');
  await button('Undo').click();
  assert.equal(await box.locator('a').count(), 0);
  await button('Redo').click();
  await page.keyboard.press('ControlOrMeta+s');
  await page.waitForSelector('main.story-page');
  const story = page.locator('.story');
  assert.equal(await story.locator('strong').textContent(), 'Bold');
  assert.deepEqual(await story.locator('li').allTextContents(), ['Bone', 'Ball']);
  assert.equal(await story.locator('h2').textContent(), 'The end');
  assert.match((await story.textContent()) || '', /Bold and \* a star/);
  assert.match(
    (await savedEntry(r)).story,
    /\*\*Bold\*\* and \\\* a star\r?\n\r?\n- Bone\r?\n- Ball\r?\n\r?\n## The end/,
  );
  // Everywhere else has the words alone.
  await button('Back to the timeline').click();
  const row = page.locator('button.row', { hasText: 'Little Marrow' });
  assert.doesNotMatch((await row.textContent()) || '', /\*\*|##|- Bone|\u2060/);
  await page.locator('#find').fill('bone');
  await page.locator('mark', { hasText: 'Bone' }).waitFor();
});

test('what is pasted from Word or a web page keeps only the simple formatting', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await openStory(r);
  await button('Edit').click();
  const box = page.locator('#story');
  const paste = async (html: string) => {
    await box.click();
    await page.keyboard.press('ControlOrMeta+a');
    await box.evaluate((el, data) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', data);
      clipboardData.setData('text/plain', 'plain');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, html);
    return (await box.innerHTML()).replace(/<br[^>]*>|<img[^>]*>/g, '');
  };
  assert.equal(
    await paste(`<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style>p.MsoNormal{color:red}</style></head><body>
      <h1 style="color:blue">Day <b>one</b><o:p></o:p></h1>
      <p class=MsoNormal style="font-size:22pt"><span style="font-family:Papyrus">We   <b>walked</b>
      and <i>swam</i>.</span><o:p></o:p></p>
      <p class=MsoListParagraph style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·<span>&nbsp; </span></span>Pip</p>
      <p class=MsoListParagraph style="mso-list:l0 level1 lfo1"><span style="mso-list:Ignore">·</span>Moss</p></body></html>`),
    '<h2>Day one</h2><p>We <strong>walked</strong> and <em>swam</em>.</p><ul><li><p>Pip</p></li><li><p>Moss</p></li></ul>',
  );
  assert.equal(
    await paste(`<b style="font-weight:normal"><div onclick="alert(1)">A <a href="javascript:alert(1)">bad</a> and
      <a href="https://example.com/x" class="q">good</a> link<br>next line</div><script>alert(2)</script>
      <img src="x" onerror="alert(3)"><blockquote><p>Said</p></blockquote><ol><li>One<ul><li>Two</li></ul></li></ol>
      <table><tr><td>a</td><td>b</td></tr></table></b>`),
    '<p>A bad and <a href="https://example.com/x">good</a> link</p><p>next line</p><blockquote><p>Said</p></blockquote><ol><li><p>One</p></li><li><p>Two</p></li></ol><p>a b</p>',
  );
});

test('timeline: the filters are in a panel, with a count and chips outside it', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await toTimeline(r);
  assert.equal(await page.locator('.timeline-page input').count(), 1, 'only the search box at first');
  await button('Filters').click();
  await page.getByRole('combobox', { name: 'Country' }).fill('us');
  await page.keyboard.press('Enter');
  await page.getByLabel('Has photos').check();
  await page.keyboard.press('Escape');
  await button('Filters 2 on').waitFor();
  assert.deepEqual(await page.locator('button.row .place').allTextContents(), ['Dusty Creek, Nevada']);
  await button('Remove: USA').click();
  await button('Filters 1 on').waitFor();
  await button('Remove: Has photos').click();
  await button(/^Filters$/).waitFor();
});

test('timeline: the date rail follows the list, and moves it', async (t) => {
  const r = await start(t);
  const { page } = r;
  await page.setViewportSize({ width: 1000, height: 620 });
  await toTimeline(r);
  const rail = page.getByRole('slider', { name: 'Go to a month' });
  const at = async (text: RegExp) => {
    await page.waitForFunction(
      (s) => new RegExp(s).test(document.querySelector('.rail')?.getAttribute('aria-valuetext') || ''),
      text.source,
    );
  };
  await at(/February 2030, 1 sit/);
  await page.locator('.scroller').evaluate((e) => {
    e.scrollTop = 1e6;
  });
  await at(/June 2030/);
  await rail.focus();
  await page.keyboard.press('Home');
  await at(/February 2030/);
  await page.keyboard.press('ArrowDown');
  await at(/March 2030/);
  await page.keyboard.press('End');
  await at(/June 2030/);
  const box = (await rail.boundingBox())!;
  // What is pressed is what is drawn there.
  const feb = (await page.locator('.rail-months i').nth(1).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, feb.y + feb.height / 2);
  await at(/February 2030/);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.5, { steps: 6 });
  assert.equal(await page.locator('.rail-tip').textContent(), 'June 2030');
  await page.mouse.up();
  await at(/June 2030/);
  // One month is lit, the one under the pointer. It and its neighbours grow, and nothing leaves the rail.
  const marks = () =>
    page.evaluate(() => {
      const all = [...document.querySelectorAll('.rail-months i')];
      const rail = document.querySelector('.rail')!.getBoundingClientRect();
      const boxes = all.map((m) => m.getBoundingClientRect());
      return {
        lit: all.flatMap((m, i) => (m.classList.contains('over') ? [i] : [])),
        tall: boxes.map((b) => b.height),
        inside: boxes.every((b) => b.top >= rail.top && b.bottom <= rail.bottom && b.right <= innerWidth),
        apart: boxes.every((b, i) => !i || b.top >= boxes[i - 1].bottom - 1),
      };
    });
  // With the keyboard on the rail, the month it is at stays magnified.
  await page.locator('#find').focus();
  await page.mouse.move(300, 300);
  await page.waitForTimeout(500);
  const flat = await marks();
  assert.deepEqual(flat.lit, []);
  const spot = await page.locator('.rail-months i').nth(5).boundingBox();
  await page.mouse.move(box.x + box.width / 2, spot!.y + spot!.height / 2);
  await page.waitForTimeout(500);
  const big = await marks();
  assert.deepEqual(big.lit, [5]);
  assert.ok(big.inside && big.apart, 'nothing is cut off and nothing overlaps');
  assert.ok(big.tall[5] > flat.tall[5] * 1.5, `the one under the pointer grows: ${flat.tall[5]} to ${big.tall[5]}`);
  assert.ok(big.tall[5] > big.tall[4] && big.tall[4] > big.tall[2], 'less further away');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(300, 300);
  await page.mouse.move(box.x + box.width / 2, spot!.y + spot!.height / 2);
  await page.waitForTimeout(400);
  const calm = await marks();
  assert.deepEqual([calm.lit, calm.tall], [[5], flat.tall], 'only lit when less motion is asked for');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const list = (await page.locator('.scroller').boundingBox())!;
  assert.ok(list.x + list.width <= box.x, 'beside the list, and not on it');
  await page.locator('#find').fill('marrow');
  await rail.waitFor({ state: 'hidden' });
});

test('in folder mode, deleting an entry says what goes, can be undone, and ends in the Trash', async (t) => {
  const r = await startFolder(t);
  const { page, button, family, app } = r;
  const csv = family.csv();
  const drop = async () => {
    await openStory(r);
    await button('Edit').click();
    await button('Delete this entry').click();
    const d = page.locator('dialog');
    assert.match((await d.textContent()) || '', /Delete Little Marrow\?.*6 photos and videos and the story will go/);
    return d;
  };
  let d = await drop();
  await page.keyboard.press('Escape');
  await d.waitFor({ state: 'detached' });
  await button('Delete this entry').click();
  d = page.locator('dialog');
  await d.getByRole('button', { name: 'Delete this entry' }).click();
  await page.getByText('Little Marrow was deleted.').waitFor();
  assert.equal(await page.locator('button.row', { hasText: 'Little Marrow' }).count(), 0);
  await button('Undo').click();
  await page.locator('button.row', { hasText: 'Little Marrow' }).waitFor();
  assert.equal(family.csv(), csv);
  assert.ok(fs.existsSync(family.dir));

  d = await drop();
  await d.getByRole('button', { name: 'Delete this entry' }).click();
  await page.getByText('Little Marrow was deleted.').waitFor();
  // Closing the window finishes the job.
  await app.evaluate(({ BrowserWindow, app: a }) => {
    a.removeAllListeners('window-all-closed');
    a.on('window-all-closed', () => {});
    BrowserWindow.getAllWindows()[0].close();
  });
  for (let i = 0; i < 40 && fs.existsSync(family.dir); i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.deepEqual(fs.readdirSync(path.join(family.root, 'Trash')), [F1]);
  assert.equal(
    family.csv(),
    csv
      .split('\r\n')
      .filter((l) => !l.includes('Little Marrow'))
      .join('\r\n'),
  );
  const [stamp] = fs.readdirSync(path.join(family.root, 'Backups'));
  assert.equal(fs.readFileSync(path.join(family.root, 'Backups', stamp, 'timeline.csv'), 'utf8'), csv);
});

test('without a map the rest of the app still works', async (t) => {
  const r = await start(t, {}, ['--disable-gpu', '--disable-software-rasterizer']);
  const { page, button } = r;
  await page.getByText('The map can’t be drawn on this computer').waitFor();
  await button('Play the journey').click();
  await page.locator('.card h2', { hasText: 'Little Marrow' }).waitFor();
  await page.keyboard.press('Escape');
  await openStory(r);
  assert.equal(await page.locator('.place-map').isVisible(), false, 'no empty box where the map would be');
  await button('Edit').click();
  await page.getByText('The map can’t be drawn on this computer').waitFor();
  await button('Save').click();
  await page.waitForSelector('main.story-page');
});

test('the journey line fills up, and its end is what moves the journey on', async (t) => {
  const { page, button } = await start(t);
  await button('5s').click();
  await button('Play the journey').click();
  const line = () =>
    page.evaluate(async () => {
      const bar = document.querySelector('.progress i')!;
      const a = bar.getAnimations()[0];
      await a?.ready; // it says it is paused a frame before it is
      return {
        full: new DOMMatrix(getComputedStyle(bar).transform).a,
        state: a?.playState,
        length: a?.effect?.getComputedTiming().duration,
        name: document.querySelector('.card h2')!.textContent,
      };
    });
  await page.waitForFunction(() => document.querySelector('.progress i')!.getAnimations()[0]?.playState === 'running');
  const a = await line();
  await page.waitForTimeout(400);
  const b = await line();
  assert.ok(b.full > a.full, 'from left to right');
  // Changing the speed keeps the line where it is. Looked at just before and just after, in one go: on a
  // slow machine a click takes long enough to arrive that the line moves on at the old speed meanwhile.
  const [was, now] = await page.evaluate(() => {
    const full = () => new DOMMatrix(getComputedStyle(document.querySelector('.progress i')!).transform).a;
    const before = full();
    [...document.querySelectorAll('button')].find((x) => x.textContent === '30s')!.click();
    return [before, full()];
  });
  assert.ok(Math.abs(now - was) < 0.01, `${was} then ${now}`);
  assert.equal((await line()).length, 30000);
  await button('5s').click();
  await page.locator('.card h2').hover();
  assert.equal((await line()).state, 'paused', 'waits while the card is being read');
  const held = await line();
  await page.waitForTimeout(500);
  assert.equal((await line()).full, held.full);
  await page.locator('.bar .title').hover();
  // The stop never changes before the line is full.
  const end = await page.evaluate(
    () =>
      new Promise<{ full: number; name: string | null }>((ok) => {
        const name = document.querySelector('.card h2')!.textContent;
        let full = 0;
        const look = () => {
          const now = document.querySelector('.card h2')!.textContent;
          if (now !== name) return ok({ full, name: now });
          full = new DOMMatrix(getComputedStyle(document.querySelector('.progress i')!).transform).a;
          requestAnimationFrame(look);
        };
        look();
      }),
  );
  assert.equal(end.name, 'North Coast, Denbury');
  assert.ok(end.full > 0.98, `full when it moved on: ${end.full}`);
});

test('lists can be typed in, and a wrong word puts the last choice back', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  await button('Choose dates').click();
  const month = page.getByRole('combobox', { name: 'From, month' });
  const year = page.getByRole('combobox', { name: 'From, year' });
  const options = () => page.locator('.choices:popover-open [role="option"]').allTextContents();
  await month.click();
  assert.equal((await options()).length, 13, 'a click shows everything');
  await page.keyboard.type('UA');
  assert.deepEqual(await options(), ['January', 'February'], 'anywhere in the word, in any case');
  await page.keyboard.press('ArrowDown');
  const active = await month.getAttribute('aria-activedescendant');
  assert.equal(await page.locator(`#${active}`).textContent(), 'February');
  await page.keyboard.press('Enter');
  assert.equal(await month.inputValue(), 'February');
  assert.equal(await month.getAttribute('aria-expanded'), 'false');
  await month.fill('xyz');
  await page.locator('.choices p', { hasText: 'Nothing matches' }).waitFor();
  await year.click();
  assert.equal(await month.inputValue(), 'February', 'the last choice comes back');
  await page.keyboard.type('30');
  assert.deepEqual(await options(), ['2030']);
  // Only one thing it can mean, so leaving takes it.
  await page.keyboard.press('Tab');
  assert.equal(await year.inputValue(), '2030');
  await page.getByText('From February 2030').first().waitFor();
  // Escape closes the list, and only then the panel.
  await year.click();
  await page.keyboard.press('Escape');
  assert.deepEqual(await options(), []);
  assert.equal(await page.locator('.panel').count(), 1);
  await year.fill('');
  await month.click();
  assert.equal(await year.inputValue(), '', 'clearing it means any');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('.panel').count(), 0);

  // In the form, a word that isn't in the list is kept.
  await openStory(r);
  await button('Edit').click();
  const country = page.getByRole('combobox', { name: 'Country' });
  await country.fill('Narnia');
  await page.locator('.choices p', { hasText: 'kept as you typed it' }).waitFor();
  await page.keyboard.press('Tab');
  assert.equal(await country.inputValue(), 'Narnia');
  await country.fill('scotland');
  await page.keyboard.press('Tab');
  assert.equal(await country.inputValue(), 'Scotland');
  const kind = page.getByRole('combobox', { name: 'Kind' }).first();
  await kind.fill('Axolotl');
  await page.keyboard.press('Tab');
  await button('Save').click();
  await page.waitForSelector('main.story-page');
  const e = await savedEntry(r);
  assert.equal(e.country, 'Scotland');
  assert.match(e.petsRaw, /Axolotl/);
});

test('compact spacing applies at once, is remembered, and keeps everything big enough to press', async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const height = (name: string) =>
    button(name)
      .first()
      .evaluate((e) => e.getBoundingClientRect().height);
  const words = () => page.evaluate(() => getComputedStyle(document.body).fontSize);
  const small = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('button, [role="combobox"], [role="option"]')]
        .filter((e) => e.checkVisibility())
        .map((e) => ({ e, r: e.getBoundingClientRect() }))
        .filter(({ r }) => r.width && (r.width < 24 || r.height < 24))
        .map(({ e, r }) => `${e.className} ${e.textContent} ${r.width}x${r.height}`),
    );
  const [tall, text] = [await height('Play the journey'), await words()];
  assert.ok(tall >= 44, `${tall} high`);
  await button('Settings').click();
  await page.getByRole('group', { name: 'Spacing' }).getByRole('button', { name: 'Compact' }).click();
  await page.keyboard.press('Escape');
  assert.ok((await height('Play the journey')) < tall - 8);
  assert.equal(await words(), text);
  await page.reload();
  await page.waitForSelector('main.globe-page');
  assert.ok((await height('Play the journey')) < tall - 8, 'remembered');
  assert.deepEqual(await small(), []);
  await button('Choose dates').click();
  await page.getByRole('combobox', { name: 'From, month' }).click();
  assert.deepEqual(await small(), []);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await openStory(r);
  assert.deepEqual(await small(), []);
  await button('Edit').click();
  assert.deepEqual(await small(), []);
});

test("share wording and the Edit page's Share button", async (t) => {
  const r = await start(t);
  const { page, button } = r;
  const words = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.photos-head, .tile, .photos .hint')].map((x) => x.textContent || '').join('\n'),
    );
  await openStory(r);
  await page.getByText('Shared (0)').waitFor();
  const first = page.locator('.tile').nth(0);
  const second = page.locator('.tile').nth(1);
  assert.equal(await first.locator('.tick').textContent(), 'Share');
  assert.doesNotMatch(await words(), /select/i);
  await first.locator('.tick').click();
  await page.getByText('Shared (1)').waitFor();
  assert.equal(await first.locator('.tick').textContent(), 'Shared');
  assert.ok(await first.evaluate((x) => x.classList.contains('shared')));
  // Pressed from the keyboard, the button keeps the focus.
  await second.locator('.tick').focus();
  await page.keyboard.press('Space');
  await page.getByText('Shared (2)').waitFor();
  assert.equal(await second.locator('.tick').textContent(), 'Shared');
  assert.ok(await second.locator('.tick').evaluate((x) => x === document.activeElement));
  await page.keyboard.press('Space');
  await page.getByText('Shared (1)').waitFor();
  assert.ok(await second.locator('.tick').evaluate((x) => x === document.activeElement));
  await page
    .locator('.seg-ctl')
    .getByRole('button', { name: /^Shared/ })
    .click();
  assert.doesNotMatch(await words(), /select/i);
  await page.locator('.seg-ctl').getByRole('button', { name: /^All/ }).click();

  await button('Edit').click();
  await page.locator('.tile .open').first().waitFor();
  const a = page.locator('.tile').nth(0);
  const b = page.locator('.tile').nth(1);
  assert.equal(await a.locator('.tick').textContent(), 'Shared');
  assert.ok(await a.evaluate((x) => x.classList.contains('shared')));
  assert.equal(await b.locator('.tick').textContent(), 'Share');
  assert.doesNotMatch(await words(), /select/i);
  await b.locator('.tick').click();
  await b.getByRole('button', { name: 'Shared' }).waitFor();
  assert.ok(await b.evaluate((x) => x.classList.contains('shared')));
  // Only this tile changed: the button is still there and still has the keyboard.
  assert.ok(await b.locator('.tick').evaluate((x) => x === document.activeElement));
  // Pressing Share is not pressing Save: still on the form, nothing submitted.
  assert.equal(await page.locator('main.story-page').count(), 0);
  assert.equal(await page.locator('form.entry-form').count(), 1);
  await button('Cancel').click();
  await page.waitForSelector('main.story-page');
  assert.equal(await page.getByText('Leave without saving?').count(), 0);
  await page.getByText('Shared (2)').waitFor();
  assert.ok(await second.evaluate((x) => x.classList.contains('shared')));
  assert.equal(await second.locator('.tick').textContent(), 'Shared');
});

test('write captions steps through every shared item', async (t) => {
  const r = await start(t);
  const { page } = r;
  await openStory(r);
  for (const n of [0, 1, 5]) await page.locator('.tile .tick').nth(n).click(); // two photos and the video
  await page.getByText('Shared (3)').waitFor();
  await page
    .locator('.seg-ctl')
    .getByRole('button', { name: /^Shared/ })
    .click();
  await page.getByRole('button', { name: 'Write captions' }).click();
  const focused = () => page.evaluate(() => document.activeElement?.id);
  await page.locator('dialog #caption').waitFor();
  assert.equal(await focused(), 'caption');
  await page.keyboard.type('First');
  await page.keyboard.press('Enter');
  await page.getByText('Saved. This is the next one').waitFor();
  assert.equal(await focused(), 'caption');
  await page.keyboard.type('Second');
  await page.keyboard.press('Enter');
  await page.locator('dialog video').waitFor();
  assert.equal(await focused(), 'caption');
  await page.keyboard.type('Third');
  await page.keyboard.press('Enter');
  await page.getByText('Saved', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForSelector('main.globe-page');
  await openStory(r);
  await page
    .locator('.seg-ctl')
    .getByRole('button', { name: /^Shared/ })
    .click();
  const shown = await page.locator('.tile .caption:not([hidden])').allTextContents();
  assert.deepEqual(shown.sort(), ['First', 'Second', 'Third']);
});

test('the button follows the shared count', async (t) => {
  const r = await start(t);
  const { page } = r;
  await openStory(r);
  const write = page.getByRole('button', { name: 'Write captions' });
  const shared = page.locator('.seg-ctl').getByRole('button', { name: /^Shared/ });
  await shared.click();
  assert.equal(await write.isVisible(), false);
  await page.locator('.seg-ctl').getByRole('button', { name: /^All/ }).click();
  await page.locator('.tile .tick').nth(0).click();
  await page.getByText('Shared (1)').waitFor();
  assert.equal(await write.isVisible(), false, 'not on the All list');
  await shared.click();
  await write.waitFor({ state: 'visible' });
  await page.locator('.tile .tick').nth(0).click();
  await page.getByText('Shared (0)').waitFor();
  await write.waitFor({ state: 'hidden' });
  await page.locator('.seg-ctl').getByRole('button', { name: /^All/ }).click();
  await page.getByRole('button', { name: 'Remove photos' }).click();
  await page.locator('.photos-head.removing').waitFor();
  assert.equal(await write.isVisible(), false, 'not while removing photos');
  await page.locator('.photos-head.removing').getByRole('button', { name: 'Done', exact: true }).click();
  // Nor while marking tags and pets, even with photos shared and the Shared list showing.
  await page.locator('.tile .tick').nth(0).click();
  await shared.click();
  await write.waitFor({ state: 'visible' });
  await page.locator('.photos-head').getByRole('button', { name: 'Tags and pets' }).click();
  await write.waitFor({ state: 'hidden' });
});
