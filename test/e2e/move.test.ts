// The page the move is offered on: what it says, what the buttons do, and how it ends.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as D from '../../src/main/details.ts';
import { F1, faults, launch, prepareLight } from './app.ts';

const OFFERED = 'main.welcome';

test('the move page says what will happen, and Not now opens the folder', async (t) => {
  const r = await launch(t, await prepareLight(t), { expect: OFFERED });
  const { page } = r;
  await page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  const text = (await page.locator('main.welcome').innerText()).replace(/\s+/g, ' ');
  assert.match(
    text,
    /safe place of its own on this Mac, so you won’t need to look after the PetSits folder any more\./,
  );
  assert.match(
    text,
    /Your PetSits folder won’t be changed or deleted\. It stays as it is, as a copy to fall back on\./,
  );
  assert.match(text, /It will move \d+ sits, \d+ stories and \d+ photos\. It should take about \d+ minutes?\./);
  assert.match(text, /The app opens the folder as before\. It will ask again next time\./);
  assert.equal(await r.button('Move my sits').isEnabled(), true);
  await r.button('Not now').click();
  await page.waitForSelector('main.globe-page');
  assert.equal(await page.locator('main.welcome').count(), 0);
});

test('oddities are listed, and the button still works', async (t) => {
  const r = await launch(
    t,
    await prepareLight(t, {
      family: (f) => {
        fs.writeFileSync(
          path.join(f.root, D.PETS),
          JSON.stringify({
            format: 1,
            pets: [
              { id: 'pet-a', type: 'Dog', name: 'Pip' },
              { id: 'pet-c', type: 'Cat', name: 'Tom', sameAs: 'pet-zz' },
            ],
          }),
        );
      },
    }),
    { expect: OFFERED },
  );
  const { page } = r;
  await page.getByText('A few things looked odd, and they’ll be moved as they are:').waitFor();
  assert.ok((await page.locator('main.welcome li').count()) >= 1, 'each oddity is listed');
  await r.button('Move my sits').click();
  await page
    .getByText('Your sits have moved.')
    .waitFor()
    .catch(async (e) => {
      throw new Error(`${e}\n${await page.locator('body').innerText()}`);
    });
  await r.button('Carry on').click();
  await page.waitForSelector('main.globe-page');
});

test('the page has no accessibility faults', async (t) => {
  const r = await launch(t, await prepareLight(t), { expect: OFFERED });
  await r.page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  assert.deepEqual(await faults(r.page), []);
});

test('a folder that can’t be read blocks the move, and says why', async (t) => {
  const r = await launch(
    t,
    await prepareLight(t, {
      family: (f) => {
        const story = path.join(f.timeline, F1, 'Our story.txt');
        fs.chmodSync(story, 0o000);
        t.after(() => {
          try {
            fs.chmodSync(story, 0o644);
          } catch {}
        });
      },
    }),
    { expect: OFFERED },
  );
  const { page } = r;
  await page.getByText('The move can’t start yet:').waitFor();
  assert.match(await page.locator('main.welcome li').first().innerText(), /can’t be read/);
  assert.equal(await r.button('Move my sits').isDisabled(), true);
  assert.equal(await r.button('Try again').count(), 1);
});

test('a long list of oddities is folded away until asked for', async (t) => {
  const r = await launch(
    t,
    await prepareLight(t, {
      family: (f) => {
        fs.writeFileSync(
          path.join(f.root, D.PETS),
          JSON.stringify({
            format: 1,
            pets: [
              { id: 'pet-a', type: 'Dog', name: 'Pip', sameAs: 'pet-q1' },
              { id: 'pet-b', type: 'Dog', name: 'Pop', sameAs: 'pet-q2' },
              { id: 'pet-c', type: 'Cat', name: 'Tom', sameAs: 'pet-q3' },
              { id: 'pet-d', type: 'Cat', name: 'Tim', sameAs: 'pet-q4' },
              { id: 'pet-d', type: 'Cat', name: 'Tam' },
            ],
          }),
        );
        fs.writeFileSync(path.join(f.root, 'places.json'), JSON.stringify({ Millbrook: ['north', 1] }));
      },
    }),
    { expect: OFFERED },
  );
  const { page } = r;
  await page.getByText('A few things looked odd').waitFor();
  const wanted = await page.evaluate(async () => {
    const x = await window.petsits!.load();
    return !x.ok && x.reason === 'move' ? x.plan.noticed.map((n) => n.what) : [];
  });
  assert.ok(wanted.length > 3, 'more than three notes');
  const summary = page.getByText('Show them');
  await summary.waitFor();
  assert.equal(await page.locator('main.welcome details').evaluate((d) => (d as HTMLDetailsElement).open), false);
  await summary.click();
  const shown = await page.locator('main.welcome details li').allInnerTexts();
  assert.deepEqual(shown, wanted);
});

test('a page drawn again while the move runs shows it running, and ends with it', async (t) => {
  const r = await launch(t, await prepareLight(t), {
    expect: OFFERED,
    hold: { step: 'copying', at: 2, ms: 2500 },
  });
  const { page } = r;
  await r.button('Move my sits').click();
  await r.held;
  await page.reload();
  const main = page.locator('main.welcome');
  await main.waitFor();
  await page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  assert.equal(await main.getAttribute('aria-busy'), 'true');
  assert.equal(await r.button('Move my sits').count(), 0);
  assert.equal(await page.getByRole('heading').evaluate((e) => e === document.activeElement), true, 'focus is on it');
  await page.getByText('Your sits have moved.').waitFor();
  assert.equal(await page.getByRole('heading').evaluate((e) => e === document.activeElement), true, 'and on the end');
});

test('a folder that changes during the move stops it, and nothing has changed', async (t) => {
  const p = await prepareLight(t);
  const r = await launch(t, p, { expect: OFFERED, hold: { step: 'checking', ms: 2500 } });
  const { page } = r;
  await r.button('Move my sits').click();
  await r.held;
  fs.writeFileSync(path.join(p.family.timeline, F1, 'Our story.txt'), 'Changed while it moved.\r\n');
  await page.getByText('The move didn’t finish, so nothing has changed.').waitFor();
  assert.equal(
    await page
      .locator('main.welcome p')
      .nth(1)
      .innerText()
      .then((x) => x.length > 0),
    true,
    'a reason',
  );
  assert.equal(await r.button('Try again').count(), 1);
  assert.equal(await r.button('Not now').count(), 1);
  assert.equal(fs.existsSync(p.store), false, 'no store');
});
