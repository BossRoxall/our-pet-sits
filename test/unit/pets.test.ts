import assert from 'node:assert/strict';
import test from 'node:test';
import { readPets, writePets } from '../../src/shared/pets.ts';

test('pets become rows and come back as the same words', () => {
  for (const s of [
    'Dog (Pip)',
    'Dog (Pip, Border terrier)',
    'Dogs (Pip and Moss)',
    'Dogs (Pip and Moss, dachshunds)',
    'Dogs (Pip, Welsh sheepdog, and Moss, cocker)',
    'Cats (Fig, Tansy and Bramble)',
    'Dog (Pip, tall), cat (Fig), chickens',
    'Dogs (names not given)',
    'Dogs (2 Beagles)',
    'Dogs (Pip, bichon, and one other)',
    'Dogs (probably Pip and Moss)',
    'Dog (Pip), second visit',
    '3 miniature donkeys',
    'House only',
    'None (house and garden only',
  ])
    assert.equal(writePets(readPets(s)), s);
});
test('rows hold type, name and breed', () => {
  assert.deepEqual(readPets('2 cats (Fig and Tansy), fish').rows, [
    { type: 'Cat', name: 'Fig', breed: '' },
    { type: 'Cat', name: 'Tansy', breed: '' },
    { type: 'Fish', name: '', breed: '' },
  ]);
});
test('wording that cannot be split is kept when other pets change', () => {
  const p = readPets('Dogs (probably Pip and Moss), cat (Fig)');
  p.rows.push({ type: 'Cat', name: 'Tansy', breed: '' });
  assert.equal(writePets(p), 'Dogs (probably Pip and Moss), cats (Fig and Tansy)');
});
