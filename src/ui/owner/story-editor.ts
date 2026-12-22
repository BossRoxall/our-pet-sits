// The box a story is written in. It shows bold as bold, and keeps only what
// shared/story.ts can store.
import { baseKeymap, lift, setBlockType, toggleMark, wrapIn } from 'prosemirror-commands';
import { history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { type Node as Doc, Fragment, type Mark, type NodeType, Schema, Slice } from 'prosemirror-model';
import { liftListItem, splitListItem, wrapInList } from 'prosemirror-schema-list';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { type Block, goodLink, readStory, type Span, writeStory } from '../../shared/story.ts';
import { h, type icon, iconButton } from '../core/dom.ts';
import { keyWords, type Shortcut } from '../core/keys.ts';
import { buttons, dialog } from '../core/overlay.ts';
import { cleanHtml } from './paste.ts';

const schema = new Schema({
  nodes: {
    doc: { content: '(paragraph | heading | blockquote | bullet_list | ordered_list)+' },
    paragraph: { content: 'text*', parseDOM: [{ tag: 'p' }], toDOM: () => ['p', 0] },
    heading: { content: 'text*', defining: true, parseDOM: [{ tag: 'h2' }], toDOM: () => ['h2', 0] },
    blockquote: {
      content: 'paragraph+',
      defining: true,
      parseDOM: [{ tag: 'blockquote' }],
      toDOM: () => ['blockquote', 0],
    },
    bullet_list: { content: 'list_item+', parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
    ordered_list: { content: 'list_item+', parseDOM: [{ tag: 'ol' }], toDOM: () => ['ol', 0] },
    list_item: { content: 'paragraph', defining: true, parseDOM: [{ tag: 'li' }], toDOM: () => ['li', 0] },
    text: {},
  },
  marks: {
    // First, so that it is drawn around the others and stays in one piece.
    ours: { parseDOM: [{ tag: 'mark.ours' }], toDOM: () => ['mark', { class: 'ours' }, 0] },
    link: {
      attrs: { href: {} },
      inclusive: false,
      parseDOM: [
        {
          tag: 'a[href]',
          getAttrs: (el) => (goodLink(el.getAttribute('href')!) ? { href: el.getAttribute('href') } : false),
        },
      ],
      toDOM: (m) => ['a', { href: m.attrs.href }, 0],
    },
    strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
    em: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
  },
});
const { nodes: N, marks: M } = schema;

// ---------- between the file's blocks and the editor's document ----------
function toDoc(blocks: Block[]): Doc {
  const inline = (line: Span[]) =>
    line
      .filter((s) => s.text)
      .map((s) => {
        const marks: Mark[] = [];
        if (s.ours) marks.push(M.ours.create());
        if (s.href) marks.push(M.link.create({ href: s.href }));
        if (s.bold) marks.push(M.strong.create());
        if (s.italic) marks.push(M.em.create());
        return schema.text(s.text, marks);
      });
  const p = (l: Span[]) => N.paragraph.create(null, inline(l));
  const list = blocks.map((b) => {
    if (b.kind === 'p') return p(b.lines[0]);
    if (b.kind === 'h') return N.heading.create(null, inline(b.lines[0]));
    if (b.kind === 'quote') return N.blockquote.create(null, b.lines.map(p));
    return (b.kind === 'ul' ? N.bullet_list : N.ordered_list).create(
      null,
      b.lines.map((l) => N.list_item.create(null, p(l))),
    );
  });
  return N.doc.create(null, list.length ? list : [N.paragraph.create()]);
}
function fromDoc(doc: Doc): Block[] {
  const line = (n: Doc): Span[] => {
    const out: Span[] = [];
    n.forEach((t) => {
      const href = t.marks.find((m) => m.type === M.link)?.attrs.href;
      out.push({
        text: t.text || '',
        ...(t.marks.some((m) => m.type === M.strong) && { bold: true }),
        ...(t.marks.some((m) => m.type === M.em) && { italic: true }),
        ...(href && { href }),
        ...(t.marks.some((m) => m.type === M.ours) && { ours: true }),
      });
    });
    return out;
  };
  const kinds = new Map<NodeType, Block['kind']>([
    [N.heading, 'h'],
    [N.blockquote, 'quote'],
    [N.bullet_list, 'ul'],
    [N.ordered_list, 'ol'],
  ]);
  const out: Block[] = [];
  doc.forEach((n) => {
    const lines: Span[][] = [];
    if (n.isTextblock) lines.push(line(n));
    else
      n.descendants((x) => {
        if (x.isTextblock) lines.push(line(x));
        return !x.isTextblock;
      });
    out.push({ kind: kinds.get(n.type) || 'p', lines });
  });
  return out;
}

// ---------- what the buttons do ----------
const inside = (state: EditorState, type: NodeType) => {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === type) return d;
  return 0;
};
const hasMark = (state: EditorState, type: Mark['type']) => {
  const { from, to, empty, $from } = state.selection;
  return empty ? !!type.isInSet(state.storedMarks || $from.marks()) : state.doc.rangeHasMark(from, to, type);
};
const list =
  (type: NodeType, other: NodeType): Command =>
  (state, dispatch, view) => {
    if (inside(state, type)) return liftListItem(N.list_item)(state, dispatch, view);
    const depth = inside(state, other);
    if (!depth) return wrapInList(type)(state, dispatch, view);
    dispatch?.(state.tr.setNodeMarkup(state.selection.$from.before(depth), type));
    return true;
  };

/** All of what is selected is private, or the cursor is among private words. */
const isOurs = (state: EditorState) => {
  const { from, to, empty, $from } = state.selection;
  if (empty) return !!M.ours.isInSet(state.storedMarks || $from.marks());
  let all = true;
  let any = false;
  state.doc.nodesBetween(from, to, (n) => {
    if (!n.isText) return;
    any = true;
    if (!M.ours.isInSet(n.marks)) all = false;
  });
  return any && all;
};
/** Keeps the selected words private, or the whole paragraph when none are selected. */
const keepOurs: Command = (state, dispatch) => {
  const { from, to, empty, $from } = state.selection;
  const on = isOurs(state);
  const [a, b] = empty ? [$from.start(), $from.end()] : [from, to];
  if (!dispatch) return true;
  const { tr } = state;
  if (a < b) on ? tr.removeMark(a, b, M.ours) : tr.addMark(a, b, M.ours.create());
  if (empty) on ? tr.removeStoredMark(M.ours) : tr.addStoredMark(M.ours.create());
  dispatch(tr.scrollIntoView());
  return true;
};
/** A new paragraph after private words starts private too: the safe way to be wrong, and it shows. */
const staying =
  (make: Command): Command =>
  (state, dispatch, view) => {
    const on = isOurs(state);
    return make(
      state,
      dispatch &&
        ((tr) => {
          if (on) tr.ensureMarks([M.ours.create()]);
          dispatch(tr);
        }),
      view,
    );
  };

interface Tool {
  icon: Parameters<typeof icon>[0];
  says: string;
  /** Written on the button as well. */
  text?: string;
  /** Written as in core/keys.ts. */
  key: string;
  run: Command;
  on?: (s: EditorState) => boolean;
}

export function storyEditor(first: string, label: string, changed: () => void) {
  /** Where the link under the cursor starts and ends. */
  function linkAt(state: EditorState) {
    const { $from, from, to, empty } = state.selection;
    if (!empty) {
      let href = '';
      state.doc.nodesBetween(from, to, (n) => {
        href ||= M.link.isInSet(n.marks)?.attrs.href || '';
      });
      return { from, to, href };
    }
    let found = { from, to, href: '' };
    const start = $from.start();
    $from.parent.forEach((n, offset) => {
      const href = M.link.isInSet(n.marks)?.attrs.href;
      const a = start + offset;
      const b = a + n.nodeSize;
      if (!href || a > from) return;
      if (found.href === href && found.to === a) found.to = b;
      else if (b >= from || found.to < from) found = { from: a, to: b, href };
    });
    return found.href && found.from <= from && found.to >= from ? found : { from, to, href: '' };
  }
  function askLink() {
    const at = linkAt(view.state);
    const words = view.state.doc.textBetween(at.from, at.to, ' ');
    const address = h('input', {
      type: 'text',
      id: 'link-to',
      value: at.href,
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const text = h('input', { type: 'text', id: 'link-text', autocomplete: 'off' });
    const wrong = h('p', { class: 'wrong', role: 'alert' });
    const save = () => {
      let href = address.value.trim();
      if (!/^[a-z]+:/i.test(href)) href = /^[^\s/]+@[^\s/]+$/.test(href) ? `mailto:${href}` : `https://${href}`;
      if (!goodLink(href) || !/\w\.\w/.test(href)) {
        wrong.textContent = 'That doesn’t look like a web address. It should be like www.example.com.';
        address.focus();
        return;
      }
      const { tr } = view.state;
      if (words) tr.removeMark(at.from, at.to, M.link).addMark(at.from, at.to, M.link.create({ href }));
      else tr.insert(at.from, schema.text(text.value.trim() || address.value.trim(), [M.link.create({ href })]));
      d.close();
      view.dispatch(tr);
      view.focus();
    };
    const d = dialog(
      at.href ? 'Change this link' : 'Add a link',
      [
        h(
          'form',
          {
            onsubmit: (e: Event) => {
              e.preventDefault();
              save();
            },
          },
          h('div', { class: 'field' }, h('label', { for: 'link-to' }, 'Web address'), address),
          !words && h('div', { class: 'field' }, h('label', { for: 'link-text' }, 'Words to show, if you like'), text),
          wrong,
          buttons(
            h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel'),
            ...(at.href
              ? [
                  h(
                    'button',
                    {
                      type: 'button',
                      class: 'btn',
                      onclick: () => {
                        d.close();
                        view.dispatch(view.state.tr.removeMark(at.from, at.to, M.link));
                        view.focus();
                      },
                    },
                    'Remove the link',
                  ),
                ]
              : []),
            h('button', { type: 'submit', class: 'btn main' }, at.href ? 'Change the link' : 'Add the link'),
          ),
        ),
      ],
      { class: 'link-dialog' },
    );
  }

  const tools: (Tool | null)[] = [
    { icon: 'bold', says: 'Bold', key: 'Mod+b', run: toggleMark(M.strong), on: (s) => hasMark(s, M.strong) },
    { icon: 'italic', says: 'Italic', key: 'Mod+i', run: toggleMark(M.em), on: (s) => hasMark(s, M.em) },
    {
      icon: 'heading',
      says: 'Heading',
      key: 'Mod+Shift+h',
      run: (s, go, v) => setBlockType(inside(s, N.heading) ? N.paragraph : N.heading)(s, go, v),
      on: (s) => !!inside(s, N.heading),
    },
    null,
    {
      icon: 'bullets',
      says: 'List with dots',
      key: 'Mod+Shift+8',
      run: list(N.bullet_list, N.ordered_list),
      on: (s) => !!inside(s, N.bullet_list),
    },
    {
      icon: 'numbers',
      says: 'List with numbers',
      key: 'Mod+Shift+7',
      run: list(N.ordered_list, N.bullet_list),
      on: (s) => !!inside(s, N.ordered_list),
    },
    {
      icon: 'quote',
      says: 'Quote',
      key: 'Mod+Shift+9',
      run: (s, go, v) => (inside(s, N.blockquote) ? lift : wrapIn(N.blockquote))(s, go, v),
      on: (s) => !!inside(s, N.blockquote),
    },
    {
      icon: 'link',
      says: 'Link',
      key: 'Mod+k',
      run: (_s, go) => {
        if (go) askLink();
        return true;
      },
      on: (s) => !!linkAt(s).href,
    },
    null,
    {
      icon: 'lock',
      says: 'Just for us: leave this out when we share',
      text: 'Just for us',
      key: 'Mod+Shift+u',
      run: keepOurs,
      on: isOurs,
    },
    null,
    { icon: 'undo', says: 'Undo', key: 'Mod+z', run: undo },
    { icon: 'redo', says: 'Redo', key: 'Mod+Shift+z', run: redo },
  ];
  const real = tools.filter((t) => t !== null);

  const made = new Map<Tool, HTMLButtonElement>();
  const bar = h(
    'div',
    {
      class: 'story-tools',
      role: 'toolbar',
      'aria-label': 'How the words look',
      // Keeps the words selected while a button is pressed.
      onmousedown: (e: Event) => e.preventDefault(),
      onkeydown: (k: KeyboardEvent) => {
        const d = { ArrowLeft: -1, ArrowRight: 1 }[k.key];
        if (!d) return;
        const all = [...made.values()].filter((b) => !b.disabled);
        const to = all[(all.indexOf(k.target as HTMLButtonElement) + d + all.length) % all.length];
        for (const b of all) b.tabIndex = b === to ? 0 : -1;
        to.focus();
        k.preventDefault();
        k.stopPropagation();
      },
    },
    tools.map((t) => {
      if (!t) return h('i', {});
      const b = iconButton(
        t.icon,
        t.says,
        () => {
          t.run(view.state, view.dispatch, view);
          if (t.key !== 'Mod+k') view.focus();
        },
        { 'data-tip': `${t.says} (${keyWords(t.key).join(' ')})`, tabindex: t === tools[0] ? '0' : '-1' },
      );
      if (t.text) {
        b.classList.remove('square');
        b.append(t.text);
        b.setAttribute('aria-label', t.text);
      }
      made.set(t, b);
      return b;
    }),
  );
  const redraw = () => {
    for (const [t, b] of made) {
      b.disabled = !t.run(view.state);
      if (t.on) b.setAttribute('aria-pressed', String(t.on(view.state)));
    }
    const all = [...made.values()];
    if (!all.some((b) => b.tabIndex === 0 && !b.disabled)) {
      for (const b of all) b.tabIndex = -1;
      const one = all.find((b) => !b.disabled);
      if (one) one.tabIndex = 0;
    }
  };

  const fresh = (story: string) =>
    EditorState.create({
      doc: toDoc(readStory(story)),
      plugins: [
        history(),
        keymap({
          ...Object.fromEntries(real.map((t) => [t.key.replaceAll('+', '-'), t.run])),
          Enter: staying(splitListItem(N.list_item)),
          // One kind of new line is enough: always a new paragraph.
          'Shift-Enter': staying(splitListItem(N.list_item)),
        }),
        keymap({ ...baseKeymap, Enter: staying(baseKeymap.Enter), 'Shift-Enter': staying(baseKeymap.Enter) }),
      ],
    });
  const box = h('div', { class: 'story-box' });
  const view: EditorView = new EditorView(box, {
    state: fresh(first),
    // Clear of the toolbar above and the Save bar below.
    scrollThreshold: { top: 80, bottom: 150, left: 0, right: 0 },
    scrollMargin: { top: 80, bottom: 150, left: 0, right: 0 },
    attributes: {
      id: 'story',
      class: 'story',
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': label,
      spellcheck: 'true',
    },
    // Copied from this box: already right. From anywhere else: tidied first.
    transformPastedHTML: (html) => (html.includes('data-pm-slice') ? html : cleanHtml(html)),
    // What is put among private words is private as well.
    transformPasted: (slice, v) => {
      if (!isOurs(v.state)) return slice;
      const mark = (f: Fragment): Fragment =>
        Fragment.from(
          f.content.map((n) => (n.isText ? n.mark(M.ours.create().addToSet(n.marks)) : n.copy(mark(n.content)))),
        );
      return new Slice(mark(slice.content), slice.openStart, slice.openEnd);
    },
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr));
      redraw();
      if (tr.docChanged) changed();
    },
  });
  redraw();
  const value = () => writeStory(fromDoc(view.state.doc));

  return {
    box: h('div', { class: 'story-editor' }, bar, box),
    keys: real.map((t): Shortcut => ({ keys: [t.key], says: t.says, elsewhere: true, run: () => false })),
    /** As it would go in the file. */
    value,
    set(story: string) {
      view.updateState(fresh(story));
      redraw();
    },
    focusEnd() {
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
      view.focus();
    },
    destroy: () => view.destroy(),
  };
}
