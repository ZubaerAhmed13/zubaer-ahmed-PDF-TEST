import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFString, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { extractPages, mergePdf, organizePdf, removePages, splitPdf } from '../src/pdf/core';
import { salvagePdf } from '../src/pdf/salvage';
import type { InputFile, OperationResult } from '../src/pdf/types';

const name = (value: string): PDFName => PDFName.of(value), quiet = (): void => {};
/** Four pages with chapters, links (one by name), a field with two places, an attached file, tags and page labels. */
async function book(tag = 'Book'): Promise<InputFile> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), { context } = doc, pages = [1, 2, 3, 4].map(number => { const page = doc.addPage([300, 400]); page.drawText(`${tag} page ${number}`, { x: 20, y: 350, size: 14, font }); return page; });
  const refs = pages.map(() => context.nextRef()), root = context.nextRef(), item = (i: number, title: string, page: number, more: Record<string, PDFRef | number>): void => context.assign(refs[i]!, context.obj({ Title: PDFHexString.fromText(title), Dest: [pages[page]!.ref, 'Fit'], ...more }));
  item(0, 'One', 0, { Parent: root, Next: refs[1]! }); item(1, 'Two', 1, { Parent: root, Prev: refs[0]!, Next: refs[3]!, First: refs[2]!, Last: refs[2]!, Count: 1 }); item(2, 'Two and a half', 2, { Parent: refs[1]! }); item(3, 'Four', 3, { Parent: root, Prev: refs[1]! });
  context.assign(root, context.obj({ Type: 'Outlines', First: refs[0]!, Last: refs[3]!, Count: 4 })); doc.catalog.set(name('Outlines'), root);
  const link = (from: number, more: Record<string, unknown>): void => pages[from]!.node.addAnnot(context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 300, 100, 320], ...more } as never)));
  link(0, { Dest: [pages[3]!.ref, 'Fit'] }); link(3, { A: { S: 'GoTo', D: PDFString.of('second') } }); link(1, { A: { S: 'URI', URI: PDFString.of('https://example.org/') } });
  const field = doc.getForm().createTextField('Name'); field.setText(`${tag} person`); field.addToPage(pages[1]!, { x: 20, y: 200, width: 100, height: 20 }); field.addToPage(pages[2]!, { x: 20, y: 200, width: 100, height: 20 });
  await doc.attach(new TextEncoder().encode(tag), 'data.txt'); (doc.catalog.lookup(name('Names')) as PDFDict | undefined)?.set(name('Dests'), context.obj({ Names: [PDFString.of('second'), [pages[1]!.ref, 'Fit']] }));
  await doc.flush(); const names = doc.catalog.lookup(name('Names'), PDFDict); names.set(name('Dests'), context.obj({ Names: [PDFString.of('second'), context.obj([pages[1]!.ref, 'Fit'])] }));
  const elements = pages.map((page, i) => { page.node.set(name('StructParents'), PDFNumber.of(i)); return context.register(context.obj({ Type: 'StructElem', S: 'P', Pg: page.ref, K: 0, ActualText: PDFHexString.fromText(`${tag} spoken ${i + 1}`) })); });
  doc.catalog.set(name('StructTreeRoot'), context.register(context.obj({ Type: 'StructTreeRoot', K: elements, ParentTree: { Nums: elements.flatMap((element, i) => [i, [element]]) } } as never))); doc.catalog.set(name('PageLabels'), context.obj({ Nums: [0, { S: 'r' }, 2, { S: 'D' }] }));
  return { name: tag + '.pdf', type: 'application/pdf', buffer: (await doc.save()).slice().buffer as ArrayBuffer };
}
interface Entry { title: string; dest: unknown; items: Entry[] }
/** Reads a result with pdf.js, which had no part in writing it. */
async function read(result: OperationResult, index = 0) {
  const bytes = new Uint8Array(result.outputs[index]!.buffer), doc = await getDocument({ data: bytes.slice() }).promise;
  try {
    const at = async (dest: unknown): Promise<number | null> => { const list = typeof dest === 'string' ? await doc.getDestination(dest) : dest as unknown[] | null; return list?.[0] ? await doc.getPageIndex(list[0] as never) + 1 : null; };
    const outline = async (list: Entry[] | null): Promise<unknown[]> => Promise.all((list ?? []).map(async entry => { const kids = await outline(entry.items); return kids.length ? [entry.title, await at(entry.dest), kids] : [entry.title, await at(entry.dest)]; }));
    const pages: string[] = [], links: unknown[] = [];
    for (let i = 1; i <= doc.numPages; i++) { const page = await doc.getPage(i); pages.push((await page.getTextContent()).items.map(item => 'str' in item ? item.str : '').join('')); for (const item of await page.getAnnotations()) if (item.subtype === 'Link') links.push([i, item.url ?? await at(item.dest)]); }
    const own = await PDFDocument.load(bytes), text = own.context.enumerateIndirectObjects().map(([, item]) => { try { return item instanceof PDFRawStream ? Buffer.from(decodePDFRawStream(item).decode()).toString('latin1') : item.toString(); } catch { return ''; } }).join('\n');
    return { pages, links, outline: await outline(await doc.getOutline() as Entry[] | null), labels: await doc.getPageLabels(), files: Object.keys(await doc.getAttachments() ?? {}).sort(), fields: own.getForm().getFields().map(field => [field.getName(), field.acroField.getWidgets().length]), own, has: (words: string): boolean => text.includes(words) || text.toUpperCase().includes(Buffer.from(words, 'latin1').toString('hex').toUpperCase()) || text.toUpperCase().includes(Buffer.from(words, 'utf16le').swap16().toString('hex').toUpperCase()) };
  } finally { await doc.destroy(); }
}

