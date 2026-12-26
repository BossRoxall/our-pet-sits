// Changes to captions, tags and pets. Each one reads the file again first and touches only what
// was asked for, so nothing anyone else wrote there is lost.
import crypto from 'node:crypto';
import path from 'node:path';
import { change, cleanTag, join, readDetails, tagKey, writeDetails } from '../shared/details.ts';
import type { DetailsResult, MediaItem, OwnedEntry, PetRecord, PhotoChange, PhotoDetails } from '../shared/types.ts';
import { follow, identify, isNew, type Link } from '../shared/who.ts';
import * as D from './details.ts';
import * as L from './library.ts';
import { PHOTOS } from './links.ts';
import { backup, oneAtATime, read, writeSafely } from './safely.ts';

type Library = L.Library;
const detailsOf = (library: Library, folder: string) => D.open(path.join(L.entryDir(library, folder), D.DETAILS));
const petsOf = (library: Library) => D.open(path.join(library.root, D.PETS));

/**
 * Small changes come one after another, such as a caption for each of forty photos. A copy of the
 * file as it was at the start is what helps, so there is one for each ten minutes of work.
 */
const kept = new Map<string, number>();
const EVERY = 10 * 60 * 1000;
export const forgetKept = () => kept.clear(); // for the tests

async function write(library: Library, files: D.Opened[]) {
  const changed = files.filter((o) => D.text(o) !== o.before?.toString('utf8'));
  for (const o of changed) {
    const now = await read(o.file);
    if (o.before ? !now?.equals(o.before) : now)
      throw new Error('These details were changed somewhere else just now, so nothing was saved. Please try again.');
  }
  const due = changed.filter((o) => o.before && Date.now() - (kept.get(o.file) ?? 0) > EVERY);
  if (due.length)
    await backup(
      library.root,
      due.map((o) => [
        path.basename(o.file) === D.PETS ? D.PETS : `${path.basename(path.dirname(o.file))} - ${D.DETAILS}`,
        o.before!,
      ]),
    );
  for (const o of due) kept.set(o.file, Date.now());
  const done: D.Opened[] = [];
  try {
    for (const o of changed) {
      await writeSafely(o.file, D.text(o));
      done.push(o);
    }
  } catch (e) {
    // A file that is new stays: what it says is right, only not finished.
    for (const o of done) if (o.before) await writeSafely(o.file, o.before).catch(() => {});
    throw e;
  }
}

const all = async (library: Library) => (await L.readLibrary(library.root))!;
/** A new pet record's id. Both the folder and the store use it. */
export const makeId = (taken: Set<string>) => {
  for (;;) {
    const id = `pet-${crypto.randomBytes(4).toString('hex')}`;
    if (!taken.has(id)) return id;
  }
};

/**
 * How a change to photos reads at one sit, once any new pets in it have records (`ids`). The window sends pets by
 * the ids it was shown, and each is taken to the record that stands for it now. Both the folder and the store use it.
 */
