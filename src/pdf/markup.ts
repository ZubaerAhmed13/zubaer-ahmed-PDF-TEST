import { LineCapStyle, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, rgb, StandardFonts, type PDFPage } from 'pdf-lib';
import { displaySize, pdfBounds, toDisplay, toPdf, type EditObject, type PageFrame } from './editModel';

/** Comments and drawings as standard PDF annotations, each with its own appearance so every viewer shows it the same way. */
const n = PDFName.of;
type Point = [number, number];
const MAX_PARTS = 2000, MAX_POINTS = 60_000;
const round = (value: number): number => Math.round(value * 1000) / 1000;
const pdfDate = (): PDFString => PDFString.of(`D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`);
const channels = (hex: string): number[] => {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error('Invalid object color.');
  return [1, 3, 5].map(at => round(parseInt(hex.slice(at, at + 2), 16) / 255));
};
/** Checks fractions that came from the page before they are written into a file. */
function partsOf(o: EditObject): number[][] {
  const parts = o.parts ?? [];
  if (!Array.isArray(parts) || parts.length > MAX_PARTS || parts.reduce((sum, part) => sum + part.length, 0) > MAX_POINTS) throw new Error('This drawing has too many points. Split it into smaller drawings.');
  for (const part of parts) if (!Array.isArray(part) || part.length < 2 || part.length % 2 || part.some(value => !Number.isFinite(value) || value < -.01 || value > 1.01)) throw new Error('Invalid object geometry.');
  return parts;
}
const at = (o: EditObject, x: number, y: number): Point => [o.x + x * o.width, o.y + y * o.height];
const strokesOf = (frame: PageFrame, o: EditObject, parts: number[][]): Point[][] => parts.map(part => {
  const points: Point[] = [];
  for (let i = 0; i < part.length; i += 2) points.push(toPdf(frame, ...at(o, part[i]!, part[i + 1]!)));
  return points;
});
/** Smooth path through the drawn points, using the midpoints between them as curve ends. */
export function smoothPath(points: readonly Point[], write: { move: (p: Point) => string; line: (p: Point) => string; curve: (a: Point, b: Point, to: Point) => string }): string {
  const first = points[0];
  if (!first) return '';
  if (points.length < 3) return write.move(first) + write.line(points[1] ?? first);
  let path = write.move(first), from = first;
  for (let i = 1; i < points.length - 1; i++) {
    const control = points[i]!, next = points[i + 1]!, to: Point = i === points.length - 2 ? next : [(control[0] + next[0]) / 2, (control[1] + next[1]) / 2];
    path += write.curve([from[0] + (control[0] - from[0]) * 2 / 3, from[1] + (control[1] - from[1]) * 2 / 3], [to[0] + (control[0] - to[0]) * 2 / 3, to[1] + (control[1] - to[1]) * 2 / 3], to);
    from = to;
  }
  return path;
}
const pdfPath = { move: (p: Point) => `${round(p[0])} ${round(p[1])} m `, line: (p: Point) => `${round(p[0])} ${round(p[1])} l `, curve: (a: Point, b: Point, c: Point) => [...a, ...b, ...c].map(round).join(' ') + ' c ' };
/** The two barbs of an arrow head, shared by the page overlay and the saved file. */
export function arrowHead(from: Point, to: Point, width: number): [Point, Point] {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]), length = Math.min(Math.max(9, width * 4.5), Math.max(4, Math.hypot(to[0] - from[0], to[1] - from[1]) * .6));
  const barb = (turn: number): Point => [to[0] - Math.cos(angle + turn) * length, to[1] - Math.sin(angle + turn) * length];
  return [barb(.48), barb(-.48)];
}
const ovalPath = (x: number, y: number, w: number, h: number): string => {
  const k = .5523, cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
  return pdfPath.move([x + w, cy]) + pdfPath.curve([x + w, cy + ry * k], [cx + rx * k, y + h], [cx, y + h]) + pdfPath.curve([cx - rx * k, y + h], [x, cy + ry * k], [x, cy])
    + pdfPath.curve([x, cy - ry * k], [cx - rx * k, y], [cx, y]) + pdfPath.curve([cx + rx * k, y], [x + w, cy - ry * k], [x + w, cy]);
};
const subtypes: Partial<Record<EditObject['kind'], string>> = { 'native-highlight': 'Highlight', underline: 'Underline', strikeout: 'StrikeOut', ink: 'Ink', line: 'Line', arrow: 'Line', ellipse: 'Circle', outline: 'Square', stamp: 'Stamp' };
/** Largest font size at which the stamp's words fit inside its frame. */
export const stampFontSize = (width: number, height: number, unitWidth: number): number => Math.max(5, Math.min(height * .52, (width - height * .5) / Math.max(.1, unitWidth)));

