import * as pdfjs from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { fitRaster } from './resourceBudget';
import { openLocalPdf } from './pdfjsPolicy';
import { parsePageSelection } from './pageRanges';
import { freeLayout, layoutPage, union, type Box, type FreeLayout, type PageLayout, type Piece, type Rules, type Table } from './pageLayout';
import { writeDocx } from './docxWriter';
import { writeXlsx } from './xlsxWriter';
import { writePptx } from './pptxWriter';
import type { OperationResult } from './types';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
export type OfficeFormat = 'docx' | 'xlsx' | 'pptx';
/** How a Word document is built: running text, everything at its exact place, or the better of both for every page. */
export type WordLayout = 'auto' | 'flow' | 'exact';
export interface RotatedText extends Piece { angle: number }
export interface OfficePicture { data: Uint8Array; type: 'png' | 'jpeg'; box: Box }
export interface OfficePage { number: number; width: number; height: number; layout: PageLayout; pictures: OfficePicture[]; background?: OfficePicture; rotated: RotatedText[]; body: number; /** Blocks at fixed places, instead of running text. */ exact?: FreeLayout; /** Straight lines of an exact page, with their colour. */ lines?: { box: Box; color: string }[] }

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

async function graphics(page: PDFPageProxy, toView: Matrix, size: Box): Promise<{ rules: Rules; pictures: Box[]; drawings: { box: Box; shapes: Box[] }[]; fills: Box[] }> {
  const list = await page.getOperatorList(), rules: Rules = { horizontal: [], vertical: [] }, pictures: Box[] = [], shapes: Box[] = [], fills: Box[] = [], stack: [Matrix, number][] = [], { OPS } = pdfjs;
  let current = toView, pen = 1;
  const visible = (box: Box): boolean => box.x < size.width && box.y < size.height && box.x + box.width > 0 && box.y + box.height > 0;
  const rule = (box: Box): void => { if (!visible(box)) return; if (box.height <= 2.6 && box.width >= 8) rules.horizontal.push(box); else if (box.width <= 2.6 && box.height >= 5) rules.vertical.push(box); };
  for (let i = 0; i < list.fnArray.length; i++) {
    const op = list.fnArray[i]!, args = list.argsArray[i] as unknown[];
    if (op === OPS.save) stack.push([current, pen]);
    else if (op === OPS.restore) [current, pen] = stack.pop() ?? [toView, 1];
    else if (op === OPS.setLineWidth) pen = Number(args[0]) || 0;
    else if (op === OPS.transform) current = times(current, args as unknown as Matrix);
    else if (op === OPS.paintFormXObjectBegin) { stack.push([current, pen]); if (Array.isArray(args[0])) current = times(current, args[0] as Matrix); }
    else if (op === OPS.paintFormXObjectEnd) [current, pen] = stack.pop() ?? [toView, 1];
    else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject || op === OPS.paintImageXObjectRepeat) { const box = boxOf(current, 0, 0, 1, 1); if (visible(box)) pictures.push(box); }
    else if (op === OPS.constructPath) {
      const [steps, points] = args as [number[], number[]]; let next = i + 1;
      while (next < list.fnArray.length && [OPS.setFillRGBColor, OPS.setStrokeRGBColor].includes(list.fnArray[next]!)) next++;
      const paint = list.fnArray[next]!, stroked = [OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint), filled = [OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint);
      if (!stroked && !filled) continue;
      const thick = Math.min(2.5, Math.max(.3, pen * Math.sqrt(Math.abs(current[0] * current[3] - current[1] * current[2]))));
      let at = 0, x = 0, y = 0, curved = false; const corners: [number, number][] = [];
      for (const step of steps) {
        if (step === OPS.rectangle) {
          const [rx, ry, rw, rh] = points.slice(at, at + 4) as [number, number, number, number]; at += 4;
          const box = boxOf(current, rx, ry, rw, rh); if (!visible(box)) continue;
          if (box.width <= 2.6 || box.height <= 2.6) { rule(box); continue; }
          if (stroked) { const half = thick / 2; rule({ ...box, y: box.y - half, height: thick }); rule({ ...box, y: box.y + box.height - half, height: thick }); rule({ ...box, x: box.x - half, width: thick }); rule({ ...box, x: box.x + box.width - half, width: thick }); }
          corners.push([box.x, box.y], [box.x + box.width, box.y + box.height]);
        } else if (step === OPS.moveTo) { x = points[at++]!; y = points[at++]!; }
        else if (step === OPS.lineTo) {
          const nx = points[at++]!, ny = points[at++]!, a = through(current, x, y), b = through(current, nx, ny), line = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
          if (stroked && (line.width < .6 || line.height < .6)) rule(line.width < line.height ? { ...line, x: line.x + line.width / 2 - thick / 2, width: thick } : { ...line, y: line.y + line.height / 2 - thick / 2, height: thick }); else if (line.width > .6 && line.height > .6) curved = true;
          corners.push(a, b); x = nx; y = ny;
        } else if (step === OPS.curveTo || step === OPS.curveTo2 || step === OPS.curveTo3) {
          const count = step === OPS.curveTo ? 6 : 4; for (let k = 0; k < count; k += 2) corners.push(through(current, points[at + k]!, points[at + k + 1]!));
          at += count; x = points[at - 2]!; y = points[at - 1]!; curved = true;
        }
      }
      if (corners.length) {
        const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]), box = { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
        if (filled && box.width > 12 && box.height > 8 && fills.length < 2000) fills.push(box);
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
    rules, fills, pictures: join(pictures.map(clip).filter(box => box.width > 10 && box.height > 10), 1.5).map(group => group.box),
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
    const piece: Piece = { text, x: m[4], y: m[5] - up * size, base: m[5], width: item.width, height: size * 1.1, size, font: family, bold, italic, color: '000000', ...(item.dir === 'rtl' ? { rtl: true } : {}) };
    if (Math.abs(angle) > 1) {
      // Turned text often comes in several parts along one line.
      const last = rotated[rotated.length - 1], turn = angle * Math.PI / 180, dx = last ? m[4] - last.x : 0, dy = last ? m[5] - last.y : 0, along = dx * Math.cos(turn) + dy * Math.sin(turn), gap = last ? along - last.width : Infinity;
      if (last && last.angle === angle && Math.abs(last.size - size) < .6 && Math.abs(dy * Math.cos(turn) - dx * Math.sin(turn)) < size * .3 && gap > -size * .3 && gap < size * 1.5) { last.text += (gap > size * .13 && !/\s$/.test(last.text) && !/^\s/.test(text) ? ' ' : '') + text; last.width = along + item.width; } else rotated.push({ ...piece, x: m[4], y: m[5], angle });
    } else pieces.push(piece);
  }
  return { pieces, rotated };
}
/** Letter colour: the pixel in the text's box that differs most between the page with and without its text. */
function colours(pieces: readonly (Piece & { angle?: number })[], full: CanvasRenderingContext2D, empty: CanvasRenderingContext2D, scale: number): void {
  const { width, height } = full.canvas, a = full.getImageData(0, 0, width, height).data, b = empty.getImageData(0, 0, width, height).data;
  for (const piece of pieces) {
    // Turned text starts at its baseline and runs along its angle.
    const turn = (piece.angle ?? 0) * Math.PI / 180, box = piece.angle ? boxOf([Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), piece.x, piece.y], 0, -piece.size * .8, piece.width, piece.size) : piece;
    const x1 = Math.max(0, Math.floor(box.x * scale)), x2 = Math.min(width, Math.ceil((box.x + box.width) * scale)), y1 = Math.max(0, Math.floor(box.y * scale)), y2 = Math.min(height, Math.ceil((box.y + box.height) * scale));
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
type Tone = (x: number, y: number) => [number, number, number];
const hex = (rgb: readonly number[]): string => rgb.map(value => value.toString(16).padStart(2, '0')).join(''), pale = (rgb: readonly number[]): boolean => Math.min(...rgb) > 246;
function mostly(values: readonly string[]): string | undefined { const counts = new Map<string, number>(); for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1); return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]; }
/** Takes the shading and the line colour of tables from the page without its letters. */
function paintTables(tables: readonly Table[], rules: Rules, tone: Tone): void {
  for (const table of tables) {
    if (!table.ruled) continue;
    const lines = [...rules.horizontal, ...rules.vertical].filter(rule => rule.x > table.x - 4 && rule.y > table.y - 4 && rule.x + rule.width < table.x + table.width + 4 && rule.y + rule.height < table.y + table.height + 4);
    const color = mostly(lines.map(rule => tone(rule.x + rule.width / 2, rule.y + rule.height / 2)).filter(rgb => !pale(rgb)).map(hex)), widths = lines.map(rule => Math.min(rule.width, rule.height)).filter(width => width > .2).sort((a, b) => a - b);
    table.border = { color: color ?? '808080', width: Math.min(3, widths[widths.length >> 1] ?? .5) };
    const ys = table.heights.reduce<number[]>((list, height) => [...list, list[list.length - 1]! + height], [table.y]);
    table.rows.forEach((row, r) => row.forEach((cell, c) => {
      if (cell.covered) return;
      const x = table.columns[c]!.x, last = table.columns[c + (cell.span ?? 1) - 1]!, x2 = last.x + last.width, y = ys[r]!, y2 = ys[r + (cell.down ?? 1)]!, dx = Math.min(3, (x2 - x) / 4), dy = Math.min(3, (y2 - y) / 4);
      const seen = [[x + dx, y + dy], [x2 - dx, y + dy], [x + dx, y2 - dy], [x2 - dx, y2 - dy], [(x + x2) / 2, y + dy]].map(([px, py]) => hex(tone(px!, py!))), fill = mostly(seen);
      if (fill && seen.filter(item => item === fill).length > 2 && !pale([0, 2, 4].map(i => parseInt(fill.slice(i, i + 2), 16)))) { cell.fill = fill; for (const line of cell.lines) for (const piece of line.pieces) delete piece.back; }
    }));
  }
}
async function readPage(page: PDFPageProxy, number: number, format: OfficeFormat, body: number, mode: WordLayout, cancelled: () => boolean): Promise<OfficePage> {
  const view = page.getViewport({ scale: 1 }), size = { x: 0, y: 0, width: view.width, height: view.height }, toView = view.transform as Matrix;
  const { rules, pictures: images, drawings, fills } = await graphics(page, toView, size), { pieces: all, rotated } = await readPieces(page, toView), scale = fitRaster(view.width, view.height, format === 'docx' ? 2.8 : 2.2, 7_000_000, 5000).scale;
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
    const pixels = empty.getImageData(0, 0, empty.canvas.width, empty.canvas.height), tone: Tone = (x, y) => { const at = (Math.max(0, Math.min(pixels.height - 1, Math.floor(y * scale))) * pixels.width + Math.max(0, Math.min(pixels.width - 1, Math.floor(x * scale)))) * 4; return [pixels.data[at]!, pixels.data[at + 1]!, pixels.data[at + 2]!]; };
    // A thin line directly under words is an underline.
    const under = new Set<Box>();
    for (const rule of rules.horizontal) for (const piece of flow) { const base = piece.base ?? piece.y + piece.height * .8, y = rule.y + rule.height / 2; if (y > base && y < base + piece.size * .3 && rule.height < piece.size * .16 && Math.min(rule.x + rule.width, piece.x + piece.width) - Math.max(rule.x, piece.x) > piece.width * .8 && rule.x > piece.x - 3 && rule.x + rule.width < Math.max(...flow.filter(other => Math.abs((other.base ?? 0) - (piece.base ?? 0)) < 1).map(other => other.x + other.width)) + 3) { piece.underline = true; under.add(rule); } }
    const lines: Rules = { horizontal: rules.horizontal.filter(rule => keep(rule) && !under.has(rule)), vertical: rules.vertical.filter(keep) }, free = freeLayout(flow, lines, fills.filter(fill => !grown.some(box => fill.x > box.x - 3 && fill.x + fill.width < box.x + box.width + 3 && fill.y > box.y - 3 && fill.y + fill.height < box.y + box.height + 3)), body);
    const layout = layoutPage([...flow, ...rotated.map(flat)], pictures.map(item => item.box), lines, size, body), result: OfficePage = { number, width: view.width, height: view.height, layout, pictures, rotated: [], body };
    const within = (box: Box, areas: readonly Box[]): boolean => areas.some(area => box.x > area.x - 4 && box.x + box.width < area.x + area.width + 4 && box.y > area.y - 4 && box.y + box.height < area.y + area.height + 4), filled = [...free.tables, ...grown, ...shown];
    if (mode === 'exact' || mode === 'auto' && isComplex(result, free, rotated, lines, box => within(box, filled), tone)) {
      // Here the names inside a chart stay text, because they keep their place as well.
      const exact = grown.length ? freeLayout(all, lines, fills, body) : free; result.pictures = [...pictures.slice(0, shown.length), ...await Promise.all(plots.map(box => picture(empty.canvas, box, scale)))];
      paintTables(exact.tables, lines, tone); result.exact = exact; result.rotated = rotated;
      // Everything that is neither text, table nor picture becomes one picture behind the text.
      const context = empty; context.save(); context.scale(scale, scale); context.fillStyle = '#ffffff';
      for (const rule of under) { context.fillStyle = '#' + hex(tone(rule.x + rule.width / 2, rule.y + rule.height + 1.2)); context.fillRect(rule.x - .5, rule.y - .6, rule.width + 1, rule.height + 1.2); }
      // Single straight lines stay lines that can be moved and coloured.
      result.lines = [];
      for (const rule of [...lines.horizontal, ...lines.vertical]) {
        if (within(rule, filled) || result.lines.length > 400) continue;
        const flatLine = rule.width > rule.height, middle: [number, number] = [rule.x + rule.width / 2, rule.y + rule.height / 2], ink = tone(...middle), sides = flatLine ? [tone(middle[0], rule.y - 1.4), tone(middle[0], rule.y + rule.height + 1.4)] : [tone(rule.x - 1.4, middle[1]), tone(rule.x + rule.width + 1.4, middle[1])];
        if (hex(sides[0]!) !== hex(sides[1]!) || hex(ink) === hex(sides[0]!)) continue;
        result.lines.push({ box: rule, color: hex(ink) }); context.fillStyle = '#' + hex(sides[0]!); context.fillRect(rule.x - .5, rule.y - .5, rule.width + 1, rule.height + 1);
      }
      for (const table of exact.tables) { const edge = (table.border?.width ?? 1) / 2 + .6; context.fillStyle = '#' + hex(tone(table.x - edge - 1.5, table.y + table.height / 2)); context.fillRect(table.x - edge, table.y - edge, table.width + edge * 2, table.height + edge * 2); }
      for (const { box } of result.pictures) { context.fillStyle = '#' + hex(tone(box.x - 2, box.y + box.height / 2)); context.fillRect(box.x + .7, box.y + .7, box.width - 1.4, box.height - 1.4); }
      context.restore();
      const rest = context.getImageData(0, 0, context.canvas.width, context.canvas.height).data; let marks = 0; for (let i = 0; i < rest.length; i += 4) if (Math.min(rest[i]!, rest[i + 1]!, rest[i + 2]!) < 244) marks++;
      if (marks > 20) result.background = await picture(context.canvas, size, scale);
      return result;
    }
    paintTables(layout.blocks.filter(block => block.kind === 'table'), lines, tone);
    // Lines that stretch above or below a paragraph become its border.
    for (const rule of lines.horizontal) {
      if (rule.width < 40 || within(rule, filled)) continue; const y = rule.y + rule.height / 2, rgb = tone(rule.x + rule.width / 2, y); if (pale(rgb)) continue;
      const near = layout.blocks.flatMap(block => block.kind !== 'paragraph' || block.x > rule.x + rule.width || block.x + block.width < rule.x ? [] : [{ block, side: 'bottom' as const, space: y - block.y - block.height }, { block, side: 'top' as const, space: block.y - y }]).filter(item => item.space > -2 && item.space < 16).sort((a, b) => a.space - b.space)[0], zone = near && layout.zones[near.block.zone ?? 0];
      if (near && zone && rule.width > zone.width * .6) (near.block.edges ??= []).push({ side: near.side, color: hex(rgb), width: Math.max(.25, Math.min(6, Math.max(rule.height, .5))), space: Math.max(0, Math.round(near.space)) });
    }
    return result;
  } finally { full.canvas.width = full.canvas.height = empty.canvas.width = empty.canvas.height = 1; }
}
/** Whether running text would lose the look of a page: coloured areas, boxes, turned text, or blocks side by side. */
function isComplex(page: OfficePage, free: FreeLayout, rotated: readonly RotatedText[], rules: Rules, covered: (box: Box) => boolean, tone: Tone): boolean {
  if (free.scattered || rotated.reduce((sum, item) => sum + item.text.trim().length, 0) > 2) return true;
  if (rules.vertical.filter(rule => rule.height > 12 && !covered(rule)).length > 1) return true;
  if (free.frames.some(frame => frame.paragraphs.some(item => item.lines.some(line => { const y = line.y + line.height / 2; return !pale(tone(line.x - 4, y)) && !pale(tone(line.x + line.width + 4, y)); })))) return true;
  const { blocks } = page.layout, zone = (index: number) => page.layout.zones[blocks[index]!.zone ?? 0]!;
  return blocks.some((a, i) => a.kind === 'picture' && blocks.some((b, k) => k !== i && zone(i) === zone(k) && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 6));
}
/** Turned text has no place in the flow of a document, so it follows as an ordinary line. */
const flat = ({ angle, ...piece }: RotatedText): Piece => Math.abs(Math.abs(angle) - 90) < 30 ? { ...piece, y: piece.y - piece.size, x: Math.max(0, piece.x - piece.size) } : piece;
async function bodySize(doc: PDFDocumentProxy, pages: readonly number[]): Promise<number> {
  const weights = new Map<number, number>();
  for (const number of pages.slice(0, 12)) for (const item of (await (await doc.getPage(number)).getTextContent()).items) if ('str' in item && item.str.trim()) { const size = Math.round(Math.hypot(item.transform[2] as number, item.transform[3] as number) * 2) / 2; weights.set(size, (weights.get(size) ?? 0) + item.str.length); }
  return [...weights].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}
export async function exportOffice(buffer: ArrayBuffer, format: OfficeFormat, selection: string, title: string, mode: WordLayout, progress: (page: number, pages: number) => void, cancelled: () => boolean): Promise<OperationResult> {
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
      const page = await doc.getPage(number), read = await readPage(page, number, format, body || 11, mode, cancelled); page.cleanup();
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
