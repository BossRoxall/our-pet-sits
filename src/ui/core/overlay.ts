// The only two things that open over a page: a dialog, which dims it and is for a
// question or a task, and a panel, which hangs from the button that opened it.
// Both close with Escape, a click outside or their close button, and give the
// focus back.
import { h, iconButton } from './dom.ts';
import { type Shortcut, useKeys } from './keys.ts';

type Kid = Node | string | null | undefined | false;
export interface Dialog {
  box: HTMLDialogElement;
  /** Everything under the title. */
  fill(title: string, ...kids: Kid[]): void;
  /** Closes without asking. */
  close(value?: string): void;
}
interface Options {
  class?: string;
  /** Asked when someone closes it with Escape, a click outside or the close button. Answer false to stay open. */
  mayClose?: () => boolean | Promise<boolean>;
  closed?: (value: string) => void;
  /** Its own shortcuts, and what to call them in the "?" list. */
  keys?: Shortcut[];
  keysTitle?: string;
  /** Has its own top bar, so no title or close button is added. */
  bare?: boolean;
  /** Its keys work whatever has the focus. */
  first?: boolean;
}

let count = 0;
export function dialog(title: string, kids: Kid[], options: Options = {}): Dialog {
  const id = `dialog-${++count}`;
  let asking = false;
  const leave = async () => {
    if (asking || !box.open) return;
    asking = true;
    const yes = options.mayClose ? await options.mayClose() : true;
    asking = false;
    if (yes) close();
  };
  const box = h('dialog', {
    class: options.class,
    'aria-labelledby': options.bare ? null : id,
    'aria-label': options.bare ? title : null,
    // Where this is understood, Escape is left to the key table below.
    closedby: 'none',
    oncancel: (e: Event) => {
      if (e.target !== box) return;
      e.preventDefault();
      leave();
    },
    onclose: () => done(),
  });
  const opener = document.activeElement as HTMLElement | null;
  let over = false;
  // Not left to the close event, which comes late, or never in a window that isn't showing.
  const done = () => {
    if (over) return;
    over = true;
    release();
    box.remove();
    // Only now, because nothing outside a full screen can take the focus.
    if (!box.contains(opener) && opener !== document.body) opener?.focus({ preventScroll: true });
    // The button that opened it may have been redrawn since.
    if (document.activeElement === document.body)
      document.querySelector<HTMLElement>('main .scroller, main')?.focus({ preventScroll: true });
    options.closed?.(box.returnValue);
  };
  const close = (value = '') => {
    if (!box.open) return;
    box.close(value);
    done();
  };
  // A click that starts inside and ends outside is someone selecting text.
  const outside = (e: MouseEvent) => {
    const r = box.getBoundingClientRect();
    return e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom);
  };
  let began = false;
  box.addEventListener('pointerdown', (e) => {
    began = outside(e);
  });
  box.addEventListener('click', (e) => {
    if (began && outside(e)) leave();
  });
  const fill = (heading: string, ...inside: Kid[]) => {
    const list = inside.filter(Boolean).map((k) => (typeof k === 'string' ? h('p', {}, k) : (k as Node)));
    if (options.bare) return box.replaceChildren(...list);
    box.replaceChildren(
      h('div', { class: 'dialog-head' }, h('h2', { id }, heading), iconButton('close', 'Close', leave)),
      ...list,
    );
  };
  fill(title, ...kids);
  box.returnValue = '';
  document.body.append(box);
  box.showModal();
  const release = useKeys(
    options.keysTitle || title,
    [...(options.keys || []), { keys: ['Escape'], says: 'Close', run: leave }],
    { modal: true, first: () => !!options.first },
  );
  // Start on the first thing to do, rather than on Close.
  if (!options.bare)
    (
      box.querySelector<HTMLElement>('[autofocus]') ||
      box.querySelector<HTMLElement>('.dialog-head ~ * :is(input, select, textarea, button):not(:disabled)') ||
      box.querySelector<HTMLElement>('.btn')
    )?.focus();
  return { box, fill, close };
}

export interface Choice {
  text: string;
  value: string;
  main?: boolean;
  /** Removes something. */
  danger?: boolean;
}
export const buttons = (...list: Node[]) => h('div', { class: 'actions' }, ...list);

/** A question. Resolves with the pressed button's value, or '' if it was closed. */
export function ask(title: string, body: Kid[], choices: Choice[], wide = false): Promise<string> {
  return new Promise((ok) => {
    const row = buttons(
      ...choices.map((b) =>
        h(
          'button',
          {
            class: `btn${b.main ? ' main' : ''}${b.danger ? ' danger' : ''}`,
            autofocus: !!b.main || choices.length === 1,
            onclick: () => d.close(b.value),
          },
          b.text,
        ),
      ),
    );
    const d = dialog(title, [...body, row], { class: wide ? 'wide' : '', closed: ok });
  });
}

/** Turns a button into one that opens and closes a panel. `where` is the element the panel hangs in. */
export function panel(button: HTMLButtonElement, where: HTMLElement, title: string, content: () => (Node | false)[]) {
  let box: HTMLElement | null = null;
  let release = () => {};
  /** It hangs from the right edge of its button, and moves over where that would put it outside the window. */
  const fit = () => {
    if (!box) return;
    box.style.right = '';
    const { left } = box.getBoundingClientRect();
    if (left < 16) box.style.right = `${left - 16}px`;
  };
  const away = (e: Event) => {
    const at = e.target as Node;
    if (!box?.contains(at) && !button.contains(at)) close(false);
  };
  function close(back = true) {
    if (!box) return;
    // Leaving a field is what settles it, and one that is taken away never says it was left.
    if (box.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    box.remove();
    box = null;
    release();
    document.removeEventListener('pointerdown', away, true);
    window.removeEventListener('resize', fit);
    button.setAttribute('aria-expanded', 'false');
    if (back) button.focus();
  }
  function fill() {
    box?.replaceChildren(
      h(
        'div',
        { class: 'dialog-head' },
        h('h2', {}, title),
        iconButton('close', 'Close', () => close()),
      ),
      ...content().filter((x) => !!x),
    );
    fit();
  }
  function open() {
    box = h('div', { class: 'panel', role: 'dialog', 'aria-label': title });
    where.append(box);
    fill();
    window.addEventListener('resize', fit);
    release = useKeys(title, [{ keys: ['Escape'], says: 'Close', run: () => close() }]);
    document.addEventListener('pointerdown', away, true);
    button.setAttribute('aria-expanded', 'true');
    box.querySelector<HTMLElement>('select, input')?.focus();
  }
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => (box ? close() : open()));
  return {
    close,
    /** Draws what is inside again, if it is open. */
    redraw() {
      if (!box) return;
      const had = box.contains(document.activeElement) && document.activeElement;
      const name = had && had.getAttribute('aria-label');
      const top = box.scrollTop;
      fill();
      box.scrollTop = top;
      // Back to the same thing where it is still there.
      const same = name && [...box.querySelectorAll<HTMLElement>('[aria-label]')].find((x) => x.ariaLabel === name);
      if (had) (same || box.querySelector<HTMLElement>('input'))?.focus({ preventScroll: true });
    },
  };
}
