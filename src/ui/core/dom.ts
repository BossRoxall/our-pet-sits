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
  pause: 'M8 5v14M16 5v14',
  play: 'M7 4.5v15l12-7.5z',
  close: 'M6 6l12 12M18 6L6 18',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5',
  plus: 'M12 5v14M5 12h14',
  bin: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
};
export function icon(name: keyof typeof PATHS) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `icon${name === 'play' ? ' solid' : ''}`);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name]);
  svg.append(p);
  return svg;
}

let noteTimer = 0;
export function note(text: string) {
  document.querySelector('.note')?.remove();
  clearTimeout(noteTimer);
  const el = h('div', { class: 'note', role: 'status' }, text);
  document.body.append(el);
  noteTimer = window.setTimeout(() => el.remove(), 7000);
}
export const reason = (e: unknown) =>
  (e as Error).message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '');
export const problem = (e: unknown) => note(reason(e));

/** A dialog that removes itself. Resolves with the pressed button's value, or '' if dismissed. */
export function ask(
  title: string,
  body: (Node | string)[],
  buttons: { text: string; value: string; main?: boolean }[],
  wide = false,
): Promise<string> {
  return new Promise((ok) => {
    const box = h(
      'dialog',
      {
        class: wide ? 'wide' : null,
        'aria-label': title,
        onclose: () => {
          box.remove();
          ok(box.returnValue);
        },
      },
      h('h2', {}, title),
      body.map((b) => (typeof b === 'string' ? h('p', {}, b) : b)),
      h(
        'div',
        { class: 'tools' },
        buttons.map((b) =>
          h('button', { class: `btn${b.main ? ' main' : ''}`, onclick: () => box.close(b.value) }, b.text),
        ),
      ),
    );
    box.returnValue = '';
    document.body.append(box);
    box.showModal();
  });
}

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
