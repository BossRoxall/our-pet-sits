// How a story is written in "Our story.txt".
//
// Most stories are plain: every line is a paragraph, and every character is what
// it looks like. A story with formatting uses a small part of Markdown, and has an
// invisible mark at its front to say so. Without the mark nothing is read as
// Markdown, so a plain story that happens to have a star or a dash in it is shown
// exactly as it was typed.

/** WORD JOINER: takes no space, shows nothing, and survives TextEdit and Word. */
export const MARK = '\u2060';

export interface Span {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
}
/** A paragraph and a heading have one line. Lists and quotes have one for each item or paragraph. */
export interface Block {
  kind: 'p' | 'h' | 'quote' | 'ul' | 'ol';
  lines: Span[][];
}

export const goodLink = (href: string) => /^(https?:\/\/[^\s]+|mailto:[^\s]+)$/i.test(href);

/** What a line of a formatted story starts with, for everything but a paragraph. */
const STARTS: [Block['kind'], RegExp][] = [
  ['h', /^#{1,6} +/],
  ['quote', /^> ?/],
  ['ul', /^[-*+] +/],
  ['ol', /^\d+[.)] +/],
];

/** Whether stars that end the bold or italic come later, leaving out any that are meant as stars. */
const later = (text: string, stars: string) => text.replace(/\\./g, '').includes(stars);

function spans(text: string): Span[] {
  const out: Span[] = [];
  let bold = false;
  let italic = false;
  const add = (s: string, href?: string) => {
    if (!s) return;
    const span: Span = { text: s, ...(bold && { bold }), ...(italic && { italic }), ...(href && { href }) };
    const last = out.at(-1);
    if (last && last.bold === span.bold && last.italic === span.italic && last.href === span.href) last.text += s;
    else out.push(span);
  };
  const walk = (s: string, href?: string) => {
    for (let i = 0; i < s.length; ) {
      const rest = s.slice(i);
      const link = !href && /^\[((?:\\.|[^\\\]])*)\]\(((?:\\.|[^\\()\s])+)\)/.exec(rest);
      const to = link && link[2].replace(/\\(.)/g, '$1');
      if (/^\\[\\*[\]()#>+.-]/.test(rest)) {
        add(rest[1], href);
        i += 2;
      } else if (link && to && goodLink(to)) {
        walk(link[1], to);
        i += link[0].length;
      } else if (rest.startsWith('**') && (bold || later(rest.slice(2), '**'))) {
        bold = !bold;
        i += 2;
      } else if (rest[0] === '*' && (italic || later(rest.slice(1), '*'))) {
        italic = !italic;
        i++;
      } else {
        add(rest[0], href);
        i++;
      }
    }
  };
  walk(text);
  return out;
}

export const isFormatted = (story: string) => story.includes(MARK);

export function readStory(story: string): Block[] {
  const lines = story
    .replaceAll(MARK, '')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!isFormatted(story)) return lines.map((text) => ({ kind: 'p', lines: [[{ text }]] }));
  const out: Block[] = [];
  for (const line of lines) {
    const start = STARTS.find(([, r]) => r.test(line));
    const kind = start ? start[0] : 'p';
    const inside = spans(start ? line.replace(start[1], '') : line);
    if (!inside.length) continue;
    const last = out.at(-1);
    if (last && last.kind === kind && kind !== 'p' && kind !== 'h') last.lines.push(inside);
    else out.push({ kind, lines: [inside] });
  }
  return out;
}

/** Joins equal neighbours, trims the ends, and keeps spaces outside bold and italic. */
function tidy(line: Span[]): Span[] {
  const out: Span[] = [];
  const add = (s: Span) => {
    const last = out.at(-1);
    if (!s.text) return;
    if (last && !last.bold === !s.bold && !last.italic === !s.italic && last.href === s.href) last.text += s.text;
    else out.push({ ...s });
  };
  for (const s of line) {
    const text = s.text.replaceAll(MARK, '').replace(/[\r\n]+/g, ' ');
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
    if (!(s.bold || s.italic) || s.href) add({ ...s, text });
    else {
      add({ text: m[1] });
      add({ ...s, text: m[2] });
      add({ text: m[3] });
    }
  }
  if (out.length) {
    out[0].text = out[0].text.trimStart();
    out[out.length - 1].text = out[out.length - 1].text.trimEnd();
  }
  return out.filter((s) => s.text);
}

function writeLine(line: Span[]) {
  let out = '';
  let bold = false;
  let italic = false;
  const to = (b: boolean, i: boolean) => {
    // Bold is opened first and closed last, so the stars always pair up.
    if (italic && !i) out += '*';
    if (bold !== b) out += '**';
    if (!italic && i) out += '*';
    [bold, italic] = [b, i];
  };
  for (const s of line) {
    to(!!s.bold, !!s.italic);
    const text = s.text.replace(/[\\*[\]]/g, '\\$&');
    out += s.href ? `[${text}](${s.href.replace(/[\\()*]/g, '\\$&')})` : text;
  }
  to(false, false);
  return out;
}

export function writeStory(blocks: Block[]): string {
  const clean = blocks
    .map((b) => ({ kind: b.kind, lines: b.lines.map(tidy).filter((l) => l.length) }))
    .filter((b) => b.lines.length);
  const plain = clean.every((b) => b.kind === 'p' && b.lines[0].every((s) => !s.bold && !s.italic && !s.href));
  if (plain) return clean.map((b) => b.lines[0].map((s) => s.text).join('')).join('\n\n');
  const parts = clean.map((b) =>
    b.lines
      .map((l, i) => {
        const text = writeLine(l);
        if (b.kind === 'h') return `## ${text}`;
        if (b.kind === 'quote') return `> ${text}`;
        if (b.kind === 'ul') return `- ${text}`;
        if (b.kind === 'ol') return `${i + 1}. ${text}`;
        // A paragraph that starts like a list is still a paragraph.
        return text.replace(/^(\d+)([.)] )/, '$1\\$2').replace(/^(#{1,6} |>|[-+] )/, '\\$1');
      })
      .join(b.kind === 'quote' ? '\n\n' : '\n'),
  );
  return MARK + parts.join('\n\n');
}

/** The words alone, a paragraph to a line: for searching, excerpts and reading aloud. */
export const plainStory = (story: string) =>
  isFormatted(story)
    ? readStory(story)
        .flatMap((b) => b.lines.map((l) => l.map((s) => s.text).join('')))
        .join('\n')
    : story;
