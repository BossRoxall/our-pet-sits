import fs from 'node:fs';

/** Gives a JPEG file one time, as "2030:02:02 11:00:00", in the plain date tag only, ahead of anything it had. */
export function plainTime(file: string, when: string) {
  const text = Buffer.from(`${when}\0`, 'latin1');
  const tiff = Buffer.alloc(26 + text.length);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0132, 10);
  tiff.writeUInt16BE(2, 12);
  tiff.writeUInt32BE(text.length, 14);
  tiff.writeUInt32BE(26, 18);
  text.copy(tiff, 26);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.alloc(4);
  head.writeUInt16BE(0xffe1, 0);
  head.writeUInt16BE(body.length + 2, 2);
  const jpg = fs.readFileSync(file);
  fs.writeFileSync(file, Buffer.concat([jpg.subarray(0, 2), head, body, jpg.subarray(2)]));
}
