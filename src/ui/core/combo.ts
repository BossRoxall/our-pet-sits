// A box to choose from a list: click it to see everything, or type to see only what has those
// letters in it. It follows the ARIA combobox pattern, and every list in the app is one of these.
import { h, icon } from './dom.ts';

export interface Option<T = unknown> {
  value: string;
  text: string;
  /** A second, quieter line. */
  detail?: string;
  data?: T;
}
interface Props<T> {
  id?: string;
  /** Its name, where no label points at it. */
  label?: string;
  value: string;
  /** Everything there is to choose from. */
  options?: Option<T>[];
  /** Or something that looks for it as the person types. */
  find?: (text: string) => Promise<Option<T>[]>;
  /** Words that aren't in the list are kept as they are. */
  free?: boolean;
  /** With `free`: Enter on words that aren't picked from the list. */
  enter?: (text: string) => void;
  placeholder?: string;
  /** Said when nothing matches. */
  none?: string;
  class?: string;
  changed: (value: string, option?: Option<T>) => void;
}
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

let made = 0;
export function combo<T = unknown>(p: Props<T>) {
  const id = p.id || `combo-${++made}`;
  const all = p.options || [];
  const named = (value: string) => all.find((o) => o.value === value);
  const current = () => (p.free ? input.value : last);
  const wordsFor = (value: string) => (p.free ? value : value ? named(value)?.text || '' : '');
  let last = p.value;
  let typed = false; // since something was last chosen
  let shown: Option<T>[] = [];
  let lit = -1;
  let turn = 0;

  const input = h('input', {
    type: 'text',
    id,
    value: wordsFor(p.value),
    placeholder: p.placeholder,
    autocomplete: 'off',
    spellcheck: 'false',
    role: 'combobox',
    'aria-label': p.label,
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': `${id}-list`,
  });
  const list = h('div', { role: 'listbox', id: `${id}-list`, 'aria-label': p.label || 'Choices' });
  const nothing = h('p', { class: 'hint', 'aria-hidden': 'true' });
  const said = h('span', { class: 'sr', role: 'status' });
  // In the top layer, so that no panel or scrolling part of the page cuts it off.
  const popup = h('div', { class: 'choices', popover: 'manual', hidden: true }, list, nothing);
  const arrow = h(
    'button',
    { type: 'button', class: 'combo-arrow', tabindex: '-1', 'aria-label': 'Show the list', 'aria-hidden': 'true' },
    icon('down'),
  );
  const box = h('div', { class: `combo ${p.class || ''}` }, input, all.length > 0 && arrow, popup, said);

  function place() {
    if (!box.isConnected) return close();
    const r = input.getBoundingClientRect();
    const below = innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const up = below < Math.min(list.scrollHeight, 200) && above > below;
    popup.style.maxHeight = `${Math.min(352, up ? above : below)}px`;
    popup.style.minWidth = `${r.width}px`;
    popup.style.left = `${Math.max(6, Math.min(innerWidth - popup.offsetWidth - 6, r.left))}px`;
    popup.style.top = up ? 'auto' : `${r.bottom + 4}px`;
    popup.style.bottom = up ? `${innerHeight - r.top + 4}px` : 'auto';
  }
  const scrolled = (e: Event) => {
    if (e.target !== list) place();
  };
  const isOpen = () => !popup.hidden;
  function close() {
    turn++;
    if (!isOpen()) return;
    if (popup.isConnected) popup.hidePopover?.();
    popup.hidden = true;
    said.textContent = '';
    input.setAttribute('aria-expanded', 'false');
    light(-1);
    document.removeEventListener('scroll', scrolled, true);
    window.removeEventListener('resize', place);
  }
  function light(n: number) {
    list.children[lit]?.setAttribute('aria-selected', 'false');
    lit = n;
    const el = list.children[n];
    el?.setAttribute('aria-selected', 'true');
    el?.scrollIntoView({ block: 'nearest' });
    if (el) input.setAttribute('aria-activedescendant', el.id);
    else input.removeAttribute('aria-activedescendant');
  }
  function draw(options: Option<T>[]) {
    shown = options;
    lit = -1;
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren(
      ...options.map((o, n) =>
        h(
          'div',
          {
            role: 'option',
            id: `${id}-${n}`,
            'aria-selected': 'false',
            class: !p.find && o.value === current() ? 'now' : null,
            onclick: () => choose(o),
            onpointermove: () => n !== lit && light(n),
          },
          h('span', {}, o.text),
          o.detail && h('small', {}, o.detail),
        ),
      ),
    );
    const none = p.none || (p.free ? 'Not in the list. That’s fine, it is kept as you typed it.' : 'Nothing matches.');
    nothing.textContent = none;
    nothing.hidden = options.length > 0;
    said.textContent = options.length ? `${options.length} to choose from` : none;
    if (!isOpen()) {
      popup.hidden = false;
      popup.showPopover?.();
      input.setAttribute('aria-expanded', 'true');
      document.addEventListener('scroll', scrolled, true);
      window.addEventListener('resize', place);
    }
    list.scrollTop = 0;
    place();
  }
  const having = (text: string) => {
    const want = plain(text);
    return all.filter((o) => plain(o.text).includes(want));
  };
  /** The whole list, starting at what is chosen now. */
  function showAll() {
    if (!all.length) return;
    draw(all);
    light(all.findIndex((o) => o.value === current()));
  }
  async function filter() {
    const text = input.value;
    if (!p.find) {
      draw(having(text));
      // The first match is ready for Enter, unless what was typed could be kept as it is.
      if (text.trim() && !p.free && shown.length) light(0);
      return;
    }
    const mine = ++turn;
    if (text.trim().length < 2) return close();
    await new Promise((ok) => setTimeout(ok, 160));
    if (mine !== turn) return;
    const found = await p.find(text.trim()).catch(() => []);
    if (mine === turn && document.activeElement === input) draw(found);
  }
  function choose(o: Option<T>) {
    const same = !p.find && o.value === last && !p.free;
    last = o.value;
    typed = false;
    input.value = p.free ? o.value : wordsFor(o.value);
    close();
    if (!same) p.changed(o.value, o);
  }
  /** Takes what was typed if it can only mean one thing. Otherwise the last choice comes back. */
  function settle() {
    if (typed && !p.find) {
      const text = plain(input.value);
      const some = having(text);
      const exact = text ? some.find((o) => plain(o.text) === text) : named('');
      const one = exact || (!p.free && text && some.length === 1 ? some[0] : null);
      if (one) choose(one);
      else if (!p.free) input.value = wordsFor(last);
    }
    typed = false;
    close();
  }

  input.addEventListener('input', () => {
    typed = true;
    if (p.free) {
      last = input.value;
      p.changed(input.value);
    }
    filter();
  });
  // Pressing keeps the focus, and the text ready to be typed over, in the box.
  let had = false;
  input.addEventListener('pointerdown', () => {
    had = document.activeElement === input;
  });
  input.addEventListener('click', () => {
    if (!had && !p.find) input.select();
    if (!isOpen()) showAll();
  });
  for (const el of [arrow, popup]) el.addEventListener('mousedown', (e) => e.preventDefault());
  arrow.addEventListener('click', () => {
    const was = isOpen();
    input.focus();
    input.select();
    if (was) close();
    else showAll();
  });
  input.addEventListener('blur', settle);
  input.addEventListener('keydown', (k) => {
    if (k.isComposing || k.metaKey || k.ctrlKey) return;
    const open = isOpen();
    if (k.key === 'ArrowDown' || k.key === 'ArrowUp') {
      const d = k.key === 'ArrowDown' ? 1 : -1;
      if (!open) {
        if (!all.length) return;
        showAll();
        if (lit < 0) light(d > 0 ? 0 : shown.length - 1);
      } else if (shown.length)
        light(lit < 0 ? (d > 0 ? 0 : shown.length - 1) : (lit + d + shown.length) % shown.length);
    } else if (k.key === 'Enter' && (open || (p.enter && input.value.trim()))) {
      if (open && lit >= 0) choose(shown[lit]);
      else if (p.enter) {
        typed = false;
        close();
        p.enter(input.value);
      } else if (p.free) close();
    } else if (k.key === 'Escape' && open) {
      if (typed && !p.free) input.value = wordsFor(last);
      if (!p.free) typed = false;
      close();
    } else return;
    k.preventDefault();
    k.stopPropagation();
  });
  return { box, input };
}
