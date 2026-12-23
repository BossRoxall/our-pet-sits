// The map with its buttons. The Globe page has one, and so does the larger map of a story.
import { choice, h, iconButton } from './dom.ts';
import type { Shortcut } from './keys.ts';
import { sitMap } from './map.ts';
import { MAP_SHAPES, MAP_TYPES } from './settings.ts';
import { app, onPrefs, setPrefs } from './state.ts';

/** `all` shows the whole map. Anything in `more` goes on top of it as well. */
export function mapView(all: () => void, ...more: Node[]) {
  let map: ReturnType<typeof sitMap> | null = null;
  const zoom = (d: number) => map?.zoomBy(d);
  const message = h('p', { class: 'map-note', role: 'status', hidden: true });
  const types = choice(
    'Map',
    MAP_TYPES.map((x) => [...x]),
    app.prefs.mapType,
    (mapType) => setPrefs({ mapType }),
  );
  const shapes = choice(
    'Shape of the map',
    MAP_SHAPES.map((x) => [...x]),
    app.prefs.mapShape,
    (mapShape) => setPrefs({ mapShape }),
  );
  const box = h(
    'div',
    { class: 'globe-wrap' },
    h('div', { class: 'map-types' }, shapes, types),
    message,
    h(
      'div',
      { class: 'zoom' },
      iconButton('plus', 'Zoom in', () => zoom(1), { class: '' }),
      iconButton('minus', 'Zoom out', () => zoom(-1), { class: '' }),
      h('button', { type: 'button', class: 'world', 'data-tip': 'All of the map', onclick: all }, 'All'),
    ),
    ...more,
  );
  // They can be changed in Settings as well.
  const unwatch = onPrefs(() => {
    for (const b of [...shapes.children, ...types.children])
      b.setAttribute(
        'aria-pressed',
        String([app.prefs.mapShape, app.prefs.mapType].some((x) => x === b.textContent!.toLowerCase())),
      );
  });
  const keys: Shortcut[] = [
    { keys: ['+', '='], says: 'Zoom in', run: () => zoom(1) },
    { keys: ['-'], says: 'Zoom out', run: () => zoom(-1) },
    { keys: ['0'], says: 'Show the whole map', run: all },
  ];
  return {
    box,
    keys,
    /** Made once the box is on the page, so that the map knows the room it has. */
    start(label: string, pick: (indexes: number[]) => void) {
      map = sitMap(
        box,
        pick,
        (text) => {
          message.textContent = text;
          message.hidden = !text;
        },
        { label },
      );
      return map;
    },
    close() {
      unwatch();
      map?.destroy();
    },
  };
}
