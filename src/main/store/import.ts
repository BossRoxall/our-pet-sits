// Fills a new store from a PetSits folder, for tests and development; plan 2's move builds on it. Nothing may be
// lost or changed on the way: what the folder reader shows comes back from the store (read.ts), and what it
// leaves out (list lines that aren't entries, unused places, details of missing photos) is kept as well.
//
// The folder is read strictly. An optional file that isn't there is fine; one that is there but can't be read
// stops the import, and the store is never marked ready. Files are copied first, then every row is written in one
// transaction, then, only when asked, the store is marked ready in a transaction of its own.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { folderName } from '../../shared/names.ts';
import type { MediaItem, PetRecord, Point } from '../../shared/types.ts';
import * as C from '../csv.ts';
import * as D from '../details.ts';
import * as L from '../library.ts';
import { LINKS, type Linked, linkedIn, PHOTOS, smallOf } from '../links.ts';
import type { Db } from './db.ts';
import { clearIncoming, putFile } from './files.ts';
import { FILES, openStore, SMALL, storeState } from './paths.ts';
import { inTransaction } from './runner.ts';

/** List columns that have a column of their own in `sits`. Every other one goes in `extra`. */
const MAPPED = new Set([
  'Type',
  'Start',
  'End',
  'Place',
  'Country',
  'Pets',
  'Host',
  'Arrived by',
  'Just for us',
  'Status',
  'Latitude',
  'Longitude',
  'Folder',
]);
const code = (e: unknown) => (e as NodeJS.ErrnoException).code;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const unreadable = (file: string, why: string) =>
  new Error(`“${path.basename(file)}” in “${path.basename(path.dirname(file))}” can’t be imported: ${why}`);

interface Photo {
  id: number;
  name: string;
  kind: 'photo' | 'video';
  link?: Linked;
  /** Sources: the All images file, the Selected images file, the small picture. */
  all?: string;
  selected?: string;
  small?: string;
  own: string | null;
  copy: string | null;
  smallAs: string | null;
  record?: Record<string, unknown>;
}
interface Sit {
  id: number;
  key: string;
  listed: boolean;
  entry: L.Read['entries'][number];
  extra: Record<string, string>;
  story: string | null;
  photos: Photo[];
  odd: [name: string, record: unknown][];
  pets: { id: string; type: string; name: string }[];
}
interface Plan {
  sits: Sit[];
  pets: PetRecord[];
  places: [string, Point][];
  oddRows: [pos: number, raw: string][];
  copies: [from: string, as: string][];
}

/** places.json, or nothing if there is none. Every point must be two numbers. */
async function readPlacesStrictly(root: string): Promise<[string, Point][]> {
  const file = path.join(root, 'places.json');
  let buf: Buffer;
  try {
    buf = await fsp.readFile(file);
  } catch (e) {
    if (code(e) === 'ENOENT') return [];
    throw unreadable(file, (e as Error).message);
  }
  let data: unknown;
  try {
    data = JSON.parse(buf.toString('utf8').replace(/^﻿/, ''));
  } catch {
    throw unreadable(file, 'it isn’t whole');
  }
  if (!object(data)) throw unreadable(file, 'it isn’t a list of places');
  return Object.entries(data).map(([name, p]) => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => typeof n === 'number' && Number.isFinite(n)))
      throw unreadable(file, `the point for “${name}” isn’t two numbers`);
    return [name, p as Point];
  });
}

