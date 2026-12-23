// How a story is written in "Our story.txt".
//
// Most stories are plain: every line is a paragraph, and every character is what
// it looks like. A story with formatting uses a small part of Markdown, and has an
// invisible mark at its front to say so. Without the mark nothing is read as
// Markdown, so a plain story that happens to have a star or a dash in it is shown
// exactly as it was typed.
//
// Words the family keeps to itself are written [[Just for us: like this]]. Each
// line has its own marks, so damage to one can't spread, and they are read with or
// without the invisible mark. See publicStory for what leaves the house.

/** WORD JOINER: takes no space, shows nothing, and survives TextEdit and Word. */
export const MARK = '\u2060';

export interface Span {
  text: string;
  bold?: boolean;
  italic?: boolean;
  href?: string;
  /** Just for us: left out of everything that is shared. */
  ours?: boolean;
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

const alike = (a: Span, b: Span) =>
  !a.bold === !b.bold && !a.italic === !b.italic && !a.ours === !b.ours && a.href === b.href;

const OPEN = /^\[\[\s*just\s+for\s+us\s*:\s?/i;

/** Where the marks that start here end, or 0 if they aren't whole. */
function closes(text: string, rich: boolean) {
  for (let i = 0; i < text.length; i++) {
    if (rich && text[i] === '\\') i++;
    else if (text.startsWith(']]', i)) return i;
  }
  return 0;
}

function spans(text: string, rich: boolean): Span[] {
  if (!rich && !text.includes('[[')) return [{ text }];
  const out: Span[] = [];
  let bold = false;
  let italic = false;
  let ours = false;
  const add = (s: string, href?: string) => {
    if (!s) return;
    const span: Span = {
      text: s,
      ...(bold && { bold }),
      ...(italic && { italic }),
      ...(href && { href }),
      ...(ours && { ours }),
    };
    const last = out.at(-1);
    if (last && alike(last, span)) last.text += s;
    else out.push(span);
  };
  const walk = (s: string, href?: string) => {
    for (let i = 0; i < s.length; ) {
      const rest = s.slice(i);
      const open = !ours && !href && OPEN.exec(rest);
      const end = open && closes(rest.slice(open[0].length), rich);
      if (open && end) {
        // Bold and italic don't cross the marks, so taking the words out can't change the rest.
        const was = [bold, italic];
        [bold, italic, ours] = [false, false, true];
        walk(rest.slice(open[0].length, open[0].length + end));
        [bold, italic] = was;
        ours = false;
        i += open[0].length + end + 2;
        continue;
      }
      if (!rich) {
        add(rest[0]);
        i++;
        continue;
      }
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
  if (!isFormatted(story)) return lines.map((text) => ({ kind: 'p', lines: [spans(text, false)] }));
  const out: Block[] = [];
  for (const line of lines) {
    const start = STARTS.find(([, r]) => r.test(line));
    const kind = start ? start[0] : 'p';
    const inside = spans(start ? line.replace(start[1], '') : line, true);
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
    if (last && alike(last, s)) last.text += s.text;
    else out.push({ ...s });
  };
  for (const s of line) {
    const text = s.text.replaceAll(MARK, '').replace(/[\r\n]+/g, ' ');
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
    if (!(s.bold || s.italic) || s.href) add({ ...s, text });
    else {
      const ours = s.ours && { ours: true };
      add({ text: m[1], ...ours });
      add({ ...s, text: m[2] });
      add({ text: m[3], ...ours });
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
  for (let i = 0; i < line.length; ) {
    let j = i;
    while (line[j] && !line[j].ours === !line[i].ours) j++;
    const words = writeRun(line.slice(i, j));
    out += line[i].ours ? `[[Just for us: ${words}]]` : words;
    i = j;
  }
  return out;
}
function writeRun(line: Span[]) {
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
    // A bracket in a private address would look like the end of the marks.
    const href = s.ours ? s.href?.replace(/\[/g, '%5B').replace(/\]/g, '%5D') : s.href;
    out += href ? `[${text}](${href.replace(/[\\()*]/g, '\\$&')})` : text;
  }
  to(false, false);
  return out;
}

export function writeStory(blocks: Block[]): string {
  const clean = blocks
    .map((b) => ({ kind: b.kind, lines: b.lines.map(tidy).filter((l) => l.length) }))
    .filter((b) => b.lines.length);
  const plain = clean.every(
    (b) => b.kind === 'p' && b.lines[0].every((s) => !s.bold && !s.italic && !s.href && !s.ours),
  );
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
  isFormatted(story) || hasPrivate(story)
    ? readStory(story)
        .flatMap((b) => b.lines.map(text))
        .join('\n')
    : story;

/** Something left in plain sight that looks like part of the marks. */
const BROKEN = /\[\s*\[|\]\s*\]|[[{]\s*just\s+for\s+us\b|\bjust\s+for\s+us\s*:/i;
/** For words outside a story, where the marks mean nothing and so hide nothing. */
export const looksPrivate = (words: string) => BROKEN.test(words);
const text = (line: Span[]) => line.map((s) => s.text).join('');

/** Lines where the marks around private words are damaged, so nobody can tell what was meant to be private. */
export const brokenMarks = (story: string): string[] =>
  readStory(story)
    .flatMap((b) => b.lines)
    .filter(
      (l) =>
        // The gap stays, so that two harmless halves can't look like a mark.
        BROKEN.test(l.map((s) => (s.ours ? '\n' : s.text)).join('')) || l.some((s) => s.ours && BROKEN.test(s.text)),
    )
    .map(text);

export const hasPrivate = (story: string) => readStory(story).some((b) => b.lines.some((l) => l.some((s) => s.ours)));

/** The story without the private words, and with nothing to show where they were. */
function publicBlocks(story: string): Block[] {
  return readStory(story).map((b) => ({
    kind: b.kind,
    lines: b.lines.map((line) => {
      const out: Span[] = [];
      let cut = false;
      for (const s of line) {
        if (s.ours) {
          cut = true;
          continue;
        }
        let words = s.text;
        // One space where there was one on each side, and none before a full stop.
        if (cut && (!out.length || /\s$/.test(out.at(-1)!.text))) words = words.trimStart();
        if (cut && out.length && /^[.,;:!?]/.test(words)) out.at(-1)!.text = out.at(-1)!.text.trimEnd();
        if (words) {
          out.push({ ...s, text: words });
          cut = false;
        }
      }
      return out;
    }),
  }));
}
/** What may leave the house. Throws if there is any doubt about which words are private. */
export function publicStory(story: string): string {
  if (brokenMarks(story).length) throw new Error('The “Just for us” marks in a story are damaged.');
  return hasPrivate(story) ? writeStory(publicBlocks(story)) : story;
}
/** The words alone, without the private ones: for excerpts, which can't show what is private. */
export const openWords = (story: string) =>
  publicBlocks(story)
    .flatMap((b) => b.lines.map(text))
    .filter((l) => l.trim())
    .join('\n');
