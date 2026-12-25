import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';

/** A marked area in the coordinates of the PDF page (origin bottom left). */
export interface Area { left: number; bottom: number; right: number; top: number }
export interface RedactStyle { color: [number, number, number]; label: string }
export interface PageOutcome { page: number; removed: string[]; letters: number; pictures: number; drawings: number; asPicture: boolean; reason: string }
export interface RedactOutcome { bytes: Uint8Array; pages: PageOutcome[]; leftover: { text: string; pages: number[] }[] }
export type EncodeJpeg = (rgba: Uint8ClampedArray, width: number, height: number) => Promise<Uint8Array>;
/** Letters and outlines of a page in PDF coordinates. */
export interface PageContents { letters: { char: string; box: Area }[]; shapes: { box: Area; plain: boolean }[] }
export interface Redactor {
  contents(source: Uint8Array, visit: (page: number, contents: PageContents) => void): void;
  /** Exact boxes of text, one for each line that a match covers. */
  find(source: Uint8Array, match: (text: string) => readonly (readonly [number, number])[], limit: number): { page: number; areas: Area[] }[];
  redact(source: Uint8Array, marks: ReadonlyMap<number, Area[]>, style: RedactStyle, encode: EncodeJpeg | undefined, progress: (done: number, total: number) => void): Promise<RedactOutcome>;
}
interface Memory {
  HEAPU8: Uint8Array;
  wasmExports: { malloc(size: number): number; free(ptr: number): void };
  getValue(ptr: number, type: string): number;
  setValue(ptr: number, value: number, type: string): void;
  UTF16ToString(ptr: number, maxBytes?: number): string;
  stringToUTF16(value: string, ptr: number, maxBytes: number): void;
}
type Matrix = [number, number, number, number, number, number];
type Point = [number, number];
type Segment = { type: number; at: Point };
type Subpath = { segments: Segment[]; closed: boolean; box: Area; edges: Area[]; simple: boolean };
const unit: Matrix = [1, 0, 0, 1, 0, 0];
const TEXT = 1, PATH = 2, IMAGE = 3, SHADING = 4, FORM = 5;
/** Outlines up to this size are treated like letters: touching them removes them. */
const LETTER = 72;
/** A large outline with this few points is a box, a rounded box or an oval. */
const PLAIN_SHAPE = 17;
const times = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
const move = (m: Matrix, [x, y]: Point): Point => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const boxOf = (points: readonly Point[]): Area => ({ left: Math.min(...points.map(p => p[0])), right: Math.max(...points.map(p => p[0])), bottom: Math.min(...points.map(p => p[1])), top: Math.max(...points.map(p => p[1])) });
const touches = (a: Area, b: Area): boolean => a.left < b.right && a.right > b.left && a.bottom < b.top && a.top > b.bottom;
const inside = (a: Area, b: Area, slack = 1): boolean => a.left >= b.left - slack && a.right <= b.right + slack && a.bottom >= b.bottom - slack && a.top <= b.top + slack;
export type PathVerdict = { action: 'keep' | 'remove' | 'picture' } | { action: 'part'; keep: boolean[] };
/** Decides what happens to a drawing that a mark touches. Plain lines and boxes that reach beyond the mark carry no text and stay. */
export function judgePath(subpaths: readonly { box: Area; simple: boolean; edges?: readonly Area[]; segments?: readonly unknown[] }[], areas: readonly Area[]): PathVerdict {
  const gone = subpaths.map(({ box, simple, edges, segments }) => {
    const hit = areas.filter(area => touches(box, area)); if (!hit.length) return false;
    if (hit.some(area => inside(box, area))) return true;
    // Where no edge passes through the mark there is only an even surface.
    if (simple || edges && !edges.some(edge => hit.some(area => touches(edge, area)))) return false;
    if (Math.max(box.right - box.left, box.top - box.bottom) <= LETTER) return true;
    return segments && segments.length <= PLAIN_SHAPE ? false : null;
  });
  if (gone.includes(null)) return { action: 'picture' };
  // The holes of a removed letter go with it.
  subpaths.forEach(({ box }, i) => { if (!gone[i] && subpaths.some((other, k) => gone[k] === true && k !== i && inside(box, other.box, .01))) gone[i] = true; });
  if (!gone.includes(true)) return { action: 'keep' };
  return gone.every(Boolean) ? { action: 'remove' } : { action: 'part', keep: gone.map(value => !value) };
}

