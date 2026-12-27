type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/** Makes an element. Properties starting with "on" are listeners; false and null are left out. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...kids: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(
    ...(kids.flat().filter((k) => k != null && k !== false) as Node[]).map((k) =>
      typeof k === 'object' ? k : String(k),
    ),
  );
  return el;
}

const PATHS = {
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  down: 'M6 9l6 6 6-6',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4.5v15l12-7.5z',
  paw: 'M12 12c-3 0-5.5 3-5.5 5.2 0 1.6 1.2 2.3 2.6 2.3 1.1 0 1.9-.5 2.9-.5s1.8.5 2.9.5c1.4 0 2.6-.7 2.6-2.3C17.5 15 15 12 12 12zM5 9.5v1.2M9.3 5.5v1.6M14.7 5.5v1.6M19 9.5v1.2',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  close: 'M6 6l12 12M18 6L6 18',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  bin: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  help: 'M8.5 9a3.5 3.5 0 115.2 3.1c-1.1.6-1.7 1.3-1.7 2.6M12 18.6v.1',
  stop: 'M6 6h12v12H6z',
  filter: 'M3 5h18M6.5 12h11M10 19h4',
  bold: 'M7 5h6a3.5 3.5 0 010 7H7zM7 12h7a3.5 3.5 0 010 7H7z',
  italic: 'M10 5h7M7 19h7M14 5l-4 14',
  heading: 'M6 5v14M18 5v14M6 12h12',
  bullets: 'M9 6h12M9 12h12M9 18h12M4 6h.1M4 12h.1M4 18h.1',
  numbers: 'M10 6h11M10 12h11M10 18h11M3.5 4.5L5 4v5M3.5 14.5c.5-1.3 2.7-1 2.4.4-.2 1-1.4 1.6-2.4 3.1H6',
  quote: 'M5 5v14M10 8h11M10 12h11M10 16h7',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 017 0v3',
  link: 'M10 14a4.5 4.5 0 006.4 0l3-3A4.5 4.5 0 0013 4.6l-1 1M14 10a4.5 4.5 0 00-6.4 0l-3 3A4.5 4.5 0 0011 19.4l1-1',
  up: 'M12 19V6M6 11.5L12 5.5l6 6',
  undo: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 010 11h-3',
  redo: 'M16 5l4 4-4 4M20 9H10a5.5 5.5 0 000 11h3',
  larger: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
  unfound: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v5M12 16v.1',
};
export function icon(name: keyof typeof PATHS) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon${name === 'play' || name === 'stop' ? ' solid' : ''}`);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name]);
  svg.append(p);
  return svg;
}

/** A button with only a picture on it: always named, and the name shows as a tip. */
export const iconButton = (
  name: keyof typeof PATHS,
  label: string,
  onclick: (e: Event) => unknown,
  props: Props = {},
) =>
  h(
    'button',
    { type: 'button', class: 'btn square', 'aria-label': label, 'data-tip': label, onclick, ...props },
    icon(name),
  );

const notes = h('div', { class: 'notes', role: 'status' });
let ending = () => {};
/** A line at the bottom of the window. With something to undo it stays longer, and waits while it is being used. */
export function note(text: string, action?: { text: string; run: () => void; seconds: number }) {
  ending();
  if (!notes.isConnected) document.body.append(notes);
  let left = action?.seconds || 7;
  const close = () => {
    clearInterval(timer);
    el.remove();
  };
  const el = h(
    'div',
    { class: 'note' },
    h('span', {}, text),
    action &&
      h(
        'button',
        {
          class: 'btn',
          onclick: () => {
            close();
            action.run();
          },
        },
        action.text,
      ),
    iconButton('close', 'Close', close),
  );
  const timer = window.setInterval(() => {
    if (action || !el.matches(':hover, :focus-within')) left--;
    if (left <= 0) close();
  }, 1000);
  ending = close;
  notes.append(el);
}
export const reason = (e: unknown) =>
  (e as Error).message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
export const problem = (e: unknown) => note(reason(e));

/** A row of buttons where one is on. */
export function choice<T extends string | number>(
  label: string,
  options: [T, string][],
  value: T,
  pick: (v: T) => void,
) {
  const box = h('div', { class: 'seg-ctl', role: 'group', 'aria-label': label });
  const set = (v: T) =>
    box.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(options[i][0] === v)));
  box.append(
    ...options.map(([v, text]) =>
      h(
        'button',
        {
          type: 'button',
          onclick: () => {
            set(v);
            pick(v);
          },
        },
        text,
      ),
    ),
  );
  set(value);
  return box;
}
export const calm = matchMedia('(prefers-reduced-motion: reduce)');
export const typing = (e: Event) =>
  e.target instanceof HTMLElement && !!e.target.closest('input, textarea, select, [contenteditable]');