/** Pets.json's records, each one checked, with no id twice and every "same as" naming a record. */
function checkPets(file: string, o: D.Opened): PetRecord[] {
  const all = Array.isArray(o.data.pets) ? o.data.pets : [];
  const records = D.recordsIn(o);
  if (records.length !== all.length) throw unreadable(file, 'a pet in it has no id or kind');
  const ids = new Set<string>();
  for (const r of records) {
    if (ids.has(r.id)) throw unreadable(file, `the pet ${r.id} is in it twice`);
    ids.add(r.id);
    if (typeof r.name !== 'string') throw unreadable(file, `the pet ${r.id} has no name`);
    if (r.breed !== undefined && typeof r.breed !== 'string') throw unreadable(file, `the pet ${r.id}’s breed`);
    if (r.sameAs !== undefined && typeof r.sameAs !== 'string') throw unreadable(file, `the pet ${r.id}’s sameAs`);
    if (r.notSameAs !== undefined && strings(r.notSameAs).length !== (r.notSameAs as unknown[]).length)
      throw unreadable(file, `the pet ${r.id}’s notSameAs`);
  }
  for (const r of records)
    if (r.sameAs !== undefined && !ids.has(r.sameAs))
      throw unreadable(file, `the pet ${r.id} is the same as ${r.sameAs}, which isn’t in it`);
  return records;
}

/** Whether two files hold the same bytes. */
async function sameBytes(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([fsp.stat(a), fsp.stat(b)]);
  if (x.size !== y.size) return false;
  const [ha, hb] = await Promise.all([fsp.open(a), fsp.open(b)]);
  try {
    const size = 1024 * 1024;
    const [ba, bb] = [Buffer.alloc(size), Buffer.alloc(size)];
    for (let at = 0; at < x.size; at += size) {
      const [ra, rb] = await Promise.all([ha.read(ba, 0, size, at), hb.read(bb, 0, size, at)]);
      if (ra.bytesRead !== rb.bytesRead || !ba.subarray(0, ra.bytesRead).equals(bb.subarray(0, rb.bytesRead)))
        return false;
    }
    return true;
  } finally {
    await Promise.all([ha.close(), hb.close()]);
  }
}

const exists = (p: string) =>
  fsp.access(p).then(
    () => true,
    () => false,
  );

/** One row per NFC name: its files, its link and its details. */
async function photosOf(dir: string, next: () => number) {
  const linksFile = await D.open(path.join(dir, LINKS));
  const links = linkedIn(linksFile);
  const listed = Object.keys(D.photosIn(linksFile));
  for (const name of listed)
    if (!links.has(name) || !L.mediaKind(name))
      throw unreadable(path.join(dir, LINKS), `“${name}” isn’t a photo this app can keep`);
  const details = await D.open(path.join(dir, D.DETAILS));

  const physical = await L.listPhysical(dir);
  const byName = new Map<string, Photo & { names: string[] }>();
  const photo = (name: string) => {
    const nfc = name.normalize('NFC');
    let p = byName.get(nfc);
    if (!p) {
      p = { id: 0, name: nfc, kind: L.mediaKind(nfc)!, own: null, copy: null, smallAs: null, names: [] };
      byName.set(nfc, p);
    }
    p.names.push(name);
    return p;
  };
  const twice = (name: string) => unreadable(path.join(dir, name), 'there are two of it, under one name');
  for (const m of physical) {
    if (m.from === PHOTOS) continue; // its link is below
    const p = photo(m.name);
    if (m.from === L.ALL) {
      if (p.all) throw twice(m.name);
      p.all = path.join(dir, L.ALL, m.name);
    }
    if (m.selected) {
      if (p.selected) throw twice(m.name);
      p.selected = path.join(dir, L.SELECTED, m.name);
    }
  }
  for (const [name, link] of links) {
    const p = photo(name);
    if (p.link) throw twice(name);
    p.link = link;
  }
  const photos = [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const p of photos) {
    p.id = next();
    const ext = path.extname(p.name).toLowerCase();
    if (p.all) p.own = `${FILES}/${p.id}${ext}`;
    if (p.selected && !(p.all && (await sameBytes(p.all, p.selected)))) p.copy = `${FILES}/${p.id}-shared${ext}`;
    for (const n of new Set([...p.names, p.name])) {
      const small = smallOf(dir, n);
      if (await exists(small)) {
        p.small = small;
        p.smallAs = `${SMALL}/${p.id}.jpg`;
        break;
      }
    }
  }

  // Details go to the photos the folder reader shows them on, so a renamed file is found as it is there.
  const odd: [string, unknown][] = [];
  if (details.before) {
    const records = D.photosIn(details);
    const shown: MediaItem[] = L.joinLive(physical.map((m) => ({ ...m })));
    const found = await D.match(details, shown, (m) => path.join(dir, m.from, m.name));
    const used = new Set<string>();
    for (const [name, key] of found) {
      const r = records[key];
      if (!object(r)) continue;
      byName.get(name.normalize('NFC'))!.record = r;
      used.add(key);
    }
    for (const [key, r] of Object.entries(records)) if (!used.has(key)) odd.push([key, r]);
  }
  return { photos, odd, pets: D.linksIn(details).map(({ id, type, name }) => ({ id, type, name })) };
}

