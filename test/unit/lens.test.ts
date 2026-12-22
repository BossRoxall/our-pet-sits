import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bend, widen } from '../../src/ui/core/lens.ts';

test('the lens keeps the order, the ends and the point under the pointer', () => {
  const H = 600;
  for (const at of [0, 3, 40, 300, 590, 600])
    for (const strength of [0, 0.5, 1]) {
      const ys = Array.from({ length: 101 }, (_, i) => i * 6);
      const to = ys.map((y) => bend(y, at, H, 90, strength));
      to.forEach((y, i) => assert.ok(!i || y > to[i - 1], 'nothing changes places'));
      assert.ok(Math.abs(to[0]) < 1e-6 && Math.abs(to[100] - H) < 1e-6, 'the ends stay');
      assert.ok(Math.abs(bend(at, at, H, 90, strength) - at) < 1e-6, 'the pointer stays on what it is on');
      if (!strength) to.forEach((y, i) => assert.ok(Math.abs(y - ys[i]) < 1e-6));
    }
  const tall = (y: number) => bend(y + 3, 300, H, 90, 1) - bend(y - 3, 300, H, 90, 1);
  assert.ok(tall(303) > 12 && tall(303) > tall(330) && tall(330) > tall(360) && tall(360) > tall(395));
  assert.ok(widen(300, 300, 90, 1) > widen(330, 300, 90, 1) && widen(400, 300, 90, 1) === 1);
});
