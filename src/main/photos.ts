// Talks to the helper that can see the Photos library (photos/helper.swift). One line of JSON each way.
import { type ChildProcess, spawn } from 'node:child_process';
import readline from 'node:readline';
import type { Asset } from '../shared/photo-match.ts';
import type { PhotoTrouble } from '../shared/types.ts';

export type May = 'yes' | 'some' | 'no' | 'restricted' | 'ask';
/** An item as the helper describes it. `cloud` is the same on every Mac that shares the library. */
export type Item = Asset & { cloud?: string; live?: boolean };
/** Why something couldn't be had. The words for people are in the window. */
export type Trouble = Exclude<PhotoTrouble, 'unmatched'>;
export class PhotosError extends Error {
  readonly why: Trouble;
  constructor(why: Trouble) {
    super(`Photos: ${why}`);
    this.why = why;
  }
}
interface Answer {
  n: number;
  done?: boolean;
  error?: Trouble;
  part?: number;
  items?: Item[];
  of?: number;
  may?: May;
  ids?: Record<string, string>;
  several?: string[];
  missing?: string[];
  cloud?: boolean;
  waiting?: number;
  here?: boolean;
}
interface Job {
  ok(a: Answer): void;
  no(e: Error): void;
  heard?(a: Answer): void;
  quiet: NodeJS.Timeout;
}
/** Nothing at all for this long means that something is stuck. */
const QUIET = 60_000;

export class Photos {
  private helper: ChildProcess | null = null;
  private jobs = new Map<number, Job>();
  private last = 0;
  private readonly command: string[];
  private readonly quiet: number;
  constructor(command: string[], quiet = QUIET) {
    this.command = command;
    this.quiet = quiet;
  }

  private start() {
    if (this.helper) return this.helper;
    const [file, ...args] = this.command;
    const p = spawn(file, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    this.helper = p;
    const over = () => {
      if (this.helper !== p) return;
      this.helper = null; // the next request starts another
      for (const [n, job] of this.jobs) this.end(n, () => job.no(new PhotosError('failed')));
    };
    p.on('error', over);
    p.on('close', over);
    p.stdin!.on('error', () => {});
    readline.createInterface({ input: p.stdout! }).on('line', (line) => {
      let a: Answer;
      try {
        a = JSON.parse(line);
      } catch {
        return;
      }
      const job = this.jobs.get(a.n);
      if (!job) return;
      if (a.error) return this.end(a.n, () => job.no(new PhotosError(a.error!)));
      job.quiet.refresh();
      job.heard?.(a);
      if (a.done) this.end(a.n, () => job.ok(a));
    });
    return p;
  }
  private end(n: number, then: () => void) {
    clearTimeout(this.jobs.get(n)?.quiet);
    this.jobs.delete(n);
    then();
  }
  private ask(
    request: Record<string, unknown>,
    how: { heard?: Job['heard']; signal?: AbortSignal; within?: number } = {},
  ) {
    if (how.signal?.aborted) return Promise.reject(new PhotosError('cancelled'));
    const p = this.start();
    const n = ++this.last;
    return new Promise<Answer>((ok, no) => {
      const stuck = () => {
        this.send(p, { do: 'cancel', which: n, n: 0 });
        this.end(n, () => no(new PhotosError('failed')));
      };
      const quiet = setTimeout(stuck, how.within ?? this.quiet);
      quiet.unref();
      this.jobs.set(n, { ok, no, heard: how.heard, quiet });
      how.signal?.addEventListener('abort', () => this.jobs.has(n) && this.send(p, { do: 'cancel', which: n, n: 0 }), {
        once: true,
      });
      this.send(p, { ...request, n });
    });
  }
  private send(p: ChildProcess, o: object) {
    p.stdin!.write(`${JSON.stringify(o)}\n`);
  }

  async may(): Promise<May> {
    return (await this.ask({ do: 'may' })).may!;
  }
  /** macOS puts its question on the screen, once. After that this only says what the answer was. */
  async askToLook(): Promise<May> {
    return (await this.ask({ do: 'ask' }, { within: 2 ** 31 - 1 })).may!;
  }
  /** Everything taken between two moments, in seconds since 1970. */
  async list(from: number, until: number, heard?: (have: number, of: number) => void, signal?: AbortSignal) {
    const items: Item[] = [];
    await this.ask(
      { do: 'list', from, until },
      {
        signal,
        heard: (a) => {
          items.push(...(a.items || []));
          heard?.(items.length, a.of || 0);
        },
      },
    );
    return items;
  }
  /**
   * What this Mac calls the items that every Mac calls `cloud`. `several` is those Photos has more than one of, and
   * `missing` those it says it has none of. One in neither and not in `ids` had no clear answer.
   */
  async here(cloud: string[]) {
    const ids: Record<string, string> = {};
    const several: string[] = [];
    const missing: string[] = [];
    // Apple says this is slow, and a whole library in one go could look as if it were stuck.
    for (let at = 0; at < cloud.length; at += 500) {
      const some = await this.ask({ do: 'here', cloud: cloud.slice(at, at + 500) });
      Object.assign(ids, some.ids);
      several.push(...(some.several || []));
      missing.push(...(some.missing || []));
    }
    return { ids, several, missing };
  }
  async small(id: string, edge: number, to: string, net: boolean, signal?: AbortSignal) {
    await this.ask({ do: 'small', id, edge, to, net }, { signal });
  }
  async original(id: string, to: string, net: boolean, heard?: (part: number) => void, signal?: AbortSignal) {
    await this.ask({ do: 'original', id, to, net }, { signal, heard: (a) => a.part !== undefined && heard?.(a.part) });
  }
  /** Whether a folder is in iCloud Drive, and how many of its stories and lists aren't on this Mac yet. Nothing to do with Photos. */
  async cloud(path: string) {
    const { cloud = false, waiting = 0 } = await this.ask({ do: 'cloud', path }, { within: 10_000 });
    return { cloud, waiting };
  }
  /** Whether a file's contents are on this Mac. If not, they are sent for. */
  async fetched(path: string) {
    return (await this.ask({ do: 'fetched', path }, { within: 10_000 })).here !== false;
  }
  stop() {
    this.helper?.stdin?.end();
  }
}