export function readChange(
  asked: PhotoChange,
  root: (id: string) => string,
  ids: Record<string, string>,
  links: Link[],
) {
  const real = (list?: string[]) => (list || []).map((id) => root(ids[id] || id));
  // A pet that was at this sit is written with its own id from here, so that if two pets turn
  // out not to be one after all, each keeps its photos.
  const own = (id: string) => links.find((l) => root(l.id) === id)?.id || id;
  const every = (list: string[] | undefined, out: string[]) => (list || []).filter((id) => out.includes(root(id)));
  const cards = real(asked.addCard);
  return {
    /** The pets this photo is the card for now. */
    cards,
    /** The caption there now, if someone changed it since this change was begun. */
    clash(d: PhotoDetails): string | null {
      if (asked.caption === undefined || asked.captionWas === undefined) return null;
      const there = d.caption || '';
      return there !== asked.captionWas && there !== asked.caption ? there : null;
    },
    /** What the change makes of one photo's details. */
    apply: (d: PhotoDetails) =>
      change(d, {
        ...asked,
        addPets: real(asked.addPets)
          .filter((id) => !d.pets?.some((p) => root(p) === id))
          .map(own),
        removePets: every(d.pets, real(asked.removePets)),
        addCard: real(asked.addCard).filter((id) => !d.cardFor?.some((p) => root(p) === id)),
        removeCard: every(d.cardFor, real(asked.removeCard)),
      }),
    /** Whether another photo was the card for one of these pets. A pet has one card photo. */
    wasCard: (cardFor?: string[]) => every(cardFor, cards).length > 0,
    /** What that other photo keeps. */
    letGo: (d: PhotoDetails) => change(d, { removeCard: every(d.cardFor, cards) }),
    /** One photo's details as the window is sent them: each pet by the record that stands for it. */
    shown(d: PhotoDetails): PhotoDetails {
      const roots = (list: string[]) => [...new Set(list.map(root))];
      return { ...d, ...(d.pets && { pets: roots(d.pets) }), ...(d.cardFor && { cardFor: roots(d.cardFor) }) };
    },
  };
}

/** The name a tag is changed to: `to` made tidy, in the spelling of a tag it joins. Null takes it off. */
export function tagTo(known: string[], tag: string, to: string | null): string | null {
  const next = to === null ? null : cleanTag(to);
  if (next === '') throw new Error('Type a name for the tag.');
  return next && tagKey(next) !== tagKey(tag) ? known.find((t) => tagKey(t) === tagKey(next)) || next : next;
}

/** Says that the pets with these record ids, each the one that stands for others, are one pet or are not. */
export function joinRecords(records: PetRecord[], ids: string[], yes: boolean) {
  const of = (id: string) => records.find((r) => r.id === id)!;
  for (const id of ids) {
    const r = of(id);
    const others = ids.filter((x) => x !== id);
    if (yes) {
      r.notSameAs = r.notSameAs?.filter((x) => !others.includes(x));
      if (!r.notSameAs?.length) delete r.notSameAs;
      if (id !== ids[0]) r.sameAs = ids[0];
    } else r.notSameAs = [...new Set([...(r.notSameAs || []), ...others])];
  }
}

/** The pet `id` at the sit whose link to it is `linked` is a different one from the rest after all. */
export function splitRecords(records: PetRecord[], root: (id: string) => string, id: string, linked?: string) {
  const members = records.filter((r) => root(r.id) === id);
  const mine = members.find((r) => r.id === linked);
  const rest = members.filter((r) => r !== mine);
  if (!mine || !rest.length) throw new Error('This is the only sit this pet was at.');
  const head = rest.find((r) => r.id === id) || rest[0];
  delete mine.sameAs;
  delete head.sameAs;
  for (const r of rest) if (r !== head) r.sameAs = head.id;
  mine.notSameAs = [...new Set([...(mine.notSameAs || []), head.id])];
  head.notSameAs = [...new Set([...(head.notSameAs || []), mine.id])];
}

