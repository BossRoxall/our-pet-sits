// Draws a story. Text only ever goes in as text, so nothing in a file can become part of the page.
import { type Block, readStory, type Span } from '../../shared/story.ts';
import { h } from './dom.ts';

function inline(line: Span[]) {
  return line.map((s): Node | string => {
    let el: Node | string = s.text;
    if (s.italic) el = h('em', {}, el);
    if (s.bold) el = h('strong', {}, el);
    if (s.href) el = h('a', { href: s.href, target: '_blank', rel: 'noreferrer' }, el);
    return el;
  });
}
export function storyNodes(blocks: Block[] | string): HTMLElement[] {
  return (typeof blocks === 'string' ? readStory(blocks) : blocks).map((b) => {
    if (b.kind === 'p') return h('p', {}, inline(b.lines[0]));
    if (b.kind === 'h') return h('h2', {}, inline(b.lines[0]));
    if (b.kind === 'quote')
      return h(
        'blockquote',
        {},
        b.lines.map((l) => h('p', {}, inline(l))),
      );
    return h(
      b.kind,
      {},
      b.lines.map((l) => h('li', {}, inline(l))),
    );
  });
}
/** The pieces to read aloud, in order. */
export const spoken = (nodes: HTMLElement[]) =>
  nodes.flatMap((n) => (/^(P|H2)$/.test(n.tagName) ? [n] : [...n.querySelectorAll<HTMLElement>('p, li')]));
