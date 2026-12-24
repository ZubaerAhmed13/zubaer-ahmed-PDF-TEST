import { PDFDocument, PDFHexString, PDFName, type PDFRef } from 'pdf-lib';

/** An empty font made for this file: it draws nothing, but text written with it can be selected and searched in every script. */
const blankFont = 'AAEAAAAKAIAAAwAgT1MvMiTgNFgAAAEoAAAAYGNtYXAADOBTAAABkAAAADRnbHlmAAAAAAAAAcwAAAABaGVhZC27CqQAAACsAAAANmhoZWEDhgGSAAAA5AAAACRobXR4AfQAAAAAAYgAAAAGbG9jYQAAAAAAAAHEAAAABm1heHAAAwACAAABCAAAACBuYW1lCmAOkAAAAdAAAACKcG9zdG1nc80AAAJcAAAALAABAAAAAQAABb9WRl8PPPUAAwPoAAAAAOdSZOIAAAAA51Jk4gAAAAAAAAAAAAAAAwACAAAAAAAAAAEAAAOE/5wAAAH0AAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAEAAAACAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAwH0AZAABQAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAPz8/PwAA4ADgAAOE/5wAAAOEAGQAAAAAAAAAAAAAAAAAAAAgAAAB9AAAAAAAAAAAAAIAAAADAAAAFAADAAEAAAAUAAQAIAAAAAQABAABAADgAP//AADgAP//IAEAAQAAAAAAAAAAAAAAAAAAAAAAAAAGAE4AAQAAAAAAAQANAAAAAQAAAAAAAgAHAA0AAQAAAAAABgANAAAAAwABBAkAAQAaABQAAwABBAkAAgAOAC4AAwABBAkABgAaABREb2NGbG93SGlkZGVuUmVndWxhcgBEAG8AYwBGAGwAbwB3AEgAaQBkAGQAZQBuAFIAZQBnAHUAbABhAHIAAAACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAECBWJsYW5r';
const fonts = new WeakMap<PDFDocument, PDFRef>();
export function hiddenFont(doc: PDFDocument): PDFRef {
  const known = fonts.get(doc); if (known) return known;
  const { context } = doc, bytes = Uint8Array.from(atob(blankFont), char => char.charCodeAt(0)), name = 'DocFlowHidden';
  const file = context.register(context.flateStream(bytes, { Length1: bytes.length }));
  const descriptor = context.register(context.obj({ Type: 'FontDescriptor', FontName: name, Flags: 5, FontBBox: [0, -100, 500, 900], ItalicAngle: 0, Ascent: 900, Descent: -100, CapHeight: 900, StemV: 80, FontFile2: file }));
  // Every character code shows the same empty letter.
  const glyphs = new Uint8Array(131072); for (let i = 1; i < glyphs.length; i += 2) glyphs[i] = 1;
  const inner = context.obj({ Type: 'Font', Subtype: 'CIDFontType2', BaseFont: name, CIDSystemInfo: { Registry: PDFHexString.fromText('Adobe'), Ordering: PDFHexString.fromText('Identity'), Supplement: 0 }, FontDescriptor: descriptor, DW: 500, CIDToGIDMap: context.register(context.flateStream(glyphs)) });
  // The codes are Unicode values, so the map back to Unicode is the identity.
  const ranges = Array.from({ length: 256 }, (_, high) => { const code = high.toString(16).padStart(2, '0').toUpperCase(); return `<${code}00> <${code}FF> <${code}00>`; }), blocks: string[] = [];
  for (let i = 0; i < ranges.length; i += 100) { const part = ranges.slice(i, i + 100); blocks.push(`${part.length} beginbfrange\n${part.join('\n')}\nendbfrange`); }
  const map = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${blocks.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  const ref = context.register(context.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: name, Encoding: 'Identity-H', DescendantFonts: [context.register(inner)], ToUnicode: context.register(context.flateStream(map)) }));
  fonts.set(doc, ref); return ref;
}
const rightToLeft = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/u;
/** PDF text runs from left to right on the page, so words of Arabic or Hebrew are stored in the order in which they are seen. */
export function seenOrder(text: string): string {
  if (!rightToLeft.test(text)) return text;
  const clusters = 'Segmenter' in Intl ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(part => part.segment) : [...text], parts: string[] = [];
  for (const cluster of clusters) { const last = parts[parts.length - 1]; if (last !== undefined && /^[0-9A-Za-z.,:/-]+$/.test(cluster) && /^[0-9A-Za-z.,:/-]+$/.test(last) && /[0-9A-Za-z]$/.test(last)) parts[parts.length - 1] = last + cluster; else parts.push(cluster); }
  return parts.reverse().join('');
}
export function hiddenCodes(text: string): { hex: PDFHexString; width: number } {
  let hex = ''; for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0');
  return { hex: PDFHexString.of(hex.toUpperCase()), width: text.length * .5 };
}
export const hiddenFontName = PDFName.of('DocFlowHidden');