/** A piece of work on several files at once, all of them read before any is written. */
async function work(library: Library) {
  const pets = await petsOf(library);
  const records = D.recordsIn(pets);
  const files = new Map<string, D.Opened>();
  const ids: Record<string, string> = {};
  const file = async (folder: string) => {
    let o = files.get(folder);
    if (!o) {
      o = await detailsOf(library, folder);
      files.set(folder, o);
    }
    return o;
  };
  const root = (id: string) => follow(id, new Map(records.map((r) => [r.id, r])));
  return {
    file,
    records,
    root,
    ids,
    /** Gives pets a record, and their sit a link to it, the first time anyone says something about them. */
    async know(wanted: string[], entries: OwnedEntry[]) {
      for (const id of wanted) {
        if (!isNew(id)) {
          if (!records.some((r) => r.id === id)) throw new Error('That pet isn’t in the list any more.');
          continue;
        }
        const e = entries.find((x) => x.who.some((h) => h.id === id));
        const h = e?.who.find((x) => x.id === id);
        if (!e || !h) throw new Error('That pet isn’t in the list any more.');
        if (!e.folder) throw new Error(`Press Edit on ${e.place} and save it once, so that it has a folder.`);
        const made = makeId(new Set(records.map((r) => r.id)));
        records.push({ id: made, type: h.type, name: h.name, ...(h.breed ? { breed: h.breed } : {}) });
        const o = await file(e.folder);
        o.data.pets = [...(Array.isArray(o.data.pets) ? o.data.pets : []), { id: made, type: h.type, name: h.name }];
        ids[id] = made;
      }
      return wanted.map((id) => ids[id] || id);
    },
    async save() {
      // Records first: one that nothing points at yet does no harm.
      if (records.length || pets.before) {
        pets.data.pets = [
          ...records,
          ...(Array.isArray(pets.data.pets) ? pets.data.pets : []).filter((r) => !records.includes(r as PetRecord)),
        ];
      }
      await write(library, [...(records.length || pets.before ? [pets] : []), ...files.values()]);
    },
  };
}

async function changeOne(
  library: Library,
  folder: string,
  names: string[],
  asked: PhotoChange,
): Promise<DetailsResult> {
  const dir = L.entryDir(library, folder);
  const media = await L.readMedia(dir);
  const fileOf = (m: MediaItem) => path.join(dir, m.from, m.name);
  const w = await work(library);
  const touched = [
    ...(asked.addPets || []),
    ...(asked.removePets || []),
    ...(asked.addCard || []),
    ...(asked.removeCard || []),
  ];
  const entries = touched.length ? (await all(library)).entries : [];
  await w.know([...new Set(touched)], entries);
  const o = await w.file(folder);
  const photos = D.photosIn(o);
  const at = await D.match(o, media, fileOf);

  const c = readChange(asked, w.root, w.ids, D.linksIn(o));

  const now = new Map<string, PhotoDetails>();
  for (const name of names) {
    const m = media.find((x) => x.name === name);
    if (!m) throw new Error('That photo isn’t in the folder any more.');
    const key = at.get(name);
    const d = readDetails(key ? photos[key] : {});
    const there = c.clash(d);
    if (there !== null) return { conflict: { name, caption: there } };
    now.set(name, c.apply(d));
  }
  const put = async (into: D.Opened, name: string, key: string | undefined, d: PhotoDetails, m: MediaItem) => {
    const records = D.photosIn(into);
    const record = key ? records[key] : {};
    if (key && key !== name) delete records[key];
    writeDetails(record, d);
    // One that is only in Photos has no file to know it by. It keeps its name.
    if (m.from !== PHOTOS) record.file = await D.print(fileOf(m));
    // Nothing left to say about it, unless there is something here this version doesn't know.
    if (Object.keys(record).some((k) => k !== 'file')) records[name] = record;
    else delete records[name];
  };
  for (const [name, d] of now) await put(o, name, at.get(name), d, media.find((m) => m.name === name)!);

  // A pet has one card photo, so choosing one lets go of the one before.
  if (c.cards.length)
    for (const e of entries)
      for (const m of e.media) {
        if (!c.wasCard(m.cardFor) || !e.folder || (e.folder === folder && names.includes(m.name))) continue;
        const other = await w.file(e.folder);
        const key = (await D.match(other, e.media, (x) => path.join(library.timeline, e.folder!, x.from, x.name))).get(
          m.name,
        );
        if (!key) continue;
        writeDetails(D.photosIn(other)[key], c.letGo(readDetails(D.photosIn(other)[key])));
      }
  await w.save();
  return {
    photos: Object.fromEntries([...now.keys()].map((name) => [name, c.shown(readDetails(D.photosIn(o)[name]))])),
    ids: w.ids,
    pets: w.records,
  };
}