export function writeMarkup(doc: PDFDocument, frame: PageFrame, o: EditObject, prior?: PDFDict): void {
  const parts = partsOf(o), color = channels(o.color), ink = color.join(' '), width = Math.max(.5, Math.min(24, o.size));
  const box = pdfBounds(frame, o), item = prior ?? doc.context.obj({ Type: 'Annot', Subtype: subtypes[o.kind]!, T: PDFHexString.fromText('DocFlow'), NM: PDFHexString.fromText(o.id), F: 4, P: doc.getPage(o.page - 1).ref });
  let opacity = o.opacity ?? 1, rect = [box.x, box.y, box.x + box.width, box.y + box.height], content = '';
  const resources: Record<string, unknown> = {};
  let blend = 'Normal';
  const grow = (by: number): void => { rect = [rect[0]! - by, rect[1]! - by, rect[2]! + by, rect[3]! + by]; };
  if (o.kind === 'native-highlight' || o.kind === 'underline' || o.kind === 'strikeout') {
    if (!parts.length || parts.some(part => part.length !== 4)) throw new Error('Select the text to mark first.');
    const quads: number[] = [];
    for (const [px, py, pw, ph] of parts as [number, number, number, number][]) {
      const corner = (x: number, y: number): Point => toPdf(frame, ...at(o, px + x * pw, py + y * ph));
      quads.push(...corner(0, 0), ...corner(1, 0), ...corner(0, 1), ...corner(1, 1));
      if (o.kind === 'native-highlight') content += `${pdfPath.move(corner(0, 0))}${pdfPath.line(corner(1, 0))}${pdfPath.line(corner(1, 1))}${pdfPath.line(corner(0, 1))}h f `;
      else {
        const level = o.kind === 'underline' ? .93 : .56, thick = Math.max(.7, Math.min(3, ph * o.height * .07));
        content += `${round(thick)} w ${pdfPath.move(corner(0, level))}${pdfPath.line(corner(1, level))}S `;
      }
    }
    if (o.kind === 'native-highlight') { opacity = o.opacity ?? .4; blend = 'Multiply'; }
    item.set(n('QuadPoints'), doc.context.obj(quads.map(round)));
  } else if (o.kind === 'ink') {
    if (!parts.length) throw new Error('Draw something first.');
    const strokes = strokesOf(frame, o, parts);
    content = `${round(width)} w 1 J 1 j ` + strokes.map(points => smoothPath(points, pdfPath) + 'S').join(' ');
    grow(width);
    item.set(n('InkList'), doc.context.obj(strokes.map(points => points.flat().map(round))));
  } else if (o.kind === 'line' || o.kind === 'arrow') {
    const points = strokesOf(frame, o, parts)[0];
    if (!points || points.length !== 2) throw new Error('Invalid object geometry.');
    const [from, to] = points as [Point, Point];
    content = `${round(width)} w 1 J 1 j ${pdfPath.move(from)}${pdfPath.line(to)}S`;
    if (o.kind === 'arrow') { const [a, b] = arrowHead(from, to, width); content += ` ${pdfPath.move(a)}${pdfPath.line(to)}${pdfPath.line(b)}S`; }
    grow(Math.max(12, width * 5));
    item.set(n('L'), doc.context.obj([...from, ...to].map(round)));
    item.set(n('LE'), doc.context.obj([n('None'), n(o.kind === 'arrow' ? 'OpenArrow' : 'None')]));
  } else if (o.kind === 'ellipse' || o.kind === 'outline') {
    const inset = width / 2, x = box.x + inset, y = box.y + inset, w = Math.max(.5, box.width - width), h = Math.max(.5, box.height - width);
    content = `${round(width)} w ` + (o.kind === 'ellipse' ? ovalPath(x, y, w, h) + 's' : `${[x, y, w, h].map(round).join(' ')} re s`);
  } else if (o.kind === 'stamp') {
    const text = (o.text ?? '').trim().toUpperCase().slice(0, 60);
    if (!text) throw new Error('Enter the words for the stamp.');
    const font = stampFont(doc);
    let unit: number;
    try { unit = font.widthOfTextAtSize(text, 1); } catch { throw new Error('This stamp contains characters its font does not support. Use Latin letters and numbers.'); }
    const size = stampFontSize(o.width, o.height, unit), radius = o.height * .16, border = Math.max(1.2, o.height * .055);
    // Drawn upright in the visible page, then turned with the page itself.
    const corner = (x: number, y: number): Point => toPdf(frame, o.x + x, o.y + y), i = border / 2;
    const k = .5523 * radius, W = o.width - i, H = o.height - i, arc = (a: Point, b: Point, c: Point): string => pdfPath.curve(corner(...a), corner(...b), corner(...c));
    const outline = pdfPath.move(corner(i + radius, i)) + pdfPath.line(corner(W - radius, i)) + arc([W - radius + k, i], [W, i + radius - k], [W, i + radius]) + pdfPath.line(corner(W, H - radius)) + arc([W, H - radius + k], [W - radius + k, H], [W - radius, H])
      + pdfPath.line(corner(i + radius, H)) + arc([i + radius - k, H], [i, H - radius + k], [i, H - radius]) + pdfPath.line(corner(i, i + radius)) + arc([i, i + radius - k], [i + radius - k, i], [i + radius, i]) + 'h ';
    const start = corner((o.width - unit * size) / 2, o.height / 2 + size * .36), angle = frame.rotation * Math.PI / 180, cos = round(Math.cos(angle)), sin = round(Math.sin(angle));
    content = `q ${color.map(value => round(1 - (1 - value) * .1)).join(' ')} rg ${outline}f Q ${round(border)} w ${outline}S BT /F0 ${round(size)} Tf ${cos} ${sin} ${-sin} ${cos} ${start.map(round).join(' ')} Tm ${font.encodeText(text)} Tj ET`;
    resources.Font = { F0: font.ref };
    item.set(n('Name'), n('DocFlowStamp'));
  } else throw new Error('Unsupported comment type.');
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new Error('Invalid highlight opacity.');
  resources.ExtGState = { GS0: { Type: 'ExtGState', ca: opacity, CA: opacity, BM: blend } };
  const bounds = rect.map(round);
  const appearance = doc.context.register(doc.context.flateStream(`q /GS0 gs ${ink} rg ${ink} RG ${content} Q`, { Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: bounds, Resources: resources as never }));
  item.set(n('Rect'), doc.context.obj(bounds));
  item.set(n('C'), doc.context.obj(color));
  item.set(n('CA'), doc.context.obj(opacity));
  if (o.kind === 'ink' || o.kind === 'line' || o.kind === 'arrow' || o.kind === 'ellipse' || o.kind === 'outline') item.set(n('BS'), doc.context.obj({ W: round(width), S: 'S' }));
  item.set(n('Contents'), PDFHexString.fromText(o.text ?? ''));
  item.set(n('AP'), doc.context.obj({ N: appearance }));
  // Rich text and frame offsets of an earlier version would contradict the new content.
  item.delete(n('RC')); item.delete(n('RD'));
  item.set(n('M'), pdfDate());
  if (!prior) {
    const page = doc.getPage(o.page - 1), annots = page.node.Annots() ?? doc.context.obj([]);
    annots.push(doc.context.register(item));
    page.node.set(n('Annots'), annots);
  }
}
const stampFonts = new WeakMap<PDFDocument, ReturnType<PDFDocument['embedStandardFont']>>();
function stampFont(doc: PDFDocument) {
  let font = stampFonts.get(doc);
  if (!font) { font = doc.embedStandardFont(StandardFonts.HelveticaBold); stampFonts.set(doc, font); }
  return font;
}
/** Marks for paper-style forms, drawn as sharp lines on the page. */
export const fillShapes: Record<'check' | 'cross', number[][]> = { check: [[.08, .56, .38, .86], [.38, .86, .93, .14]], cross: [[.12, .12, .88, .88], [.88, .12, .12, .88]] };
export function drawFillMark(page: PDFPage, frame: PageFrame, o: EditObject): void {
  const [red, green, blue] = channels(o.color) as [number, number, number], color = rgb(red, green, blue), side = Math.min(o.width, o.height);
  if (o.kind === 'dot') {
    const [x, y] = toPdf(frame, ...at(o, .5, .5));
    page.drawCircle({ x, y, size: side * .36, color });
    return;
  }
  for (const [x1, y1, x2, y2] of fillShapes[o.kind as 'check' | 'cross'] as [number, number, number, number][]) {
    const from = toPdf(frame, ...at(o, x1, y1)), to = toPdf(frame, ...at(o, x2, y2));
    page.drawLine({ start: { x: from[0], y: from[1] }, end: { x: to[0], y: to[1] }, thickness: Math.max(1, side * .12), color, lineCap: LineCapStyle.Round });
  }
}

