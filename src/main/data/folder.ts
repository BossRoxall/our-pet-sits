// The folder side of the Backend: each method is what the app has always done with the PetSits folder.
import type { Status } from '../../shared/status.ts';
import type { MediaFolder, PhotoChange, RowKey, SaveRequest, Was } from '../../shared/types.ts';
import * as details from '../change-details.ts';
import * as L from '../library.ts';
import { freeNames, type Linked, PHOTOS, putLinks, putLinksNow, readLinks, smallOf } from '../links.ts';
import { oneAtATime } from '../safely.ts';
import * as save from '../save.ts';
import type { Backend, Fetched, LinkBook, Loaded, Trash } from './backend.ts';

/** Names and links in one turn of the queue, so two adds at once never take one name. */
const addLinks = oneAtATime(async (book: FolderLinks, folder: string, links: [string, Linked][]) => {
  const names = freeNames(
    await book.names(folder),
    links.map(([n]) => n),
  );
  await putLinksNow(
    book.library.root,
    new Map([[L.entryDir(book.library, folder), new Map(links.map(([, l], i) => [names[i], l]))]]),
  );
  return names;
});

class FolderLinks implements LinkBook {
  readonly library: L.Library;
  constructor(library: L.Library) {
    this.library = library;
  }
  async folders() {
    const r = await L.readLibrary(this.library.root);
    return (r?.entries ?? []).flatMap((e) => (e.folder ? [e.folder] : []));
  }
  links(folder: string) {
    return readLinks(L.entryDir(this.library, folder));
  }
  async names(folder: string) {
    const dir = L.entryDir(this.library, folder);
    return new Set([...(await L.readMedia(dir)).map((m) => m.name), ...(await readLinks(dir)).keys()]);
  }
  put(changes: Map<string, Map<string, Linked>>) {
    return putLinks(
      this.library.root,
      new Map([...changes].map(([folder, c]) => [L.entryDir(this.library, folder), c])),
    );
  }
  add(folder: string, links: [string, Linked][]) {
    return addLinks(this, folder, links);
  }
  async smallFile(folder: string, name: string) {
    const file = smallOf(L.entryDir(this.library, folder), name);
    return (await L.exists(file)) ? file : null;
  }
}

export class FolderBackend implements Backend {
  readonly kind = 'folder';
  readonly links: LinkBook;
  readonly library: L.Library;
  constructor(library: L.Library) {
    this.library = library;
    this.links = new FolderLinks(library);
  }
  async load(): Promise<Loaded | null> {
    const r = await L.readLibrary(this.library.root);
    return r && { entries: r.entries, pets: r.pets, problems: r.problems };
  }
  saveEntry(req: SaveRequest) {
    return save.saveEntry(this.library, req);
  }
  setStatus(was: { folder: string | null; row: RowKey | null }, status: Status, on: string) {
    return save.setStatus(this.library, was, status, on);
  }
  removeEntry(was: Was, trash: Trash) {
    return save.removeEntry(this.library, was, trash);
  }
  addPhotos(folder: string, files: string[]) {
    return save.addPhotos(this.library, folder, files);
  }
  trashPhotos(folder: string, names: string[], trash: Trash, keeper?: string, keepShared?: boolean) {
    return save.trashPhotos(this.library, folder, names, trash, keeper, keepShared === true);
  }
  setSelected(folder: string, name: string, on: boolean, fetch?: () => Promise<Fetched>) {
    return save.setSelected(this.library, folder, name, on, fetch && (async () => (await fetch()).file));
  }
  changePhotos(folder: string, names: string[], change: PhotoChange) {
    return details.changePhotos(this.library, folder, names, change);
  }
  changeTag(tag: string, to: string | null) {
    return details.changeTag(this.library, tag, to);
  }
  samePets(ids: string[], same: boolean) {
    return details.samePets(this.library, ids, same);
  }
  splitPet(id: string, entry: string) {
    return details.splitPet(this.library, id, entry);
  }
  photoSizes(folder: string) {
    return save.photoSizes(this.library, folder);
  }
  compareFiles(folder: string) {
    return save.compareFiles(this.library, folder);
  }
  async mediaFile(folder: string, from: MediaFolder, name: string) {
    return from === PHOTOS ? null : L.mediaPath(this.library, folder, from, name);
  }
}
