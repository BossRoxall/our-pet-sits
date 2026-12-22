import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { Api } from '../shared/types.ts';

const call =
  (name: string) =>
  // biome-ignore lint/suspicious/noExplicitAny: typed by Api below
  (...args: unknown[]): Promise<any> =>
    ipcRenderer.invoke(name, ...args);

const api: Api = {
  platform: process.platform,
  load: call('load'),
  chooseFolder: call('choose-folder'),
  getPrefs: call('get-prefs'),
  setPrefs: call('set-prefs'),
  setSelected: call('set-selected'),
  saveThumb: call('save-thumb'),
  showFolder: call('show-folder'),
  saveEntry: call('save-entry'),
  deleteEntry: call('delete-entry'),
  undoDelete: call('undo-delete'),
  // The window only ever hands over files someone chose; it never sees or sends paths.
  addPhotos: (folder, files) =>
    ipcRenderer.invoke('add-photos', folder, files.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  trashPhotos: call('trash-photos'),
  changePhotos: call('change-photos'),
  changeTag: call('change-tag'),
  samePets: call('same-pets'),
  splitPet: call('split-pet'),
  compareFiles: call('compare-files'),
  findPlaces: call('find-places'),
  setUnsaved: (unsaved) => ipcRenderer.send('unsaved', unsaved),
  shareStart: call('share-start'),
  sharePhoto: call('share-photo'),
  shareVideo: call('share-video'),
  shareFinish: call('share-finish'),
  shareCancel: call('share-cancel'),
  photoSizes: call('photo-sizes'),
  bookStart: call('book-start'),
  bookPhoto: call('book-photo'),
  bookPages: call('book-pages'),
  bookFinish: call('book-finish'),
  bookCancel: call('book-cancel'),
  onFocus: (fn) => ipcRenderer.on('focus', () => fn()),
  onProblem: (fn) => ipcRenderer.on('problem', (_e, text: string) => fn(text)),
};
contextBridge.exposeInMainWorld('petsits', api);
