import type JSZip from 'jszip';
import asian from './office-asian-fonts.json';

/** Fonts for the conversion of Office files. Letters of the "Fit" fonts are as wide as those of the Office font, so lines break in the same places. */
interface Family { files: string[]; for: string }
const styles = (family: string, ...list: ('Regular' | 'Bold' | 'Italic' | 'BoldItalic')[]): string[] => (list.length ? list : ['Regular', 'Bold', 'Italic', 'BoldItalic']).map(style => `DocFlowFit${family}-${style}.ttf`);
const fit = (family: string, name: string, ...list: ('Regular' | 'Bold' | 'Italic' | 'BoldItalic')[]): Family => ({ files: styles(family, ...list), for: name });
const aptos = fit('Aptos', 'Aptos'), display = fit('AptosDisplay', 'Aptos Display', 'Regular', 'Bold');
const matched: Record<string, Family> = {
  aptos, aptosdisplay: display, aptoslight: aptos, aptossemibold: aptos, aptosdisplaysemibold: display,
  verdana: fit('Verdana', 'Verdana'), tahoma: fit('Tahoma', 'Tahoma', 'Regular', 'Bold'), segoeui: fit('Segoe', 'Segoe UI', 'Regular', 'Bold'), segoeuisemibold: fit('Segoe', 'Segoe UI', 'Regular', 'Bold'), segoeuilight: fit('Segoe', 'Segoe UI', 'Regular', 'Bold'),
  georgia: fit('Georgia', 'Georgia'), garamond: fit('Garamond', 'Garamond', 'Regular', 'Bold', 'Italic'), bookantiqua: fit('Antiqua', 'Book Antiqua'), palatinolinotype: fit('Palatino', 'Palatino Linotype'), palatino: fit('Palatino', 'Palatino'),
  centurygothic: fit('Gothic', 'Century Gothic'), centuryschoolbook: fit('Schoolbook', 'Century Schoolbook'), newcenturyschlbk: fit('Schoolbook', 'New Century Schoolbook'), century: fit('Schoolbook', 'Century'), bookmanoldstyle: fit('Bookman', 'Bookman Old Style'),
  comicsansms: fit('Comic', 'Comic Sans MS', 'Regular', 'Bold'), trebuchetms: fit('Trebuchet', 'Trebuchet MS'), candara: fit('Candara', 'Candara'), corbel: fit('Corbel', 'Corbel'), constantia: fit('Constantia', 'Constantia'),
  gillsansmt: fit('Gill', 'Gill Sans MT', 'Regular', 'Bold', 'Italic'), gillsans: fit('Gill', 'Gill Sans', 'Regular', 'Bold', 'Italic'), lucidasansunicode: fit('Lucida', 'Lucida Sans', 'Regular', 'Bold'), lucidagrande: fit('Lucida', 'Lucida Grande', 'Regular', 'Bold'), lucidasans: fit('Lucida', 'Lucida Sans', 'Regular', 'Bold'), consolas: fit('Consolas', 'Consolas')
};
/** Fonts that are part of the engine, or whose twin with the same widths is. */
const builtIn = new Set('arial arialmt helvetica timesnewroman times calibri calibrilight cambria couriernew courier arialnarrow symbol wingdings wingdings2 wingdings3 webdings liberationsans liberationserif liberationmono liberationsansnarrow carlito caladea dejavusans dejavuserif dejavusansmono opensymbol cambriamath microsoftsansserif mssansserif timesnewromanpsmt segoeuisymbol segoeuiemoji notosanssymbols arialunicodems mangal vrinda nirmalaui latha shonarbangla'.split(' '));
const scripts: [RegExp, string][] = [[/[\u0980-\u09ff]/, 'Bengali'], [/[\u0900-\u097f]/, 'Devanagari'], [/[\u0b80-\u0bff]/, 'Tamil'], [/[\u0c00-\u0c7f]/, 'Telugu'], [/[\u0a80-\u0aff]/, 'Gujarati'], [/[\u0a00-\u0a7f]/, 'Gurmukhi'], [/[\u0c80-\u0cff]/, 'Kannada'], [/[\u0d00-\u0d7f]/, 'Malayalam'], [/[\u0d80-\u0dff]/, 'Sinhala'], [/[\u0e00-\u0e7f]/, 'Thai'], [/[\u1780-\u17ff]/, 'Khmer'], [/[\u1000-\u109f]/, 'Myanmar'], [/[\u1200-\u137f]/, 'Ethiopic']];
export const plainName = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Whether a font, or one with the same letter widths, is available. */
export const knownFont = (name: string): boolean => { const key = plainName(name); return key in matched || builtIn.has(key) || asianKind.has(key); };

const asianKind = new Map(Object.entries(asian).flatMap(([kind, { names }]) => names.map(name => [plainName(name), kind as keyof typeof asian] as const)));
/** Chinese and Japanese fonts share one file, Korean fonts another. It is copied with the line height of the Office font. */
export const asianFonts = asian;
export type AsianFont = keyof typeof asian;
export const asianFile = (korean: boolean): string => (korean ? 'NanumGothic.ttf' : 'DroidSansFallbackFull.ttf');

