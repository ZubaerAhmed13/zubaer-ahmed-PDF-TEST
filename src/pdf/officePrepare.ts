import type JSZip from 'jszip';
import { fontNeeds, knownFont, plainName, readZipFonts, type FontNeeds } from './officeFonts';

/** How wide sheets are put on pages. */
export type SheetFit = 'file' | 'width' | 'page';
export interface PreparedOffice { data: ArrayBuffer; needs: FontNeeds; /** All fonts the document names. */ names: string[]; /** Word would print empty pages so that chapters start on the right side. */ emptyPages?: boolean }
const attribute = (tag: string, name: string): string => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1] ?? '';
const safe = (text: string): string => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'), plain = (text: string): string => text.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const latin = /^[\x20-\x7e]+$/;

/** Word stores what replaces a font on computers that do not have it. Without that, the kind of the font decides, as in Word. */
export function wordReplacements(fontTable: string, available: (name: string) => boolean): Map<string, string> {
  const result = new Map<string, string>();
  for (const [, open, body] of fontTable.matchAll(/<w:font\b([^>]*)>(.*?)<\/w:font>/gs)) {
    const name = plain(attribute(open!, 'w:name')); if (!name || !latin.test(name) || available(name)) continue;
    const names = plain(/<w:altName w:val="([^"]*)"/.exec(body!)?.[1] ?? '').split(/[,;]/).map(item => item.trim()), other = names.find(item => item && available(item));
    const family = /<w:family w:val="([^"]*)"/.exec(body!)?.[1], fixed = /<w:pitch w:val="fixed"/.test(body!);
    if (/<w:charset w:val="02"/.test(body!)) continue;
    result.set(name, other ?? (fixed || family === 'modern' ? 'Courier New' : family === 'swiss' ? 'Arial' : 'Times New Roman'));
  }
  return result;
}
/** Word adds an empty page before a restarted page number only when left and right pages differ, and before a section that must start on an odd or even page. */
export function hasEmptyPages(settings: string, body: string): boolean {
  if (/<w:(?:evenAndOddHeaders|mirrorMargins)(?![^>]*w:val="(?:0|false|off)")[^>]*>/.test(settings)) return true;
  return [...body.matchAll(/<w:sectPr\b.*?<\/w:sectPr>/gs)].slice(1).some(([section]) => /<w:type w:val="(?:odd|even)Page"/.test(section) && !/<w:pgNumType\b[^>]*w:start=/.test(section));
}
/** End of the element that starts at a position, counting elements of the same name inside it. */
function endOf(xml: string, from: number, name: string): number {
  let depth = 0; const tags = new RegExp(`<(/?)${name}(?=[\\s/>])[^>]*?(/?)>`, 'g'); tags.lastIndex = from;
  for (let match = tags.exec(xml); match; match = tags.exec(xml)) { if (match[1]) depth--; else if (!match[2]) depth++; if (depth <= 0) return tags.lastIndex; }
  return xml.length;
}
/** The text as it is when all tracked changes are accepted. */
export function acceptChanges(xml: string): string {
  if (!/<w:(?:ins|del|moveFrom|moveTo|\w+PrChange|numberingChange)[\s>]/.test(xml)) return xml;
  let next = xml.replace(/<w:(\w+PrChange|numberingChange|cellIns|cellMerge)\b(?:[^>]*\/>|.*?<\/w:\1>)/gs, '').replace(/<w:(del|moveFrom)(?=\s)[^>]*[^/]>.*?<\/w:\1>/gs, '').replace(/<w:(?:ins|moveTo)(?=\s)[^>]*>|<\/w:(?:ins|moveTo)>|<w:(?:moveFrom|moveTo)Range(?:Start|End)\b[^>]*\/>/g, '');
  const row = /<w:tr(?=[\s>])[^>]*>(?:<w:tblPrEx>.*?<\/w:tblPrEx>)?<w:trPr>(?:(?!<\/w:trPr>).)*?<w:del\s[^>]*\/>/s;
  for (let match = row.exec(next); match; match = row.exec(next)) next = next.slice(0, match.index) + next.slice(endOf(next, match.index, 'w:tr'));
  // A deleted paragraph mark joins the paragraph with the next one, whose layout stays.
  const mark = /<w:p(?=[\s>])[^>]*>(<w:pPr>(?:(?!<\/w:pPr>).)*?)<w:(?:del|moveFrom)\s[^>]*\/>/s;
  for (let match = mark.exec(next); match; match = mark.exec(next)) {
    const from = match.index, end = endOf(next, from, 'w:p'), whole = next.slice(from, end), body = whole.replace(/^<w:p[^>]*>/, '').replace(/<\/w:p>$/, ''), inner = body.slice(body.indexOf('</w:pPr>') + 8), after = /^(?:<w:(?:bookmark|comment)\w*\b[^>]*\/>)*(<w:p(?:\s[^>]*[^/])?>)(<w:pPr>.*?<\/w:pPr>|<w:pPr\/>)?/s.exec(next.slice(end));
    if (after) next = next.slice(0, from) + after[0] + inner + next.slice(end + after[0].length);
    else next = next.slice(0, from) + whole.replace(/<w:(?:del|moveFrom)\s[^>]*\/>/, '') + next.slice(end);
  }
  return next;
}
/** Fields whose stored text Word shows as it is. LibreOffice would calculate them again, or show parts of nested fields several times. */
const stored = /^(IF|DOCPROPERTY|DOCVARIABLE|QUOTE|FILLIN|ASK|SET|MERGEFIELD|MERGEREC|NEXT|COMPARE|TITLE|SUBJECT|AUTHOR|KEYWORDS|COMMENTS|LASTSAVEDBY|FILENAME|FILESIZE|TEMPLATE|INFO|USERNAME|USERINITIALS|USERADDRESS|SAVEDATE|CREATEDATE|PRINTDATE|EDITTIME|REVNUM|NUMWORDS|NUMCHARS|CITATION|BIBLIOGRAPHY|ADDIN|MACROBUTTON|GREETINGLINE|ADDRESSBLOCK|AUTOTEXT|AUTOTEXTLIST|SEQ|LISTNUM|DATABASE|INCLUDETEXT|LINK|=)/i;
export function keepFieldText(xml: string): string {
  if (!xml.includes('fldChar') && !xml.includes('fldSimple')) return xml;
  interface Field { from: number; code: string; keep: boolean; result: boolean; marks: [number, number][] }
  const open: Field[] = [], cuts: [number, number][] = [];
  for (const match of xml.matchAll(/<w:fldChar\b[^>]*?w:fldCharType="(begin|separate|end)"[^>]*?(?:\/>|>.*?<\/w:fldChar>)|<w:instrText\b[^>]*>(.*?)<\/w:instrText>|<w:instrText\b[^>]*\/>/gs)) {
    const at = match.index, range: [number, number] = [at, at + match[0].length], field = open[open.length - 1];
    if (match[1] === 'begin') { open.push({ from: at, code: '', keep: !/<w:ffData/.test(match[0]), result: false, marks: [range] }); continue; }
    if (!field) continue;
    if (!match[1]) { if (!field.result) field.code += match[2] ?? ''; field.marks.push(range); continue; }
    field.marks.push(range);
    if (match[1] === 'separate') { field.result = true; continue; }
    open.pop();
    const outer = open[open.length - 1];
    // Everything inside the code of an outer field disappears together with that code.
    if (field.keep && stored.test(field.code.trim())) { if (field.result) cuts.push(...field.marks); }
    if (outer && !outer.result) { outer.marks.push(...field.marks); for (const part of xml.slice(field.from, range[1]).matchAll(/<w:t\b[^>]*>.*?<\/w:t>|<w:t\b[^>]*\/>/gs)) outer.marks.push([field.from + part.index, field.from + part.index + part[0].length]); }
  }
  let next = xml;
  if (cuts.length) { const parts: string[] = []; let end = 0; for (const [from, to] of cuts.sort((a, b) => a[0] - b[0] || b[1] - a[1])) { if (to <= end) continue; parts.push(xml.slice(end, Math.max(end, from))); end = to; } parts.push(xml.slice(end)); next = parts.join(''); }
  return next.replace(/<w:fldSimple\b[^>]*?w:instr="\s*([^"]*)"[^>]*>(.*?)<\/w:fldSimple>/gs, (whole, code: string, inner: string) => (stored.test(code) && !inner.includes('<w:fldSimple') ? inner : whole));
}
async function each(zip: JSZip, pattern: RegExp, change: (xml: string, name: string) => string): Promise<boolean> {
  let changed = false;
  for (const entry of Object.values(zip.files)) if (!entry.dir && pattern.test(entry.name)) { const before = await entry.async('string'), after = change(before, entry.name); if (after !== before) { zip.file(entry.name, after); changed = true; } }
  return changed;
}
async function prepareWord(zip: JSZip, available: (name: string) => boolean, final: boolean): Promise<boolean> {
  const table = await zip.file('word/fontTable.xml')?.async('string') ?? '', swaps = wordReplacements(table, available);
  const swap = (whole: string, before: string, name: string, after: string): string => { const other = swaps.get(plain(name)); return other ? before + safe(other) + after : whole; };
  return each(zip, /^word\/(?!fontTable)[^/]+\.xml$|^word\/theme\/[^/]+\.xml$|^word\/glossary\/[^/]+\.xml$/, xml => (swaps.size ? xml.replace(/<w:rFonts\b[^>]*>/g, tag => tag.replace(/( w:(?:ascii|hAnsi|cs|eastAsia)=")([^"]*)(")/g, swap)).replace(/(<a:latin typeface=")([^"]*)(")/g, swap) : xml))
    .then(async changed => await each(zip, /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/, xml => keepFieldText(final ? acceptChanges(xml) : xml)) || changed);
}
async function prepareSlides(zip: JSZip, available: (name: string) => boolean): Promise<boolean> {
  // The upper half of pitchFamily is the kind of the font: 1 with serifs, 2 without, 3 fixed width.
  return each(zip, /^ppt\/(slides|slideLayouts|slideMasters|notesSlides|theme|diagrams|charts)\/[^/]+\.xml$|^ppt\/presentation\.xml$/, xml => xml.replace(/<a:latin\b[^>]*>/g, tag => {
    const name = plain(attribute(tag, 'typeface')); if (!name || name.startsWith('+') || !latin.test(name) || available(name)) return tag;
    const kind = Number(attribute(tag, 'pitchFamily')) >> 4;
    return tag.replace(/typeface="[^"]*"/, `typeface="${kind === 1 ? 'Times New Roman' : kind === 3 ? 'Courier New' : 'Arial'}"`);
  }));
}
/** Sets the page fit in every worksheet. Schema order matters: sheetPr is the first child and pageSetup follows pageMargins. */
export function fitSheet(xml: string, fit: Exclude<SheetFit, 'file'>): string {
  if (!/<(?:x:)?worksheet[\s>]/.test(xml)) return xml;
  const height = fit === 'page' ? '1' : '0';
  let next = /<sheetPr\b/.test(xml) ? xml.replace(/<sheetPr\b([^>]*?)(\/>|>(.*?)<\/sheetPr>)/s, (_, attributes: string, _rest: string, inner?: string) => `<sheetPr${attributes}>${(inner ?? '').replace(/<pageSetUpPr\b[^>]*\/>/, '')}<pageSetUpPr fitToPage="1"/></sheetPr>`) : xml.replace(/(<worksheet\b[^>]*>)/, '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>');
  if (/<pageSetup\b/.test(next)) next = next.replace(/<pageSetup\b([^>]*?)\/>/, (_, attributes: string) => `<pageSetup${attributes.replace(/\s(?:fitToWidth|fitToHeight|scale)="[^"]*"/g, '')} fitToWidth="1" fitToHeight="${height}"/>`);
  else {
    const setup = `<pageSetup fitToWidth="1" fitToHeight="${height}"/>`;
    if (/<pageMargins\b[^>]*\/>/.test(next)) next = next.replace(/<pageMargins\b[^>]*\/>/, margins => margins + setup);
    else { const later = /<(headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b|<\/worksheet>/.exec(next); if (later) next = next.slice(0, later.index) + setup + next.slice(later.index); }
  }
  // Fixed column breaks would split the page again.
  return next.replace(/<colBreaks\b.*?<\/colBreaks>/s, '').replace(fit === 'page' ? /<rowBreaks\b.*?<\/rowBreaks>/s : /$^/, '');
}
/** Reads the fonts of a zipped Office file and changes what LibreOffice would treat differently from Microsoft Office. */
export async function prepareOffice(zip: JSZip, data: ArrayBuffer, options: { fit?: SheetFit; final?: boolean; own?: readonly string[] } = {}): Promise<PreparedOffice> {
  const { names, text, embedded } = await readZipFonts(zip), present = new Set([...(options.own ?? []), ...embedded].map(plainName)), available = (name: string): boolean => present.has(plainName(name)) || knownFont(name);
  const needs = fontNeeds(names, text, [...(options.own ?? []), ...embedded]);
  const read = async (name: string): Promise<string> => await zip.file(name)?.async('string') ?? '', emptyPages = hasEmptyPages(await read('word/settings.xml'), await read('word/document.xml'));
  // LibreOffice leaves out files that other programs inserted as a whole. Word turns them into normal text when it saves.
  if ((await read('word/document.xml')).includes('<w:altChunk')) throw Error('Another program put whole files inside this document, and they would be missing in the PDF. Open it in Word, save it, and try again.');
  let changed = await prepareWord(zip, available, options.final === true); changed = await prepareSlides(zip, available) || changed;
  if (options.fit && options.fit !== 'file') { const fit = options.fit; changed = await each(zip, /^xl\/worksheets\/[^/]+\.xml$/, xml => fitSheet(xml, fit)) || changed; }
  if (changed) { const after = await readZipFonts(zip), more = fontNeeds(after.names, text, [...present]); needs.files = [...new Set([...needs.files, ...more.files])].sort(); needs.asian = [...new Set([...needs.asian, ...more.asian])].sort(); }
  return { data: changed ? await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } }) : data, needs, names: [...names], emptyPages };
}
