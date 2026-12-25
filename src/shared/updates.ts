// How the app finds out about a newer version of itself.

export interface UpdateState {
  /**
   * off      this copy doesn't update itself: it was built without a signature or an address to ask
   * idle     nothing is known yet
   * getting  a newer one is on its way
   * ready    it is here, and goes in place when the app next closes
   */
  is: 'off' | 'idle' | 'checking' | 'latest' | 'getting' | 'ready' | 'failed';
  /** The newer one. */
  version?: string;
  /** When the last check finished, as an ISO time. */
  checked?: string;
}

/** The state after `next`, with the time of the last finished check carried along. */
export function nextState(was: UpdateState, next: UpdateState, now: string): UpdateState {
  const done = next.is === 'latest' || next.is === 'getting' || next.is === 'failed';
  const checked = done ? now : was.checked;
  return checked ? { ...next, checked } : next;
}

const parts = (v: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
/** Whether `a` comes after `b`. Anything that isn't a plain version is never newer. */
export function newer(a: string, b: string): boolean {
  const [x, y] = [parts(a), parts(b)];
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

export interface Feed {
  currentRelease: string;
  releases: {
    version: string;
    updateTo: { version: string; name: string; pub_date: string; url: string; sha256: string; size: number };
  }[];
}
/** Where each kind of Mac asks. */
export const feedFor = (at: string, arch: string) => `${at.replace(/\/+$/, '')}/mac/${arch}/releases.json`;
/** The newest version in a feed, or an error if anything about it is odd: then nothing is downloaded. */
export function newest(feed: unknown, from: string): string {
  const { currentRelease: v, releases } = (feed || {}) as Partial<Feed>;
  const to = Array.isArray(releases) && releases.find((r) => r?.version === v)?.updateTo;
  if (!v || !parts(v) || !to || to.version !== v) throw new Error('The list of versions is damaged.');
  if (new URL(to.url).origin !== new URL(from).origin) throw new Error('The new version is somewhere unexpected.');
  if (!/^[0-9a-f]{64}$/.test(to.sha256) || !(to.size > 0)) throw new Error('The new version has no fingerprint.');
  return v;
}
