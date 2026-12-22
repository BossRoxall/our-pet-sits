// Makes a picture smaller, away from the page. On the page Chromium leaves this for idle moments,
// and while something is moving there are none: every photo then waits a whole second.
interface Work {
  id: number;
  src: ImageBitmap;
  edge: number;
  quality: number;
}
const self_ = self as unknown as {
  onmessage: (e: MessageEvent<Work>) => void;
  postMessage(m: unknown, move?: Transferable[]): void;
};
self_.onmessage = async ({ data: { id, src, edge, quality } }) => {
  try {
    const k = Math.min(1, edge / Math.max(src.width, src.height));
    const cv = new OffscreenCanvas(Math.round(src.width * k), Math.round(src.height * k));
    const ctx = cv.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, cv.width, cv.height);
    const jpeg = await (await cv.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer();
    // Otherwise its memory stays until some later tidy-up, which hundreds of photos don't wait for.
    cv.width = 0;
    cv.height = 0;
    self_.postMessage({ id, jpeg }, [jpeg]);
  } catch (e) {
    self_.postMessage({ id, problem: String(e) });
  } finally {
    src.close();
  }
};
