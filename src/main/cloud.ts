// A PetSits folder that iCloud Drive looks after. macOS can take what is in a file off this Mac and
// fetch it again when something reads it. Until it's here, whatever reads it waits, so the helper is
// asked first: it can tell without reading. docs/photos-library.md has more.
import os from 'node:os';
import path from 'node:path';
import type { Photos } from './photos.ts';
import { exists } from './safely.ts';

const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** The only places that iCloud Drive can be looking after. */
export function mayBeInCloud(root: string, home = os.homedir()) {
  return ['Documents', 'Desktop', path.join('Library', 'Mobile Documents')].some((d) => {
    const from = path.relative(path.join(home, d), root);
    return !from.startsWith('..') && !path.isAbsolute(from);
  });
}

export class Cloud {
  private readonly photos: Photos | null;
  private readonly patience: number;
  /** Whether the folder that is open is in iCloud Drive. */
  is = false;
  constructor(photos: Photos | null, patience = 30_000) {
    this.photos = photos;
    this.patience = patience;
  }

  /**
   * Has the stories and lists of a folder fetched, and waits a little for them. Answers how many are
   * still missing, which is nearly always none. The photos may come later.
   */
  async open(root: string, wait = 8000): Promise<number> {
    this.is = false;
    if (!this.photos || !mayBeInCloud(root) || !(await exists(root))) return 0;
    const until = Date.now() + wait;
    for (;;) {
      // An answer that doesn't come says nothing about iCloud, and the folder can be read as usual.
      const r = await this.photos.cloud(root).catch(() => ({ cloud: this.is, waiting: 0 }));
      this.is = r.cloud;
      if (!r.cloud) return 0;
      if (!r.waiting || Date.now() > until) return r.waiting;
      await pause(500);
    }
  }
  /** Waits until a file is here, without holding up others. */
  async ready(file: string) {
    if (!this.is || !this.photos) return;
    const until = Date.now() + this.patience;
    while (!(await this.photos.fetched(file).catch(() => true))) {
      if (Date.now() > until) throw new Error('This is still in iCloud.');
      await pause(400);
    }
  }
}
