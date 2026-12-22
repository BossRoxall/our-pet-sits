// Every keyboard shortcut goes through here. A page, dialog or panel hands in its
// table while it is open, and the "?" list is drawn from the same tables.
import { typing } from './dom.ts';
import { app } from './state.ts';

export interface Shortcut {
  /** As KeyboardEvent.key, with "Mod+" for Command (Control elsewhere) and "Shift+" when it matters. */
  keys: string[];
  says: string;
  /** Return false to leave the key alone after all. */
  run(k: KeyboardEvent): unknown;
  /** Left out where another part of the page answers the key itself, such as the story editor. */
  elsewhere?: boolean;
}
interface Layer {
  title: string;
  list: Shortcut[];
  /** Nothing underneath hears any keys. */
  modal: boolean;
  /** Asked before whatever has the focus. */
  first: () => boolean;
}
const layers: Layer[] = [];
let everywhere: Shortcut[] = [];
export const setEverywhere = (list: Shortcut[]) => {
  everywhere = list;
};

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = (k: KeyboardEvent) => (mac ? k.metaKey : k.ctrlKey);
const other = (k: KeyboardEvent) => k.altKey || (mac ? k.ctrlKey : k.metaKey);
const nameOf = (k: KeyboardEvent) =>
  `${mod(k) ? 'Mod+' : ''}${k.shiftKey && (mod(k) || k.key.length > 1) ? 'Shift+' : ''}${mod(k) ? k.key.toLowerCase() : k.key}`;
const single = (key: string) => key.length === 1 && key !== ' ';
const allowed = (key: string) => !single(key) || app.prefs.singleKeys;

/** The tables that apply now, nearest first. */
function open() {
  const from = layers.findLastIndex((l) => l.modal);
  return layers.slice(Math.max(0, from)).reverse();
}

export function useKeys(
  title: string,
  list: Shortcut[],
  { modal = false, first = () => false }: { modal?: boolean; first?: () => boolean } = {},
) {
  const layer: Layer = { title, list, modal, first };
  layers.push(layer);
  return () => {
    const at = layers.indexOf(layer);
    if (at >= 0) layers.splice(at, 1);
  };
}

/** Space and Enter press a button that has the focus; a video uses Space too. */
const presses = (k: KeyboardEvent) =>
  (k.key === ' ' || k.key === 'Enter') &&
  k.target instanceof Element &&
  !!k.target.closest('button, a, summary, video');

function heard(k: KeyboardEvent, first: boolean) {
  if (k.defaultPrevented || k.isComposing || other(k) || presses(k)) return;
  const name = nameOf(k);
  // An open list closes before anything else does.
  if (name === 'Escape' && k.target instanceof Element && k.target.matches('[role="combobox"][aria-expanded="true"]'))
    return;
  // A field may want Escape for itself, to put back what was in it. If not, it comes round again below.
  const late = name === 'Escape' && typing(k);
  if (first && late) return;
  if (!allowed(name) || (typing(k) && !name.startsWith('Mod+') && name !== 'Escape')) return;
  const tables = [...open().filter((l) => late || l.first() === first), ...(first ? [] : [{ list: everywhere }])];
  for (const { list } of tables)
    for (const s of list) {
      if (s.elsewhere || !s.keys.includes(name) || s.run(k) === false) continue;
      k.preventDefault();
      k.stopPropagation();
      return;
    }
}
document.addEventListener('keydown', (k) => heard(k, true), true);
document.addEventListener('keydown', (k) => heard(k, false));

const WORDS: Record<string, string> = {
  ArrowLeft: 'Left arrow',
  ArrowRight: 'Right arrow',
  ArrowUp: 'Up arrow',
  ArrowDown: 'Down arrow',
  ' ': 'Space',
  Escape: 'Esc',
  Mod: mac ? 'Command' : 'Ctrl',
};
/** "Mod+Shift+8" as the words printed on the keys. */
export const keyWords = (key: string) =>
  (key === '+' ? ['+'] : key.split('+')).map((p) => WORDS[p] || (p.length === 1 ? p.toUpperCase() : p));

export interface KeyList {
  title: string;
  rows: { keys: string[]; says: string }[];
}
export function shortcuts(): KeyList[] {
  return [...open().map((l) => ({ title: l.title, list: l.list })), { title: 'Everywhere', list: everywhere }]
    .map(({ title, list }) => ({
      title,
      rows: list.map((s) => ({ keys: s.keys.filter(allowed), says: s.says })).filter((s) => s.keys.length && s.says),
    }))
    .filter((l) => l.rows.length);
}
