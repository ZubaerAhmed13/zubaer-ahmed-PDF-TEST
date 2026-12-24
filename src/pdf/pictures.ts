import { extensionOf } from './officeFormats';

/** Picture types that become PNG or JPEG on this device before anything else happens. */
export const rarePictures = ['heic', 'heif', 'tif', 'tiff', 'gif', 'bmp', 'webp', 'avif', 'jfif'] as const;
export const pictureAccept = '.png,.jpg,.jpeg,image/png,image/jpeg,' + rarePictures.map(extension => '.' + extension).join(',') + ',image/heic,image/heif,image/tiff,image/gif,image/bmp,image/webp,image/avif';
export const pictureNames = 'JPG, PNG, HEIC, TIFF, GIF, BMP or WebP';
const plain = (file: File): boolean => /^image\/(png|jpeg)$/.test(file.type) && extensionOf(file.name) !== 'jfif' || /\.(png|jpe?g)$/i.test(file.name);
export const isRarePicture = (file: File): boolean => !plain(file) && ((rarePictures as readonly string[]).includes(extensionOf(file.name)) || /^image\/(hei[cf](-sequence)?|tiff|gif|bmp|x-ms-bmp|webp|avif)$/.test(file.type));
export const isAnyPicture = (file: File): boolean => plain(file) || isRarePicture(file);

export interface RawPicture { width: number; height: number; rgba: Uint8ClampedArray; turn: number }
export const MAX_PICTURE_PIXELS = 100_000_000;
let next = 0;
/** HEIC and TIFF decoding runs beside the page, because browsers cannot read these types everywhere. */
function decodeInWorker(kind: 'heic' | 'tiff', buffer: ArrayBuffer, each: (picture: RawPicture, index: number, total: number) => Promise<void>): Promise<void> {
  const worker = new Worker(new URL('../workers/picture.worker.ts', import.meta.url), { type: 'module', name: 'docflow-pictures' }), id = ++next;
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('This picture took too long to read.')), 180_000); let queue = Promise.resolve();
    worker.onerror = event => { clearTimeout(timer); reject(Error(event.message || 'This picture could not be read.')); };
    worker.onmessage = ({ data }: MessageEvent<{ id: number; type: 'picture'; picture: RawPicture; index: number; total: number } | { id: number; type: 'done' } | { id: number; type: 'error'; message: string }>) => {
      if (data.id !== id) return;
      if (data.type === 'picture') queue = queue.then(() => each(data.picture, data.index, data.total)).then(() => { worker.postMessage({ id, next: true }); });
      else { clearTimeout(timer); if (data.type === 'done') queue.then(resolve, reject); else reject(Error(data.message)); }
      queue.catch(reject);
    };
    worker.postMessage({ id, kind, buffer }, [buffer]);
  }).finally(() => worker.terminate());
}
/** Drawings and scans in a few colours stay exact; photos are stored like a camera would. */
function fewColours(data: Uint8ClampedArray): boolean {
  const seen = new Set<number>(), step = Math.max(4, Math.floor(data.length / 4 / 60_000) * 4);
  for (let i = 0; i + 3 < data.length; i += step) { if (data[i + 3]! < 255) return true; seen.add(data[i]! << 16 | data[i + 1]! << 8 | data[i + 2]!); if (seen.size > 256) return false; }
  return true;
}
async function encode(canvas: HTMLCanvasElement, data: Uint8ClampedArray, name: string): Promise<File> {
  const type = fewColours(data) ? 'image/png' : 'image/jpeg', blob = await new Promise<Blob | null>(resolve => { canvas.toBlob(resolve, type, .93); }); canvas.width = canvas.height = 1;
  if (!blob) throw Error('This picture could not be converted on this device.');
  return new File([blob], name + (type === 'image/png' ? '.png' : '.jpg'), { type });
}
function board(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  if (!width || !height || width * height > MAX_PICTURE_PIXELS) throw Error('This picture is too large. Pictures can have up to 100 million pixels.');
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height; const context = canvas.getContext('2d', { willReadFrequently: true }); if (!context) throw Error('This picture could not be converted on this device.');
  return [canvas, context];
}
async function fromRaw({ width, height, rgba, turn }: RawPicture, name: string): Promise<File> {
  const [canvas, context] = board(width, height); context.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0); if (!turn) return encode(canvas, rgba, name);
  const [turned, target] = board(turn % 180 ? height : width, turn % 180 ? width : height); target.translate(turned.width / 2, turned.height / 2); target.rotate(turn * Math.PI / 180); target.drawImage(canvas, -width / 2, -height / 2); canvas.width = canvas.height = 1; return encode(turned, rgba, name);
}
async function readable(file: File): Promise<File[]> {
  const extension = extensionOf(file.name), name = file.name.replace(/\.[^.]+$/, ''), tiff = /^tiff?$/.test(extension) || file.type === 'image/tiff', heic = /^hei[cf]$/.test(extension) || /hei[cf]/.test(file.type);
  // A photo in the camera's own format with an unusual name.
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer()); if (head[0] === 0xFF && head[1] === 0xD8) return [new File([file], name + '.jpg', { type: 'image/jpeg' })]; if (head[0] === 0x89 && head[1] === 0x50) return [new File([file], name + '.png', { type: 'image/png' })];
  if (!tiff) {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      try { const [canvas, context] = board(bitmap.width, bitmap.height); context.drawImage(bitmap, 0, 0); return [await encode(canvas, context.getImageData(0, 0, bitmap.width, bitmap.height).data, name)]; } finally { bitmap.close(); }
    } catch (error) { if (!heic) throw error instanceof Error && error.message.startsWith('This picture') ? error : Error(`${file.name} could not be read. The file may be damaged.`); }
  }
  const files: File[] = []; await decodeInWorker(tiff ? 'tiff' : 'heic', await file.arrayBuffer(), async (picture, index, total) => { files.push(await fromRaw(picture, total > 1 ? `${name} - page ${index + 1}` : name)); });
  if (!files.length) throw Error(`${file.name} contains no picture that can be read.`);
  return files;
}
/** Turns rare picture types into PNG or JPEG files and leaves all other files alone. */
export async function readablePictures(files: readonly File[], progress: (message: string) => void = () => {}): Promise<File[]> {
  const result: File[] = [];
  for (const file of files) { if (!isRarePicture(file)) { result.push(file); continue; } if (file.size > 150 * 1048576) throw Error(file.name + ' is larger than 150 MB.'); progress(`Reading ${file.name}…`); result.push(...await readable(file)); }
  return result;
}