export async function createRedactor(wasmBinary: Uint8Array): Promise<Redactor> {
  const p: WrappedPdfiumModule = await init({ wasmBinary });
  p.PDFiumExt_Init();
  const m = p.pdfium as unknown as Memory;
  const alloc = (n: number): number => { const ptr = m.wasmExports.malloc(n); if (!ptr) throw Error('The local PDF engine ran out of memory. Try fewer pages.'); return ptr; };
  const free = (ptr: number): void => m.wasmExports.free(ptr);
  const using = <T>(size: number, run: (ptr: number) => T): T => { const ptr = alloc(size); try { return run(ptr); } finally { free(ptr); } };
  const floats = (count: number, run: (ptr: number) => boolean): number[] | null => using(count * 4, ptr => run(ptr) ? Array.from({ length: count }, (_, i) => m.getValue(ptr + i * 4, 'float')) : null);
  const matrixOf = (object: number): Matrix => (floats(6, ptr => p.FPDFPageObj_GetMatrix(object, ptr)) ?? unit) as Matrix;
  const boundsOf = (object: number, form: Matrix): Area => {
    const b = floats(4, ptr => p.FPDFPageObj_GetBounds(object, ptr, ptr + 4, ptr + 8, ptr + 12)); if (!b) return { left: -1e9, right: 1e9, bottom: -1e9, top: 1e9 };
    return boxOf([[b[0]!, b[1]!], [b[2]!, b[1]!], [b[0]!, b[3]!], [b[2]!, b[3]!]].map(point => move(form, point as Point)));
  };
  /** Boxes around every piece of an outline, slightly widened so that straight pieces have an area. */
  function edgesOf(segments: readonly Segment[], placed: readonly Point[]): Area[] {
    const list: Area[] = [], wide = (points: Point[]): void => { const box = boxOf(points); list.push({ left: box.left - .2, right: box.right + .2, bottom: box.bottom - .2, top: box.top + .2 }); };
    for (let i = 1; i < placed.length; i++) if (segments[i]!.type === 1) { wide(placed.slice(i - 1, i + 3)); i += 2; } else wide([placed[i - 1]!, placed[i]!]);
    if (placed.length > 1) wide([placed[placed.length - 1]!, placed[0]!]);
    return list;
  }
  function readPath(count: number, segment: (index: number) => number, matrix: Matrix): Subpath[] {
    const list: Subpath[] = []; let current: Segment[] = [], placed: Point[] = [], closed = false;
    const finish = (): void => { if (current.length) list.push({ segments: current, closed, box: boxOf(placed), edges: edgesOf(current, placed), simple: current.length <= 6 && current.every(item => item.type !== 1) }); current = []; placed = []; closed = false; };
    for (let i = 0; i < count; i++) {
      const handle = segment(i), type = p.FPDFPathSegment_GetType(handle), at = floats(2, ptr => p.FPDFPathSegment_GetPoint(handle, ptr, ptr + 4)) as Point | null; if (!at) continue;
      if (type === 2) finish();
      current.push({ type, at }); placed.push(move(matrix, at)); if (p.FPDFPathSegment_GetClose(handle)) closed = true;
    }
    finish(); return list;
  }
  /** Letters can also be cut out as a clipping shape. */
  function clipHides(object: number, matrix: Matrix, areas: readonly Area[]): boolean {
    const clip = p.FPDFPageObj_GetClipPath(object), paths = clip ? p.FPDFClipPath_CountPaths(clip) : -1; if (paths < 1) return false;
    for (let i = 0; i < paths; i++) if (readPath(p.FPDFClipPath_CountPathSegments(clip, i), k => p.FPDFClipPath_GetPathSegment(clip, i, k), matrix).some(part => !part.simple && areas.some(area => touches(part.box, area)))) return true;
    return false;
  }
  function colour(object: number, stroke: boolean): number[] | null {
    return using(16, ptr => (stroke ? p.FPDFPageObj_GetStrokeColor : p.FPDFPageObj_GetFillColor)(object, ptr, ptr + 4, ptr + 8, ptr + 12) ? [0, 4, 8, 12].map(at => m.getValue(ptr + at, 'i32') & 255) : null);
  }
  /** Draws the drawing again without the removed parts. */
  function rebuild(page: number, object: number, index: number, parts: readonly Subpath[]): boolean {
    if (p.FPDFPageObj_HasTransparency(object)) return false;
    const mode = using(8, ptr => p.FPDFPath_GetDrawMode(object, ptr, ptr + 4) ? [m.getValue(ptr, 'i32'), m.getValue(ptr + 4, 'i32')] : null), fill = colour(object, false), stroke = colour(object, true), width = floats(1, ptr => p.FPDFPageObj_GetStrokeWidth(object, ptr));
    if (!mode || mode[0] && !fill || mode[1] && !stroke) return false;
    const first = parts[0]!.segments[0]!.at, path = p.FPDFPageObj_CreateNewPath(first[0], first[1]); if (!path) return false;
    parts.forEach((part, order) => {
      for (let i = 0; i < part.segments.length; i++) {
        const { type, at } = part.segments[i]!;
        if (type === 2) { if (order || i) p.FPDFPath_MoveTo(path, at[0], at[1]); }
        else if (type === 0) p.FPDFPath_LineTo(path, at[0], at[1]);
        else { const b = part.segments[i + 1]?.at, c = part.segments[i + 2]?.at; if (b && c) p.FPDFPath_BezierTo(path, at[0], at[1], b[0], b[1], c[0], c[1]); i += 2; }
      }
      if (part.closed) p.FPDFPath_Close(path);
    });
    if (fill) p.FPDFPageObj_SetFillColor(path, fill[0]!, fill[1]!, fill[2]!, fill[3]!);
    if (stroke) p.FPDFPageObj_SetStrokeColor(path, stroke[0]!, stroke[1]!, stroke[2]!, stroke[3]!);
    if (width) p.FPDFPageObj_SetStrokeWidth(path, width[0]!);
    p.FPDFPageObj_SetLineCap(path, Math.max(0, p.FPDFPageObj_GetLineCap(object))); p.FPDFPageObj_SetLineJoin(path, Math.max(0, p.FPDFPageObj_GetLineJoin(object)));
    p.FPDFPath_SetDrawMode(path, mode[0]!, !!mode[1]);
    using(24, ptr => { matrixOf(object).forEach((value, i) => m.setValue(ptr + i * 4, value, 'float')); p.FPDFPageObj_SetMatrix(path, ptr); });
    if (!p.FPDFPage_RemoveObject(page, object)) { p.FPDFPageObj_Destroy(path); return false; }
    p.FPDFPageObj_Destroy(object);
    return p.FPDFPage_InsertObjectAtIndex(page, path, index);
  }
  type Letter = { code: number; box: Area };
  /** Every character of the page with its place, including invisible and grouped text. */
  function lettersOf(page: number): { all: Letter[]; text: string } {
    const text = p.FPDFText_LoadPage(page); if (!text) throw Error('The text of a page could not be read.');
    try {
      const all: Letter[] = [], count = p.FPDFText_CountChars(text);
      using(32, ptr => {
        for (let i = 0; i < count; i++) {
          const code = p.FPDFText_GetUnicode(text, i), ok = p.FPDFText_GetCharBox(text, i, ptr, ptr + 8, ptr + 16, ptr + 24), at = (n: number): number => m.getValue(ptr + n * 8, 'double');
          all.push({ code, box: ok ? { left: at(0), right: at(1), bottom: at(2), top: at(3) } : { left: 0, right: 0, bottom: 0, top: 0 } });
        }
      });
      return { all, text: all.map(item => item.code ? String.fromCodePoint(item.code) : '\uFFFD').join('') };
    } finally { p.FPDFText_ClosePage(text); }
  }
  const visible = (code: number): boolean => code === 0 || !/^[\s\u00AD\u200B-\u200F]$/u.test(String.fromCodePoint(code));
  const letterHit = ({ code, box }: Letter, area: Area, slack: number): boolean => visible(code) && box.right > box.left && Math.min(box.right, area.right) - Math.max(box.left, area.left) > slack && Math.min(box.top, area.top) - Math.max(box.bottom, area.bottom) > slack;
  function render(page: number, width: number, height: number, turn: number): Uint8Array {
    return using(width * height * 4, ptr => {
      m.HEAPU8.fill(255, ptr, ptr + width * height * 4); const bitmap = p.FPDFBitmap_CreateEx(width, height, 3, ptr, width * 4); if (!bitmap) throw Error('A page could not be drawn.');
      try { p.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, turn, 0); return m.HEAPU8.slice(ptr, ptr + width * height * 4); } finally { p.FPDFBitmap_Destroy(bitmap); }
    });
  }
  function frame(page: number): { box: Area; turn: number } {
    const read = (run: (page: number, a: number, b: number, c: number, d: number) => boolean): Area | null => { const b = floats(4, ptr => run(page, ptr, ptr + 4, ptr + 8, ptr + 12)); return b && { left: Math.min(b[0]!, b[2]!), right: Math.max(b[0]!, b[2]!), bottom: Math.min(b[1]!, b[3]!), top: Math.max(b[1]!, b[3]!) }; };
    const media = read(p.FPDFPage_GetMediaBox), crop = read(p.FPDFPage_GetCropBox), turn = p.FPDFPage_GetRotation(page), w = p.FPDF_GetPageWidthF(page), h = p.FPDF_GetPageHeightF(page);
    const whole = media ?? { left: 0, bottom: 0, right: turn % 2 ? h : w, top: turn % 2 ? w : h };
    const box = crop && touches(crop, whole) ? { left: Math.max(crop.left, whole.left), bottom: Math.max(crop.bottom, whole.bottom), right: Math.min(crop.right, whole.right), top: Math.min(crop.top, whole.top) } : whole;
    return { box, turn };
  }
  /** Unrotated grey picture, used to prove that the rest of the page did not change. */
  function picture(page: number): { grey: Uint8Array; width: number; height: number; scale: number; box: Area } {
    const { box, turn } = frame(page), w = box.right - box.left, h = box.top - box.bottom, scale = Math.min(1.2, 1500 / Math.max(w, h, 1)), width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale)), data = render(page, width, height, (4 - turn) % 4), grey = new Uint8Array(width * height);
    for (let i = 0, at = 0; i < grey.length; i++, at += 4) grey[i] = (data[at]! * 29 + data[at + 1]! * 150 + data[at + 2]! * 77) >> 8;
    return { grey, width, height, scale, box };
  }
  function restUnchanged(before: ReturnType<typeof picture>, after: ReturnType<typeof picture>, changed: readonly Area[]): boolean {
    const { width, height, scale, box } = before; if (after.width !== width || after.height !== height) return false;
    const skip = new Uint8Array(width * height), clampX = (v: number): number => Math.max(0, Math.min(width, v)), clampY = (v: number): number => Math.max(0, Math.min(height, v));
    for (const area of changed) for (let y = clampY(Math.floor((box.top - area.top - 3) * scale)); y < clampY(Math.ceil((box.top - area.bottom + 3) * scale)); y++) skip.fill(1, y * width + clampX(Math.floor((area.left - box.left - 3) * scale)), y * width + clampX(Math.ceil((area.right - box.left + 3) * scale)));
    const near = (a: Uint8Array, b: Uint8Array, x: number, y: number): number => { const value = a[y * width + x]!; let least = 255; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < width && ny < height) least = Math.min(least, Math.abs(value - b[ny * width + nx]!)); } return least; };
    let different = 0; const limit = Math.max(30, width * height * .00006);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const at = y * width + x; if (skip[at] || Math.abs(before.grey[at]! - after.grey[at]!) < 60) continue; if (Math.max(near(before.grey, after.grey, x, y), near(after.grey, before.grey, x, y)) >= 60 && ++different > limit) return false; }
    return true;
  }
  /** Spoken or replacement text can repeat the removed words. */
  function dropSpokenText(object: number): void {
    for (let i = 0; i < p.FPDFPageObj_CountMarks(object); i++) { const mark = p.FPDFPageObj_GetMark(object, i); for (const key of ['ActualText', 'Alt', 'E']) p.FPDFPageObjMark_RemoveParam(object, mark, key); }
    if (p.FPDFPageObj_GetType(object) === FORM) for (let i = 0; i < p.FPDFFormObj_CountObjects(object); i++) dropSpokenText(p.FPDFFormObj_GetObject(object, i));
  }
  const isPhoto = (image: number): boolean => { for (let i = 0; i < p.FPDFImageObj_GetImageFilterCount(image); i++) { const size = p.FPDFImageObj_GetImageFilter(image, i, 0, 0); if (size > 0 && size < 64) { const name = using(size, ptr => { p.FPDFImageObj_GetImageFilter(image, i, ptr, size); return String.fromCharCode(...m.HEAPU8.slice(ptr, ptr + size - 1)); }); if (/DCT|JPX/.test(name)) return true; } } return false; };
  /** The engine stores changed photos without compression; this keeps the file small. */
  async function shrinkPhoto(page: number, image: number, encode: EncodeJpeg): Promise<void> {
    const bitmap = p.FPDFImageObj_GetBitmap(image); if (!bitmap) return;
    let rgba: Uint8ClampedArray, width: number, height: number;
    try {
      width = p.FPDFBitmap_GetWidth(bitmap); height = p.FPDFBitmap_GetHeight(bitmap); const format = p.FPDFBitmap_GetFormat(bitmap), step = format === 1 ? 1 : format === 2 ? 3 : 4, stride = p.FPDFBitmap_GetStride(bitmap), start = p.FPDFBitmap_GetBuffer(bitmap); if (!start || width * height > 80_000_000) return;
      rgba = new Uint8ClampedArray(width * height * 4);
      for (let y = 0, to = 0; y < height; y++) for (let x = 0, from = start + y * stride; x < width; x++, from += step, to += 4) { rgba[to] = m.HEAPU8[step === 1 ? from : from + 2]!; rgba[to + 1] = m.HEAPU8[step === 1 ? from : from + 1]!; rgba[to + 2] = m.HEAPU8[from]!; rgba[to + 3] = 255; }
    } finally { p.FPDFBitmap_Destroy(bitmap); }
    const jpeg = await encode(rgba, width, height); setJpeg(page, image, jpeg);
  }
  function setJpeg(page: number, image: number, jpeg: Uint8Array): boolean { return using(jpeg.length + 8, ptr => { m.HEAPU8.set(jpeg, ptr + 8); m.setValue(ptr, page, 'i32'); return p.EPDFImageObj_SetJpeg(ptr, 1, image, ptr + 8, jpeg.length); }); }
  function drawBoxes(doc: number, page: number, areas: readonly Area[], style: RedactStyle, turn: number): void {
    const [r, g, b] = style.color, light = r * .3 + g * .59 + b * .11 < 140 ? 255 : 0;
    for (const area of areas) {
      const w = area.right - area.left, h = area.top - area.bottom, box = p.FPDFPageObj_CreateNewRect(area.left, area.bottom, w, h); if (!box) throw Error('A redaction box could not be drawn.');
      p.FPDFPageObj_SetFillColor(box, r, g, b, 255); p.FPDFPath_SetDrawMode(box, 1, false); p.FPDFPage_InsertObject(page, box);
      const across = turn % 2 ? h : w, high = turn % 2 ? w : h, label = style.label.trim(); if (!label || high < 6) continue;
      const text = p.FPDFPageObj_NewTextObj(doc, 'Helvetica', 100); if (!text) continue;
      const written = using((label.length + 1) * 2, ptr => { m.stringToUTF16(label, ptr, (label.length + 1) * 2); return p.FPDFText_SetText(text, ptr); }), natural = written ? boundsOf(text, unit) : null;
      if (!natural || natural.right <= natural.left) { p.FPDFPageObj_Destroy(text); continue; }
      const scale = Math.min(.12, high * .62 / 100, (across - 4) / (natural.right - natural.left)); if (scale * 100 < 4) { p.FPDFPageObj_Destroy(text); continue; }
      const angle = turn * Math.PI / 2, cos = Math.round(Math.cos(angle)) * scale, sin = Math.round(Math.sin(angle)) * scale, middle: Point = [(natural.left + natural.right) / 2, 35], shift = move([cos, sin, -sin, cos, 0, 0], middle);
      p.FPDFPageObj_Transform(text, cos, sin, -sin, cos, (area.left + area.right) / 2 - shift[0], (area.bottom + area.top) / 2 - shift[1]);
      p.FPDFPageObj_SetFillColor(text, light, light, light, 255); p.FPDFPage_InsertObject(page, text);
    }
  }
  /** Last resort for one page: a picture of the page without the marked areas, with the remaining text selectable behind it. */
  async function pageAsPicture(doc: number, page: number, areas: readonly Area[], encode: EncodeJpeg | undefined): Promise<void> {
    const { box, turn } = frame(page), w = box.right - box.left, h = box.top - box.bottom, scale = Math.min(200 / 72, 5000 / Math.max(w, h), Math.sqrt(12_000_000 / (w * h))), width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale)), data = render(page, width, height, (4 - turn) % 4);
    for (const area of areas) for (let y = Math.max(0, Math.floor((box.top - area.top) * scale) - 1); y < Math.min(height, Math.ceil((box.top - area.bottom) * scale) + 1); y++) for (let x = Math.max(0, Math.floor((area.left - box.left) * scale) - 1); x < Math.min(width, Math.ceil((area.right - box.left) * scale) + 1); x++) data.fill(255, (y * width + x) * 4, (y * width + x) * 4 + 4);
    for (let i = p.FPDFPage_CountObjects(page) - 1; i >= 0; i--) {
      const object = p.FPDFPage_GetObject(page, i), keep = p.FPDFPageObj_GetType(object) === TEXT && !clipHides(object, unit, areas);
      if (keep) { p.FPDFTextObj_SetTextRenderMode(object, 3); continue; }
      if (!p.FPDFPage_RemoveObject(page, object)) throw Error('A page could not be cleaned completely.');
      p.FPDFPageObj_Destroy(object);
    }
    const image = p.FPDFPageObj_NewImageObj(doc); let stored = false;
    if (encode) { const rgba = new Uint8ClampedArray(data.length); for (let i = 0; i < data.length; i += 4) { rgba[i] = data[i + 2]!; rgba[i + 1] = data[i + 1]!; rgba[i + 2] = data[i]!; rgba[i + 3] = 255; } stored = setJpeg(page, image, await encode(rgba, width, height)); }
    if (!stored) using(data.length, ptr => { m.HEAPU8.set(data, ptr); const bitmap = p.FPDFBitmap_CreateEx(width, height, 3, ptr, width * 4); try { if (!using(4, list => { m.setValue(list, page, 'i32'); return p.FPDFImageObj_SetBitmap(list, 1, image, bitmap); })) throw Error('A page picture could not be stored.'); } finally { p.FPDFBitmap_Destroy(bitmap); } });
    p.FPDFImageObj_SetMatrix(image, w, 0, 0, h, box.left, box.bottom);
    if (!p.FPDFPage_InsertObjectAtIndex(page, image, 0)) throw Error('A page picture could not be placed.');
  }
  async function onePage(doc: number, number: number, areas: Area[], style: RedactStyle, encode: EncodeJpeg | undefined, forced: boolean): Promise<PageOutcome & { changed: Area[] }> {
    const page = p.FPDF_LoadPage(doc, number - 1); if (!page) throw Error(`Page ${number} could not be opened.`);
    try {
      const before = lettersOf(page), hits = before.all.map(letter => areas.some(area => letterHit(letter, area, .05))), changed: Area[] = [...areas], removed: string[] = [];
      // Touching a letter removes all of it, so its whole box may change.
      before.all.forEach((letter, i) => { if (hits[i]) changed.push(letter.box); });
      for (const area of areas) { const words = before.all.map((letter, i) => ({ letter, i })).filter(({ letter }) => letterHit(letter, area, .05) || !visible(letter.code) && touches({ ...letter.box, right: letter.box.right + .1, top: letter.box.top + .1 }, area)).map(({ letter }) => letter.code ? String.fromCodePoint(letter.code) : '').join('').replace(/\s+/g, ' ').trim(); if (words) removed.push(words); }
      const shot = picture(page), photos: number[] = [], imageBoxes: Area[] = []; let asPicture = forced, reason = forced ? 'look' : '', pictures = 0, drawings = 0;
      const visit = (container: number, form: Matrix, nested: boolean): void => {
        const count = nested ? p.FPDFFormObj_CountObjects(container) : p.FPDFPage_CountObjects(page);
        for (let i = count - 1; i >= 0 && !asPicture; i--) {
          const object = nested ? p.FPDFFormObj_GetObject(container, i) : p.FPDFPage_GetObject(page, i), type = p.FPDFPageObj_GetType(object);
          if (type === FORM) { visit(object, times(matrixOf(object), form), true); continue; }
          const bounds = boundsOf(object, form); if (!areas.some(area => touches(bounds, area))) continue;
          if (type !== TEXT && clipHides(object, form, areas)) { asPicture = true; reason = 'clip'; return; }
          if (type === IMAGE) { pictures++; imageBoxes.push(bounds); if (!nested && isPhoto(object) && !p.FPDFPageObj_HasTransparency(object)) photos.push(object); }
          else if (type === PATH) {
            const parts = readPath(p.FPDFPath_CountSegments(object), k => p.FPDFPath_GetPathSegment(object, k), times(matrixOf(object), form)), verdict = judgePath(parts, areas);
            if (verdict.action === 'keep') continue;
            drawings++; if (verdict.action === 'picture') { asPicture = true; reason = 'curve'; return; }
            const gone = verdict.action === 'part' ? parts.filter((_, k) => !verdict.keep[k]) : parts, wide = (floats(1, ptr => p.FPDFPageObj_GetStrokeWidth(object, ptr))?.[0] ?? 0) + 1;
            changed.push(...gone.map(({ box }) => ({ left: box.left - wide, right: box.right + wide, bottom: box.bottom - wide, top: box.top + wide })));
            if (verdict.action === 'part') { if (nested || !rebuild(page, object, i, parts.filter((_, k) => verdict.keep[k]))) { asPicture = true; reason = 'part'; return; } }
            else if (nested ? p.FPDFFormObj_RemoveObject(container, object) : p.FPDFPage_RemoveObject(page, object)) p.FPDFPageObj_Destroy(object);
            else { asPicture = true; return; }
          } else if (type !== TEXT && type !== SHADING) { asPicture = true; reason = 'type'; return; }
        }
      };
      visit(page, unit, false);
      for (const area of areas) {
        const done = using(16, ptr => { [area.left, area.top, area.right, area.bottom].forEach((value, i) => m.setValue(ptr + i * 4, value, 'float')); return p.EPDFText_RedactInRect(page, ptr, true, false); });
        if (!done && imageBoxes.some(box => touches(box, area))) { asPicture = true; reason ||= 'engine'; }
      }
      for (let i = 0; i < p.FPDFPage_CountObjects(page); i++) dropSpokenText(p.FPDFPage_GetObject(page, i));
      if (!asPicture) {
        if (!p.FPDFPage_GenerateContent(page)) throw Error(`Page ${number} could not be rewritten.`);
        if (lettersOf(page).all.some(letter => areas.some(area => letterHit(letter, area, .3)))) { asPicture = true; reason = 'text'; }
        else if (!restUnchanged(shot, picture(page), changed)) { asPicture = true; reason = 'look'; }
      }
      if (asPicture) {
        await pageAsPicture(doc, page, areas, encode);
        if (!p.FPDFPage_GenerateContent(page) || lettersOf(page).all.some(letter => areas.some(area => letterHit(letter, area, .3)))) {
          // Text that the engine cannot take apart leaves the page completely.
          for (let i = p.FPDFPage_CountObjects(page) - 1; i >= 0; i--) { const object = p.FPDFPage_GetObject(page, i); if (p.FPDFPageObj_GetType(object) === TEXT && p.FPDFPage_RemoveObject(page, object)) p.FPDFPageObj_Destroy(object); }
        }
      } else if (encode) for (const photo of photos) await shrinkPhoto(page, photo, encode);
      drawBoxes(doc, page, areas, style, frame(page).turn);
      if (!p.FPDFPage_GenerateContent(page)) throw Error(`Page ${number} could not be rewritten.`);
      return { page: number, removed, letters: hits.filter(Boolean).length, pictures, drawings, asPicture, reason, changed };
    } finally { p.FPDF_ClosePage(page); }
  }
  function save(doc: number): Uint8Array {
    const writer = p.PDFiumExt_OpenFileWriter(); if (!writer) throw Error('Could not create the redacted PDF.');
    try {
      if (!p.FPDF_SaveAsCopy(doc, writer, 2)) throw Error('Could not save the redacted PDF.');
      const size = p.PDFiumExt_GetFileWriterSize(writer); if (size < 8 || size > 400 * 1024 * 1024) throw Error('The redacted PDF is too large to save on this device.');
      return using(size, ptr => { if (!p.PDFiumExt_GetFileWriterData(writer, ptr, size)) throw Error('Could not read the redacted PDF.'); return m.HEAPU8.slice(ptr, ptr + size); });
    } finally { p.PDFiumExt_CloseFileWriter(writer); }
  }
  /** Opens the finished file again: nothing may be left in the marked areas. Also finds the same words elsewhere. */
  function check(bytes: Uint8Array, marks: ReadonlyMap<number, Area[]>, words: readonly string[], drawn: boolean): { text: string; pages: number[] }[] {
    const ptr = alloc(bytes.length); let doc = 0;
    try {
      m.HEAPU8.set(bytes, ptr); doc = p.FPDF_LoadMemDocument(ptr, bytes.length, ''); if (!doc) throw Error('The redacted PDF could not be checked.');
      const found = new Map<string, number[]>();
      for (let number = 1; number <= p.FPDF_GetPageCount(doc); number++) {
        const areas = marks.get(number); if (!areas && !words.length) continue;
        const page = p.FPDF_LoadPage(doc, number - 1); if (!page) continue;
        try {
          const { all, text } = lettersOf(page);
          if (areas && !drawn && all.some(letter => areas.some(area => letterHit(letter, area, .3)))) throw Error(`Page ${number} still had text in a marked area, so no file was created. Choose "Pages as pictures" for this document.`);
          const plain = text.replace(/\s+/g, ' ').toLocaleLowerCase();
          for (const word of words) if (plain.includes(word.toLocaleLowerCase())) found.set(word, [...found.get(word) ?? [], number]);
        } finally { p.FPDF_ClosePage(page); }
      }
      return [...found].map(([text, pages]) => ({ text, pages }));
    } finally { if (doc) p.FPDF_CloseDocument(doc); free(ptr); }
  }
  /** Compares the finished file with the original: apart from the marks, every page has to look the same. */
  function differing(source: number, size: number, bytes: Uint8Array, pages: readonly { page: number; asPicture: boolean; changed: readonly Area[] }[]): number[] {
    const ptr = alloc(bytes.length); let before = 0, after = 0;
    try {
      m.HEAPU8.set(bytes, ptr); before = p.FPDF_LoadMemDocument(source, size, ''); after = p.FPDF_LoadMemDocument(ptr, bytes.length, ''); if (!before || !after) throw Error('The redacted PDF could not be checked.');
      return pages.filter(({ page, asPicture, changed }) => {
        if (asPicture) return false; const a = p.FPDF_LoadPage(before, page - 1), b = p.FPDF_LoadPage(after, page - 1);
        try { return !a || !b || !restUnchanged(picture(a), picture(b), changed); } finally { if (a) p.FPDF_ClosePage(a); if (b) p.FPDF_ClosePage(b); }
      }).map(({ page }) => page);
    } finally { if (before) p.FPDF_CloseDocument(before); if (after) p.FPDF_CloseDocument(after); free(ptr); }
  }
  return {
    contents(source, visit) {
      const ptr = alloc(source.length); let doc = 0;
      try {
        m.HEAPU8.set(source, ptr); doc = p.FPDF_LoadMemDocument(ptr, source.length, ''); if (!doc) throw Error('This PDF could not be read. Try Repair PDF first.');
        for (let number = 1; number <= p.FPDF_GetPageCount(doc); number++) {
          const page = p.FPDF_LoadPage(doc, number - 1); if (!page) continue; const shapes: PageContents['shapes'] = [];
          const walk = (container: number, form: Matrix, nested: boolean): void => {
            const count = nested ? p.FPDFFormObj_CountObjects(container) : p.FPDFPage_CountObjects(page);
            for (let i = 0; i < count && shapes.length < 20000; i++) {
              const object = nested ? p.FPDFFormObj_GetObject(container, i) : p.FPDFPage_GetObject(page, i), type = p.FPDFPageObj_GetType(object);
              if (type === FORM) walk(object, times(matrixOf(object), form), true); else if (type === PATH) shapes.push(...readPath(p.FPDFPath_CountSegments(object), k => p.FPDFPath_GetPathSegment(object, k), times(matrixOf(object), form)).map(part => ({ box: part.box, plain: part.simple })));
            }
          };
          try { walk(page, unit, false); visit(number, { letters: lettersOf(page).all.flatMap(({ code, box }) => code && box.right > box.left ? [{ char: String.fromCodePoint(code), box }] : []), shapes }); } finally { p.FPDF_ClosePage(page); }
        }
      } finally { if (doc) p.FPDF_CloseDocument(doc); free(ptr); }
    },
    find(source, match, limit) {
      const ptr = alloc(source.length), list: { page: number; areas: Area[] }[] = []; let doc = 0, count = 0;
      try {
        m.HEAPU8.set(source, ptr); doc = p.FPDF_LoadMemDocument(ptr, source.length, ''); if (!doc) throw Error('This PDF could not be searched. Try Repair PDF first.');
        for (let number = 1; number <= p.FPDF_GetPageCount(doc) && count < limit; number++) {
          const page = p.FPDF_LoadPage(doc, number - 1); if (!page) continue;
          try {
            const { all, text } = lettersOf(page), starts: number[] = []; let at = 0; for (const letter of all) { starts.push(at); at += letter.code > 0xFFFF ? 2 : 1; }
            const areas: Area[] = [];
            for (const [from, to] of match(text)) {
              let line: Area | null = null;
              all.forEach((letter, i) => {
                if (starts[i]! < from || starts[i]! >= to || !visible(letter.code) || letter.box.right <= letter.box.left) return; const { box } = letter;
                // A match can continue on the next line, also on turned pages.
                const near: boolean = !!line && (Math.min(line.top, box.top) - Math.max(line.bottom, box.bottom) > -2 && box.left - line.right < 60 && line.left - box.right < 60 || Math.min(line.right, box.right) - Math.max(line.left, box.left) > -2 && box.bottom - line.top < 12 && line.bottom - box.top < 12 && Math.abs(box.left - line.left) < 6);
                if (line && near) { line.left = Math.min(line.left, box.left); line.right = Math.max(line.right, box.right); line.bottom = Math.min(line.bottom, box.bottom); line.top = Math.max(line.top, box.top); } else { line = { ...box }; areas.push(line); }
              });
              if (++count >= limit) break;
            }
            if (areas.length) list.push({ page: number, areas });
          } finally { p.FPDF_ClosePage(page); }
        }
        return list;
      } finally { if (doc) p.FPDF_CloseDocument(doc); free(ptr); }
    },
    async redact(source, marks, style, encode, progress) {
      const ptr = alloc(source.length), forced = new Set<number>(), order = [...marks].sort((a, b) => a[0] - b[0]);
      try {
        m.HEAPU8.set(source, ptr);
        for (;;) {
          const doc = p.FPDF_LoadMemDocument(ptr, source.length, ''), pages: (PageOutcome & { changed: Area[] })[] = []; let bytes: Uint8Array, done = 0; if (!doc) throw Error('This PDF could not be opened for redaction. Try Repair PDF first.');
          try { for (const [number, areas] of order) { progress(done++, marks.size); pages.push(await onePage(doc, number, areas, style, encode, forced.has(number))); } bytes = save(doc); } finally { p.FPDF_CloseDocument(doc); }
          // A page that the engine cannot write correctly is done again as a picture, and nobody gets a damaged page.
          const damaged = differing(ptr, source.length, bytes, pages).filter(number => !forced.has(number)); if (damaged.length) { damaged.forEach(number => forced.add(number)); continue; }
          const words = [...new Set(pages.flatMap(page => page.removed).filter(text => text.length >= 4 && text.length <= 200 && /[\p{L}\p{N}]{3}/u.test(text)))].slice(0, 300);
          return { bytes, pages: pages.map(({ changed: _, ...page }) => page), leftover: check(bytes, marks, words, !!style.label.trim()) };
        }
      } finally { free(ptr); }
    }
  };
}
