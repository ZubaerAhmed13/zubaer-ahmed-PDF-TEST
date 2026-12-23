import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { fitRaster } from './resourceBudget';
import { openLocalPdf } from './pdfjsPolicy';
import { parsePageSelection } from './pageRanges';
import { layoutPage, union, type Box, type PageLayout, type Piece, type Rules } from './pageLayout';
import { writeDocx } from './docxWriter';
import { writeXlsx } from './xlsxWriter';
import { writePptx } from './pptxWriter';
import type { OperationResult } from './types';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
export type OfficeFormat = 'docx' | 'xlsx' | 'pptx';
export interface RotatedText extends Piece { angle: number }
export interface OfficePicture { data: Uint8Array; type: 'png' | 'jpeg'; box: Box }
export interface OfficePage { number: number; width: number; height: number; layout: PageLayout; pictures: OfficePicture[]; background?: OfficePicture; rotated: RotatedText[]; body: number }

type Matrix = [number, number, number, number, number, number];
const times = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const through = (m: Matrix, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const boxOf = (m: Matrix, x: number, y: number, w: number, h: number): Box => { const points = [through(m, x, y), through(m, x + w, y), through(m, x, y + h), through(m, x + w, y + h)], xs = points.map(p => p[0]), ys = points.map(p => p[1]); return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }; };

/** While muted, canvases draw everything except letters, which gives a clean picture of the page behind the text. */
let muted = false;
function quiet(context: CanvasRenderingContext2D): CanvasRenderingContext2D {
  const fill = context.fillText.bind(context), stroke = context.strokeText.bind(context);
  context.fillText = (...values: Parameters<typeof fill>): void => { if (!muted) fill(...values); };
  context.strokeText = (...values: Parameters<typeof stroke>): void => { if (!muted) stroke(...values); };
  return context;
}
class OfficeCanvasFactory {
  create(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d'); if (!context) throw Error('CANVAS_CONTEXT_UNAVAILABLE');
    return { canvas, context: quiet(context) };
  }
  reset(pair: { canvas: HTMLCanvasElement }, width: number, height: number): void { pair.canvas.width = width; pair.canvas.height = height; }
  destroy(pair: { canvas: HTMLCanvasElement | null; context: unknown }): void { if (pair.canvas) pair.canvas.width = pair.canvas.height = 0; pair.canvas = null; pair.context = null; }
}
const families: [RegExp, string][] = [[/^(arial|helvetica|liberation ?sans|arimo|nimbus ?sans)/i, 'Arial'], [/^(times|liberation ?serif|tinos|nimbus ?roman)/i, 'Times New Roman'], [/^(courier|liberation ?mono|cousine|nimbus ?mono)/i, 'Courier New'], [/^carlito/i, 'Calibri'], [/^caladea/i, 'Cambria']];
/** The family name an office program expects, from the name stored in the PDF. */
export function fontFamily(name: string): string {
  const plain = name.replace(/^[A-Z]{6}\+/, '').replace(/[,-].*$/, '').replace(/(PS)?MT$/, '').replace(/(Bold|Italic|Oblique|Regular|Medium|Semibold|SemiBold|Light|Black)+$/, '');
  return families.find(([test]) => test.test(plain))?.[1] ?? (plain.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\p{L}\p{N} ]/gu, ' ').trim() || 'Arial');
}

