import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNull, PDFNumber, PDFObject, PDFPageLeaf, PDFParser, PDFRef, PDFStream, PDFWriter, type PDFContext } from 'pdf-lib';
import { PdfOperationError } from './errors';
import type { InputFile, OperationProgress, OperationResult } from './types';

const name = (value: string): PDFName => PDFName.of(value);
/** Bytes as text, so that positions in both are the same. */
const latin = (bytes: Uint8Array): string => { let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); return text; };
const readObjects = (bytes: Uint8Array): Promise<PDFContext> => PDFParser.forBytesWithOptions(bytes, Infinity, false).parseDocument();

/**
 * Second try for files that have lost their end or their table of contents: reads every object that is still complete
 * and builds a new document from the pages. Used when qpdf finds no way into the file.
 */
export async function salvagePdf(source: Uint8Array): Promise<{ bytes: Uint8Array; pages: number; expected: number; empty: number }> {
  const text = latin(source), starts = [...text.matchAll(/(?<![0-9])(\d{1,10})[ \t\r\n]+(\d{1,5})[ \t\r\n]+obj\b/g)].map(match => ({ from: match.index, ref: PDFRef.of(Number(match[1]), Number(match[2])) }));
  if (!starts.length) throw new PdfOperationError('NOTHING_TO_SAVE', 'There is nothing left in this file that can be saved.');
  // Each object is read alone, so a broken one cannot spoil the others. Of several versions the last complete one counts.
  const whole = await PDFDocument.create({ updateMetadata: false }), { context } = whole, order: PDFRef[] = [], header = new TextEncoder().encode('%PDF-1.7\n'), tail = new TextEncoder().encode('\nendobj\n'); let locked = /\/Encrypt\b[\s\S]{0,40}?(\d+\s+\d+\s+R|<<)/.test(text);
  for (const [ref] of context.enumerateIndirectObjects()) context.delete(ref);
  for (let i = 0; i < starts.length; i++) {
    const { from } = starts[i]!, next = starts[i + 1]?.from ?? source.length, end = text.lastIndexOf('endobj', next); if (end <= from) continue;
    const body = source.subarray(from, end), piece = new Uint8Array(header.length + body.length + tail.length); piece.set(header); piece.set(body, header.length); piece.set(tail, header.length + body.length);
    try { const part = await readObjects(piece); for (const [ref, object] of part.enumerateIndirectObjects()) { if (!context.lookup(ref)) order.push(ref); context.assign(ref, object); } if (part.trailerInfo.Encrypt) locked = true; } catch { /* This object is damaged. */ }
  }
  if (locked) throw new PdfOperationError('PASSWORD_REQUIRED', 'This damaged PDF also has a password, so its contents cannot be read.');
  const typed = (type: string): PDFRef[] => order.filter(ref => { const item = context.lookup(ref); return item instanceof PDFDict && item.get(name('Type')) === name(type); });
  let expected = 0, best: { root: PDFDict; pages: PDFRef[]; complete: boolean } | null = null;
  for (const ref of typed('Catalog')) {
    const root = context.lookup(ref) as PDFDict, pages: PDFRef[] = [], seen = new Set<string>(); let complete = true;
    const walk = (value: PDFObject | undefined): void => {
      const node = value && context.lookup(value); if (!(node instanceof PDFDict) || !(value instanceof PDFRef)) { complete = false; return; } if (seen.has(value.toString())) return; seen.add(value.toString());
      if (node.get(name('Type')) === name('Page') || !node.has(name('Kids'))) { pages.push(value); return; } const kids = node.lookup(name('Kids')); if (kids instanceof PDFArray) kids.asArray().forEach(walk); else complete = false;
    };
    walk(root.get(name('Pages'))); const count = root.lookup(name('Pages')); if (count instanceof PDFDict) { const total = count.lookup(name('Count')); if (total instanceof PDFNumber) expected = Math.max(expected, total.asNumber()); }
    if (!best || pages.length >= best.pages.length) best = { root, pages, complete };
  }
  // With a gap in the list of pages, all pages in the file are taken in the order in which they were written.
  const all = typed('Page'), pages = best && best.complete && best.pages.length ? best.pages : all; if (!pages.length) throw new PdfOperationError('NOTHING_TO_SAVE', 'No page of this file is complete enough to be saved.');
  for (const ref of pages) {
    const page = context.lookup(ref) as PDFDict; for (const entry of PDFPageLeaf.InheritableEntries) { let node: PDFDict | undefined = page; for (let i = 0; i < 40 && node && !page.has(name(entry)); i++) { const value: PDFObject | undefined = node.get(name(entry)); if (value) page.set(name(entry), value); const up: PDFObject | undefined = node.lookup(name('Parent')); node = up instanceof PDFDict ? up : undefined; } }
    if (!page.has(name('MediaBox'))) page.set(name('MediaBox'), context.obj([0, 0, 595.28, 841.89])); if (!page.has(name('Resources'))) page.set(name('Resources'), context.obj({}));
  }
  // Whatever points to a lost object lets go of it before new objects get a number, because they could take the number of a lost one.
  let empty = 0; const lost = (value: PDFObject): boolean => value instanceof PDFRef && !context.lookup(value);
  for (const ref of pages) { const page = context.lookup(ref) as PDFDict, contents = page.get(name('Contents')); if (!contents) continue; const list = context.lookup(contents); if (!list || list instanceof PDFArray && list.size() && list.asArray().every(lost)) empty++; }
  for (const [, object] of context.enumerateIndirectObjects()) {
    const seen = new Set<PDFObject>(), walk = (value: PDFObject): void => { if (seen.has(value)) return; seen.add(value); if (value instanceof PDFStream) walk(value.dict); else if (value instanceof PDFDict) { for (const [entry, item] of value.entries()) if (lost(item)) value.delete(entry); else if (!(item instanceof PDFRef)) walk(item); } else if (value instanceof PDFArray) for (let i = value.size() - 1; i >= 0; i--) { const item = value.get(i); if (lost(item)) value.set(i, PDFNull); else if (!(item instanceof PDFRef)) walk(item); } }; walk(object);
  }
  for (const ref of pages) { const page = context.lookup(ref) as PDFDict; for (const entry of ['Contents', 'Annots']) { const list = page.lookup(name(entry)); if (list instanceof PDFArray) for (let i = list.size() - 1; i >= 0; i--) if (list.get(i) === PDFNull) list.remove(i); } }
  const root = best?.root ?? context.obj({ Type: 'Catalog' }) as PDFDict, tree = context.obj({ Type: 'Pages', Count: pages.length }) as PDFDict, treeRef = context.register(tree), kids = PDFArray.withContext(context);
  for (const ref of pages) { (context.lookup(ref) as PDFDict).set(name('Parent'), treeRef); kids.push(ref); } tree.set(name('Kids'), kids); root.set(name('Type'), name('Catalog')); root.set(name('Pages'), treeRef);
  context.trailerInfo.Root = context.register(root); delete context.trailerInfo.Info; delete context.trailerInfo.ID; delete context.trailerInfo.Encrypt;
  // Lists and tables of the old file are not needed any more.
  for (const ref of order) { const item = context.lookup(ref) as { dict?: PDFDict } | undefined, type = item?.dict?.get?.(name('Type')); if (type === name('XRef') || type === name('ObjStm')) context.delete(ref); }
  const doc = await PDFDocument.load(await PDFWriter.forContext(context, 50).serializeToBuffer(), { updateMetadata: false }); return { bytes: await doc.save({ updateFieldAppearances: false }), pages: doc.getPageCount(), expected: Math.max(expected, pages.length), empty };
}
export async function salvage(files: InputFile[], _options: Record<string, unknown>, emit: (progress: OperationProgress) => void): Promise<OperationResult> {
  const file = files[0]!; emit({ stage: 'processing', completed: 0, total: 1, percent: 40, message: 'Collecting the pages that are still complete' });
  const { bytes, pages, expected, empty } = await salvagePdf(new Uint8Array(file.buffer)), stem = file.name.replace(/\.pdf$/i, '').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 96) || 'document';
  return { outputs: [{ name: `${stem}-repaired.pdf`, type: 'application/pdf', buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }], info: { recoveredPages: pages - empty, expectedPages: expected, warning: 'rebuilt' } };
}