describe('what belongs to the pages stays with them', () => {
  it('removes a page completely, even when other pages link to it', async () => {
    const result = await read(await removePages([await book()], { pages: '4' }, quiet));
    expect(result.pages).toEqual(['Book page 1', 'Book page 2Book person', 'Book page 3Book person'].map((text, i) => i ? expect.stringContaining(`Book page ${i + 1}`) : text)); expect(result.links).toEqual([[2, 'https://example.org/']]);
    expect(result.outline).toEqual([['One', 1], ['Two', 2, [['Two and a half', 3]]]]); expect(result.files).toEqual(['data.txt']); expect(result.fields).toEqual([['Name', 2]]); expect(result.labels).toEqual(['i', 'ii', '1']);
    expect(result.has('Book page 3')).toBe(true); expect(result.has('Book page 4')).toBe(false); expect(result.has('Book spoken 3')).toBe(true); expect(result.has('Book spoken 4')).toBe(false);
  });
  it('keeps a chapter as a heading when only its own page goes, and one place of a field', async () => {
    const result = await read(await removePages([await book()], { pages: '2' }, quiet));
    expect(result.outline).toEqual([['One', 1], ['Two', null, [['Two and a half', 2]]], ['Four', 3]]); expect(result.links).toEqual([[1, 3]]); expect(result.fields).toEqual([['Name', 1]]); expect(result.has('Book page 2')).toBe(false); expect(result.labels).toEqual(['i', '1', '2']);
  });
  it('follows a new order and gives copied pages their own form places', async () => {
    const result = await read(await organizePdf([await book()], { order: '4,3,3,1,2', rotations: '0,0,1,0,0' }, quiet));
    expect(result.outline).toEqual([['One', 4], ['Two', 5, [['Two and a half', 2]]], ['Four', 1]]); expect(result.links).toEqual([[1, 5], [4, 1], [5, 'https://example.org/']]); expect(result.fields).toEqual([['Name', 3]]); expect(result.files).toEqual(['data.txt']);
    expect(result.own.getPages().map(page => page.getRotation().angle)).toEqual([0, 0, 90, 0, 0]);
  });
  it('puts pages of another PDF and blank pages in between', async () => {
    const result = await read(await organizePdf([await book(), await book('Other')], { order: '1,4,0,1,2', sources: '0,1,0,1,0', rotations: '0,0,0,0,0' }, quiet));
    expect(result.pages.map(text => text.slice(0, 12))).toEqual(['Book page 1', 'Other page 4', '', 'Other page 1', expect.stringContaining('Book page 2')]); expect(result.links).toEqual([[4, 2], [5, 'https://example.org/']]); expect(result.has('Other page 3')).toBe(false); expect(result.has('Book page 4')).toBe(false);
  });
  it('combines files with a bookmark for each, unique fields and all attached files', async () => {
    const plain = await PDFDocument.create(); plain.addPage([300, 400]); const result = await read(await mergePdf([await book('First'), await book('Second'), { name: 'Last one.pdf', type: 'application/pdf', buffer: (await plain.save()).slice().buffer as ArrayBuffer }], {}, quiet));
    const chapters = (from: number): unknown[] => [['One', from], ['Two', from + 1, [['Two and a half', from + 2]]], ['Four', from + 3]]; expect(result.outline).toEqual([['First', 1, chapters(1)], ['Second', 5, chapters(5)], ['Last one', 9]]);
    expect(result.links).toEqual([[1, 4], [2, 'https://example.org/'], [4, 2], [5, 8], [6, 'https://example.org/'], [8, 6]]); expect(result.files).toEqual(['data (2).txt', 'data.txt']); expect(result.fields).toEqual([['Name', 2], ['Name_2', 2]]);
    expect(result.own.getForm().getTextField('Name_2').getText()).toBe('Second person');
  });
  it('does not add bookmarks when no file has any', async () => { const make = async (): Promise<InputFile> => { const doc = await PDFDocument.create(); doc.addPage(); return { name: 'a.pdf', type: 'application/pdf', buffer: (await doc.save()).slice().buffer as ArrayBuffer }; }; expect((await read(await mergePdf([await make(), await make()], {}, quiet))).outline).toEqual([]); });
  it('takes only its own chapters and nothing hidden into an extract, and says that attached files stay behind', async () => {
    const extracted = await extractPages([await book()], { pages: '1,3' }, quiet), result = await read(extracted);
    expect(result.outline).toEqual([['One', 1], ['Two', null, [['Two and a half', 2]]]]); expect(result.links).toEqual([]); expect(result.files).toEqual([]); expect(extracted.info).toEqual({ attachmentsLeftOut: 1 }); expect(result.fields).toEqual([['Name', 1]]); for (const page of [2, 4]) expect(result.has(`Book page ${page}`)).toBe(false);
    const parts = await splitPdf([await book()], { mode: 'ranges', ranges: '1-2;3-4', individualPdfResults: true }, quiet); expect((await read(parts, 1)).outline).toEqual([['Two', null, [['Two and a half', 1]]], ['Four', 2]]);
  });
  it('hides layers that were hidden in their own file', async () => {
    const layered = async (hidden: boolean): Promise<InputFile> => { const doc = await PDFDocument.create(), page = doc.addPage(), layer = doc.context.register(doc.context.obj({ Type: 'OCG', Name: PDFString.of('Draft') })); page.node.normalize(); page.node.Resources()!.set(name('Properties'), doc.context.obj({ MC0: layer })); doc.catalog.set(name('OCProperties'), doc.context.obj({ OCGs: [layer], D: { Order: [layer], OFF: hidden ? [layer] : [] } } as never)); return { name: 'l.pdf', type: 'application/pdf', buffer: (await doc.save()).slice().buffer as ArrayBuffer }; };
    const { own } = await read(await mergePdf([await layered(false), await layered(true)], {}, quiet)), layers = own.catalog.lookup(name('OCProperties'), PDFDict), all = layers.lookup(name('OCGs'), PDFArray), off = layers.lookup(name('D'), PDFDict).lookup(name('OFF'), PDFArray);
    expect(all.size()).toBe(2); expect(off.asArray().map(String)).toEqual([String(all.get(1))]); expect(String((own.getPage(1).node.Resources()!.lookup(name('Properties'), PDFDict)).get(name('MC0')))).toBe(String(all.get(1)));
  });
});