function numbers(value: unknown, minimum: number): number[] | undefined {
  if (!(value instanceof PDFArray) || value.size() < minimum || value.size() > MAX_POINTS) return;
  const list = value.asArray().map((_, i) => value.lookup(i));
  if (!list.every(item => item instanceof PDFNumber && Number.isFinite(item.asNumber()))) return;
  return list.map(item => (item as PDFNumber).asNumber());
}
/** Reads an annotation back into an editable object. Anything it cannot redraw faithfully is left alone in the file. */
export function readMarkup(item: PDFDict, subtype: string, frame: PageFrame): Omit<EditObject, 'id' | 'page' | 'originalId'> | undefined {
  const size = displaySize(frame);
  const build = (points: Point[], minimum = 8): { x: number; y: number; width: number; height: number } | undefined => {
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    let x = Math.min(...xs), y = Math.min(...ys), width = Math.max(...xs) - x, height = Math.max(...ys) - y;
    if (width < minimum) { x -= (minimum - width) / 2; width = minimum; }
    if (height < minimum) { y -= (minimum - height) / 2; height = minimum; }
    x = Math.max(0, Math.min(x, size.width - width)); y = Math.max(0, Math.min(y, size.height - height));
    if (width > size.width + .01 || height > size.height + .01 || points.some(p => p[0] < -.5 || p[1] < -.5 || p[0] > size.width + .5 || p[1] > size.height + .5)) return;
    return { x, y, width, height };
  };
  const fraction = (box: { x: number; y: number; width: number; height: number }, p: Point): Point => [Math.max(0, Math.min(1, (p[0] - box.x) / box.width)), Math.max(0, Math.min(1, (p[1] - box.y) / box.height))];
  const c = item.has(n('C')) ? numbers(item.lookup(n('C')), 3) : subtype === '/Highlight' ? [1, 1, 0] : [0, 0, 0];
  if (!c || c.length !== 3 || c.some(value => value < 0 || value > 1)) return;
  const color = '#' + c.map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('');
  const ca = item.lookup(n('CA'));
  if (ca !== undefined && !(ca instanceof PDFNumber && ca.asNumber() >= 0 && ca.asNumber() <= 1)) return;
  const contents = item.lookup(n('Contents'));
  if (contents !== undefined && !(contents instanceof PDFString || contents instanceof PDFHexString)) return;
  const base = { color, text: contents?.decodeText() ?? '', opacity: ca instanceof PDFNumber ? ca.asNumber() : 1 };
  if (subtype === '/Highlight' || subtype === '/Underline' || subtype === '/StrikeOut') {
    const quads = numbers(item.lookup(n('QuadPoints')), 8);
    if (!quads || quads.length % 8 || quads.length > MAX_PARTS * 8) return;
    const lines: [Point, Point][] = [], known = new Set<string>();
    for (let q = 0; q < quads.length; q += 8) {
      const points = [0, 2, 4, 6].map(k => toDisplay(frame, quads[q + k]!, quads[q + k + 1]!)), xs = points.map(p => p[0]), ys = points.map(p => p[1]);
      const low: Point = [Math.min(...xs), Math.min(...ys)], high: Point = [Math.max(...xs), Math.max(...ys)], key = [...low, ...high].map(round).join();
      // Slanted, crossed or repeated quads cannot be redrawn from plain rectangles.
      if (known.has(key) || high[0] - low[0] < .5 || high[1] - low[1] < .5 || points.some(p => (Math.abs(p[0] - low[0]) > .05 && Math.abs(p[0] - high[0]) > .05) || (Math.abs(p[1] - low[1]) > .05 && Math.abs(p[1] - high[1]) > .05)) || new Set(points.map(p => `${Math.abs(p[0] - low[0]) < .05}${Math.abs(p[1] - low[1]) < .05}`)).size !== 4) return;
      known.add(key); lines.push([low, high]);
    }
    const box = build(lines.flat());
    if (!box) return;
    return { ...base, ...box, kind: subtype === '/Highlight' ? 'native-highlight' : subtype === '/Underline' ? 'underline' : 'strikeout', size: 14, parts: lines.map(([low, high]) => { const a = fraction(box, low), b = fraction(box, high); return [...a, b[0] - a[0], b[1] - a[1]]; }) };
  }
  if (subtype === '/Stamp') {
    // Pictures and other apps' stamps keep their own artwork.
    const rect = numbers(item.lookup(n('Rect')), 4);
    if (item.get(n('Name'))?.toString() !== '/DocFlowStamp' || !rect || !base.text) return;
    const box = build([toDisplay(frame, rect[0]!, rect[1]!), toDisplay(frame, rect[2]!, rect[3]!)]);
    return box && { ...base, ...box, kind: 'stamp', size: 14 };
  }
  const border = item.lookup(n('BS'));
  if (item.has(n('BE')) || item.has(n('IC')) || (border instanceof PDFDict && border.has(n('S')) && border.get(n('S'))!.toString() !== '/S')) return;
  const w = border instanceof PDFDict ? border.lookup(n('W')) : undefined, old = item.has(n('Border')) ? numbers(item.lookup(n('Border')), 3) : undefined;
  const stroke = w instanceof PDFNumber ? w.asNumber() : old?.[2] ?? 1;
  if (!(stroke > 0 && stroke <= 24) || old && old.length > 3) return;
  if (subtype === '/Ink') {
    const list = item.lookup(n('InkList'));
    if (!(list instanceof PDFArray) || !list.size() || list.size() > MAX_PARTS) return;
    const strokes: Point[][] = [];
    for (let i = 0; i < list.size(); i++) {
      const values = numbers(list.lookup(i), 2);
      if (!values || values.length % 2) return;
      const points: Point[] = [];
      for (let k = 0; k < values.length; k += 2) points.push(toDisplay(frame, values[k]!, values[k + 1]!));
      strokes.push(points);
    }
    if (strokes.reduce((sum, points) => sum + points.length, 0) > MAX_POINTS / 2) return;
    const box = build(strokes.flat());
    return box && { ...base, ...box, kind: 'ink', size: stroke, parts: strokes.map(points => points.flatMap(p => fraction(box, p))) };
  }
  if (subtype === '/Line') {
    const l = numbers(item.lookup(n('L')), 4), ends = item.lookup(n('LE'));
    const names = ends instanceof PDFArray ? ends.asArray().map(String) : ['/None', '/None'];
    if (!l || names[0] !== '/None' || !['/None', '/OpenArrow'].includes(names[1] ?? '') || item.has(n('LL')) || item.has(n('Cap'))) return;
    const points: Point[] = [toDisplay(frame, l[0]!, l[1]!), toDisplay(frame, l[2]!, l[3]!)], box = build(points);
    return box && { ...base, ...box, kind: names[1] === '/OpenArrow' ? 'arrow' : 'line', size: stroke, parts: [points.flatMap(p => fraction(box, p))] };
  }
  const rect = numbers(item.lookup(n('Rect')), 4), difference = item.has(n('RD')) ? numbers(item.lookup(n('RD')), 4) : [0, 0, 0, 0];
  if (!rect || !difference) return;
  const box = build([toDisplay(frame, rect[0]! + difference[0]!, rect[1]! + difference[3]!), toDisplay(frame, rect[2]! - difference[2]!, rect[3]! - difference[1]!)]);
  if (!box) return;
  return { ...base, ...box, kind: subtype === '/Circle' ? 'ellipse' : 'outline', size: stroke };
}
