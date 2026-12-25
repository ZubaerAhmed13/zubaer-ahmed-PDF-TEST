import fontkit from '@pdf-lib/fontkit';
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFOperator, PDFRef, type PDFContext, type PDFFont } from 'pdf-lib';
import { PdfOperationError } from './errors';

/**
 * Writes text of any alphabet into a PDF: joined Arabic and Bengali letters, right-to-left lines and mixed languages.
 * HarfBuzz, the text engine of the big browsers, chooses and places the letters. The words stay selectable and searchable.
 */
export type FontSource = (path: string) => Promise<Uint8Array>;
const files = new Map<string, Promise<Uint8Array>>();
let source: FontSource = async path => {
  const response = await fetch(import.meta.env.BASE_URL + path).catch(() => null);
  if (!response?.ok) throw new PdfOperationError('FONT_UNAVAILABLE', 'The letters for this text could not be loaded. Connect to the internet and try again.');
  return new Uint8Array(await response.arrayBuffer());
};
/** Tests read the fonts from the disk. */
export function setFontSource(next: FontSource): void { source = next; files.clear(); }
const load = (path: string): Promise<Uint8Array> => { let file = files.get(path); if (!file) { file = source(path).catch(error => { files.delete(path); throw error; }); files.set(path, file); } return file; };

/** Whether one of the standard PDF fonts has all letters of a text. */
export function standardCanWrite(font: PDFFont, text: string): boolean { try { font.encodeText(text.replace(/[\r\n\t]/g, ' ')); return true; } catch { return false; } }

