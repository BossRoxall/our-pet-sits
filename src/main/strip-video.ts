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
  walk(buf, 0, buf.length);
  blankLeftovers(buf);
  // Anything still there (a timed location track, say) means refuse the file.
  if (buf.includes('ISO6709') || buf.includes('\xA9xyz', 0, 'latin1') || COORDS.test(buf.toString('latin1')))
    throw new Error('location tag remains');
  return buf;
}
