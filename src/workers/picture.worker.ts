/// <reference lib="webworker" />
import type { RawPicture } from '../pdf/pictures';

const MAX_PIXELS = 100_000_000, MAX_PAGES = 300;
type Request = { id: number; kind: 'heic' | 'tiff'; buffer: ArrayBuffer } | { id: number; next: true };
let goOn: () => void = () => {};
async function send(id: number, picture: RawPicture, index: number, total: number): Promise<void> {
  const taken = new Promise<void>(resolve => { goOn = resolve; }); self.postMessage({ id, type: 'picture', picture, index, total }, { transfer: [picture.rgba.buffer] }); await taken;
}
async function heic(id: number, buffer: ArrayBuffer): Promise<void> {
  const { default: load } = await import('libheif-js/libheif-wasm/libheif-bundle.mjs'), library = await load(), images = new library.HeifDecoder().decode(new Uint8Array(buffer));
  if (!images.length) throw Error('This HEIC picture could not be read. The file may be damaged.');
  for (const [index, image] of images.entries()) {
    const width = image.get_width(), height = image.get_height(); if (width * height > MAX_PIXELS) throw Error('This picture is too large. Pictures can have up to 100 million pixels.');
    const picture = { width, height, rgba: new Uint8ClampedArray(width * height * 4).fill(255), turn: 0 };
    await new Promise<void>((resolve, reject) => { image.display({ data: picture.rgba, width, height }, shown => { if (shown) resolve(); else reject(Error('This HEIC picture could not be read. The file may be damaged.')); }); });
    image.free(); await send(id, picture, index, images.length);
  }
}
async function tiff(id: number, buffer: ArrayBuffer): Promise<void> {
  const module = await import('utif2'), library = 'default' in module ? module.default as typeof import('utif2') : module, pages = library.decode(buffer).filter(page => Array.isArray(page.t256) && Array.isArray(page.t257));
  // Small previews inside the file are not pages.
  const real = pages.filter(page => ((page.t254 as number[] | undefined)?.[0] ?? 0) % 2 === 0), list = (real.length ? real : pages).slice(0, MAX_PAGES);
  if (!list.length) throw Error('This TIFF file could not be read. The file may be damaged.');
  for (const [index, page] of list.entries()) {
    const [width] = page.t256 as number[], [height] = page.t257 as number[]; if (!width || !height || width * height > MAX_PIXELS) throw Error('This picture is too large. Pictures can have up to 100 million pixels.');
    library.decodeImage(buffer, page); if (!page.data?.length) throw Error('This kind of TIFF compression cannot be read.');
    const rgba = library.toRGBA8(page), orientation = (page.t274 as number[] | undefined)?.[0];
    await send(id, { width, height, rgba: new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength).slice(), turn: orientation === 3 ? 180 : orientation === 6 ? 90 : orientation === 8 ? 270 : 0 }, index, list.length); page.data = new Uint8Array(0);
  }
}
self.addEventListener('message', ({ data }: MessageEvent<Request>) => {
  if ('next' in data) { goOn(); return; }
  (data.kind === 'heic' ? heic : tiff)(data.id, data.buffer).then(() => { self.postMessage({ id: data.id, type: 'done' }); }, (error: unknown) => { self.postMessage({ id: data.id, type: 'error', message: error instanceof Error && /^This /.test(error.message) ? error.message : 'This picture could not be read. The file may be damaged or use an unusual type.' }); });
});
export {};
