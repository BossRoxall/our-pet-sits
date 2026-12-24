import assert from 'node:assert/strict';
import test from 'node:test';
import { contrast, THEMES, type Tokens } from '../../src/shared/themes.ts';

const TEXT: [keyof Tokens, keyof Tokens][] = [
  ['ink', 'paper'],
  ['ink', 'sheet'],
  ['ink', 'wash'],
  ['ink', 'well'],
  ['soft', 'paper'],
  ['soft', 'sheet'],
  ['link', 'paper'],
  ['link', 'sheet'],
  ['link', 'wash'],
  ['onBar', 'bar'],
  ['onAccent', 'accent'],
  ['onAccent', 'accentDeep'],
  ['paper', 'ink'],
  ['trip', 'paper'],
  ['warn', 'sheet'],
  ['warn', 'paper'],
  ['onPin', 'sit'],
  ['onPin', 'between'],
  ['onPin', 'home'],
  ['label', 'land'],
  ['label', 'sea'],
  ['label', 'halo'],
  ['town', 'land'],
  ['town', 'halo'],
  ['soft', 'space'],
  ['onShared', 'shared'],
  ['onRemove', 'remove'],
  ['ink', 'removeWash'],
  // The hint in the Remove photos bar.
  ['soft', 'removeWash'],
];
const SHAPES: [keyof Tokens, keyof Tokens][] = [
  ['edge', 'sheet'],
  ['edge', 'paper'],
  ['focus', 'paper'],
  ['focus', 'sheet'],
  ['sit', 'land'],
  ['between', 'land'],
  ['home', 'land'],
  ['sit', 'sea'],
  ['shared', 'sheet'],
  ['shared', 'paper'],
  ['remove', 'removeWash'],
  ['remove', 'paper'],
  // The Remove photos bar: its buttons' edges and the focus outline on it.
  ['ink', 'removeWash'],
  ['focus', 'removeWash'],
];

// The viewer's background is fixed (src/ui/core/style.css), whatever the theme.
const VIEWER = '#0c1110';

for (const t of THEMES) {
  test(`${t.name}: text is at least 4.5:1, controls and dots 3:1`, () => {
    const low = [...TEXT.map((p) => [...p, 4.5] as const), ...SHAPES.map((p) => [...p, 3] as const)]
      .map(([a, b, want]) => ({ a, b, want, got: contrast(t.c[a], t.c[b]) }))
      .filter((x) => x.got < x.want);
    assert.deepEqual(
      low.map((x) => `${x.a} on ${x.b}: ${x.got.toFixed(2)}`),
      [],
    );
  });
}

for (const t of THEMES) {
  test(`${t.name}: shared is at least 3:1 on the viewer's background`, () => {
    assert.ok(contrast(t.c.shared, VIEWER) >= 3, contrast(t.c.shared, VIEWER).toFixed(2));
  });
}
