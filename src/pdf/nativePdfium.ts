import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import fontkit from '@pdf-lib/fontkit';
import { checkText } from './directEdit';
import { toDisplay, type PageFrame, type Rect } from './editModel';
import { similarFont, type EditFont } from './editFonts';
import { buildParagraphs, flowText, styleText, textRect, type PageShapes } from './nativeParagraphs';
import { nativeEditError, validateNativePlan, type NativeInspection, type NativeLayoutChange, type NativeObject, type NativeParagraph, type ParagraphChange, type ResolvedNativePlan } from './nativeModel';

export interface NativePdfium {
  inspect(source: Uint8Array, page: number, frame: PageFrame): Promise<NativeInspection>;
  apply(source: Uint8Array, plan: ResolvedNativePlan, frames: PageFrame[], font?: Uint8Array): Promise<Uint8Array>;
  /** Look-alike fonts that the changed paragraphs could need. */
  editFonts(source: Uint8Array, plan: ResolvedNativePlan, frames: PageFrame[]): Promise<EditFont[]>;
  applyWithLayout(source: Uint8Array, plan: ResolvedNativePlan, frames: PageFrame[], font?: Uint8Array, fonts?: Map<EditFont, Uint8Array>): Promise<{ bytes: Uint8Array; layout: NativeLayoutChange }>;
}
/** The document's own font could not store the new letters, although it lists them. */
class FontMapError extends Error { constructor(readonly paragraph: string) { super('font map'); } }
// Keep the small memory contract explicit: the SDK's ambient Emscripten types
// are dev-only and should not become an implicit runtime dependency.
interface Memory {
  HEAPU8: Uint8Array;
  wasmExports: { malloc(size: number): number; free(ptr: number): void };
  getValue(ptr: number, type: string): number;
  setValue(ptr: number, value: number, type: string): void;
  UTF16ToString(ptr: number, maxBytes?: number): string;
  UTF8ToString(ptr: number, maxBytes?: number): string;
  stringToUTF16(value: string, ptr: number, maxBytes: number): void;
}
const standardFonts = /^(Helvetica|Times-(Roman|Bold|Italic|BoldItalic)|Courier)(-(Bold|Oblique|BoldOblique))?$/;
async function fingerprint(source: Uint8Array): Promise<string> {
  if (!source.length || source.length > 150 * 1024 * 1024) throw nativeEditError('Choose a PDF up to 150 MB.');
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', source.slice().buffer))].map(v => v.toString(16).padStart(2, '0')).join('');
}