async function graphics(page: PDFPageProxy, toView: Matrix, size: Box): Promise<{ rules: Rules; pictures: Box[]; drawings: { box: Box; shapes: Box[] }[] }> {
  const list = await page.getOperatorList(), rules: Rules = { horizontal: [], vertical: [] }, pictures: Box[] = [], shapes: Box[] = [], stack: Matrix[] = [], { OPS } = pdfjs;
  let current = toView;
  const visible = (box: Box): boolean => box.x < size.width && box.y < size.height && box.x + box.width > 0 && box.y + box.height > 0;
  const rule = (box: Box): void => { if (!visible(box)) return; if (box.height <= 2.6 && box.width >= 8) rules.horizontal.push(box); else if (box.width <= 2.6 && box.height >= 5) rules.vertical.push(box); };
  for (let i = 0; i < list.fnArray.length; i++) {
    const op = list.fnArray[i]!, args = list.argsArray[i] as unknown[];
    if (op === OPS.save) stack.push(current);
    else if (op === OPS.restore) current = stack.pop() ?? toView;
    else if (op === OPS.transform) current = times(current, args as unknown as Matrix);
    else if (op === OPS.paintFormXObjectBegin) { stack.push(current); if (Array.isArray(args[0])) current = times(current, args[0] as Matrix); }
    else if (op === OPS.paintFormXObjectEnd) current = stack.pop() ?? toView;
    else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject || op === OPS.paintImageXObjectRepeat) { const box = boxOf(current, 0, 0, 1, 1); if (visible(box)) pictures.push(box); }
    else if (op === OPS.constructPath) {
      const [steps, points] = args as [number[], number[]]; let next = i + 1;
      while (next < list.fnArray.length && [OPS.setFillRGBColor, OPS.setStrokeRGBColor].includes(list.fnArray[next]!)) next++;
      const paint = list.fnArray[next]!, stroked = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint), filled = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint);
      if (!stroked && !filled) continue;
      let at = 0, x = 0, y = 0, curved = false; const corners: [number, number][] = [];
      for (const step of steps) {
        if (step === OPS.rectangle) {
          const [rx, ry, rw, rh] = points.slice(at, at + 4) as [number, number, number, number]; at += 4;
          const box = boxOf(current, rx, ry, rw, rh); if (!visible(box)) continue;
          if (box.width <= 2.6 || box.height <= 2.6) { rule(box); continue; }
          if (stroked) { rule({ ...box, height: 0 }); rule({ ...box, y: box.y + box.height, height: 0 }); rule({ ...box, width: 0 }); rule({ ...box, x: box.x + box.width, width: 0 }); }
          corners.push([box.x, box.y], [box.x + box.width, box.y + box.height]);
        } else if (step === OPS.moveTo) { x = points[at++]!; y = points[at++]!; }
        else if (step === OPS.lineTo) {
          const nx = points[at++]!, ny = points[at++]!, a = through(current, x, y), b = through(current, nx, ny), line = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
          if (stroked && (line.width < .6 || line.height < .6)) rule(line); else if (line.width > .6 && line.height > .6) curved = true;
          corners.push(a, b); x = nx; y = ny;
        } else if (step === OPS.curveTo || step === OPS.curveTo2 || step === OPS.curveTo3) {
          const count = step === OPS.curveTo ? 6 : 4; for (let k = 0; k < count; k += 2) corners.push(through(current, points[at + k]!, points[at + k + 1]!));
          at += count; x = points[at - 2]!; y = points[at - 1]!; curved = true;
        }
      }
      if (corners.length) {
        const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]), box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
        if (filled && (box.width <= 2.6 || box.height <= 2.6)) rule(box);
        // Backgrounds and cell shading are not drawings.
        else if (visible(box) && box.width * box.height < size.width * size.height * .5 && (curved || filled)) shapes.push(box);
      }
    }
  }
  const near = (a: Box, b: Box, gap: number): boolean => a.x - gap <= b.x + b.width && b.x - gap <= a.x + a.width && a.y - gap <= b.y + b.height && b.y - gap <= a.y + a.height;
  const join = (boxes: Box[], gap: number): { box: Box; shapes: Box[] }[] => {
    let groups = boxes.map(box => ({ box, shapes: [box] }));
    for (let changed = true; changed && groups.length < 4000;) {
      changed = false; const next: typeof groups = [];
      for (const group of groups) { const known = next.find(item => near(item.box, group.box, gap > 2 ? Math.max(gap, Math.min(34, Math.min(item.box.height, group.box.height, item.box.width, group.box.width) * .4)) : gap)); if (known) { known.box = union([known.box, group.box]); known.shapes.push(...group.shapes); changed = true; } else next.push(group); }
      groups = next;
    }
    return groups;
  };
  const clip = (box: Box): Box => { const x = Math.max(0, box.x), y = Math.max(0, box.y); return { x, y, width: Math.min(size.width, box.x + box.width) - x, height: Math.min(size.height, box.y + box.height) - y }; };
  return {
    rules, pictures: join(pictures.map(clip).filter(box => box.width > 10 && box.height > 10), 1.5).map(group => group.box),
    drawings: shapes.length > 4000 ? [] : join(shapes.map(clip), 16).filter(({ box, shapes: parts }) => (parts.length >= 6 || parts.length >= 2 && box.height > 45) && box.width > 60 && box.height > 40 && box.width * box.height < size.width * size.height * .85)
      // Axes and grid lines belong to the chart that they touch.
      .map(group => ({ ...group, box: clip(union([group.box, ...[...rules.horizontal, ...rules.vertical].filter(line => near(line, group.box, 6) && line.width < group.box.width * 1.5 && line.height < group.box.height * 1.5)])) }))
  };
}
interface FontInfo { name?: string; bold?: boolean; black?: boolean; italic?: boolean }
async function readPieces(page: PDFPageProxy, toView: Matrix): Promise<{ pieces: Piece[]; rotated: RotatedText[] }> {
  const content = await page.getTextContent(), pieces: Piece[] = [], rotated: RotatedText[] = [], fonts = new Map<string, { family: string; bold: boolean; italic: boolean }>();
  const font = (id: string) => {
    let known = fonts.get(id);
    if (!known) {
      let info: FontInfo = {}; try { if (page.commonObjs.has(id)) info = page.commonObjs.get(id) as FontInfo; } catch { /* The standard font is used instead. */ }
      const name = info.name ?? content.styles[id]?.fontFamily ?? '';
      known = { family: fontFamily(name === 'sans-serif' ? 'Arial' : name === 'serif' ? 'Times' : name === 'monospace' ? 'Courier' : name), bold: info.bold === true || info.black === true || /bold|black|heavy|demi/i.test(name), italic: info.italic === true || /italic|oblique/i.test(name) };
      fonts.set(id, known);
    }
    return known;
  };
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const m = times(toView, item.transform as Matrix), size = Math.hypot(m[2], m[3]); if (size < .5) continue;
    const { family, bold, italic } = font(item.fontName), style = content.styles[item.fontName], up = style?.ascent && style.ascent > .4 && style.ascent < 1.3 ? style.ascent : .88, angle = Math.round(Math.atan2(m[1], m[0]) * 180 / Math.PI);
    const text = [...item.str].filter(char => { const code = char.codePointAt(0)!; return code === 9 || code >= 32 && !(code >= 0xe000 && code <= 0xf8ff) && code !== 0xad && code !== 0xfffe && code !== 0xffff; }).join('').normalize('NFC') || (/[\ue000-\uf8ff]/.test(item.str) ? '•' : ''); if (!text) continue;
    const piece: Piece = { text, x: m[4], y: m[5] - up * size, width: item.width, height: size * 1.1, size, font: family, bold, italic, color: '000000', ...(item.dir === 'rtl' ? { rtl: true } : {}) };
    if (Math.abs(angle) > 1) rotated.push({ ...piece, x: m[4], y: m[5], angle }); else pieces.push(piece);
  }
  return { pieces, rotated };
}
/** Letter colour: the pixel in the text's box that differs most between the page with and without its text. */
function colours(pieces: readonly (Piece & { angle?: number })[], full: CanvasRenderingContext2D, empty: CanvasRenderingContext2D, scale: number): void {
  const { width, height } = full.canvas, a = full.getImageData(0, 0, width, height).data, b = empty.getImageData(0, 0, width, height).data;
  for (const piece of pieces) {
    if (piece.angle) continue;
    const x1 = Math.max(0, Math.floor(piece.x * scale)), x2 = Math.min(width, Math.ceil((piece.x + piece.width) * scale)), y1 = Math.max(0, Math.floor(piece.y * scale)), y2 = Math.min(height, Math.ceil((piece.y + piece.height) * scale));
    let most = 60, best = -1; const step = Math.max(1, Math.floor((x2 - x1) / 260));
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x += step) { const at = (y * width + x) * 4, change = Math.abs(a[at]! - b[at]!) + Math.abs(a[at + 1]! - b[at + 1]!) + Math.abs(a[at + 2]! - b[at + 2]!); if (change > most) { most = change; best = at; } }
    if (best >= 0) { const rgb = [a[best]!, a[best + 1]!, a[best + 2]!]; const light = (r: number, g: number, blue: number): number => (r * .3 + g * .59 + blue * .11) / 255; if (light(rgb[0]!, rgb[1]!, rgb[2]!) > .72 && light(b[best]!, b[best + 1]!, b[best + 2]!) < .6) piece.back = [b[best]!, b[best + 1]!, b[best + 2]!].map(value => value.toString(16).padStart(2, '0')).join(''); piece.color = Math.max(...rgb) < 30 ? '000000' : rgb.map(value => value.toString(16).padStart(2, '0')).join(''); }
  }
}
const encode = async (canvas: HTMLCanvasElement, type: 'png' | 'jpeg'): Promise<Uint8Array> => new Uint8Array(await (await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('IMAGE_ENCODING_FAILED')), 'image/' + type, .92))).arrayBuffer());
async function picture(source: HTMLCanvasElement, box: Box, scale: number): Promise<OfficePicture> {
  const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(box.width * scale)); canvas.height = Math.max(1, Math.round(box.height * scale));
  try {
    canvas.getContext('2d')!.drawImage(source, box.x * scale, box.y * scale, box.width * scale, box.height * scale, 0, 0, canvas.width, canvas.height);
    const png = await encode(canvas, 'png');
    // Flat graphics stay sharp as PNG; photos are much smaller as JPEG.
    if (png.byteLength < 160_000) return { data: png, type: 'png', box };
    const jpeg = await encode(canvas, 'jpeg');
    return jpeg.byteLength < png.byteLength * .7 ? { data: jpeg, type: 'jpeg', box } : { data: png, type: 'png', box };
  } finally { canvas.width = canvas.height = 1; }
}
async function render(page: PDFPageProxy, scale: number, letters: boolean, cancelled: () => boolean): Promise<CanvasRenderingContext2D> {
  const viewport = page.getViewport({ scale }), canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.floor(viewport.width)); canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true }); if (!context) throw Error('CANVAS_CONTEXT_UNAVAILABLE');
  muted = !letters; quiet(context);
  try {
    const task = page.render({ canvasContext: context, viewport }), watch = setInterval(() => { if (cancelled()) task.cancel(); }, 100);
    try { await task.promise; } finally { clearInterval(watch); }
  } finally { muted = false; }
  return context;
}
async function readPage(page: PDFPageProxy, number: number, format: OfficeFormat, body: number, cancelled: () => boolean): Promise<OfficePage> {
  const view = page.getViewport({ scale: 1 }), size = { x: 0, y: 0, width: view.width, height: view.height }, toView = view.transform as Matrix;
  const { rules, pictures: images, drawings } = await graphics(page, toView, size), { pieces: all, rotated } = await readPieces(page, toView), scale = fitRaster(view.width, view.height, 2.2, 7_000_000, 5000).scale;
  for (const item of await page.getAnnotations() as { subtype?: string; url?: string; rect: number[] }[]) if (item.subtype === 'Link' && item.url && /^(https?:|mailto:)/i.test(item.url)) {
    const [x1, y1, x2, y2] = view.convertToViewportRectangle(item.rect) as [number, number, number, number];
    for (const piece of all) { const x = piece.x + piece.width / 2, y = piece.y + piece.height / 2; if (x > Math.min(x1, x2) && x < Math.max(x1, x2) && y > Math.min(y1, y2) && y < Math.max(y1, y2)) piece.link = item.url; }
  }
  if (format === 'xlsx') return { number, width: view.width, height: view.height, layout: layoutPage([...all, ...rotated.map(flat)], [], rules, size, body), pictures: [], rotated: [], body };
  const full = await render(page, scale, true, cancelled), empty = await render(page, scale, false, cancelled);
  try {
    colours([...all, ...rotated], full, empty, scale);
    if (format === 'pptx') {
      const background = await picture(empty.canvas, size, scale);
      return { number, width: view.width, height: view.height, layout: layoutPage(all, [], rules, size, body), pictures: [], background, rotated, body };
    }
    const inside = (piece: Piece, box: Box): boolean => { const x = piece.x + piece.width / 2, y = piece.y + piece.height / 2; return x > box.x - 4 && x < box.x + box.width + 4 && y > box.y - 4 && y < box.y + box.height + 4; };
    // A picture that fills the page behind text is a scan or a background, not an illustration.
    const shown = images.filter(box => !(all.length > 3 && box.width * box.height > size.width * size.height * .8));
    const plots = drawings.filter(({ box, shapes }) => { const labels = all.filter(piece => inside(piece, box)); // Shaded table cells hold text inside them, while bars and other figures have it beside them.
      if (shapes.filter(shape => all.some(piece => { const x = piece.x + piece.width / 2, y = piece.y + piece.height / 2; return x > shape.x && x < shape.x + shape.width && y > shape.y && y < shape.y + shape.height; })).length > shapes.length * .4) return false;
      return labels.every(piece => piece.text.length < 60) && labels.reduce((sum, piece) => sum + piece.text.length, 0) < 500 && !shown.some(other => other.width * other.height > box.width * box.height * .5 && box.x < other.x + other.width && other.x < box.x + box.width && box.y < other.y + other.height && other.y < box.y + box.height); }).map(({ box }) => {
      // Numbers and short names just outside belong to the axes.
      const labels = all.filter(piece => piece.text.trim().length <= 9 && inside(piece, { x: box.x - 22, y: box.y - 12, width: box.width + 34, height: box.height + 26 })); return labels.length ? union([box, ...labels]) : box;
    });
    const flow = all.filter(piece => !plots.some(box => inside(piece, box)));
    const grown = plots.map(box => { const labels = all.filter(piece => inside(piece, box)); return labels.length ? union([box, ...labels]) : box; });
    const pictures = [...await Promise.all(shown.map(box => picture(all.length ? empty.canvas : full.canvas, box, scale))), ...await Promise.all(grown.map(box => picture(full.canvas, box, scale)))];
    const keep = (rule: Box): boolean => !grown.some(box => rule.x > box.x - 3 && rule.x + rule.width < box.x + box.width + 3 && rule.y > box.y - 3 && rule.y + rule.height < box.y + box.height + 3);
    return { number, width: view.width, height: view.height, layout: layoutPage([...flow, ...rotated.map(flat)], pictures.map(item => item.box), { horizontal: rules.horizontal.filter(keep), vertical: rules.vertical.filter(keep) }, size, body), pictures, rotated: [], body };
  } finally { full.canvas.width = full.canvas.height = empty.canvas.width = empty.canvas.height = 1; }
}
/** Turned text has no place in the flow of a document, so it follows as an ordinary line. */
const flat = ({ angle, ...piece }: RotatedText): Piece => Math.abs(Math.abs(angle) - 90) < 30 ? { ...piece, y: piece.y - piece.size, x: Math.max(0, piece.x - piece.size) } : piece;
async function bodySize(doc: PDFDocumentProxy, pages: readonly number[]): Promise<number> {
  const weights = new Map<number, number>();
  for (const number of pages.slice(0, 12)) for (const item of (await (await doc.getPage(number)).getTextContent()).items) if ('str' in item && item.str.trim()) { const size = Math.round(Math.hypot(item.transform[2] as number, item.transform[3] as number) * 2) / 2; weights.set(size, (weights.get(size) ?? 0) + item.str.length); }
  return [...weights].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}
