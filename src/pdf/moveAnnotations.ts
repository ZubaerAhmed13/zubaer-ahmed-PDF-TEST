import { PDFArray, PDFDict, PDFName, PDFNumber, type PDFDocument } from 'pdf-lib';
import { toDisplay, toPdf, type PageFrame, type Rect } from './editModel';

const n = PDFName.of;
export interface MovedArea { from: Rect; dx: number; dy: number }
function shiftList(list: PDFArray, dx: number, dy: number): void {
  for (let i = 0; i < list.size(); i++) { const value = list.lookup(i); if (value instanceof PDFArray) shiftList(value, dx, dy); else if (value instanceof PDFNumber) list.set(i, PDFNumber.of(Math.round((value.asNumber() + (i % 2 ? dy : dx)) * 1000) / 1000)); }
}
/** Moves annotations together with the page content that they cover. Returns whether anything moved. */
export function shiftAnnotations(doc: PDFDocument, pageNumber: number, frame: PageFrame, areas: readonly MovedArea[]): boolean {
  const annots = doc.getPage(pageNumber - 1).node.Annots(); let changed = false;
  for (let i = 0; annots && i < annots.size(); i++) {
    const item = annots.lookup(i); if (!(item instanceof PDFDict)) continue;
    const rect = item.lookup(n('Rect')); if (!(rect instanceof PDFArray) || rect.size() !== 4) continue;
    const box = rect.asRectangle(), a = toDisplay(frame, box.x, box.y), b = toDisplay(frame, box.x + box.width, box.y + box.height), x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]), w = Math.abs(a[0] - b[0]), h = Math.abs(a[1] - b[1]);
    // The content with the largest shared area decides, so a link stays on its words.
    let best: MovedArea | undefined, most = 0;
    for (const area of areas) { const width = Math.min(x + w, area.from.x + area.from.width) - Math.max(x, area.from.x), height = Math.min(y + h, area.from.y + area.from.height) - Math.max(y, area.from.y); if (width > 0 && height > 0 && width * height > most) { most = width * height; best = area; } }
    if (!best || most < Math.min(w * h, best.from.width * best.from.height) * .3) continue;
    const zero = toPdf(frame, 0, 0), step = toPdf(frame, best.dx, best.dy), dx = step[0] - zero[0], dy = step[1] - zero[1];
    for (const key of ['Rect', 'QuadPoints', 'L', 'InkList', 'Vertices', 'CL']) { const list = item.lookup(n(key)); if (list instanceof PDFArray) shiftList(list, dx, dy); }
    changed = true;
  }
  return changed;
}