export interface FontNeeds { files: string[]; asian: AsianFont[]; /** Fonts of the document without a font of the same widths here. */ missing: string[] }
/** Chooses the font files for a document. Fonts that the person added or that are stored in the document count as present. */
export function fontNeeds(names: Iterable<string>, text: string, present: Iterable<string> = []): FontNeeds {
  const files = new Set<string>(), kinds = new Set<AsianFont>(), missing = new Map<string, string>(), own = new Set([...present].map(plainName));
  for (const name of names) {
    const key = plainName(name.split(';')[0]!); if (!key || own.has(key) || name.startsWith('+') || name.startsWith('@')) continue;
    const kind = asianKind.get(key); if (kind) { kinds.add(kind); continue; }
    const family = matched[key]; if (family) { family.files.forEach(file => files.add(file)); continue; }
    if (!builtIn.has(key) && /^[\x20-\x7e]+$/.test(name)) missing.set(key, name.trim());
  }
  for (const [letters, script] of scripts) if (letters.test(text)) files.add(`NotoSans${script}-Regular.ttf`).add(`NotoSans${script}-Bold.ttf`);
  const korean = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(text), chinese = /[\u2e80-\u312f\u3190-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(text);
  if (korean) files.add(asianFile(true)); if (chinese) files.add(asianFile(false));
  for (const kind of [...kinds]) if (!('korean' in asian[kind] ? korean : chinese)) kinds.delete(kind);
  if (/[\u2190-\u23ff\u2460-\u27bf\u2900-\u2bff]/.test(text)) files.add('NotoSansSymbols2-Regular.ttf').add('NotoSansSymbols-Regular.ttf').add('NotoSansMath-Regular.ttf');
  if (/[\u{1f000}-\u{1faff}\u2600-\u27bf]\ufe0f?/u.test(text) && /[\u{1f000}-\u{1faff}]|\ufe0f|[\u2705\u274c\u2b50\u26a1]/u.test(text)) files.add('NotoColorEmoji.ttf');
  return { files: [...files].sort(), asian: [...kinds].sort(), missing: [...missing.values()].sort() };
}
const unescape = (text: string): string => text.replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16))).replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code))).replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
/** Font names and letters of a DOCX, XLSX, PPTX or OpenDocument file. */
export async function readZipFonts(zip: JSZip): Promise<{ names: Set<string>; text: string; embedded: string[] }> {
  const names = new Set<string>(), letters = new Set<string>(), embedded: string[] = [];
  for (const entry of Object.values(zip.files)) {
    if (entry.dir || !/^(word\/(document|styles|header\d*|footer\d*|footnotes|endnotes|comments|numbering|glossary\/.*|charts\/.*|diagrams\/.*)|word\/theme\/.*|xl\/(styles|sharedStrings|theme\/.*|charts\/.*|drawings\/[^/]*|worksheets\/[^/]*)|ppt\/(presentation|slides\/[^/]*|slideMasters\/[^/]*|slideLayouts\/[^/]*|notesSlides\/[^/]*|theme\/.*|charts\/.*|diagrams\/.*)|word\/fontTable|content|styles)\.xml$/.test(entry.name)) continue;
    const xml = await entry.async('string'); if (xml.length > 80_000_000) continue;
    if (entry.name === 'word/fontTable.xml') { for (const [, name, body] of xml.matchAll(/<w:font w:name="([^"]*)">(.*?)<\/w:font>/gs)) if (/<w:embedRegular/.test(body!)) embedded.push(unescape(name!)); continue; }
    if (entry.name === 'ppt/presentation.xml') for (const [, body] of xml.matchAll(/<p:embeddedFont>(.*?)<\/p:embeddedFont>/gs)) { const name = /typeface="([^"]*)"/.exec(body!)?.[1]; if (name) embedded.push(unescape(name)); }
    // Themes and lists of styles name many fonts for other languages, which most documents never use.
    const theme = entry.name.includes('/theme/');
    for (const match of xml.matchAll(theme ? /<a:latin typeface="([^"]+)"/g : /(?: w:(?:ascii|hAnsi)|<w:rFonts[^>]*? w:eastAsia|<a:(?:latin|ea|cs|sym) typeface|<(?:name|rFont) val|(?:style|fo):font-(?:name|family))="([^"]+)"/g)) names.add(unescape(match[1]!).replace(/^['"]|['"]$/g, ''));
    if (!theme && letters.size < 20000) for (const char of unescape(xml.replace(/<[^>]+>/g, ' '))) if (char > '\u02ff') letters.add(char);
  }
  return { names, text: [...letters].join(''), embedded };
}
/** Font names in the older formats DOC, XLS, PPT and RTF, where they are stored as plain or two-byte text. */
export function readBinaryFonts(bytes: Uint8Array): { names: Set<string>; text: string } {
  const names = new Set<string>(), known = [...new Set(Object.values(matched).map(family => family.for))], single = new TextDecoder('latin1').decode(bytes), double = new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length & ~1)), shifted = new TextDecoder('utf-16le').decode(bytes.subarray(1, 1 + ((bytes.length - 1) & ~1)));
  for (const name of known) if (single.includes(name) || double.includes(name) || shifted.includes(name)) names.add(name);
  const letters = new Set<string>(); for (const char of double) if (/[\u0900-\u109f\u1200-\u137f\u1780-\u17ff\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(char)) letters.add(char);
  // Random bytes also look like single letters of these scripts, so only frequent ones count.
  return { names, text: letters.size > 40 || /[\u3040-\u30ff]{4}|[\u0980-\u09ff]{4}|[\u0900-\u097f]{4}/.test(double) ? [...letters].join('') : '' };
}
