// Joins PDFs as they are made, straight onto the disk, so that a long book never has to be in
// memory at once. It reads only what Chromium writes: plain objects and a plain table of them.

interface Obj {
  /** Up to where the contents start, or all of it. */
  head: string;
  /** "stream ... endstream", untouched. */
  body: Buffer | null;
}
export type Write = (data: Buffer) => Promise<unknown>;

const NAME = /[^\s()<>[\]{}/%]/;
/** Cuts text into pieces that are either a string, which must stay as it is, or everything else. */
function* pieces(s: string): Generator<{ text: string; plain: boolean }> {
  let from = 0;
  for (let i = 0; i < s.length; i++) {
    const hex = s[i] === '<' && s[i + 1] !== '<' && s[i - 1] !== '<';
    if (s[i] !== '(' && !hex) continue;
    if (i > from) yield { text: s.slice(from, i), plain: true };
    let j = i + 1;
    if (hex) while (j < s.length && s[j] !== '>') j++;
    else
      for (let deep = 1; j < s.length; j++) {
        if (s[j] === '\\') j++;
        else if (s[j] === '(') deep++;
        else if (s[j] === ')' && !--deep) break;
      }
    yield { text: s.slice(i, j + 1), plain: false };
    from = j + 1;
    i = j;
  }
  if (from < s.length) yield { text: s.slice(from), plain: true };
}
/** Changes the references in an object, but nothing that only looks like one inside a string. */
const point = (s: string, to: (n: number) => string) =>
  [...pieces(s)].map((p) => (p.plain ? p.text.replace(/\b(\d+) 0 R\b/g, (_, n) => to(Number(n))) : p.text)).join('');
const refs = (s: string) => {
  const all: number[] = [];
  point(s, (n) => {
    all.push(n);
    return '';
  });
  return all;
};
/** The value of a key at the top of an object. */
function value(s: string, key: string): string | null {
  let deep = 0;
  let at = 0;
  for (const p of pieces(s)) {
    if (p.plain)
      for (let i = 0; i < p.text.length; i++) {
        const c = p.text[i];
        if (c === '<' || c === '[') deep++;
        else if (c === '>' || c === ']') deep--;
        else if (deep === 2 && p.text.startsWith(key, i) && !NAME.test(p.text[i + key.length] || ' '))
          return s.slice(at + i + key.length).trimStart();
      }
    at += p.text.length;
  }
  return null;
}
const ref = (s: string | null) => {
  const m = /^(\d+) 0 R\b/.exec(s || '');
  if (!m) throw new Error('This PDF isn’t written in the way that was expected.');
  return Number(m[1]);
};

/** The objects of one PDF, and its pages in order. */
export function readPdf(buf: Buffer): { objects: Map<number, Obj>; pages: number[] } {
  const end = buf.toString('latin1', Math.max(0, buf.length - 2048));
  const table = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(end)?.[1]);
  const text = Number.isFinite(table) ? buf.toString('latin1', table) : '';
  const m = /^xref\s+0 (\d+)\s+/.exec(text);
  if (!m) throw new Error('This PDF isn’t written in the way that was expected.');
  const starts: [n: number, at: number][] = [];
  for (let n = 0; n < Number(m[1]); n++) {
    const line = text.slice(m[0].length + n * 20, m[0].length + n * 20 + 18);
    if (line[17] === 'n') starts.push([n, Number(line.slice(0, 10))]);
  }
  starts.sort((a, b) => a[1] - b[1]);
  const objects = new Map<number, Obj>();
  for (const [i, [n, at]] of starts.entries()) {
    const whole = buf.subarray(at, starts[i + 1]?.[1] ?? table);
    const last = whole.lastIndexOf('endobj');
    const open = whole.indexOf('obj') + 3;
    const s = whole.indexOf('>> stream\n');
    const head = whole.toString('latin1', open, s < 0 ? last : s + 2).trim();
    objects.set(n, { head, body: s < 0 ? null : whole.subarray(s + 3, last) });
  }
  const pages: number[] = [];
  const walk = (n: number) => {
    const { head } = objects.get(n)!;
    if (value(head, '/Type')?.startsWith('/Pages'))
      for (const kid of refs(value(head, '/Kids')!.split(']')[0])) walk(kid);
    else pages.push(n);
  };
  walk(ref(value(objects.get(ref(value(text.slice(text.indexOf('trailer') + 7).trim(), '/Root')))!.head, '/Pages')));
  return { objects, pages };
}

