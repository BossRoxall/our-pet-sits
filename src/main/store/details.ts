// Captions, tags and pets in the store. Each does what change-details.ts does to the folder, on rows instead of
// files, and with its helpers, so the two give the same results. Each call is one transaction, so a change is all
// there or not there at all. Nothing here may import electron.
import { change, readDetails, tagKey, writeDetails } from '../../shared/details.ts';
import type { DetailsResult, OwnedEntry, PetRecord, PhotoChange, PhotoDetails } from '../../shared/types.ts';
import { follow, isNew, type Link } from '../../shared/who.ts';
import { joinRecords, makeId, readChange, splitRecords, tagTo } from '../change-details.ts';
import { oneAtATime } from '../safely.ts';
import type { Db } from './db.ts';
import { shownOf } from './photos.ts';
import { readPets, readStore } from './read.ts';
import { detailsOf, photoRow, setDetails } from './rows.ts';
import { inTransaction } from './runner.ts';

const GONE_PET = 'That pet isn’t in the list any more.';
const sitOf = (db: Db, key: string) => db.get<{ id: number }>('SELECT id FROM sits WHERE key = ?', [key]);
const linksOf = (db: Db, sit: number) =>
  db.all<Link>('SELECT pet_id AS id, type, name FROM sit_pets WHERE sit_id = ? ORDER BY pos', [sit]);

/** A piece of work on the pet records, kept in hand and written only by save(). As work() in change-details.ts. */
function work(db: Db) {
  const records = readPets(db);
  const was = new Map(records.map((r) => [r.id, JSON.stringify(r)]));
  const ids: Record<string, string> = {};
  /** New links, by sit: each pet that was given a record here. */
  const made = new Map<number, Link[]>();
  const root = (id: string) => follow(id, new Map(records.map((r) => [r.id, r])));
  return {
    records,
    root,
    ids,
    /** A sit's links, with any made by this piece of work. */
    links: (sit: number) => [...linksOf(db, sit), ...(made.get(sit) || [])],
    /** Gives pets a record, and their sit a link to it, the first time anyone says something about them. */
    know(wanted: string[], entries: OwnedEntry[]) {
      for (const id of wanted) {
        if (!isNew(id)) {
          if (!records.some((r) => r.id === id)) throw new Error(GONE_PET);
          continue;
        }
        const e = entries.find((x) => x.who.some((h) => h.id === id));
        const h = e?.who.find((x) => x.id === id);
        const sit = e?.folder ? sitOf(db, e.folder) : undefined;
        if (!h || !sit) throw new Error(GONE_PET);
        const pet = makeId(new Set(records.map((r) => r.id)));
        records.push({ id: pet, type: h.type, name: h.name, ...(h.breed ? { breed: h.breed } : {}) });
        made.set(sit.id, [...(made.get(sit.id) || []), { id: pet, type: h.type, name: h.name }]);
        ids[id] = pet;
      }
      return wanted.map((id) => ids[id] || id);
    },
    save() {
      const cols = (r: PetRecord) => [
        r.type,
        r.name,
        r.breed ?? null,
        r.sameAs ?? null,
        JSON.stringify(r.notSameAs ?? []),
      ];
      for (const r of records)
        if (!was.has(r.id))
          db.run('INSERT INTO pets(type, name, breed, same_as, not_same_as, id) VALUES(?, ?, ?, ?, ?, ?)', [
            ...cols(r),
            r.id,
          ]);
        else if (was.get(r.id) !== JSON.stringify(r))
          db.run('UPDATE pets SET type = ?, name = ?, breed = ?, same_as = ?, not_same_as = ? WHERE id = ?', [
            ...cols(r),
            r.id,
          ]);
      for (const [sit, links] of made) {
        const top = db.get<{ n: number | null }>('SELECT MAX(pos) AS n FROM sit_pets WHERE sit_id = ?', [sit])?.n ?? -1;
        for (const [i, l] of links.entries())
          db.run('INSERT INTO sit_pets(sit_id, pos, pet_id, type, name) VALUES(?, ?, ?, ?, ?)', [
            sit,
            top + 1 + i,
            l.id,
            l.type,
            l.name,
          ]);
      }
    },
  };
}

