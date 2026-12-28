import fs from 'node:fs';

/**
 * Gives a file EXIF times, as "2030:02:02 11:00:00": `plain` in the plain date tag, `taken` in the date taken. A JPEG
 * gets them ahead of anything it had, anything else at its end, which is as far as the app's reading goes.
 */
export function stampExif(file: string, times: { plain?: string; taken?: string }) {
  const text = (s: string) => Buffer.from(`${s}\0`, 'latin1');
  const first: [number, number, Buffer | number][] = [];
  if (times.plain) first.push([0x0132, 2, text(times.plain)]);
  if (times.taken) first.push([0x8769, 4, 0]);
  const ifd = (n: number) => 2 + n * 12 + 4;
  const more = 8 + ifd(first.length);
  let free = more + (times.taken ? ifd(1) : 0);
  const tiff = Buffer.alloc(free + 40);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  const write = (at: number, entries: [number, number, Buffer | number][]) => {
    tiff.writeUInt16BE(entries.length, at);
    entries.forEach(([tag, type, value], i) => {
      const e = at + 2 + i * 12;
      tiff.writeUInt16BE(tag, e);
      tiff.writeUInt16BE(type, e + 2);
      if (typeof value === 'number') {
        tiff.writeUInt32BE(1, e + 4);
        tiff.writeUInt32BE(more, e + 8);
      } else {
        tiff.writeUInt32BE(value.length, e + 4);
        tiff.writeUInt32BE(free, e + 8);
        value.copy(tiff, free);
        free += value.length;
      }
    });
  };
  write(8, first);
  if (times.taken) write(more, [[0x9003, 2, text(times.taken)]]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff.subarray(0, free)]);
  const old = fs.readFileSync(file);
  if (old[0] !== 0xff || old[1] !== 0xd8) return fs.writeFileSync(file, Buffer.concat([old, body]));
  const head = Buffer.alloc(4);
  head.writeUInt16BE(0xffe1, 0);
  head.writeUInt16BE(body.length + 2, 2);
  fs.writeFileSync(file, Buffer.concat([old.subarray(0, 2), head, body, old.subarray(2)]));
}
