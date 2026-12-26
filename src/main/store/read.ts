// The store's rows as the window sees them: the same `Loaded` that the folder reader gives for the same family.
// Nothing here may import electron.
import crypto from 'node:crypto';
import { readDetails } from '../../shared/details.ts';
import type { EntryType, MediaItem, OwnedEntry, PetRecord } from '../../shared/types.ts';
import type { Link } from '../../shared/who.ts';
import type { Loaded } from '../data/backend.ts';
import * as L from '../library.ts';
import { PHOTOS } from '../links.ts';
import type { Db } from './db.ts';

export interface SitRow {
  id: number;
  key: string;
  listed: number;
  type: EntryType;
  start_day: string;
  end_day: string;
  place: string;
  country: string;
  pets_raw: string;
  host: string;
  arrived: string;
  lat: number | null;
  lng: number | null;
  ours: number;
  status: OwnedEntry['status'];
  status_on: string;
  version: number;
}
interface PhotoRow {
  id: number;
  sit_id: number;
  name: string;
  own: string | null;
  copy: string | null;
  shared: number;
  is_out: number;
  caption: string | null;
}
interface PetRow {
  id: string;
  type: string;
  name: string;
  breed: string | null;
  same_as: string | null;
  not_same_as: string;
}

const groupBy = <T, K>(rows: T[], key: (r: T) => K) => {
  const out = new Map<K, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  }
  return out;
};
/** The hash of a stored story, which the window sends back to show which version it saw. */
export const sha1 = (text: string) => crypto.createHash('sha1').update(text, 'utf8').digest('hex');
const byName = (a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export function readPets(db: Db): PetRecord[] {
  return db.all<PetRow>('SELECT * FROM pets ORDER BY rowid').map((r) => {
    const notSameAs = JSON.parse(r.not_same_as) as string[];
    return {
      id: r.id,
      type: r.type,
      name: r.name,
      ...(r.breed !== null && { breed: r.breed }),
      ...(r.same_as !== null && { sameAs: r.same_as }),
      ...(notSameAs.length > 0 && { notSameAs }),
    };
  });
}

export function readStore(db: Db): Loaded {
  const stories = new Map(
    db.all<{ sit_id: number; body: string }>('SELECT sit_id, body FROM stories').map((s) => [s.sit_id, s.body]),
  );
  const tags = groupBy(
    db.all<{ photo_id: number; tag: string }>('SELECT photo_id, tag FROM photo_tags ORDER BY photo_id, pos'),
    (r) => r.photo_id,
  );
  const photoPets = groupBy(
    db.all<{ photo_id: number; pet_id: string; card: number }>(
      'SELECT photo_id, pet_id, card FROM photo_pets ORDER BY photo_id, card, pos',
    ),
    (r) => r.photo_id,
  );
  const photos = groupBy(db.all<PhotoRow>('SELECT * FROM photos ORDER BY id'), (r) => r.sit_id);
  const links = groupBy(
    db.all<Link & { sit_id: number }>('SELECT sit_id, pet_id AS id, type, name FROM sit_pets ORDER BY sit_id, pos'),
    (r) => r.sit_id,
  );
  const pets = readPets(db);
  const known = new Map(pets.map((p) => [p.id, p]));

  const mediaOf = (sit: number): MediaItem[] => {
    // A link taken out of the entry shows only while it still has a file, as in the folder.
    const rows = (photos.get(sit) || []).filter((r) => !(r.is_out && !r.own && !r.copy)).sort(byName);
    const details = new Map<MediaItem, PhotoRow>();
    const items = rows.map((r) => {
      const m = L.mediaItem(r.name, !!r.shared, r.own ? L.ALL : r.shared && r.copy ? L.SELECTED : PHOTOS);
      details.set(m, r);
      return m;
    });
    const shown = L.joinLive(items);
    for (const m of shown) {
      const r = details.get(m)!;
      const pp = photoPets.get(r.id) || [];
      Object.assign(
        m,
        readDetails({
          caption: r.caption ?? undefined,
          tags: (tags.get(r.id) || []).map((t) => t.tag),
          pets: pp.filter((p) => !p.card).map((p) => p.pet_id),
          cardFor: pp.filter((p) => p.card).map((p) => p.pet_id),
        }),
      );
    }
    return shown;
  };

  const entries = db.all<SitRow>('SELECT * FROM sits ORDER BY id').map((s): OwnedEntry => {
    const body = stories.get(s.id);
    const entry: OwnedEntry = {
      type: s.type,
      start: s.start_day,
      end: s.end_day,
      place: s.place,
      country: s.country,
      pets: L.petsText(s.pets_raw),
      petsRaw: s.pets_raw,
      host: s.host,
      arrived: s.arrived,
      ours: !!s.ours,
      status: s.status,
      statusOn: s.status_on,
      at: s.lat === null || s.lng === null ? null : [s.lat, s.lng],
      folder: s.key,
      row: s.listed ? { i: s.id, raw: String(s.version) } : null,
      id: s.key,
      // The stored text keeps everything; the window is shown it as the folder shows it.
      story: body === undefined ? '' : L.plainText(body),
      storyHash: body === undefined ? null : sha1(body),
      media: mediaOf(s.id),
      who: [],
    };
    L.withPets(
      entry,
      (links.get(s.id) || []).map(({ id, type, name }) => ({ id, type, name })),
      known,
    );
    return entry;
  });
  // In date order, and in the order they came in where the dates are the same, as the folder reader sorts them.
  entries.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  return { entries, pets, problems: [] };
}
