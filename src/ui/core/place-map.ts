// Where a sit was: a strip of map at the top of its story, which opens a larger one.
import type { Entry } from '../../shared/types.ts';
import { h, icon } from './dom.ts';
import { sitMap } from './map.ts';
import { mapView } from './map-view.ts';
import { dialog } from './overlay.ts';
import { app, indexOf } from './state.ts';

/** A strip of map with one place on it. It can be given another place, and moved to another page. */
function makeStrip() {
  let e: Entry;
  let broken = false;
  const button = h('button', { type: 'button', class: 'btn small', onclick: () => largerMap(e) }, icon('larger'));
  button.append('Larger map');
  const box = h('div', { class: 'place-map' }, button);
  let map: ReturnType<typeof sitMap> | null = null;
  return {
    box,
    /** Once it is on the page. */
    show(entry: Entry) {
      e = entry;
      button.setAttribute('aria-label', `Larger map of where ${e.place} is`);
      map ??= sitMap(
        box,
        () => {},
        () => {
          // It has already gone back to the simple map if it could. The larger one says why.
          broken = !box.querySelector('.map-holder');
        },
        { still: true, label: '' },
      );
      box.hidden = broken;
      map.show([{ e, i: 0 }]);
      map.place(0);
    },
    remove: () => map?.destroy(),
  };
}

let strip: ReturnType<typeof makeStrip> | null = null;
/**
 * The strip for a story, or null where the place isn't known. One map serves every story: going from
 * one to the next only moves it, because a new map each time would flicker, and browsers allow few.
 */
export function placeStrip(e: Entry) {
  if (!e.at) return null;
  strip ??= makeStrip();
  const mine = strip;
  return { box: mine.box, show: () => mine.show(e) };
}
/** On leaving a story. The map is kept only if another story with a place comes next. */
export function leaveStrip() {
  const next = app.view.page === 'story' && app.entries[indexOf(app.view.id)];
  if (next && next.at) return;
  strip?.remove();
  strip = null;
}

function largerMap(e: Entry) {
  const all = () => map.overview([e.at![1], e.at![0]]);
  const view = mapView(all);
  const back = h('button', { type: 'button', class: 'btn', onclick: () => map.place(0, true) }, `Back to ${e.place}`);
  const d = dialog(e.place, [view.box, h('div', { class: 'actions' }, back)], {
    class: 'map-dialog',
    keysTitle: 'Map',
    keys: view.keys,
    closed: view.close,
  });
  const map = view.start(`Map of where ${e.place} is. Arrow keys move it.`, () => {});
  map.show([{ e, i: 0 }]);
  map.place(0);
  const canvas = d.box.querySelector<HTMLElement>('.maplibregl-canvas');
  // The arrow keys move the map at once, with no click first.
  if (canvas) canvas.focus();
  else back.hidden = true;
}
