import { createRequire } from 'node:module';
import path from 'node:path';
import { parentPort } from 'node:worker_threads';

interface Image {
  get_width(): number;
  get_height(): number;
  display(to: { data: Uint8ClampedArray; width: number; height: number }, done: (r: unknown) => void): void;
}
// libheif (LGPL) is kept as its own unchanged file beside this one.
const libheif = createRequire(__filename)(path.join(__dirname, 'libheif', 'libheif-bundle.js'))();

parentPort!.on('message', async ({ id, data }: { id: number; data: Uint8Array }) => {
  try {
    const lib = await (libheif.ready || libheif);
    const images: Image[] = new (lib?.HeifDecoder || libheif.HeifDecoder)().decode(data);
    if (!images.length) throw new Error('This photo could not be read.');
    const width = images[0].get_width();
    const height = images[0].get_height();
    const px = new Uint8ClampedArray(width * height * 4);
    await new Promise<void>((ok, no) =>
      images[0].display({ data: px, width, height }, (r) =>
        r ? ok() : no(new Error('This photo could not be read.')),
      ),
    );
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i];
      px[i] = px[i + 2];
      px[i + 2] = r;
      px[i + 3] = 255;
    }
    const bgra = new Uint8Array(px.buffer);
    parentPort!.postMessage({ id, width, height, bgra }, [bgra.buffer]);
  } catch (e) {
    parentPort!.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
});
