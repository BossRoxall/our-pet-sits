// Removes location and other tags from a .mov/.mp4 by blanking its metadata
// boxes in place. Sizes don't change, so the video data is left untouched.
interface Box {
  type?: string;
  at: number;
  head: number;
  size: number;
}
const HOLD = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl']);

function* boxes(buf: Buffer, start: number, end: number) {
  let p = start;
  while (p + 8 <= end) {
    let size = buf.readUInt32BE(p);
    let head = 8;
    if (size === 1 && p + 16 <= end) {
      size = Number(buf.readBigUInt64BE(p + 8));
      head = 16;
    } else if (size === 0) size = end - p;
    if (size < head || p + size > end) return;
    yield { type: buf.toString('latin1', p + 4, p + 8), at: p, head, size };
    p += size;
  }
}

function blank(buf: Buffer, box: Box) {
  buf.write('free', box.at + 4, 'latin1');
  buf.fill(0, box.at + box.head, box.at + box.size);
}

function walk(buf: Buffer, start: number, end: number) {
  for (const b of boxes(buf, start, end)) {
    if (b.type === 'meta' || b.type === 'udta' || b.type === 'uuid') blank(buf, b);
    else if (HOLD.has(b.type)) walk(buf, b.at + b.head, b.at + b.size);
  }
}

const PLAYS = /^(vide|soun)$/;
/** The box at the end of a path of boxes. */
function inside(buf: Buffer, box: Box, ...path: string[]): Box | undefined {
  let b: Box | undefined = box;
  for (const type of path) {
    if (!b) return;
    b = [...boxes(buf, b.at + b.head, b.at + b.size)].find((x) => x.type === type);
  }
  return b;
}
/** Blanks everything a track holds. Its table says where in the file each piece is. */
function blankSamples(buf: Buffer, track: Box) {
  const table = (type: string) => {
    const b = inside(buf, track, 'mdia', 'minf', 'stbl', type);
    return b && buf.subarray(b.at + b.head, b.at + b.size);
  };
  const [sizes, runs, near, far] = ['stsz', 'stsc', 'stco', 'co64'].map(table);
  const chunks = near || far;
  if (!sizes || !runs || !chunks) throw new Error('a track can’t be read');
  const each = sizes.readUInt32BE(4);
  const count = sizes.readUInt32BE(8);
  let n = 0;
  let run = 0;
  for (let c = 0; c < chunks.readUInt32BE(4); c++) {
    while (run + 1 < runs.readUInt32BE(4) && runs.readUInt32BE(8 + (run + 1) * 12) <= c + 1) run++;
    let at = near ? near.readUInt32BE(8 + c * 4) : Number(chunks.readBigUInt64BE(8 + c * 8));
    for (let left = runs.readUInt32BE(12 + run * 12); left > 0 && n < count; left--, n++) {
      const size = each || sizes.readUInt32BE(12 + n * 4);
      if (at + size > buf.length) throw new Error('a track can’t be read');
      buf.fill(0, at, at + size);
      at += size;
    }
  }
  if (n < count) throw new Error('a track can’t be read');
}
/** Action cameras and drones keep where they were in a track of its own. Only picture and sound stay. */
function blankTracks(buf: Buffer) {
  const top = [...boxes(buf, 0, buf.length)];
  for (const moov of top.filter((b) => b.type === 'moov'))
    for (const b of boxes(buf, moov.at + moov.head, moov.at + moov.size)) {
      if (b.type !== 'trak') continue;
      const kind = inside(buf, b, 'mdia', 'hdlr');
      if (kind && PLAYS.test(buf.toString('latin1', kind.at + kind.head + 8, kind.at + kind.head + 12))) continue;
      // Kept in many small pieces, which this doesn't read.
      if (top.some((x) => x.type === 'moof')) throw new Error('a track can’t be read');
      blankSamples(buf, b);
      blank(buf, b);
    }
}

// iPhones leave unused older copies of the tags in among the video data.
function blankLeftovers(buf: Buffer) {
  for (let i = buf.indexOf('ISO6709'); i >= 0; i = buf.indexOf('ISO6709', i + 1)) {
    const type = buf.lastIndexOf('meta', i);
    if (type < 4 || i - type > 4096) continue;
    const at = type - 4;
    const size = buf.readUInt32BE(at);
    if (size > 65536 || at + size <= i || at + size > buf.length) continue;
    blank(buf, { at, head: 8, size });
  }
}

const COORDS = /[+-]\d\d\.\d{4}[+-]\d{3}\.\d{4}/;

export function stripVideo(input: Buffer) {
  const buf = Buffer.from(input);
  blankTracks(buf);
  walk(buf, 0, buf.length);
  blankLeftovers(buf);
  // Anything still there (a timed location track, say) means refuse the file.
  if (buf.includes('ISO6709') || buf.includes('\xA9xyz', 0, 'latin1') || COORDS.test(buf.toString('latin1')))
    throw new Error('location tag remains');
  return buf;
}