async function changeTagEverywhere(library: Library, tag: string, to: string | null) {
  const { entries } = await all(library);
  // Joining an existing tag takes on its spelling.
  const name = tagTo(
    entries.flatMap((e) => e.media.flatMap((m) => m.tags || [])),
    tag,
    to,
  );
  const files: D.Opened[] = [];
  let count = 0;
  for (const e of entries) {
    if (!e.folder || !e.media.some((m) => m.tags)) continue;
    const o = await detailsOf(library, e.folder);
    for (const record of Object.values(D.photosIn(o))) {
      const d = readDetails(record);
      if (!d.tags?.some((t) => tagKey(t) === tagKey(tag))) continue;
      writeDetails(record, change(d, { removeTags: [tag, ...(name ? [name] : [])], addTags: name ? [name] : [] }));
      count++;
    }
    files.push(o);
  }
  await write(library, files);
  return count;
}

async function same(library: Library, wanted: string[], yes: boolean) {
  const w = await work(library);
  const { entries } = await all(library);
  const ids = [...new Set((await w.know([...new Set(wanted)], entries)).map(w.root))];
  if (ids.length < 2) return;
  joinRecords(w.records, ids, yes);
  await w.save();
}

async function split(library: Library, id: string, entry: string) {
  const w = await work(library);
  const { entries } = await all(library);
  const e = entries.find((x) => x.id === entry);
  if (!e?.folder) throw new Error('That sit isn’t in the list any more.');
  const link = D.linksIn(await w.file(e.folder)).find((l) => w.root(l.id) === id);
  splitRecords(w.records, w.root, id, link?.id);
  await w.save();
}

/**
 * What each pet link of a sit becomes once its Pets column says `raw`: the same id, with the kind and name the
 * pet has there now. Both the folder and the store use it.
 */
export function linkNow<T extends Link>(links: Link[], raw: string, entry: string): (l: T) => T {
  const here = identify(raw, links, entry);
  return (l) => {
    const h = here.find((x) => x.id === l.id);
    return h ? { ...l, type: h.type, name: h.name } : l;
  };
}

/** After the pets of a sit were edited: the links say what the list says now. */
async function relinkOne(library: Library, folder: string, raw: string) {
  const o = await detailsOf(library, folder);
  const links = D.linksIn(o);
  if (!links.length) return;
  o.data.pets = (o.data.pets as Link[]).map(linkNow(links, raw, folder));
  await write(library, [o]);
}

/** Before one of two copies goes: the one that stays takes on what was said about it. */
async function joinTwo(library: Library, folder: string, keeper: string, name: string) {
  const dir = L.entryDir(library, folder);
  const o = await detailsOf(library, folder);
  if (!o.before) return;
  const media = await L.readMedia(dir);
  const at = await D.match(o, media, (m) => path.join(dir, m.from, m.name));
  const from = at.get(name);
  if (!from) return;
  const photos = D.photosIn(o);
  const key = at.get(keeper);
  const record = { ...photos[from], ...(key ? photos[key] : {}) };
  writeDetails(record, join(readDetails(key ? photos[key] : {}), readDetails(photos[from])));
  const m = media.find((x) => x.name === keeper);
  if (!m) return;
  record.file = await D.print(path.join(dir, m.from, keeper));
  if (key && key !== keeper) delete photos[key];
  photos[keeper] = record;
  // The other's own record stays, in case it is taken back out of the Trash. It can't still be the card.
  writeDetails(photos[from], { ...readDetails(photos[from]), cardFor: undefined });
  await write(library, [o]);
}

export const changePhotos = oneAtATime(changeOne);
export const changeTag = oneAtATime(changeTagEverywhere);
export const samePets = oneAtATime(same);
export const splitPet = oneAtATime(split);
// These two are part of a change that is already waiting its turn.
export const relink = relinkOne;
export const joinPhotos = joinTwo;