async function readFolder(root: string): Promise<Plan> {
  const places = await readPlacesStrictly(root);
  const petsFile = path.join(root, D.PETS);
  const pets = checkPets(petsFile, await D.open(petsFile));
  const read = await L.readLibrary(root);
  if (!read) throw new Error(`There is no Timeline folder in “${root}”.`);
  if (read.problems.length) throw new Error(read.problems.join('\n'));
  const { library } = read;
  const csv = L.csvPath(library);
  const table = csv ? (await L.readList(await fsp.readFile(csv))).table : null;
  const used = new Set(read.entries.flatMap((e) => (e.row ? [e.row.i] : [])));
  const oddRows: [number, string][] = table
    ? table.records.flatMap((rec, i) => (i > 0 && !C.blank(rec) && !used.has(i) ? [[i, C.rawOf(table, rec)]] : []))
    : [];

  // Every entry has a key: its folder, or for one with none the name its folder would have.
  const keys = new Set(read.entries.flatMap((e) => (e.folder ? [e.folder] : [])));
  const keyOf = (e: (typeof read.entries)[number]) => {
    if (e.folder) return e.folder;
    const base = folderName(e);
    let key = base;
    for (let n = 2; keys.has(key); n++) key = `${base} (${n})`;
    keys.add(key);
    return key;
  };
  let photoIds = 0;
  const sits: Sit[] = [];
  for (const [i, entry] of read.entries.entries()) {
    const values = table && entry.row ? C.values(table, table.records[entry.row.i]) : {};
    const extra = Object.fromEntries(
      Object.entries(values).filter(([h, v]) => !MAPPED.has(h) || (h === 'Folder' && v && !entry.folder)),
    );
    const sit: Sit = {
      id: i + 1,
      key: keyOf(entry),
      listed: !!entry.row,
      entry,
      extra,
      story: null,
      photos: [],
      odd: [],
      pets: [],
    };
    if (entry.folder) {
      const dir = path.join(library.timeline, entry.folder);
      Object.assign(sit, await photosOf(dir, () => ++photoIds));
      try {
        // Only a leading byte order mark goes, and every line break becomes \n. Nothing is trimmed.
        sit.story = L.decode(await fsp.readFile(path.join(dir, L.STORY))).replace(/\r\n?/g, '\n');
      } catch (e) {
        if (code(e) !== 'ENOENT') throw e;
      }
    }
    sits.push(sit);
  }
  const copies: [string, string][] = sits.flatMap((s) =>
    s.photos.flatMap((p) => [
      ...(p.own ? [[p.all!, p.own] as [string, string]] : []),
      ...(p.copy ? [[p.selected!, p.copy] as [string, string]] : []),
      ...(p.smallAs ? [[p.small!, p.smallAs] as [string, string]] : []),
    ]),
  );
  return { sits, pets, places, oddRows, copies };
}

