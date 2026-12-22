// Turns whatever Word, a web page or an email puts on the clipboard into the few
// things a story can hold. Everything else about how it looked is dropped.
import { type Block, goodLink, type Span } from '../../shared/story.ts';
import { storyNodes } from '../core/story-view.ts';

const SKIP = /^(STYLE|SCRIPT|TITLE|HEAD|META|LINK|TEMPLATE|NOSCRIPT|SVG|IFRAME|OBJECT|BUTTON|SELECT|TEXTAREA)$/i;
const BLOCKS =
  /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|TABLE|TBODY|THEAD|TR|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|FIGURE|FIGCAPTION|PRE|HR|DL|DT|DD|ADDRESS|BODY)$/;

interface Look {
  bold: boolean;
  italic: boolean;
  href?: string;
  ours?: boolean;
  kind: Block['kind'];
  /** Which list or quote this is part of. */
  group?: object;
}

export function readHtml(html: string): Block[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: (Block & { group?: object })[] = [];
  let line: Span[] = [];
  let at: Look = { bold: false, italic: false, kind: 'p' };
  const end = () => {
    if (line.some((s) => s.text.trim())) {
      const last = out.at(-1);
      if (last && at.group && last.group === at.group && last.kind === at.kind) last.lines.push(line);
      else out.push({ kind: at.kind, lines: [line], group: at.group });
    }
    line = [];
  };
  function walk(node: Node, look: Look) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent || '').replace(/[\s\u00a0]+/g, ' ');
      const heading = look.kind === 'h'; // a heading is already bold
      if (text)
        line.push({
          text: line.length ? text : text.trimStart(),
          ...(look.bold && !heading && { bold: true }),
          ...(look.italic && { italic: true }),
          ...(look.href && { href: look.href }),
          ...(look.ours && { ours: true }),
        });
      return;
    }
    if (!(node instanceof Element) && node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    const style = el.getAttribute('style') || '';
    if (SKIP.test(tag) || /display:\s*none|mso-list:\s*ignore/i.test(style)) return;
    if (tag === 'BR') return look.kind === 'p' || look.kind === 'quote' ? end() : void line.push({ text: ' ' });
    const next = { ...look };
    if (/^(B|STRONG)$/.test(tag)) next.bold = true;
    // Private words copied from a story stay private.
    if (tag === 'MARK' && el.classList.contains('ours')) next.ours = true;
    if (/^(I|EM|CITE)$/.test(tag)) next.italic = true;
    const weight = /font-weight:\s*(\w+)/i.exec(style)?.[1];
    if (weight) next.bold = /bold/i.test(weight) || Number(weight) >= 600;
    const slant = /font-style:\s*(\w+)/i.exec(style)?.[1];
    if (slant) next.italic = /italic|oblique/i.test(slant);
    if (tag === 'A') {
      const href = el.getAttribute('href') || '';
      if (goodLink(href)) next.href = href;
    }
    if (/^H[1-6]$/.test(tag)) next.kind = 'h';
    if (tag === 'UL' || tag === 'OL') {
      // A list inside a list becomes part of it.
      if (look.kind !== 'ul' && look.kind !== 'ol') Object.assign(next, { kind: tag.toLowerCase(), group: el });
    }
    if (tag === 'BLOCKQUOTE') Object.assign(next, { kind: 'quote', group: el });
    // Word writes its lists as paragraphs, with the bullet typed in.
    if (tag === 'P' && /mso-list:/i.test(style)) {
      const sign = [...el.querySelectorAll('[style]')].find((x) =>
        /mso-list:\s*ignore/i.test(x.getAttribute('style')!),
      );
      const kind = /^\W*(\d+|[a-z]|[ivx]+)[.)]/i.test(sign?.textContent?.trim() || '') ? 'ol' : 'ul';
      const last = out.at(-1);
      const joins = last?.kind === kind && last.group === WORD;
      Object.assign(next, { kind, group: joins || last?.group !== WORD ? WORD : {} });
    }
    const block = BLOCKS.test(tag);
    if (block) end();
    if (tag === 'TD' || tag === 'TH') line.push({ text: ' ' });
    const was = at;
    if (block) at = next;
    for (const kid of el.childNodes) walk(kid, next);
    if (block) {
      end();
      at = was;
    }
  }
  walk(doc.body, at);
  end();
  return out.map(({ kind, lines }) => ({ kind, lines }));
}
const WORD = {};

/** The same, as the plain HTML the editor reads. */
export const cleanHtml = (html: string) =>
  storyNodes(readHtml(html))
    .map((n) => n.outerHTML)
    .join('');
