import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import type { Api, MoveProgress } from '../shared/types.ts';
import type { UpdateState } from '../shared/updates.ts';

const call =
  (name: string) =>
  // biome-ignore lint/suspicious/noExplicitAny: typed by Api below
  (...args: unknown[]): Promise<any> =>
    ipcRenderer.invoke(name, ...args);

const api: Api = {
  platform: process.platform,
  letGo: () => webFrame.clearCache(),
  load: call('load'),
  chooseFolder: call('choose-folder'),
  inCloud: call('in-cloud'),
  letCloud: call('let-cloud'),
  onOtherDrive: call('on-other-drive'),
  showRoot: call('show-root'),
  oldFolder: call('old-folder'),
  showOldFolder: call('show-old-folder'),
  versionSince: call('version-since'),
  getPrefs: call('get-prefs'),
  setPrefs: call('set-prefs'),
  photoTrouble: call('photo-trouble'),
  photosState: call('photos-state'),
  photosAsk: call('photos-ask'),
  photosSettings: call('photos-settings'),
  photosMatch: call('photos-match'),
  photosDecide: call('photos-decide'),
  photosUndecide: call('photos-undecide'),
  photosAskAgain: call('photos-ask-again'),
  photosSuggest: call('photos-suggest'),
  photosAdd: call('photos-add'),
  uploadsLook: call('uploads-look'),
  uploadsLink: call('uploads-link'),
  uploadsAdd: call('uploads-add'),
  uploadsKeep: call('uploads-keep'),
  uploadsOffer: call('uploads-offer'),
  uploadsOffered: call('uploads-offered'),
  lightPlan: call('light-plan'),
  lightMake: call('light-make'),
  photosStop: call('photos-stop'),
  onPhotosProgress: (fn) => {
    ipcRenderer.removeAllListeners('photos-progress');
    ipcRenderer.on('photos-progress', (_e, done: number, of: number) => fn(done, of));
  },
  moveStart: call('move-start'),
  moveJoin: call('move-join'),
  moveLater: call('move-later'),
  movePlanAgain: call('move-plan-again'),
  moveSeen: call('move-seen'),
  onMoveProgress: (fn) => {
    const heard = (_e: Electron.IpcRendererEvent, p: MoveProgress) => fn(p);
    ipcRenderer.on('move-progress', heard);
    return () => {
      ipcRenderer.off('move-progress', heard);
    };
  },
  setSelected: call('set-selected'),
  saveThumb: call('save-thumb'),
  showFolder: call('show-folder'),
  copy: call('copy'),
  saveEntry: call('save-entry'),
  setStatus: call('set-status'),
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
  setMarked: (count) => ipcRenderer.send('marked', count),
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
  siteInfo: call('site-info'),
  siteChoices: call('site-choices'),
  siteConnect: call('site-connect'),
  siteStatus: call('site-status'),
  sitePassword: call('site-password'),
  siteNames: call('site-names'),
  sitePreview: call('site-preview'),
  publishStart: call('publish-start'),
  publishPhoto: call('publish-photo'),
  publishVideo: call('publish-video'),
  publishFinish: call('publish-finish'),
  publishStop: call('publish-stop'),
  siteUndo: call('site-undo'),
  siteOffline: call('site-offline'),
  updateState: call('update-state'),
  updateCheck: call('update-check'),
  updateNow: call('update-now'),
  onUpdate: (fn) => ipcRenderer.on('update', (_e, s: UpdateState) => fn(s)),
  onUpdateAsked: (fn) => ipcRenderer.on('update-asked', () => fn()),
  onSending: (fn) => ipcRenderer.on('sending', (_e, done: number, of: number) => fn(done, of)),
  onTextSize: (fn) => ipcRenderer.on('text-size', (_e, step: -1 | 0 | 1) => fn(step)),
  onFocus: (fn) => ipcRenderer.on('focus', () => fn()),
  onProblem: (fn) => ipcRenderer.on('problem', (_e, text: string) => fn(text)),
  copiesState: call('copies-state'),
  setCloudCopies: call('copies-cloud'),
  listCopies: call('copies-list'),
  restoreCopy: call('restore-copy'),
  restored: call('restored'),
  onRestoreProgress: (fn) => {
    ipcRenderer.removeAllListeners('restore-progress');
    ipcRenderer.on('restore-progress', (_e, p: Parameters<typeof fn>[0]) => fn(p));
  },
};
contextBridge.exposeInMainWorld('petsits', api);