export async function exportOffice(buffer: ArrayBuffer, format: OfficeFormat, selection: string, title: string, progress: (page: number, pages: number) => void, cancelled: () => boolean): Promise<OperationResult> {
  const doc = await openLocalPdf(buffer, undefined, { CanvasFactory: OfficeCanvasFactory }).promise;
  try {
    const numbers = parsePageSelection(selection, doc.numPages).map(index => index + 1), limit = format === 'xlsx' ? 300 : 200;
    if (!numbers.length) throw Error('Choose at least one page or leave the page field blank.');
    if (numbers.length > limit) throw Error(`Export up to ${limit} pages at a time. Enter a page range.`);
    const body = await bodySize(doc, numbers);
    if (!body && format !== 'pptx') throw Error('This PDF has no readable text. Use OCR scanned PDF first, then export the result.');
    const pages: OfficePage[] = []; let bytes = 0, scanned = 0;
    for (const [index, number] of numbers.entries()) {
      if (cancelled()) throw new DOMException('Operation cancelled', 'AbortError');
      progress(index + 1, numbers.length);
      const page = await doc.getPage(number), read = await readPage(page, number, format, body || 11, cancelled); page.cleanup();
      if (!read.layout.blocks.some(block => block.kind !== 'picture')) scanned++;
      bytes += [...read.pictures, ...(read.background ? [read.background] : [])].reduce((sum, item) => sum + item.data.byteLength, 0);
      if (bytes > 200 * 1048576) throw Error('The pictures in this document are too large to export at once. Choose fewer pages.');
      pages.push(read);
    }
    const blob = await (format === 'docx' ? writeDocx(pages, title) : format === 'xlsx' ? writeXlsx(pages) : writePptx(pages, title));
    if (cancelled()) throw new DOMException('Operation cancelled', 'AbortError');
    const type = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' }[format];
    return { outputs: [{ name: `${title}.${format}`, type, buffer: await blob.arrayBuffer() }], info: { format, pageCount: pages.length, ...(scanned ? { warning: `${scanned} ${scanned === 1 ? 'page has' : 'pages have'} no readable text. Use OCR scanned PDF first to make ${scanned === 1 ? 'it' : 'them'} editable.` } : {}) } };
  } finally { await doc.destroy(); }
}