const scripts: [RegExp, string][] = [[/\p{Script=Arabic}/u, 'Vazirmatn'], [/\p{Script=Hebrew}/u, 'NotoSansHebrew'], [/\p{Script=Bengali}/u, 'NotoSansBengali'], [/\p{Script=Devanagari}/u, 'NotoSansDevanagari'], [/\p{Script=Tamil}/u, 'NotoSansTamil'], [/\p{Script=Telugu}/u, 'NotoSansTelugu'], [/\p{Script=Gujarati}/u, 'NotoSansGujarati'], [/\p{Script=Gurmukhi}/u, 'NotoSansGurmukhi'], [/\p{Script=Kannada}/u, 'NotoSansKannada'], [/\p{Script=Malayalam}/u, 'NotoSansMalayalam'], [/\p{Script=Sinhala}/u, 'NotoSansSinhala'], [/\p{Script=Thai}/u, 'NotoSansThai'], [/\p{Script=Khmer}/u, 'NotoSansKhmer'], [/\p{Script=Myanmar}/u, 'NotoSansMyanmar'], [/\p{Script=Ethiopic}/u, 'NotoSansEthiopic']];
/** The font files that can be needed for a text, best first. */
export function fontPaths(text: string, bold: boolean): string[] {
  const list = [`edit-fonts/sans-${bold ? 'bold' : 'regular'}.ttf`];
  for (const [letters, font] of scripts) if (letters.test(text)) list.push(`office-fonts/${font}-${bold ? 'Bold' : 'Regular'}.ttf`);
  if (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(text)) list.push('office-fonts/NanumGothic.ttf');
  if (/[\u2e80-\u312f\u3190-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(text)) list.push('office-fonts/DroidSansFallbackFull.ttf');
  if (/[^\p{L}\p{M}\p{N}\p{Z}\p{P}\p{Cc}\p{Cf}]/u.test(text)) list.push('office-fonts/NotoSansSymbols2-Regular.ttf', 'office-fonts/NotoSansSymbols-Regular.ttf', 'office-fonts/NotoSansMath-Regular.ttf');
  // Vietnamese, phonetic and other rare Latin letters.
  list.push('native-fonts/DocFlowSourceSans.ttf'); return list;
}

type HarfBuzz = typeof import('harfbuzzjs');
interface Glyph { id: number; advance: number; codes: number[]; x: number; y: number; /** The exact letters of a joined group, on each of its shapes. */ group?: { text: string } }
interface Subset { glyphs: number[]; _addGlyph(id: number): number; glyf: Uint8Array[]; offset: number }
interface FontFile { unitsPerEm: number; getGlyph(id: number, codes: number[]): { id: number; codePoints: number[] }; glyphForCodePoint(code: number): { id: number } }
/** The parts of pdf-lib that write a font with only the used letters. */
interface Embedder { subset: Subset; glyphs: unknown[]; glyphId(glyph?: object): number; glyphCache: { invalidate(): void }; font: FontFile; embedUnicodeCmap(context: PDFContext): PDFRef }
interface Face { font: PDFFont; embedder: Embedder; shaper: InstanceType<HarfBuzz['Font']>; letters: Set<number>; codeOf: Map<number, number>; scale: number; codes: Map<number, number[]>; numbers: Map<string, number>; places: Map<object, number>; key: PDFName }
export interface TextLine { text: string; width: number; parts: { face: number; glyphs: Glyph[]; width: number }[] }

const hex = (value: number): string => value.toString(16).toUpperCase().padStart(4, '0');
const utf16 = (codes: readonly number[]): string => !codes.length ? '200B' : [...String.fromCodePoint(...codes)].flatMap(char => Array.from({ length: char.length }, (_, i) => hex(char.charCodeAt(i)))).join('');
/** Joiners, direction marks and other signs without a shape of their own. */
const invisible = /\p{Default_Ignorable_Code_Point}/u;

export class TextWriter {
  private constructor(private readonly hb: HarfBuzz, private readonly bidi: ReturnType<typeof import('bidi-js').default>, private readonly faces: Face[]) {}

  /** Loads what the given texts need. */
  static async create(doc: PDFDocument, texts: readonly string[], bold = false): Promise<TextWriter> {
    const text = texts.join('\n'), [hb, { default: bidi }] = await Promise.all([import('harfbuzzjs'), import('bidi-js')]), faces: Face[] = [], open = new Set([...text.replace(/[\r\n\t]/g, '')].filter(char => !invisible.test(char)));
    doc.registerFontkit(fontkit);
    for (const path of fontPaths(text, bold)) {
      if (!open.size) break; const bytes = await load(path), face = new hb.Face(new hb.Blob(bytes)), letters = new Set(face.collectUnicodes());
      const found = [...open].filter(char => letters.has(char.codePointAt(0)!)); if (!found.length) continue; found.forEach(char => open.delete(char));
      const font = await doc.embedFont(bytes, { subset: true }), embedder = (font as unknown as { embedder: Embedder }).embedder, shaper = new hb.Font(face), codeOf = new Map<number, number>(), codes = new Map<number, number[]>(), places = new Map<object, number>(); embedder.glyphId = glyph => glyph ? places.get(glyph) ?? 0 : -1;
      for (const code of new Set([...text].map(char => char.codePointAt(0)!))) if (letters.has(code)) { const { id } = embedder.font.glyphForCodePoint(code); if (id && !codeOf.has(id)) codeOf.set(id, code); }
      embedder.embedUnicodeCmap = context => {
        const list = [...codes].sort((a, b) => a[0] - b[0]), blocks: string[] = [];
        for (let i = 0; i < list.length; i += 100) { const part = list.slice(i, i + 100); blocks.push(`${part.length} beginbfchar\n${part.map(([id, value]) => `<${hex(id)}> <${utf16(value)}>`).join('\n')}\nendbfchar`); }
        return context.register(context.flateStream(`/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`));
      };
      // The small font stores places of letters in steps of two bytes, so every letter needs an even size. The library leaves that out.
      const { subset } = embedder, add = subset._addGlyph.bind(subset);
      subset._addGlyph = id => { const at = add(id), data = subset.glyf[at]!, missing = -data.length & 3; if (missing) { const padded = (data.constructor as unknown as { alloc(size: number): Uint8Array }).alloc(data.length + missing); padded.set(data); subset.glyf[at] = padded; subset.offset += missing; } return at; };
      faces.push({ font, embedder, shaper, letters, codeOf, codes, numbers: new Map(), places, scale: 1 / embedder.font.unitsPerEm, key: PDFName.of(`DFText${font.ref.objectNumber}`) });
    }
    if (open.size) { const list = [...open].slice(0, 5).map(char => `“${char}”`).join(', '); throw new PdfOperationError('UNSUPPORTED_TEXT', `DocFlow has no font with ${open.size === 1 ? 'this letter' : 'these letters'} yet: ${list}. Please remove ${open.size === 1 ? 'it' : 'them'} and try again.`); }
    return new TextWriter(hb, bidi(), faces);
  }

  /** One line without breaks. Widths are for font size 1. */
  line(value: string): TextLine {
    const text = value.replace(/[\r\n\t]/g, ' '); if (!text) return { text, width: 0, parts: [] };
    const { levels } = this.bidi.getEmbeddingLevels(text), chosen: number[] = []; let last = -1;
    for (const char of text) {
      const code = char.codePointAt(0)!, shared = /[\p{Script=Common}\p{Script=Inherited}]/u.test(char); let face = shared && last >= 0 && (this.faces[last]!.letters.has(code) || /\p{M}/u.test(char) || invisible.test(char)) ? last : this.faces.findIndex(item => item.letters.has(code)); if (face < 0) face = Math.max(0, last);
      for (let i = 0; i < char.length; i++) chosen.push(face); last = face;
    }
    const runs: { from: number; to: number; face: number; level: number }[] = [];
    for (let i = 0; i < text.length; i++) { const run = runs.at(-1), face = chosen[i]!, level = levels[i]!; if (run && run.face === face && run.level === level) run.to = i + 1; else runs.push({ from: i, to: i + 1, face, level }); }
    // Parts with a higher level are read the other way round.
    for (let level = Math.max(...runs.map(run => run.level)); level > 0; level--) for (let i = 0; i < runs.length; i++) { if (runs[i]!.level < level) continue; let end = i; while (end + 1 < runs.length && runs[end + 1]!.level >= level) end++; runs.splice(i, end - i + 1, ...runs.slice(i, end + 1).reverse()); i = end; }
    const parts = runs.map(run => { const glyphs = this.shape(text, run); return { face: run.face, glyphs, width: glyphs.reduce((sum, glyph) => sum + glyph.advance, 0) }; });
    return { text, parts, width: parts.reduce((sum, part) => sum + part.width, 0) };
  }
  private shape(text: string, { from, to, face: index, level }: { from: number; to: number; face: number; level: number }): Glyph[] {
    const face = this.faces[index]!, buffer = new this.hb.Buffer(); buffer.addText(text, from, to - from); buffer.guessSegmentProperties(); buffer.setDirection(level % 2 ? this.hb.Direction.RTL : this.hb.Direction.LTR); this.hb.shape(face.shaper, buffer);
    const infos = buffer.getGlyphInfos(), places = buffer.getGlyphPositions(), starts = [...new Set(infos.map(info => info.cluster))].sort((a, b) => a - b), taken = new Map<number, number[]>(), groups = new Map<number, { text: string }>();
    for (const [i, start] of starts.entries()) {
      // Every letter of a joined group goes to the shape that shows it, the rest to the first shape.
      const letters = [...text.slice(start, starts[i + 1] ?? to)].map(char => char.codePointAt(0)!), members = infos.flatMap((info, at) => info.cluster === start ? [at] : []); if (members.length === 1) { taken.set(members[0]!, letters); continue; }
      // A sign that is drawn in two parts counts as its two halves.
      const typed = String.fromCodePoint(...letters), free = letters.length < members.length ? [...typed.normalize('NFD')].map(char => char.codePointAt(0)!) : [...letters]; for (const at of members) { const code = face.codeOf.get(infos[at]!.codepoint), found = code === undefined ? -1 : free.indexOf(code); if (found >= 0) taken.set(at, free.splice(found, 1)); }
      const open = members.filter(at => !taken.has(at)); open.forEach((at, i) => taken.set(at, i === open.length - 1 ? free.splice(0) : free.splice(0, 1))); if (free.length) taken.get(members.at(-1)!)!.push(...free);
      const group = { text: typed }; members.forEach(at => groups.set(at, group));
    }
    return infos.map((info, at) => ({ id: info.codepoint, advance: places[at]!.xAdvance * face.scale, x: places[at]!.xOffset * face.scale, y: places[at]!.yOffset * face.scale, codes: taken.get(at) ?? [], ...(groups.has(at) ? { group: groups.get(at)! } : {}) }));
  }

  /** Lines that fit into a width. Languages without spaces are broken between words as well. */
  wrap(value: string, width: number): TextLine[] {
    const segmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null, letters = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    return value.replace(/\r\n?/g, '\n').split('\n').flatMap(paragraph => {
      const pieces: string[] = []; for (const { segment } of segmenter ? segmenter.segment(paragraph) : paragraph.split(/(?<=\s)/).map(segment => ({ segment }))) if (pieces.length && /^[\s\p{P}]+$/u.test(segment)) pieces[pieces.length - 1] += segment; else pieces.push(segment);
      const lines: TextLine[] = []; let current = '';
      const fits = (text: string): boolean => this.line(text.trimEnd()).width <= width;
      for (const piece of pieces) {
        if (fits(current + piece)) { current += piece; continue; }
        if (current.trim()) { lines.push(this.line(current.trimEnd())); current = ''; }
        if (fits(piece)) { current = piece; continue; }
        for (const { segment } of letters ? letters.segment(piece) : [...piece].map(segment => ({ segment }))) { if (current && !fits(current + segment)) { lines.push(this.line(current)); current = ''; } current += segment; }
      }
      lines.push(this.line(current.trimEnd())); return lines;
    });
  }

  /** The commands that write a line, starting at a point on its baseline. */
  operators(line: TextLine, x: number, y: number, size: number): PDFOperator[] {
    if (!line.parts.length) return [];
    const op = (name: string, args: (string | PDFName | PDFHexString)[] = []): PDFOperator => PDFOperator.of(name as never, args as never), number = (value: number): string => String(+value.toFixed(4));
    const list = [op('BT')]; let left = x;
    for (const { face: index, glyphs } of line.parts) {
      const face = this.faces[index]!; list.push(op('Tf', [face.key, number(size)])); let group: Glyph['group'];
      for (const glyph of glyphs) {
        // Where shapes and letters have a different order, programs that copy the text or read it aloud get the typed letters.
        if (glyph.group !== group) { if (group) list.push(op('EMC')); group = glyph.group; if (group) list.push(op('BDC', ['/Span', `<</ActualText ${PDFHexString.fromText(group.text).toString()}>>`])); }
        list.push(op('Tm', ['1', '0', '0', '1', number(left + glyph.x * size), number(y + glyph.y * size)]), op('Tj', [PDFHexString.of(hex(this.use(face, glyph)))])); left += glyph.advance * size;
      }
      if (group) list.push(op('EMC'));
    }
    return [...list, op('ET')];
  }
  /** One shape can stand for different letters. Then it gets a second number, so that copied text is exact in every program. */
  private use(face: Face, { id, codes }: Glyph): number {
    const { embedder } = face, own = `${id}:${codes.join()}`; let number = face.numbers.get(own);
    if (number === undefined) {
      embedder.subset.glyphs.push(id); number = embedder.subset.glyphs.length - 1; face.numbers.set(own, number); face.codes.set(number, codes);
      const glyph = Object.create(embedder.font.getGlyph(id, codes)) as object; embedder.glyphs[number - 1] = glyph; face.places.set(glyph, number); embedder.glyphCache.invalidate();
    }
    (face.font as unknown as { modified: boolean }).modified = true; return number;
  }
  /** Adds the used fonts to the resources of a page or of a form field. */
  addFonts(resources: PDFDict): void {
    const name = PDFName.of('Font'), found = resources.lookup(name), fonts = found instanceof PDFDict ? found.clone(resources.context) : resources.context.obj({}) as PDFDict;
    for (const face of this.faces) if (face.codes.size) fonts.set(face.key, face.font.ref); resources.set(name, fonts);
  }
}
