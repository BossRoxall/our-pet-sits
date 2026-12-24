// A CSV reader that remembers exactly how the file was written. Saving a row
// changes only the cells that differ; everything else stays byte for byte.
interface Cell {
  raw: string;
  value: string;
}
export interface Rec {
  cells: Cell[];
  end: string;
}
export interface Table {
  bom: string;
  sep: string;
  eol: string;
  records: Rec[];
}

const quote = (v: string, sep: string) =>
  v.includes(sep) || /["\r\n]/.test(v) || v !== v.trim() ? `"${v.replace(/"/g, '""')}"` : v;

function separator(text: string) {
  const line = text.slice(0, (text.search(/[\r\n]/) + 1 || text.length + 1) - 1);
  return [',', ';', '\t'].map((s) => ({ s, n: line.split(s).length })).sort((a, b) => b.n - a.n)[0].s;
}

export function parse(source: string): Table {
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = source.slice(bom.length);
  const sep = separator(text);
  const records: Rec[] = [];
  let cells: Cell[] = [],
    from = 0,
    quoted = false;
  const cell = (to: number) => {
    const raw = text.slice(from, to);
    const t = raw.trim();
    cells.push({ raw, value: (t.startsWith('"') ? t.replace(/^"|"$/g, '').replace(/""/g, '"') : t).trim() });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === sep) {
      cell(i);
      from = i + 1;
    } else if (c === '\n' || c === '\r') {
      cell(i);
      const end = c === '\r' && text[i + 1] === '\n' ? '\r\n' : c;
      i += end.length - 1;
      from = i + 1;
      records.push({ cells, end });
      cells = [];
    }
  }
  if (from < text.length || cells.length) {
    cell(text.length);
    records.push({ cells, end: '' });
  }
  return { bom, sep, records, eol: records.find((r) => r.end)?.end || '\r\n' };
}

export const head = (t: Table) => (t.records[0] ? t.records[0].cells.map((c) => c.value) : []);
export const rawOf = (t: Table, rec: Rec) => rec.cells.map((c) => c.raw).join(t.sep);
export const serialize = (t: Table) => t.bom + t.records.map((r) => rawOf(t, r) + r.end).join('');
export const blank = (rec: Rec) => !rec.cells.some((c) => c.value);
export const values = (t: Table, rec: Rec): Record<string, string> =>
  Object.fromEntries(head(t).map((h, i) => [h, rec.cells[i]?.value || '']));

/** Adds columns at the end. Rows with an unexpected number of cells are left as they are. */
export function addColumns(t: Table, names: string[]) {
  const was = head(t).length;
  const fresh = names.filter((n) => !head(t).includes(n));
  if (!fresh.length) return;
  for (const [i, r] of t.records.entries()) {
    if (i === 0) r.cells.push(...fresh.map((n) => ({ raw: quote(n, t.sep), value: n })));
    else if (r.cells.length === was && !blank(r)) r.cells.push(...fresh.map(() => ({ raw: '', value: '' })));
  }
}

/**
 * Adds a column name to the heading line, and to no other line. A line with more cells than the heading
 * (typed in by hand) keeps them: the heading is first given empty names up to the widest line, so the new
 * column is past them all.
 */
export function addHeading(t: Table, name: string) {
  const top = t.records[0];
  if (!top || head(t).includes(name)) return;
  const width = Math.max(...t.records.map((r) => r.cells.length));
  while (top.cells.length < width) top.cells.push({ raw: '', value: '' });
  top.cells.push({ raw: quote(name, t.sep), value: name });
}

export function set(t: Table, rec: Rec, name: string, given: string | number) {
  const i = head(t).indexOf(name);
  const value = String(given)
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .trim();
  if (i < 0) return;
  while (rec.cells.length <= i) rec.cells.push({ raw: '', value: '' });
  if (rec.cells[i].value !== value) rec.cells[i] = { raw: quote(value, t.sep), value };
}

export function remove(t: Table, rec: Rec) {
  const i = t.records.indexOf(rec);
  if (i < 0) return;
  t.records.splice(i, 1);
  // A file that didn't end with a new line still doesn't.
  if (!rec.end && i === t.records.length && i > 0) t.records[i - 1].end = '';
}

/** Adds an empty row before position `at` (or at the end) and returns it. */
export function insert(t: Table, at = t.records.length): Rec {
  const rec: Rec = { cells: head(t).map(() => ({ raw: '', value: '' })), end: t.eol };
  const before = t.records[at - 1];
  if (before && !before.end) {
    before.end = t.eol;
    rec.end = '';
  }
  t.records.splice(at, 0, rec);
  return rec;
}