function writeRows(db: Db, plan: Plan) {
  for (const p of plan.pets)
    db.run('INSERT INTO pets(id, type, name, breed, same_as, not_same_as) VALUES(?, ?, ?, ?, ?, ?)', [
      p.id,
      p.type,
      p.name,
      p.breed ?? null,
      p.sameAs ?? null,
      JSON.stringify(p.notSameAs ?? []),
    ]);
  for (const [name, [lat, lng]] of plan.places)
    db.run('INSERT INTO places(name, lat, lng) VALUES(?, ?, ?)', [name, lat, lng]);
  for (const [pos, raw] of plan.oddRows) db.run('INSERT INTO odd_rows(pos, raw) VALUES(?, ?)', [pos, raw]);
  for (const s of plan.sits) {
    const e = s.entry;
    db.run(
      `INSERT INTO sits(id, key, listed, type, start_day, end_day, place, country, pets_raw, host, arrived, lat, lng,
         ours, status, status_on, extra, version) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        s.id,
        s.key,
        s.listed ? 1 : 0,
        e.type,
        e.start,
        e.end,
        e.place,
        e.country,
        e.petsRaw,
        e.host,
        e.arrived,
        e.at ? e.at[0] : null,
        e.at ? e.at[1] : null,
        e.ours ? 1 : 0,
        e.status,
        e.statusOn,
        JSON.stringify(s.extra),
      ],
    );
    if (s.story !== null) db.run('INSERT INTO stories(sit_id, body) VALUES(?, ?)', [s.id, s.story]);
    for (const [pos, l] of s.pets.entries())
      db.run('INSERT INTO sit_pets(sit_id, pos, pet_id, type, name) VALUES(?, ?, ?, ?, ?)', [
        s.id,
        pos,
        l.id,
        l.type,
        l.name,
      ]);
    for (const [name, record] of s.odd)
      db.run('INSERT INTO odd_details(sit_id, name, record) VALUES(?, ?, ?)', [s.id, name, JSON.stringify(record)]);
    for (const p of s.photos) {
      const l = p.link;
      const r = p.record || {};
      db.run(
        `INSERT INTO photos(id, sit_id, name, kind, linked, cloud, width, height, lat, lng, own, copy, small, shared,
           is_out, is_none, caption, print) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          p.id,
          s.id,
          p.name,
          p.kind,
          l ? 1 : 0,
          l?.cloud ?? null,
          l?.size?.[0] ?? null,
          l?.size?.[1] ?? null,
          l?.at?.[0] ?? null,
          l?.at?.[1] ?? null,
          p.own,
          p.copy,
          p.smallAs,
          p.selected ? 1 : 0,
          l?.out ? 1 : 0,
          l?.none ? 1 : 0,
          typeof r.caption === 'string' ? r.caption : null,
          typeof r.file === 'string' ? r.file : null,
        ],
      );
      // As written: the folder reader's tidying (trimming, one of each tag) is done again when they are read.
      for (const [pos, tag] of strings(r.tags).entries())
        db.run('INSERT INTO photo_tags(photo_id, pos, tag) VALUES(?, ?, ?)', [p.id, pos, tag]);
      for (const [card, ids] of [strings(r.pets), strings(r.cardFor)].entries())
        for (const [pos, id] of ids.entries())
          db.run('INSERT INTO photo_pets(photo_id, pos, pet_id, card) VALUES(?, ?, ?, ?)', [p.id, pos, id, card]);
    }
  }
}

/**
 * Fills a new store in `dir` from the PetSits folder at `root`. Refuses a `dir` that already has a store, even an
 * unfinished one. `ready` marks it as the one to use, once everything is in. `afterRows` is for tests: it runs
 * between the rows and the mark.
 */
export async function importFolder(
  root: string,
  dir: string,
  opts: { ready?: boolean; afterRows?: () => void } = {},
): Promise<{ sits: number; photos: number; files: number }> {
  if (storeState(dir) !== 'absent') throw new Error(`There is already a store in “${dir}”, so nothing was imported.`);
  const db = openStore(dir);
  try {
    clearIncoming(dir);
    const plan = await readFolder(root);
    for (const [from, as] of plan.copies) await putFile(dir, from, as);
    inTransaction(db, () => writeRows(db, plan));
    opts.afterRows?.();
    if (opts.ready) inTransaction(db, () => void db.run("INSERT INTO meta(key, value) VALUES('ready', '1')"));
    return {
      sits: plan.sits.length,
      photos: plan.sits.reduce((n, s) => n + s.photos.length, 0),
      files: plan.copies.length,
    };
  } finally {
    db.close();
  }
}
