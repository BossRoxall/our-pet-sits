// Folder names and dates, and the rules that keep both valid on a Mac and on Windows.
import type { EntryType } from './types.ts';

export interface Named {
  type: EntryType;
  start: string;
  end: string;
  place: string;
  country: string;
}

const BETWEEN = 'Between sits';
const HOME = 'At home';

/** "2030-02-01 to 2030-02-06 - England - Little Marrow" */
export function parseFolder(name: string): Named | null {
  const m = /^(\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d) - (.+?) - (.+)$/.exec(name.normalize('NFC'));
  if (!m) return null;
  const type = m[3] === BETWEEN ? 'Between' : m[3] === HOME ? 'Home' : 'Sit';
  return { start: m[1], end: m[2], type, country: type === 'Sit' ? m[3] : '', place: m[4] };
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: Windows forbids them in names
const BAD = /[<>:"/\\|?*\u0000-\u001f]/;
export const isDate = (s: string) =>
  /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

/** Returns a sentence saying what is wrong, or '' when an entry is ready to save. */
export function check({ type, start, end, place, country }: Partial<Named>): string {
  if (!type || !['Sit', 'Between', 'Home'].includes(type)) return 'Choose what kind of entry this is.';
  if (!isDate(start || '')) return 'Choose the first day.';
  if (!isDate(end || '')) return 'Choose the last day.';
  if (end! < start!) return 'The last day is before the first day.';
  if (!place) return 'Type the name of the place.';
  if (type === 'Sit' && !country) return 'Type the country.';
  for (const [label, v] of [
    ['place', place],
    ['country', country || ''],
  ]) {
    const bad = BAD.exec(v);
    if (bad)
      return `The ${label} can’t contain ${bad[0].trim() ? `the character ${bad[0]}` : 'a line break'}, because it becomes a folder name.`;
    if (v.length > 80) return `The ${label} is too long. Keep it under 80 letters.`;
    if (/[. ]$/.test(v)) return `The ${label} can’t end with a full stop or a space.`;
  }
  if (/ - /.test(country || '') || [BETWEEN, HOME].includes(country || ''))
    return 'That isn’t a country name the app can use.';
  return '';
}
export const folderName = (e: Named) =>
  `${e.start} to ${e.end} - ${e.type === 'Between' ? BETWEEN : e.type === 'Home' ? HOME : e.country} - ${e.place}`;

/** A file name that is safe on both systems. */
export function fileName(name: string) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).replace(/[^.\w]/g, '') : '';
  let stem = (dot > 0 ? name.slice(0, dot) : name)
    .normalize('NFC')
    // biome-ignore lint/suspicious/noControlCharactersInRegex: Windows forbids them in names
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 60)
    .replace(/[. ]+$/, '');
  if (!stem || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) stem = `photo ${stem}`.trim();
  return stem + ext;
}

/**
 * Excel rewrites 2030-02-01 as 01/02/2030 or 2/1/2030. The folder names still
 * hold the real dates, so they show which way round this file is.
 */
export function dateReader(rows: Record<string, unknown>[]) {
  let dayFirst = 0;
  const parts = (s: unknown) => {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d\d)$/.exec(String(s || ''));
    return m && [+m[1], +m[2], m[3].length === 2 ? 2000 + +m[3] : +m[3]];
  };
  for (const r of rows)
    for (const [v, i] of [
      [r.Start, 0],
      [r.End, 14],
    ] as const) {
      const p = parts(v);
      if (!p) continue;
      if (p[0] > 12) dayFirst += 1;
      else if (p[1] > 12) dayFirst -= 1;
      const real = String(r.Folder || '').slice(i, i + 10);
      if (isDate(real) && p[0] !== p[1]) dayFirst += +real.slice(8) === p[0] ? 1 : -1;
    }
  return (v: string) => {
    const p = parts(v);
    if (!p) return isDate(v || '') ? v : '';
    const [d, m] = dayFirst >= 0 ? p : [p[1], p[0]];
    const iso = `${p[2]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return isDate(iso) ? iso : '';
  };
}
