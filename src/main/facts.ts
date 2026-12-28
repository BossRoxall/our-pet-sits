// What a photo or video file says about itself: its size, when it was taken and where.
import fsp from 'node:fs/promises';
import * as N from '../shared/names.ts';
import { two } from './safely.ts';

function jpegSize(buf: Buffer): { w: number; h: number } | null {
  if (buf.length < 4 || buf.readUInt16BE(0) !== 0xffd8) return null;
  for (let p = 2; p + 9 < buf.length; ) {
    if (buf[p] !== 0xff) return null;
    const m = buf[p + 1];
    if (m === 0xff) {
      p++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m))
      return { h: buf.readUInt16BE(p + 5), w: buf.readUInt16BE(p + 7) };
    p += 2 + buf.readUInt16BE(p + 2);
  }
  return null;
}

/** The size of a HEIC as it is shown. It is saved in tiles, so the largest size in there is the whole photo. */
function heicSize(buf: Buffer): { w: number; h: number } | null {
  let best: { w: number; h: number } | null = null;
  const head = buf.subarray(0, 512 * 1024);
  if (head.toString('latin1', 4, 8) !== 'ftyp') return null;
  for (let p = head.indexOf('ispe'); p > 0 && p + 16 <= head.length; p = head.indexOf('ispe', p + 4)) {
    const size = { w: head.readUInt32BE(p + 8), h: head.readUInt32BE(p + 12) };
    if (!best || size.w * size.h > best.w * best.h) best = size;
  }
  const turn = head.indexOf('irot');
  return best && turn > 0 && head[turn + 4] & 1 ? { w: best.h, h: best.w } : best;
}
export const pixels = async (file: string) => {
  if (/\.jpe?g$/i.test(file)) return jpegSize(await headAndTail(file));
  return /\.hei[cf]$/i.test(file) ? heicSize(await headAndTail(file)) : null;
};

/** Looks things up in a photo's tags. Null if it has none. */
function exif(buf: Buffer) {
  // A HEIC has the same word earlier on as well, in its list of contents.
  let base = 0;
  for (let p = buf.indexOf('Exif\0\0', 0, 'latin1'); p >= 0 && !base; p = buf.indexOf('Exif\0\0', p + 6, 'latin1'))
    if (/^(II|MM)$/.test(buf.toString('latin1', p + 6, p + 8))) base = p + 6;
  if (!base) return null;
  const little = buf.toString('latin1', base, base + 2) === 'II';
  const u16 = (p: number) => (little ? buf.readUInt16LE(base + p) : buf.readUInt16BE(base + p));
  const u32 = (p: number) => (little ? buf.readUInt32LE(base + p) : buf.readUInt32BE(base + p));
  /** Where a tag's value is, counted from the start of the tags. */
  const place = (ifd: number, tag: number) => {
    for (let i = 0, n = u16(ifd); i < n; i++) if (u16(ifd + 2 + i * 12) === tag) return ifd + 2 + i * 12 + 8;
    return 0;
  };
  const find = (ifd: number, tag: number) => {
    const p = place(ifd, tag);
    return p && u32(p);
  };
  return { u32, place, find, text: (p: number, n: number) => buf.toString('latin1', base + p, base + p + n) };
}

/** The "date taken" tag, or the plain date tag if there isn't one. */
function exifTaken(buf: Buffer): string {
  try {
    const x = exif(buf);
    if (!x) return '';
    const more = x.find(x.u32(4), 0x8769);
    const at = (more && (x.find(more, 0x9003) || x.find(more, 0x9004))) || x.find(x.u32(4), 0x0132);
    return at ? x.text(at, 19) : '';
  } catch {
    return ''; // tags cut short or damaged
  }
}
/** Whether the plain date tag is the only time it has. Photos doesn't go by that one, and dates the item by the file. */
function onlyPlainTime(buf: Buffer): boolean {
  try {
    const x = exif(buf);
    if (!x) return false;
    const more = x.find(x.u32(4), 0x8769);
    return !(more && (x.find(more, 0x9003) || x.find(more, 0x9004))) && !!x.find(x.u32(4), 0x0132);
  } catch {
    return false;
  }
}
function exifPlace(buf: Buffer): [number, number] | undefined {
  try {
    const x = exif(buf);
    const gps = x?.find(x.u32(4), 0x8825);
    if (!x || !gps) return;
    const degrees = (ref: number, tag: number) => {
      const [side, at] = [x.place(gps, ref), x.find(gps, tag)];
      if (!side || !at) return Number.NaN;
      const [d, m, s] = [0, 8, 16].map((n) => x.u32(at + n) / x.u32(at + n + 4));
      return (d + m / 60 + (s || 0) / 3600) * (/[SW]/.test(x.text(side, 1)) ? -1 : 1);
    };
    return real([degrees(1, 2), degrees(3, 4)]);
  } catch {
    return;
  }
}
/** Zero, zero is what a camera writes when it doesn't know. */
const real = ([a, b]: [number, number]): [number, number] | undefined =>
  Math.abs(a) <= 90 && Math.abs(b) <= 180 && (a || b) ? [a, b] : undefined;