/** Text in a PDF, in any language. */
const words = (s: string) => `<${Buffer.from(`\ufeff${s}`, 'utf16le').swap16().toString('hex')}>`;

export function joiner(write: Write, { bleed = 0 } = {}) {
  const at: number[] = []; // where each object starts
  const pages: number[] = [];
  let length = 0;
  let count = 2; // 1 is the catalogue and 2 the list of pages
  const put = async (data: Buffer | string) => {
    const b = typeof data === 'string' ? Buffer.from(data, 'latin1') : data;
    length += b.length;
    await write(b);
  };
  const object = async (n: number, head: string, body: Buffer | null = null) => {
    at[n] = length;
    await put(`${n} 0 obj\n${head}${body ? ' ' : '\n'}`);
    if (body) await put(body);
    await put('endobj\n');
  };
  const started = put(Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1'));
  return {
    /** Adds every page of a PDF, and says how many there were. */
    async add(pdf: Buffer) {
      await started;
      const { objects, pages: here } = readPdf(pdf);
      const to = new Map<number, number>();
      const waiting: number[] = [];
      const number = (n: number) => {
        if (!to.has(n)) {
          to.set(n, ++count);
          waiting.push(n);
        }
        return to.get(n)!;
      };
      for (const p of here) pages.push(number(p));
      // Only what the pages lead to, so each part's own title and list of pages stay behind.
      for (let n = waiting.shift(); n !== undefined; n = waiting.shift()) {
        const o = objects.get(n);
        if (!o) throw new Error('Part of this PDF is missing.');
        let { head } = o;
        if (here.includes(n)) {
          const box = /\/MediaBox \[([\d.\s-]+)\]/.exec(head)?.[1].trim().split(/\s+/).map(Number);
          if (!box) throw new Error('A page of this PDF has no size.');
          const [x0, y0, x1, y1] = box;
          const trim = [x0 + bleed * 72, y0 + bleed * 72, x1 - bleed * 72, y1 - bleed * 72].map((v) => +v.toFixed(3));
          head = head
            .replace(/\/Parent \d+ 0 R/, `/Parent PAGES /BleedBox [${box.join(' ')}] /TrimBox [${trim.join(' ')}]`)
            .replace(/\/StructParents \d+/, '');
        }
        await object(
          to.get(n)!,
          point(head, (r) => `${number(r)} 0 R`).replace('/Parent PAGES', '/Parent 2 0 R'),
          o.body,
        );
      }
      return here.length;
    },
    async finish(title: string, chapters: { title: string; page: number }[] = []) {
      await started;
      const first = count + 1;
      const root = count + chapters.length + 1;
      for (const [i, c] of chapters.entries())
        await object(
          first + i,
          `<</Title ${words(c.title)} /Parent ${root} 0 R /Dest [${pages[c.page - 1]} 0 R /Fit]${i ? ` /Prev ${first + i - 1} 0 R` : ''}${
            i < chapters.length - 1 ? ` /Next ${first + i + 1} 0 R` : ''
          }>>`,
        );
      if (chapters.length)
        await object(root, `<</Type /Outlines /First ${first} 0 R /Last ${root - 1} 0 R /Count ${chapters.length}>>`);
      const info = root + 1;
      await object(info, `<</Title ${words(title)} /Creator (Our Pet Sits)>>`);
      if (!chapters.length) await object(root, '<<>>');
      await object(2, `<</Type /Pages /Count ${pages.length} /Kids [${pages.map((p) => `${p} 0 R`).join(' ')}]>>`);
      await object(
        1,
        `<</Type /Catalog /Pages 2 0 R /Lang (en-GB) /PageLayout /TwoPageRight /ViewerPreferences <</DisplayDocTitle true>>${
          chapters.length ? ` /Outlines ${root} 0 R` : ''
        }>>`,
      );
      const table = length;
      const lines = Array.from({ length: info }, (_, i) => `${String(at[i + 1]).padStart(10, '0')} 00000 n \n`);
      await put(
        `xref\n0 ${info + 1}\n0000000000 65535 f \n${lines.join('')}trailer\n<</Size ${info + 1} /Root 1 0 R /Info ${info} 0 R>>\nstartxref\n${table}\n%%EOF\n`,
      );
    },
  };
}