export async function createNativePdfium(wasmBinary: Uint8Array): Promise<NativePdfium> {
  const p: WrappedPdfiumModule = await init({ wasmBinary });
  p.PDFiumExt_Init();
  const m = p.pdfium as unknown as Memory;
  const alloc = (n: number): number => {
    const ptr = m.wasmExports.malloc(n);
    if (!ptr) throw nativeEditError('The local PDF engine ran out of memory.');
    return ptr;
  };
  const free = (ptr: number): void => m.wasmExports.free(ptr);
  function withDocument<T>(source: Uint8Array, run: (doc: number) => T): T {
    if (!source.length || source.length > 150 * 1024 * 1024) throw nativeEditError('Choose a PDF up to 150 MB.');
    const ptr = alloc(source.length);
    let doc = 0;
    try {
      m.HEAPU8.set(source, ptr);
      doc = p.FPDF_LoadMemDocument(ptr, source.length, '');
      if (!doc) throw nativeEditError('This source PDF could not be opened for content editing.');
      if (p.FPDF_GetSignatureCount(doc) > 0) throw nativeEditError('Signed PDFs cannot be changed with the source editor. Use an unsigned original.');
      return run(doc);
    } finally { if (doc) p.FPDF_CloseDocument(doc); free(ptr); }
  }
  function withPage<T>(doc: number, pageNumber: number, run: (page: number, text: number) => T): T {
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > p.FPDF_GetPageCount(doc)) throw nativeEditError('The source page does not exist.');
    const page = p.FPDF_LoadPage(doc, pageNumber - 1);
    if (!page) throw nativeEditError('The source page could not be opened.');
    let text = 0;
    try { text = p.FPDFText_LoadPage(page); if (!text) throw nativeEditError('The source text could not be inspected.'); return run(page, text); }
    finally { if (text) p.FPDFText_ClosePage(text); p.FPDF_ClosePage(page); }
  }
  function floats(count: number, run: (ptr: number) => void): number[] {
    const ptr = alloc(count * 4);
    try { m.HEAPU8.fill(0, ptr, ptr + count * 4); run(ptr); return Array.from({length: count}, (_, i) => m.getValue(ptr + i * 4, 'float')); }
    finally { free(ptr); }
  }
  function sourceText(object: number, textPage: number): string {
    const size = p.FPDFTextObj_GetText(object, textPage, 0, 0);
    if (!size || size > 20002) return '';
    const ptr = alloc(size);
    try { p.FPDFTextObj_GetText(object, textPage, ptr, size); return m.UTF16ToString(ptr, size); }
    finally { free(ptr); }
  }
  function fontName(object: number): string {
    const font = p.FPDFTextObj_GetFont(object), size = p.FPDFFont_GetBaseFontName(font, 0, 0);
    if (!size || size > 1024) return 'Unknown font';
    const ptr = alloc(size);
    try { p.FPDFFont_GetBaseFontName(font, ptr, size); return m.UTF8ToString(ptr, size); }
    finally { free(ptr); }
  }
  function matrix(object: number): number[] {
    return floats(6, ptr => { if (!p.FPDFPageObj_GetMatrix(object, ptr)) throw nativeEditError('This source object has no usable transform.'); });
  }
  function describe(object: number, index: number, pageNumber: number, textPage: number, frame: PageFrame): NativeObject {
    const type = p.FPDFPageObj_GetType(object), kind = type === 1 ? 'text' : type === 3 ? 'image' : 'other';
    const bounds = floats(4, ptr => { if (!p.FPDFPageObj_GetBounds(object, ptr, ptr + 4, ptr + 8, ptr + 12)) throw nativeEditError('Could not inspect source object bounds.'); });
    const a = toDisplay(frame, bounds[0]!, bounds[1]!), b = toDisplay(frame, bounds[2]!, bounds[3]!);
    const rect = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
    let reason: string | undefined;
    const transform = matrix(object);
    let style: NativeObject['style'];
    if (kind === 'other') reason = type === 5 ? 'Grouped content: edit the original authoring file.' : 'This source object type is not editable yet.';
    // PDFium returns an empty clip handle with CountPaths=-1 for no clip.
    // CountPaths=0 can contain inherited TEXT clips; testing >0 loses them.
    else if (p.FPDFClipPath_CountPaths(p.FPDFPageObj_GetClipPath(object)) >= 0 && !(kind === 'text' && insideClip(object, bounds))) reason = 'Clipped content: edit the original authoring file.';
    else if (kind === 'image' && p.FPDFPageObj_HasTransparency(object)) reason = 'Source image transparency or blend effects cannot be preserved safely yet. Edit the original authoring file.';
    else if (transform.some(v => !Number.isFinite(v)) || Math.abs(transform[0]! * transform[3]! - transform[1]! * transform[2]!) < 1e-6) reason = 'This source object has an unsupported transform.';
    else if (kind === 'text' && (p.FPDFTextObj_GetTextRenderMode(object) !== 0 || Math.abs(transform[1]!) > 1e-6 || Math.abs(transform[2]!) > 1e-6)) reason = 'Rotated, stroked or invisible source text is not supported yet.';
    const text = kind === 'text' ? sourceText(object, textPage) : undefined;
    if (kind === 'text' && !text) reason = 'This source text has no reliable character mapping.';
    // Text keeps its tags when it is changed. Text with a separate spoken version would contradict it, and new images lose their tags.
    if (kind === 'image' && p.FPDFPageObj_CountMarks(object) || kind === 'text' && marksOf(object).some(mark => mark.fixed)) reason = 'Tagged source content is not editable without rebuilding its accessibility structure.';
    if (kind === 'text' && !reason) {
      if (transform[3]! <= 0 || transform[0]! <= 0) reason = 'Rotated, stroked or invisible source text is not supported yet.';
      else {
        const font = p.FPDFTextObj_GetFont(object), name = fontName(object), flags = p.FPDFFont_GetFlags(font), size = fontSize(object) * transform[3]!, fill = fillColor(object);
        if (size > 0 && fill) style = { x: transform[4]!, y: transform[5]!, width: Math.max(.1, bounds[2]! - transform[4]!), size, bold: /bold|black|heavy|semibold|demi/i.test(name) || p.FPDFFont_GetWeight(font) >= 650, italic: /italic|oblique/i.test(name) || flags >= 0 && (flags & 64) !== 0, serif: flags >= 0 && (flags & 2) !== 0, mono: flags >= 0 && (flags & 1) !== 0, color: '#' + fill.slice(0, 3).map(v => v.toString(16).padStart(2, '0')).join('') };
      }
    }
    return { id: `${pageNumber}:${index}`, page: pageNumber, kind, rect, ...(text !== undefined ? {text, font: fontName(object)} : {}), editable: !reason, ...(style ? {style} : {}), ...(reason ? {reason} : {}) };
  }
  function insideClip(object: number, bounds: number[]): boolean {
    const clip = p.FPDFPageObj_GetClipPath(object), paths = p.FPDFClipPath_CountPaths(clip); if (paths < 1 || paths > 20) return false;
    for (let i = 0; i < paths; i++) {
      const count = p.FPDFClipPath_CountPathSegments(clip, i), xs: number[] = [], ys: number[] = []; if (count < 4 || count > 6) return false;
      for (let k = 0; k < count; k++) { const [x, y] = floats(2, ptr => { if (!p.FPDFPathSegment_GetPoint(p.FPDFClipPath_GetPathSegment(clip, i, k), ptr, ptr + 4)) throw nativeEditError('Could not inspect the clipping area.'); }) as [number, number]; xs.push(x); ys.push(y); }
      // Only plain rectangles that leave the whole text visible.
      if (new Set(xs.map(x => Math.round(x * 10))).size !== 2 || new Set(ys.map(y => Math.round(y * 10))).size !== 2) return false;
      if (Math.min(...xs) > bounds[0]! + .5 || Math.max(...xs) < bounds[2]! - .5 || Math.min(...ys) > bounds[1]! + .5 || Math.max(...ys) < bounds[3]! - .5) return false;
    }
    return true;
  }
  function fontSize(object: number): number { return floats(1, ptr => { if (!p.FPDFTextObj_GetFontSize(object, ptr)) throw nativeEditError('Could not read the source font size.'); })[0]!; }
  function fillColor(object: number): number[] | null {
    const ptr = alloc(16);
    try { return p.FPDFPageObj_GetFillColor(object, ptr, ptr + 4, ptr + 8, ptr + 12) ? [0, 4, 8, 12].map(at => m.getValue(ptr + at, 'i32') & 255) : null; } finally { free(ptr); }
  }
  type TextStyle = { object: number; item: NativeObject; font: number; name: EditFont; size: number; stretch: number; fill: number[]; marks: Mark[]; substitute: boolean; space: boolean };
  type Mark = { name: string; numbers: [string, number][]; texts: [string, string][]; fixed: boolean };
  /** Structure tags of an object. `fixed` marks hold replacement text or data that cannot be copied. */
  function marksOf(object: number): Mark[] {
    const count = p.FPDFPageObj_CountMarks(object), list: Mark[] = []; if (count <= 0) return list;
    const ptr = alloc(1032), read = (run: (buffer: number, size: number, length: number) => boolean): string => { m.HEAPU8.fill(0, ptr, ptr + 1032); return run(ptr, 1024, ptr + 1024) ? m.UTF16ToString(ptr, 1024) : ''; };
    try {
      for (let i = 0; i < count; i++) {
        const mark = p.FPDFPageObj_GetMark(object, i), item: Mark = { name: read((b, s, l) => p.FPDFPageObjMark_GetName(mark, b, s, l)), numbers: [], texts: [], fixed: false }; if (!item.name) item.fixed = true;
        for (let k = 0; k < p.FPDFPageObjMark_CountParams(mark); k++) {
          const key = read((b, s, l) => p.FPDFPageObjMark_GetParamKey(mark, k, b, s, l)), type = p.FPDFPageObjMark_GetParamValueType(mark, key);
          if (/^(ActualText|Alt|E)$/.test(key)) item.fixed = true;
          else if (type === 2 && p.FPDFPageObjMark_GetParamIntValue(mark, key, ptr)) item.numbers.push([key, m.getValue(ptr, 'i32')]);
          else if (type === 3) item.texts.push([key, read((b, s, l) => p.FPDFPageObjMark_GetParamStringValue(mark, key, b, s, l))]);
          else item.fixed = true;
        }
        list.push(item);
      }
    } finally { free(ptr); }
    return list;
  }
  function copyMarks(doc: number, marks: readonly Mark[], object: number): void {
    for (const mark of marks) {
      const added = p.FPDFPageObj_AddMark(object, mark.name); if (!added) throw nativeEditError('Could not keep the structure tags of this text.');
      for (const [key, value] of mark.numbers) if (!p.FPDFPageObjMark_SetIntParam(doc, object, added, key, value)) throw nativeEditError('Could not keep the structure tags of this text.');
      for (const [key, value] of mark.texts) if (!p.FPDFPageObjMark_SetStringParam(doc, object, added, key, value)) throw nativeEditError('Could not keep the structure tags of this text.');
    }
  }
  function glyphWidth(font: number, char: string, size: number): number { return floats(1, ptr => { p.FPDFFont_GetGlyphWidth(font, char.codePointAt(0)!, size, ptr); })[0]!; }
  /** Grey picture of a page, used to prove that an edit left the rest of the page alone. */
  function picture(page: number): { width: number; height: number; grey: Uint8Array; scale: number } {
    const w = p.FPDF_GetPageWidthF(page), h = p.FPDF_GetPageHeightF(page), scale = Math.min(1.2, 1600 / Math.max(w, h, 1)), width = Math.max(1, Math.round(w * scale)), height = Math.max(1, Math.round(h * scale)), ptr = alloc(width * height * 4); let bitmap = 0;
    try {
      m.HEAPU8.fill(255, ptr, ptr + width * height * 4); bitmap = p.FPDFBitmap_CreateEx(width, height, 3, ptr, width * 4); if (!bitmap) throw nativeEditError('The edited page could not be checked.');
      p.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, 0);
      const grey = new Uint8Array(width * height); for (let i = 0, at = ptr; i < grey.length; i++, at += 4) grey[i] = (m.HEAPU8[at]! * 29 + m.HEAPU8[at + 1]! * 150 + m.HEAPU8[at + 2]! * 77) >> 8;
      return { width, height, grey, scale };
    } finally { if (bitmap) p.FPDFBitmap_Destroy(bitmap); free(ptr); }
  }
  /** Compares two pictures outside the changed areas. Rewriting a page may shift edges by a fraction of a pixel. */
  function onlyChanged(before: ReturnType<typeof picture>, after: ReturnType<typeof picture>, areas: readonly Rect[]): boolean {
    const { width, height, scale } = before; if (after.width !== width || after.height !== height) return false;
    const skip = new Uint8Array(width * height);
    for (const area of areas) for (let y = Math.max(0, Math.floor((area.y - 4) * scale)); y < Math.min(height, Math.ceil((area.y + area.height + 4) * scale)); y++) skip.fill(1, y * width + Math.max(0, Math.floor((area.x - 4) * scale)), y * width + Math.max(0, Math.min(width, Math.ceil((area.x + area.width + 4) * scale))));
    let different = 0; const limit = Math.max(30, width * height * .00006);
    const near = (a: Uint8Array, b: Uint8Array, x: number, y: number): number => { const value = a[y * width + x]!; let least = 255; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < width && ny < height) least = Math.min(least, Math.abs(value - b[ny * width + nx]!)); } return least; };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const at = y * width + x; if (skip[at] || Math.abs(before.grey[at]! - after.grey[at]!) < 70) continue; if (Math.max(near(before.grey, after.grey, x, y), near(after.grey, before.grey, x, y)) > 70 && ++different > limit) return false; }
    return true;
  }
  function setText(object: number, text: string): void {
    const bytes = (text.length + 1) * 2, ptr = alloc(bytes);
    try { m.stringToUTF16(text, ptr, bytes); if (!p.FPDFText_SetText(object, ptr)) throw nativeEditError('The source font cannot encode this replacement. Choose the DocFlow font explicitly.'); }
    finally { free(ptr); }
  }
  function save(doc: number): Uint8Array {
    const writer = p.PDFiumExt_OpenFileWriter();
    if (!writer) throw nativeEditError('Could not create the local PDF writer.');
    try {
      if (!p.FPDF_SaveAsCopy(doc, writer, 2)) throw nativeEditError('Could not save the edited source PDF.');
      const size = p.PDFiumExt_GetFileWriterSize(writer);
      if (size < 8 || size > 250 * 1024 * 1024) throw nativeEditError('The saved PDF exceeds the output budget.');
      const ptr = alloc(size);
      try { if (!p.PDFiumExt_GetFileWriterData(writer, ptr, size)) throw nativeEditError('Could not read the saved PDF.'); return m.HEAPU8.slice(ptr, ptr + size); }
      finally { free(ptr); }
    } finally { p.PDFiumExt_CloseFileWriter(writer); }
  }
  return {
    async inspect(source, pageNumber, frame) {
      const hash = await fingerprint(source);
      return withDocument(source, doc => withPage(doc, pageNumber, (page, text) => {
        const count = p.FPDFPage_CountObjects(page);
        if (count > 10000) throw nativeEditError('This page exceeds the 10,000 source-object inspection limit.');
        const objects = Array.from({length: count}, (_, i) => describe(p.FPDFPage_GetObject(page, i), i, pageNumber, text, frame));
        return { fingerprint: hash, page: pageNumber, frame, objects, paragraphs: buildParagraphs(objects, frame, shapesOf(page)) };
      }));
    },
    async apply(source, plan, frames, fontBytes) { return (await rewrite(source, plan, frames, fontBytes, new Map())).bytes; },
    async editFonts(source, plan, frames) {
      validateNativePlan(plan);
      const pages = [...new Set(plan.edits.filter(edit => edit.kind === 'paragraph').map(edit => Number(edit.id.split(':')[0])))]; if (!pages.length) return [];
      return withDocument(source, doc => [...new Set(pages.flatMap(number => withPage(doc, number, (page, text) => {
        const objects = Array.from({length: p.FPDFPage_CountObjects(page)}, (_, i) => describe(p.FPDFPage_GetObject(page, i), i, number, text, frames[number - 1]!)), changed = new Set(plan.edits.map(edit => edit.id));
        const ids = new Set(buildParagraphs(objects, frames[number - 1]!, shapesOf(page)).filter(paragraph => changed.has(paragraph.id)).flatMap(paragraph => paragraph.ids));
        return objects.filter(object => ids.has(object.id) && object.style).map(object => similarFont({ name: object.font ?? '', ...object.style! }));
      })))]);
    },
    applyWithLayout: (source, plan, frames, fontBytes, fonts = new Map()) => rewrite(source, plan, frames, fontBytes, fonts),
  };
  async function rewrite(source: Uint8Array, plan: ResolvedNativePlan, frames: PageFrame[], fontBytes: Uint8Array | undefined, fonts: Map<EditFont, Uint8Array>): Promise<{ bytes: Uint8Array; layout: NativeLayoutChange }> {
      validateNativePlan(plan);
      if (await fingerprint(source) !== plan.fingerprint) throw nativeEditError('The source fingerprint changed. Reopen the original PDF.');
      // When a source font turns out to store new letters wrongly, that paragraph is written again with a look-alike.
      for (let attempt = 0; ; attempt++) {
        try { return run(source, plan, frames, fontBytes, fonts); }
        catch (error) {
          if (!(error instanceof FontMapError)) throw error;
          const edit = plan.edits.find(item => item.id === error.paragraph);
          if (attempt > 40 || !edit || edit.kind !== 'paragraph' || edit.font === 'similar') throw nativeEditError('The saved text could not be read back correctly. The original stays unchanged.');
          plan = { ...plan, edits: plan.edits.map(item => item === edit ? { ...edit, font: 'similar' as const } : item) };
        }
      }
  }
  function run(source: Uint8Array, plan: ResolvedNativePlan, frames: PageFrame[], fontBytes: Uint8Array | undefined, fonts: Map<EditFont, Uint8Array>): { bytes: Uint8Array; layout: NativeLayoutChange } {
      const layout: NativeLayoutChange = { paragraphs: {}, moved: {}, substituted: [], crowded: [] }, expected = new Map<number, { index: number; text: string; paragraph?: string }[]>(), pictures = new Map<number, { before: ReturnType<typeof picture>; areas: Rect[] }>();
      const output = withDocument(source, doc => {
        const loaded = new Map<EditFont, { font: number; ptr: number; chars: Set<number> }>();
        const similar = (name: EditFont): { font: number; chars: Set<number> } => {
          const known = loaded.get(name); if (known) return known;
          const bytes = fonts.get(name); if (!bytes?.length || bytes.length > 2 * 1024 * 1024) throw nativeEditError('The matching font could not be loaded. Reconnect and try again.');
          const face = fontkit.create(bytes); if (!('characterSet' in face)) throw nativeEditError('The matching font is damaged.');
          const ptr = alloc(bytes.length); m.HEAPU8.set(bytes, ptr); const font = p.FPDFText_LoadFont(doc, ptr, bytes.length, 2, true);
          if (!font) { free(ptr); throw nativeEditError('The matching font could not be loaded.'); }
          const item = { font, ptr, chars: new Set(face.characterSet) }; loaded.set(name, item); return item;
        };
        if (frames.length !== p.FPDF_GetPageCount(doc) || frames.length > 1000) throw nativeEditError('The source page frames do not match.');
        let fallbackFont = 0, fontPtr = 0;
        try {
          if (plan.edits.some(e => e.kind === 'text' && e.font === 'docflow')) {
            if (!fontBytes?.length || fontBytes.length > 8 * 1024 * 1024) throw nativeEditError('The DocFlow source font is missing or too large.');
            const font = fontkit.create(fontBytes);
            if (!('characterSet' in font)) throw nativeEditError('The source font must contain one font face.');
            for (const edit of plan.edits) if (edit.kind === 'text' && edit.font === 'docflow') {
              try { checkText(edit.text, new Set(font.characterSet)); }
              catch (error) { throw nativeEditError(error instanceof Error ? error.message : 'The selected font does not support this text.'); }
            }
            fontPtr = alloc(fontBytes.length); m.HEAPU8.set(fontBytes, fontPtr);
            fallbackFont = p.FPDFText_LoadFont(doc, fontPtr, fontBytes.length, 2, true);
            if (!fallbackFont) throw nativeEditError('The DocFlow source font could not be loaded.');
          }
          const pageNumbers = [...new Set(plan.edits.map(e => Number(e.id.split(':')[0])))];
          for (const number of pageNumbers) withPage(doc, number, (page, textPage) => {
            const frame = frames[number - 1]!, areas: Rect[] = [], texts = new Map<number, { text: string; paragraph?: string }>();
            pictures.set(number, { before: picture(page), areas });
            const pageEdits = plan.edits.filter(e => Number(e.id.split(':')[0]) === number), rewrites = pageEdits.filter((e): e is ParagraphChange => e.kind === 'paragraph');
            const objects = rewrites.length ? Array.from({length: p.FPDFPage_CountObjects(page)}, (_, i) => describe(p.FPDFPage_GetObject(page, i), i, number, textPage, frame)) : [], live = objects.map((_, i) => p.FPDFPage_GetObject(page, i)), paragraphs = rewrites.length ? buildParagraphs(objects, frame, shapesOf(page)) : [];
            /** Writes changed paragraphs from top to bottom, so that each one starts where the text above has left it. */
            const rewriteParagraphs = (edits: ParagraphChange[]): void => {
              const shift = new Map<string, number>(), fontOf = objects.map((object, i) => object.kind === 'text' && live[i] ? p.FPDFTextObj_GetFont(live[i]!) : 0), position = (id: string): number => Number(id.split(':')[1]);
              const work = edits.map(edit => { const paragraph = paragraphs.find(item => item.id === edit.id); if (!paragraph) throw nativeEditError('This paragraph no longer exists. Reopen the original PDF.'); if (!paragraph.editable) throw nativeEditError(paragraph.reason); return { edit, paragraph }; }).sort((a, b) => b.paragraph.baseline - a.paragraph.baseline);
              for (const { edit, paragraph } of work) {
                if (paragraph.ids.some(id => pageEdits.some(other => other.id === id && other !== edit))) throw nativeEditError('Undo the other change to this text first.');
                const styles = new Map(paragraph.ids.map(id => { const object = live[position(id)]!, item = objects[position(id)]!, transform = matrix(object), font = p.FPDFTextObj_GetFont(object); if (p.FPDFPageObj_HasTransparency(object)) throw nativeEditError('Text with transparency or blend effects cannot be rearranged yet. Edit the original authoring file.'); return [id, { object, item, font, name: similarFont({ name: item.font ?? '', ...item.style! }), size: item.style!.size, stretch: transform[0]! / transform[3]!, fill: fillColor(object)!, marks: marksOf(object), substitute: edit.font === 'similar', space: true }] as [string, TextStyle]; }));
                // Lines with the same look are written together instead of piece by piece.
                const looks = new Map<string, string>(), same = new Map([...styles].map(([id, style]) => { const look = JSON.stringify([style.font, style.size, style.stretch, style.fill, style.marks]); if (!looks.has(look)) looks.set(look, id); return [id, looks.get(look)!]; }));
                const scale = edit.size ? edit.size / paragraph.size : 1, offset = shift.get(paragraph.id) ?? 0, chars = styleText(paragraph, edit.text).map(char => ({ ...char, id: same.get(char.id) ?? char.id }));
                for (const [id, style] of styles) {
                  // Letters that this font already shows somewhere on the page can be written again.
                  const known = new Set(objects.flatMap((object, i) => object.text && fontOf[i] === style.font ? [...object.text] : [])), ascii = standardFonts.test(style.item.font ?? '') && !p.FPDFFont_GetIsEmbedded(style.font);
                  const used = [...new Set(chars.filter(char => char.id === id && char.char !== '\n').map(char => char.char))], missing = used.filter(char => char !== ' ' && !known.has(char) && !(ascii && char >= ' ' && char <= '~'));
                  if (missing.length) style.substitute = true;
                  if (style.substitute) { const face = similar(style.name), lost = used.find(char => !face.chars.has(char.codePointAt(0)!)); if (lost) throw nativeEditError(`The matching font does not contain “${lost}”. Use Latin, Greek or Cyrillic letters.`); if (!layout.substituted.includes(style.name)) layout.substituted.push(style.name); }
                  style.space = style.substitute || known.has(' ') || ascii;
                }
                const spaced = (id: string): boolean => styles.get(id)!.space, faceOf = (id: string): number => { const style = styles.get(id)!; return style.substitute ? similar(style.name).font : style.font; };
                const cache = new Map<string, number>(), measure = (id: string, char: string): number => { const key = id + char; let width = cache.get(key); if (width === undefined) { const style = styles.get(id)!, size = style.size * scale; width = (char === ' ' && !spaced(id) ? size * .26 : glyphWidth(faceOf(id), char, size) || size * .26) * style.stretch; cache.set(key, width); } return width; };
                const align = edit.align ?? paragraph.align, single = paragraph.lines === 1, wide = align === 'left' || align === 'justify';
                const box = { first: paragraph.first, left: paragraph.left, right: wide || edit.align ? paragraph.limit : paragraph.right, align };
                // A single line that is centred or stands on the right grows to both sides, or to the left.
                if (align === 'center' && !edit.align) {
                  const middle = (Math.min(paragraph.first, paragraph.left) + paragraph.right) / 2, own = (paragraph.right - Math.min(paragraph.first, paragraph.left)) / 2, half = Math.max(own, Math.min(middle - paragraph.zone.left, paragraph.zone.right - middle));
                  box.first = box.left = middle - half; box.right = middle + half;
                } else if (single && !edit.align && align !== 'left') { if (align === 'right') box.first = box.left = Math.min(paragraph.first, paragraph.zone.left); }
                const flow = flowText(chars, box, measure, spaced), leading = paragraph.leading * scale, top = paragraph.baseline + offset, size = paragraph.size * scale, bottom = top - (flow.lines - 1) * leading - size * .24;
                const oldBottom = paragraph.baseline + offset - (paragraph.lines - 1) * paragraph.leading - paragraph.size * .24, created: number[] = [];
                let at = p.FPDFPage_CountObjects(page); for (let i = 0; i < at; i++) if (p.FPDFPage_GetObject(page, i) === live[position(paragraph.ids[0]!)]!) { at = i; break; }
                for (const part of flow.parts) {
                  const style = styles.get(part.id)!, object = p.FPDFPageObj_CreateTextObj(doc, faceOf(part.id), style.size * scale); if (!object) throw nativeEditError('Could not create the new text.');
                  let owned = object;
                  try {
                    const color = edit.color ? [1, 3, 5].map(i => parseInt(edit.color!.slice(i, i + 2), 16)).concat(255) : style.fill;
                    if (style.substitute) setText(object, part.text); else { try { setText(object, part.text); } catch { throw new FontMapError(paragraph.id); } }
                    const ptr = alloc(24); try { [style.stretch, 0, 0, 1, part.x, top - part.line * leading].forEach((v, i) => m.setValue(ptr + i * 4, v, 'float')); if (!p.FPDFPageObj_SetMatrix(object, ptr) || !p.FPDFPageObj_SetFillColor(object, ...color as [number, number, number, number])) throw nativeEditError('Could not place the new text.'); } finally { free(ptr); }
                    copyMarks(doc, style.marks, object);
                    if (!p.FPDFPage_InsertObjectAtIndex(page, object, at + created.length)) throw nativeEditError('Could not add the new text to the page.');
                    owned = 0; created.push(object); texts.set(object, { text: part.text, paragraph: paragraph.id });
                  } finally { if (owned) p.FPDFPageObj_Destroy(owned); }
                }
                for (const id of paragraph.ids) { const object = live[position(id)]!; if (!p.FPDFPage_RemoveObject(page, object)) throw nativeEditError('Could not remove the old text.'); p.FPDFPageObj_Destroy(object); live[position(id)] = 0; }
                const lefts = flow.parts.map(part => part.x), rect = textRect(frame, Math.min(...lefts), Math.max(...created.map(object => objectBounds(object)[2]!)), top + size * .92, bottom);
                layout.paragraphs[paragraph.id] = rect; areas.push(rect, textRect(frame, Math.min(paragraph.first, paragraph.left), paragraph.right, paragraph.baseline + offset + paragraph.size * .92, oldBottom));
                const growth = oldBottom - bottom; if (growth > .5 && edit.push !== false) makeRoom(paragraph, oldBottom, growth, shift);
              }
            };
            /** Moves what stands below a grown paragraph down. Free space between texts takes up as much of the growth as it can. */
            const makeRoom = (paragraph: NativeParagraph, edge: number, growth: number, shift: Map<string, number>): void => {
              if (paragraph.zone.cell !== undefined) { if (edge - growth < paragraph.zone.cell) layout.crowded.push(paragraph.id); return; }
              type Item = { object: NativeObject; target: number; x1: number; y1: number; x2: number; y2: number };
              const all = objects.flatMap((object, index): Item[] => { const target = live[index]; if (!target || paragraph.ids.includes(object.id)) return []; const [x1, y1, x2, y2] = objectBounds(target) as [number, number, number, number]; return [{ object, target, x1, y1, x2, y2 }]; });
              const holds = (wall: Item, item: { x1: number; x2: number; y1: number; y2: number }): boolean => wall.x1 < item.x1 + 1.5 && wall.x2 > item.x2 - 1.5 && wall.y1 < item.y1 + 1.5 && wall.y2 > item.y2 - 1.5;
              const own = { x1: Math.min(paragraph.first, paragraph.left), x2: paragraph.right, y1: edge + 1, y2: paragraph.baseline + (shift.get(paragraph.id) ?? 0) + paragraph.size * .6 };
              let floor = frame.y + 4, frameOf: Item | undefined; const apart: Item[] = [];
              for (const wall of all) {
                if (wall.object.kind === 'text' || wall.y2 < edge + 2 || wall.y1 > edge - 2 || wall.x2 - wall.x1 > frame.width * .9 && wall.y2 - wall.y1 > frame.height * .85) continue;
                if (holds(wall, own)) { if (wall.y1 + 2 > floor) { floor = wall.y1 + 2; frameOf = wall; } }
                // Lines and frames that reach past the paragraph, such as a table border, would tear apart if only a part moved.
                else if (wall.x2 > paragraph.first && wall.x1 < paragraph.limit) { if (all.some(item => item.y2 <= edge + 1 && item.y2 > edge - growth && item.x2 > paragraph.left && item.x1 < paragraph.right)) layout.crowded.push(paragraph.id); return; }
                else apart.push(wall);
              }
              // What stands in the same box moves; what stands in another box beside the text stays.
              const allowed = all.filter(item => item.y2 <= edge + paragraph.size * .35 && (!frameOf || holds(frameOf, item)) && !apart.some(wall => wall === item || holds(wall, item)));
              const column = paragraph.zone.column, left = column ? paragraph.zone.left - 9 : -Infinity, reach = column ? Math.max(paragraph.zone.right, paragraph.limit) + 9 : Infinity, within = (item: Item): boolean => { const middle = (item.x1 + item.x2) / 2; return middle > left && middle < reach; };
              let below = allowed.filter(within);
              if (column === 'block') {
                // From the first row that is shared with a neighbour on, both sides move together.
                const others = allowed.filter(item => !within(item)), shared = Math.max(...below.filter(item => others.some(other => Math.abs(other.y2 - item.y2) < 2.5)).map(item => item.y2), ...others.filter(other => other.x1 < reach && other.x2 > left).map(other => other.y2), -Infinity);
                below = [...below, ...others.filter(item => item.y2 <= shared + 2.5)];
              }
              below.sort((a, b) => b.y2 - a.y2); const bands: { y1: number; y2: number; items: Item[] }[] = [];
              for (const item of below) { const band = bands[bands.length - 1]; if (band && item.y2 > band.y1 + .5) { band.items.push(item); band.y1 = Math.min(band.y1, item.y1); } else bands.push({ y1: item.y1, y2: item.y2, items: [item] }); }
              let above = edge, move = growth, full = edge - growth < floor;
              for (const band of bands) {
                const gap = above - band.y2; move = Math.max(0, move - Math.max(0, gap - Math.min(gap, paragraph.leading))); above = band.y1; if (move < .5) break;
                if (band.y1 - move < floor) { if (!frameOf) throw nativeEditError('There is not enough space left on this page for the longer text. Shorten it, choose a smaller size, or turn off “Move the text below”.'); full = true; }
                for (const { object, target } of band.items) {
                  areas.push(objectRect(target, frame)); p.FPDFPageObj_Transform(target, 1, 0, 0, 1, 0, -move);
                  if (p.FPDFClipPath_CountPaths(p.FPDFPageObj_GetClipPath(target)) > 0) p.FPDFPageObj_TransformClipPath(target, 1, 0, 0, 1, 0, -move);
                  const now = objectRect(target, frame); areas.push(now); layout.moved[object.id] = now; shift.set(object.id, (shift.get(object.id) ?? 0) - move);
                }
              }
              if (full) layout.crowded.push(paragraph.id);
            };
            const changes = pageEdits.filter(e => e.kind !== 'paragraph').map(edit => {
              const index = Number(edit.id.split(':')[1]), object = p.FPDFPage_GetObject(page, index);
              if (!object) throw nativeEditError('The source object no longer exists.');
              const item = describe(object, index, number, textPage, frames[number - 1]!);
              if (!item.editable) throw nativeEditError(item.reason);
              if (edit.kind !== 'remove' && edit.kind !== item.kind) throw nativeEditError('The source object kind does not match this change.');
              areas.push(item.rect);
              return {edit, object, item};
            });
            for (const {edit, object, item} of changes) {
              const at = Number(edit.id.split(':')[1]);
              if (edit.kind === 'remove') {
                if (!p.FPDFPage_RemoveObject(page, object)) throw nativeEditError('Could not remove the source object.');
                p.FPDFPageObj_Destroy(object); if (live.length) live[at] = 0;
              } else if (edit.kind === 'text') {
                if (edit.font === 'original') {
                  const repertoire = new Set(item.text);
                  const ascii = standardFonts.test(item.font!) && !p.FPDFFont_GetIsEmbedded(p.FPDFTextObj_GetFont(object));
                  if ([...edit.text].some(c => !(ascii && c >= ' ' && c <= '~') && !repertoire.has(c))) throw nativeEditError('The source font cannot safely encode these characters. Choose the DocFlow font explicitly.');
                  setText(object, edit.text); texts.set(object, { text: edit.text }); areas.push(objectRect(object, frame));
                } else {
                  if (p.FPDFPageObj_HasTransparency(object)) throw nativeEditError('Changing the font cannot preserve this source text’s transparency or blend effects. Keep the original font or edit the authoring file.');
                  const size = floats(1, ptr => { if (!p.FPDFTextObj_GetFontSize(object, ptr)) throw nativeEditError('Could not read the source font size.'); })[0]!;
                  let replacement = p.FPDFPageObj_CreateTextObj(doc, fallbackFont, size);
                  if (!replacement) throw nativeEditError('Could not create the replacement source text.');
                  try {
                    setText(replacement, edit.text);
                    const values = matrix(object), ptr = alloc(24), colorPtr = alloc(16);
                    try {
                      values.forEach((v, i) => m.setValue(ptr + i * 4, v, 'float'));
                      if (!p.FPDFPageObj_SetMatrix(replacement, ptr) || !p.FPDFPageObj_GetFillColor(object, colorPtr, colorPtr + 4, colorPtr + 8, colorPtr + 12) || !p.FPDFPageObj_SetFillColor(replacement, ...Array.from({length: 4}, (_, i) => m.getValue(colorPtr + i * 4, 'i32')) as [number, number, number, number])) throw nativeEditError('Could not preserve the source text appearance.');
                    } finally { free(ptr); free(colorPtr); }
                    copyMarks(doc, marksOf(object), replacement); replace(page, object, replacement); texts.set(replacement, { text: edit.text }); areas.push(objectRect(replacement, frame)); if (live.length) live[at] = replacement; replacement = 0;
                  } finally { if (replacement) p.FPDFPageObj_Destroy(replacement); }
                }
              } else {
                const image = edit.image, ptr = alloc(image.rgba.length);
                let bitmap = 0, replacement = 0;
                try {
                  // PDFium bitmap format 4 is BGRA, with a straight alpha channel.
                  for (let i = 0; i < image.rgba.length; i += 4) { m.HEAPU8[ptr+i] = image.rgba[i+2]!; m.HEAPU8[ptr+i+1] = image.rgba[i+1]!; m.HEAPU8[ptr+i+2] = image.rgba[i]!; m.HEAPU8[ptr+i+3] = image.rgba[i+3]!; }
                  bitmap = p.FPDFBitmap_CreateEx(image.width, image.height, 4, ptr, image.width * 4);
                  replacement = p.FPDFPageObj_NewImageObj(doc);
                  if (!bitmap || !replacement || !p.FPDFImageObj_SetBitmap(0, 0, replacement, bitmap) || !p.FPDFImageObj_SetMatrix(replacement, ...matrix(object) as [number, number, number, number, number, number])) throw nativeEditError('Could not replace this source image.');
                  replace(page, object, replacement); if (live.length) live[at] = replacement; replacement = 0;
                } finally { if (replacement) p.FPDFPageObj_Destroy(replacement); if (bitmap) p.FPDFBitmap_Destroy(bitmap); free(ptr); }
              }
            }
            if (rewrites.length) rewriteParagraphs(rewrites);
            Array.from({length: p.FPDFPage_CountObjects(page)}, (_, index) => { const known = texts.get(p.FPDFPage_GetObject(page, index)); if (known) expected.set(number, [...expected.get(number) ?? [], { index, ...known }]); });
            if (!p.FPDFPage_GenerateContent(page)) throw nativeEditError('Could not regenerate the edited source page.');
          });
          return save(doc);
        } finally { if (fallbackFont) p.FPDFFont_Close(fallbackFont); if (fontPtr) free(fontPtr); for (const item of loaded.values()) { p.FPDFFont_Close(item.font); free(item.ptr); } }
      });
      // Reopen the saved bytes before returning them. A successful setter is
      // insufficient when a source font has an incomplete Unicode map.
      withDocument(output, doc => {
        for (const [number, check] of pictures) withPage(doc, number, (page, textPage) => {
          for (const { index, text, paragraph } of expected.get(number) ?? []) {
            const object = p.FPDFPage_GetObject(page, index), saved = object ? sourceText(object, textPage) : '';
            if (saved.replace(/\s+$/, '') === text.replace(/\s+$/, '')) continue;
            if (paragraph) throw new FontMapError(paragraph);
            throw nativeEditError('The saved source font did not retain the replacement text. Choose the DocFlow font explicitly.');
          }
          if (!onlyChanged(check.before, picture(page), check.areas)) throw nativeEditError('This page uses graphics that would change with the text. It stays as it was; edit the original authoring file instead.');
        });
      });
      return { bytes: output, layout };
  }
  /** Straight lines and boxes that are drawn on the page, so text blocks and table cells can be told apart. */
  function shapesOf(page: number): PageShapes {
    const shapes: PageShapes = { horizontal: [], vertical: [], boxes: [] }; let budget = 20000;
    const rule = (x1: number, y1: number, x2: number, y2: number): void => { const width = x2 - x1, height = y2 - y1; if (height <= 2.6 && width >= 8) shapes.horizontal.push({ x: x1, y: y1, width, height }); else if (width <= 2.6 && height >= 5) shapes.vertical.push({ x: x1, y: y1, width, height }); };
    for (let i = 0, total = p.FPDFPage_CountObjects(page); i < total && budget > 0; i++) {
      const object = p.FPDFPage_GetObject(page, i); if (p.FPDFPageObj_GetType(object) !== 2) continue;
      const count = p.FPDFPath_CountSegments(object); budget -= count; if (count < 2 || count > 4000) continue;
      const mode = alloc(8); let filled = false, stroked = false; try { if (p.FPDFPath_GetDrawMode(object, mode, mode + 4)) { filled = m.getValue(mode, 'i32') !== 0; stroked = m.getValue(mode + 4, 'i32') !== 0; } } finally { free(mode); }
      if (!filled && !stroked) continue;
      const [a, b, c, d, e, f] = matrix(object) as [number, number, number, number, number, number], parts: { points: [number, number][]; curved: boolean }[] = [];
      for (let k = 0; k < count; k++) {
        const segment = p.FPDFPath_GetPathSegment(object, k), type = p.FPDFPathSegment_GetType(segment), at = floats(2, ptr => { if (!p.FPDFPathSegment_GetPoint(segment, ptr, ptr + 4)) throw nativeEditError('Could not inspect a drawing on this page.'); }), x = at[0]!, y = at[1]!;
        if (type === 2 || !parts.length) parts.push({ points: [], curved: false });
        const part = parts[parts.length - 1]!; if (type === 1) part.curved = true; part.points.push([a * x + c * y + e, b * x + d * y + f]);
        if (p.FPDFPathSegment_GetClose(segment) && part.points.length > 1) part.points.push(part.points[0]!);
      }
      const color = fillColor(object), white = !!color && Math.min(color[0]!, color[1]!, color[2]!) > 250;
      for (const { points, curved } of parts) {
        const xs = points.map(point => point[0]), ys = points.map(point => point[1]), x1 = Math.min(...xs), x2 = Math.max(...xs), y1 = Math.min(...ys), y2 = Math.max(...ys), thin = x2 - x1 <= 2.6 || y2 - y1 <= 2.6;
        if (thin) { rule(x1, y1, x2, y2); continue; }
        if (stroked && !curved) for (let k = 1; k < points.length; k++) { const [px, py] = points[k - 1]!, [qx, qy] = points[k]!; if (Math.abs(px - qx) < .6 || Math.abs(py - qy) < .6) rule(Math.min(px, qx), Math.min(py, qy), Math.max(px, qx), Math.max(py, qy)); }
        const closed = points.length >= 4 && (curved || new Set(points.map(point => Math.round(point[0]))).size === 2 && new Set(points.map(point => Math.round(point[1]))).size === 2);
        // White areas matter only on top of a colour.
        if (closed && x2 - x1 > 12 && y2 - y1 > 8 && (stroked || filled && (!white || shapes.boxes.some(box => box.x < x1 + 1 && box.y < y1 + 1 && box.x + box.width > x2 - 1 && box.y + box.height > y2 - 1)))) shapes.boxes.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
      }
    }
    return shapes;
  }
  function objectBounds(object: number): number[] { return floats(4, ptr => { if (!p.FPDFPageObj_GetBounds(object, ptr, ptr + 4, ptr + 8, ptr + 12)) throw nativeEditError('Could not inspect source object bounds.'); }); }
  function objectRect(object: number, frame: PageFrame): Rect { const [x1, y1, x2, y2] = objectBounds(object) as [number, number, number, number]; return textRect(frame, x1, x2, y2, y1); }
  function replace(page: number, source: number, replacement: number): void {
    const index = Array.from({length: p.FPDFPage_CountObjects(page)}, (_, i) => i).find(i => p.FPDFPage_GetObject(page, i) === source);
    if (index === undefined || !p.FPDFPage_RemoveObject(page, source)) throw nativeEditError('Could not remove the replaced source object.');
    p.FPDFPageObj_Destroy(source);
    if (!p.FPDFPage_InsertObjectAtIndex(page, replacement, index)) throw nativeEditError('Could not preserve the source object order.');
  }
}