/** When a photo or video was taken, as "2019-02-02 10.58.21", from its own tags. */
export function takenAt(buf: Buffer, name: string): string | null {
  const s = buf.toString('latin1');
  const good = (m: RegExpExecArray | null) =>
    m && m[1] > '1990' && N.isDate(`${m[1]}-${m[2]}-${m[3]}`) && m[4] < '24'
      ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}.${m[5]}.${m[6]}`
      : null;
  if (/\.(mov|mp4|m4v)$/i.test(name)) {
    const local = good(/(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)[+-]\d\d:?\d\d/.exec(s));
    if (local) return local;
    const at = s.indexOf('mvhd');
    if (at < 0) return null;
    const secs = buf[at + 4] === 1 ? Number(buf.readBigUInt64BE(at + 8)) : buf.readUInt32BE(at + 8);
    const d = new Date((secs - 2082844800) * 1000);
    return d.getFullYear() > 1990
      ? `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`
      : null;
  }
  return good(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(exifTaken(buf)));
}

export async function headAndTail(file: string) {
  const h = await fsp.open(file);
  try {
    const { size } = await h.stat();
    const n = Math.min(size, 512 * 1024);
    const a = Buffer.alloc(n),
      b = Buffer.alloc(size > n ? Math.min(size - n, 4 * 1024 * 1024) : 0);
    await h.read(a, 0, a.length, 0);
    if (b.length && !/\.jpe?g$/i.test(file)) await h.read(b, 0, b.length, size - b.length);
    return Buffer.concat([a, b]);
  } finally {
    await h.close();
  }
}

/** The part of a video that describes it. iPhones put it after the pictures, which can be gigabytes. */
async function moov(file: string) {
  const h = await fsp.open(file);
  try {
    const { size: end } = await h.stat();
    const head = Buffer.alloc(16);
    for (let at = 0; at + 8 <= end; ) {
      await h.read(head, 0, 16, at);
      const short = head.readUInt32BE(0);
      const size = short === 1 ? Number(head.readBigUInt64BE(8)) : short || end - at;
      if (size < 8) return null;
      if (head.toString('latin1', 4, 8) === 'moov') {
        const buf = Buffer.alloc(Math.min(size, end - at, 64 * 1024 * 1024));
        await h.read(buf, 0, buf.length, at);
        return buf;
      }
      at += size;
    }
    return null;
  } finally {
    await h.close();
  }
}

export interface Facts {
  /** Pixels, either way up. */
  size?: [number, number];
  at?: [number, number];
  /** Its only time is the plain date tag, which Photos doesn't use. */
  plain?: true;
}
/** As much as the file says. One that can't be read says nothing. */
export async function facts(file: string): Promise<Facts> {
  const out: Facts = {};
  try {
    if (/\.(mov|mp4|m4v)$/i.test(file)) {
      const buf = await moov(file);
      // The largest track is the picture. Sound has no size.
      for (let p = buf ? buf.indexOf('tkhd') : -1; buf && p >= 0; p = buf.indexOf('tkhd', p + 4)) {
        const last = p - 4 + buf.readUInt32BE(p - 4);
        const [w, h] = [buf.readUInt32BE(last - 8), buf.readUInt32BE(last - 4)].map((n) => Math.round(n / 65536));
        if (w && h && w * h > (out.size ? out.size[0] * out.size[1] : 0)) out.size = [w, h];
      }
      const said = /([+-]\d{2}\.\d+)([+-]\d{3}\.\d+)/.exec(buf?.toString('latin1') || '');
      const at = said && real([Number(said[1]), Number(said[2])]);
      if (at) out.at = at;
      return out;
    }
    const buf = await headAndTail(file);
    if (/\.png$/i.test(file)) {
      if (buf.toString('latin1', 12, 16) === 'IHDR') out.size = [buf.readUInt32BE(16), buf.readUInt32BE(20)];
      return out;
    }
    const size = /\.jpe?g$/i.test(file) ? jpegSize(buf) : heicSize(buf);
    if (size) out.size = [size.w, size.h];
    const at = exifPlace(buf);
    if (at) out.at = at;
    if (onlyPlainTime(buf)) out.plain = true;
  } catch {
    // It says what it had said until then.
  }
  return out;
}