async function changeOne(db: Db, folder: string, names: string[], asked: PhotoChange): Promise<DetailsResult> {
  return inTransaction(db, (): DetailsResult => {
    const sit = sitOf(db, folder);
    const shown = sit ? shownOf(db, sit.id) : [];
    const w = work(db);
    const touched = [
      ...(asked.addPets || []),
      ...(asked.removePets || []),
      ...(asked.addCard || []),
      ...(asked.removeCard || []),
    ];
    const entries = touched.length ? readStore(db).entries : [];
    w.know([...new Set(touched)], entries);
    const c = readChange(asked, w.root, w.ids, sit ? w.links(sit.id) : []);

    const now = new Map<string, { id: number; d: PhotoDetails }>();
    for (const name of names) {
      const r = shown.some((m) => m.name === name.normalize('NFC')) && photoRow(db, folder, name);
      if (!r) throw new Error('That photo isn’t in the folder any more.');
      const d = detailsOf(db, r.id);
      const there = c.clash(d);
      if (there !== null) return { conflict: { name, caption: there } };
      now.set(name, { id: r.id, d: c.apply(d) });
    }

    // Nothing is written until every photo has been checked.
    w.save();
    for (const { id, d } of now.values()) setDetails(db, id, d);
    // A pet has one card photo, so choosing one lets go of the one before.
    const here = new Set([...now.values()].map((x) => x.id));
    if (c.cards.length)
      for (const e of entries)
        for (const m of e.media) {
          if (!c.wasCard(m.cardFor) || !e.folder) continue;
          const r = photoRow(db, e.folder, m.name);
          if (r && !here.has(r.id)) setDetails(db, r.id, c.letGo(detailsOf(db, r.id)));
        }
    return {
      photos: Object.fromEntries([...now].map(([name, { id }]) => [name, c.shown(detailsOf(db, id))])),
      ids: w.ids,
      pets: w.records,
    };
  });
}

async function changeTagEverywhere(db: Db, tag: string, to: string | null): Promise<number> {
  return inTransaction(db, () => {
    const { entries } = readStore(db);
    // Joining an existing tag takes on its spelling.
    const name = tagTo(
      entries.flatMap((e) => e.media.flatMap((m) => m.tags || [])),
      tag,
      to,
    );
    const asked = { removeTags: [tag, ...(name ? [name] : [])], addTags: name ? [name] : [] };
    const has = (d: PhotoDetails) => d.tags?.some((t) => tagKey(t) === tagKey(tag));
    let count = 0;
    // Every photo of an entry that shows a tag, as the folder changes every record of its details file, and the
    // records kept for photos it doesn't have.
    for (const e of entries) {
      if (!e.folder || !e.media.some((m) => m.tags)) continue;
      const sit = sitOf(db, e.folder)!.id;
      for (const { id } of db.all<{ id: number }>('SELECT id FROM photos WHERE sit_id = ? ORDER BY id', [sit])) {
        const d = detailsOf(db, id);
        if (!has(d)) continue;
        setDetails(db, id, change(d, asked));
        count++;
      }
      for (const odd of db.all<{ name: string; record: string }>(
        'SELECT name, record FROM odd_details WHERE sit_id = ? ORDER BY name',
        [sit],
      )) {
        const record = JSON.parse(odd.record);
        if (!record || typeof record !== 'object') continue;
        const d = readDetails(record);
        if (!has(d)) continue;
        writeDetails(record, change(d, asked));
        db.run('UPDATE odd_details SET record = ? WHERE sit_id = ? AND name = ?', [
          JSON.stringify(record),
          sit,
          odd.name,
        ]);
        count++;
      }
    }
    return count;
  });
}

async function same(db: Db, wanted: string[], yes: boolean): Promise<void> {
  inTransaction(db, () => {
    const w = work(db);
    const { entries } = readStore(db);
    const ids = [...new Set(w.know([...new Set(wanted)], entries).map(w.root))];
    if (ids.length < 2) return;
    joinRecords(w.records, ids, yes);
    w.save();
  });
}

async function split(db: Db, id: string, entry: string): Promise<void> {
  inTransaction(db, () => {
    const w = work(db);
    // An entry's id is its key.
    const sit = sitOf(db, entry);
    if (!sit) throw new Error('That sit isn’t in the list any more.');
    const link = w.links(sit.id).find((l) => w.root(l.id) === id);
    splitRecords(w.records, w.root, id, link?.id);
    w.save();
  });
}

export const changePhotos = oneAtATime(changeOne);
export const changeTag = oneAtATime(changeTagEverywhere);
export const samePets = oneAtATime(same);
export const splitPet = oneAtATime(split);
