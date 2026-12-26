// The page the move is offered on: what it says, what the buttons do, and how it ends.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import * as D from '../../src/main/details.ts';
import { faults, launch, prepareLight } from './app.ts';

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
  await page.getByText('Your sits have moved.').waitFor();
  await r.button('Carry on').click();
  await page.waitForSelector('main.globe-page');
});

test('the page has no accessibility faults', async (t) => {
  const r = await launch(t, await prepareLight(t), { expect: OFFERED });
  await r.page.getByRole('heading', { name: 'Moving your sits into the app' }).waitFor();
  assert.deepEqual(await faults(r.page), []);
});
