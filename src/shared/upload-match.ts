// Finds which item in the Photos library a file added from outside (an email, a message) is, before a copy of it is
// kept. It only says "this one" when the time, the place and the picture agree and nothing else comes close: a wrong
// one would send her file to the Trash and show another picture in its place. Anything less is for her to choose
// (near), or never offered at all (unsure), since a file that isn't found may be put into Photos a second time.
import { CAMERA, cameraStem, clock, farApart, sameMoment, type Why } from './photo-match.ts';
import { apart, close, NEAR, type Print, SURE } from './similar.ts';

/** A file added from outside, as it was read. */
export interface Incoming {
  /** Its own key. */
  key: string;
  /** Its sum: the same file in another entry has the same. */
  group: string;
  /** As addAll named it, with the time from the file in front if it had one. */
  name: string;
  kind: 'photo' | 'video';
  /** False for a picture that moves. */
  still: boolean;
  size?: [number, number];
  at?: [number, number];
  print?: Print;
  /** Seconds, for a video. */
  duration?: number;
  /** The time in its name came from the plain date tag, which Photos doesn't date an item by. */
  plain?: true;
}
/** An item in the Photos library that it could be. */
export interface Candidate {
  id: string;
  cloud?: string;
  name?: string;
  kind: 'photo' | 'video';
  taken: number | null;
  size?: [number, number];
  before?: [number, number];
  at?: [number, number];
  duration?: number;
  /** How it looks now, and how it was taken too when it is edited. A video has none. */
  prints: Print[];
  /** Its print was asked for and couldn't be had. */
  unread?: boolean;
  /** The groups in any of whose entries it is linked already. */
  here?: Set<string>;
}
export type Verdict = { sure: string } | { near: { id: string; why: Why }[] } | { unsure: true } | { none: true };

/** Two videos this close in length can be one. */
const LENGTH = 0.5;
const MOST = 6;

const sameSize = (a?: [number, number], b?: [number, number]) =>
  !!a && !!b && Math.max(...a) === Math.max(...b) && Math.min(...a) === Math.min(...b);

/** Whether to look for it by its size or length too: it has no time, or only one Photos may not have dated it by. */
export const bySize = (u: Pick<Incoming, 'name' | 'plain'>) => !!u.plain || clock(u.name) === null;
/** Whether an item could be it by its time, or by its size where the time isn't enough. */
export function timeOrSize(u: Incoming, c: Pick<Candidate, 'taken' | 'size' | 'before'>) {
  const wall = clock(u.name);
  if (wall !== null && sameMoment(wall, c.taken)) return true;
  return bySize(u) && (sameSize(u.size, c.size) || sameSize(u.size, c.before));
}

/** Whether it can be this item at all, from everything but the picture. */
function fits(u: Incoming, c: Candidate) {
  if (c.kind !== u.kind || farApart(u.at, c.at) || !timeOrSize(u, c)) return false;
  return (
    u.kind !== 'video' ||
    (u.duration !== undefined && c.duration !== undefined && Math.abs(u.duration - c.duration) <= LENGTH)
  );
}

/** The nearest of an item's prints that is within NEAR of this one, or null. */
function nearest(p: Print, c: Candidate) {
  let best: { bits: number; tint: number } | null = null;
  for (const q of c.prints) {
    if (!close(p, q, NEAR)) continue;
    const d = apart(p, q);
    if (!best || d.bits < best.bits || (d.bits === best.bits && d.tint < best.tint)) best = d;
  }
  return best;
}

type Answer = { sure: Candidate } | { near: { c: Candidate; why: Why }[] } | { unsure: true } | { none: true };

function decide(u: Incoming, pool: Candidate[]): Answer {
  if (u.kind === 'photo' && !u.print) return { unsure: true };
  if (clock(u.name) === null && !u.size) return { unsure: true };
  if (u.kind === 'video' && u.duration === undefined) return { unsure: true };
  const fit = pool.filter((c) => fits(u, c));
  if (fit.some((c) => c.unread || !c.cloud)) return { unsure: true };

  // A video has no picture to compare, so everything that fits is offered, and it is never sure.
  let found: { c: Candidate; gap: number; tint: number }[];
  if (u.kind === 'video') found = fit.map((c) => ({ c, gap: Math.abs(u.duration! - c.duration!), tint: 0 }));
  else
    found = fit.flatMap((c) => {
      const d = nearest(u.print!, c);
      return d ? [{ c, gap: d.bits, tint: d.tint }] : [];
    });
  if (!found.length) return { none: true };
  found.sort((a, b) => a.gap - b.gap || a.tint - b.tint);

  const why = (c: Candidate): Why => {
    if (c.here?.has(u.group)) return 'here';
    if (found.length > 1) return 'two';
    if (u.kind === 'photo' && u.still && u.size && c.size && !sameSize(u.size, c.size) && !sameSize(u.size, c.before))
      return 'size';
    return 'name';
  };
  const near = found.slice(0, MOST).map(({ c }) => ({ c, why: why(c) }));
  const [only] = near;
  const stem = cameraStem(u.name);
  const named = !CAMERA.test(stem) || !CAMERA.test(cameraStem(only.c.name)) || stem === cameraStem(only.c.name);
  if (
    u.kind === 'photo' &&
    u.still &&
    near.length === 1 &&
    only.why !== 'here' &&
    only.c.prints.some((q) => close(u.print!, q, SURE)) &&
    named
  )
    return { sure: only.c };
  return { near };
}

/** What each file in `batch` is, by its key. One item is never sure for two files. */
export function matchUploads(batch: Incoming[], pool: Candidate[]): Map<string, Verdict> {
  const answers = batch.map((u) => [u, decide(u, pool)] as const);
  const claims = new Map<string, number>();
  for (const [, a] of answers) if ('sure' in a) claims.set(a.sure.id, (claims.get(a.sure.id) || 0) + 1);
  const out = new Map<string, Verdict>();
  for (const [u, a] of answers) {
    if ('sure' in a)
      out.set(u.key, claims.get(a.sure.id)! > 1 ? { near: [{ id: a.sure.id, why: 'two' }] } : { sure: a.sure.id });
    else if ('near' in a) out.set(u.key, { near: a.near.map(({ c, why }) => ({ id: c.id, why })) });
    else out.set(u.key, a);
  }
  return out;
}