describe('rescue of badly damaged files', () => {
  const whole = async (objectStreams: boolean): Promise<Uint8Array> => { const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica); for (let i = 1; i <= 8; i++) doc.addPage([300, 400]).drawText(`Save page ${i}`, { x: 20, y: 350, size: 14, font }); return doc.save({ useObjectStreams: objectStreams }); };
  const read = async (bytes: Uint8Array): Promise<string[]> => { const doc = await getDocument({ data: bytes.slice() }).promise; try { return await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => (await (await doc.getPage(i + 1)).getTextContent()).items.map(item => 'str' in item ? item.str : '').join(''))); } finally { await doc.destroy(); } };
  it('opens a file without its end and without its table of contents', async () => { const bytes = await whole(false), text = Buffer.from(bytes).toString('latin1'), saved = await salvagePdf(bytes.slice(0, text.lastIndexOf('\nxref'))); expect(saved.pages).toBe(8); expect(await read(saved.bytes)).toEqual(Array.from({ length: 8 }, (_, i) => `Save page ${i + 1}`)); });
  it('saves the pages that are left of half a file', async () => { const bytes = await whole(false), saved = await salvagePdf(bytes.slice(0, Math.floor(bytes.length * .5))); expect(saved.pages).toBeGreaterThan(1); expect((await read(saved.bytes))[0]).toBe('Save page 1'); });
  it('reads objects that are stored together', async () => { const bytes = await whole(true), text = Buffer.from(bytes).toString('latin1'); expect((await salvagePdf(bytes.slice(0, text.lastIndexOf('startxref')))).pages).toBe(8); });
  it('explains when nothing is left', async () => { await expect(salvagePdf(new TextEncoder().encode('%PDF-1.7\nnothing here'))).rejects.toThrow('nothing left'); });
});
