import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFString, StandardFonts, beginMarkedContent, concatTransformationMatrix, decodePDFRawStream, degrees, drawObject, endMarkedContent, popGraphicsState, pushGraphicsState, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createRedactor, judgePath, type Redactor } from '../src/pdf/redactPdfium';
import { findWith, redactWith, type RedactionMark } from '../src/pdf/redaction';
import { findPattern, type RedactPattern } from '../src/pdf/redactPatterns';

let engine: Redactor;
beforeAll(async () => { engine = await createRedactor(new Uint8Array(await readFile('node_modules/@embedpdf/pdfium/dist/pdfium.wasm'))); });
const settings = { color: '#000000', label: '', sanitize: true };
/** A mark around part of a line, as fractions of the displayed page. */
const mark = (page: PDFPage, number: number, x: number, y: number, width: number, height: number): RedactionMark => ({ page: number, x: x / page.getWidth(), y: 1 - (y + height) / page.getHeight(), width: width / page.getWidth(), height: height / page.getHeight() });
const around = (page: PDFPage, number: number, font: PDFFont, line: string, word: string, x: number, y: number, size: number): RedactionMark => mark(page, number, x + font.widthOfTextAtSize(line.slice(0, line.indexOf(word)), size) + .4, y - size * .15, font.widthOfTextAtSize(word, size) - .8, size * .85);
const run = async (doc: PDFDocument, marks: RedactionMark[], extra: Partial<typeof settings> = {}) => { const result = await redactWith(engine, new Uint8Array(await doc.save()), marks, { ...settings, ...extra }); return { ...result, bytes: new Uint8Array(result.outputs[0]!.buffer), info: result.info! }; };
async function texts(bytes: Uint8Array): Promise<string[]> {
  const doc = await getDocument({ data: bytes.slice(), standardFontDataUrl: new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
  try { return await Promise.all(Array.from({ length: doc.numPages }, async (_, i) => (await (await doc.getPage(i + 1)).getTextContent()).items.map(item => 'str' in item ? item.str : '').join(' ').replace(/\s+/g, ' ').trim())); } finally { await doc.destroy(); }
}
/** Everything stored in the file: strings and unpacked streams. */
async function everything(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }); let all = Buffer.from(bytes).toString('latin1');
  const visit = (value: unknown, depth = 0): void => {
    if (depth > 12) return;
    if (value instanceof PDFString || value instanceof PDFHexString) all += '\n' + value.decodeText();
    else if (value instanceof PDFArray) value.asArray().forEach(item => visit(item, depth + 1));
    else if (value instanceof PDFDict) value.entries().forEach(([, item]) => visit(item, depth + 1));
    else if (value instanceof PDFRawStream) { visit(value.dict, depth + 1); if (value.dict.lookup(PDFName.of('Subtype')) !== PDFName.of('Image')) try { all += '\n' + Buffer.from(decodePDFRawStream(value).decode()).toString('latin1').replace(/<([\da-fA-F]{2,})>/g, (_, hex: string) => Buffer.from(hex, 'hex').toString('latin1')).replace(/\) -?[\d.]+ \(/g, ''); } catch { /* fonts */ } }
  };
  for (const [, object] of doc.context.enumerateIndirectObjects()) visit(object); return all;
}

describe('redaction that keeps the rest of the document', () => {
  it('removes only the marked words, on pages of any kind, and keeps the other text selectable', async () => {
    const doc = await PDFDocument.create(); doc.registerFontkit(fontkit);
    const plain = await doc.embedFont(StandardFonts.Helvetica), own = await doc.embedFont(await readFile('public/native-fonts/DocFlowSourceSans.ttf'), { subset: true });
    const a = doc.addPage([400, 400]); a.drawText('Visible SECRET words', { x: 40, y: 340, size: 20, font: plain }); a.drawText('Größe GEHEIM bleibt', { x: 40, y: 300, size: 20, font: own }); a.drawLine({ start: { x: 20, y: 280 }, end: { x: 380, y: 280 }, thickness: 2, color: rgb(1, 0, 0) });
    const inner = await PDFDocument.create(), serif = await inner.embedFont(StandardFonts.TimesRoman), small = inner.addPage([200, 60]); small.drawText('Group SECRET group', { x: 10, y: 20, size: 18, font: serif });
    const [part] = await doc.embedPdf(await inner.save()), b = doc.addPage([400, 400]); b.drawPage(part!, { x: 50, y: 200 });
    const c = doc.addPage([400, 300]); c.setRotation(degrees(90)); c.drawText('Turned SECRET page', { x: 40, y: 200, size: 20, font: plain });
    for (let i = 0; i < 30; i++) doc.addPage([400, 400]).drawText('Page ' + (i + 4), { x: 40, y: 200, size: 20, font: plain });
    const turnedX = 40 + plain.widthOfTextAtSize('Turned ', 20) + .4, turnedW = plain.widthOfTextAtSize('SECRET', 20) - .8;
    const result = await run(doc, [around(a, 1, plain, 'Visible SECRET words', 'SECRET', 40, 340, 20), around(a, 1, own, 'Größe GEHEIM bleibt', 'GEHEIM', 40, 300, 20), around(b, 2, serif, 'Group SECRET group', 'SECRET', 60, 220, 18),
      // On the displayed page, turned by 90°, x runs along the height of the page.
      { page: 3, x: 197 / 300, y: turnedX / 400, width: 17 / 300, height: turnedW / 400 }]);
    const pages = await texts(result.bytes);
    expect(pages.slice(0, 4)).toEqual(['Visible words Größe bleibt', 'Group group', 'Turned page', 'Page 4']); expect(pages).toHaveLength(33);
    const all = await everything(result.bytes); expect(all).not.toContain('SECRET'); expect(all).not.toContain('GEHEIM');
    expect(result.info).toMatchObject({ pageCount: 33, markedPages: 3, letters: 24, picturePages: '', leftover: '[]' });
  });
  it('removes comments, links, form values, titles, attachments and spoken text that repeat the words', async () => {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), page = doc.addPage([400, 400]);
    doc.setTitle('About SECRET plans'); doc.setAuthor('Someone'); await doc.attach(new TextEncoder().encode('SECRET file'), 'SECRET.txt');
    page.pushOperators(beginMarkedContent('Span')); page.drawText('The SECRET word', { x: 40, y: 340, size: 20, font }); page.pushOperators(endMarkedContent());
    const field = doc.getForm().createTextField('name'); field.setText('SECRET value'); field.addToPage(page, { x: 100, y: 336, width: 90, height: 24, font }); field.addToPage(doc.addPage([400, 400]), { x: 10, y: 10, width: 90, height: 24, font });
    const other = doc.getForm().createTextField('other'); other.setText('stays'); other.addToPage(page, { x: 40, y: 40, width: 90, height: 24, font });
    const note = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [90, 340, 110, 360], Contents: PDFString.of('SECRET note') })), reply = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [300, 300, 320, 320], Contents: PDFString.of('Answer to SECRET'), IRT: note })), keep = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [300, 200, 320, 220], Contents: PDFString.of('Unrelated note') }));
    for (const item of [note, reply, keep]) page.node.addAnnot(item);
    const element = doc.context.register(doc.context.obj({ Type: 'StructElem', S: 'Span', Pg: page.ref, ActualText: PDFString.of('The SECRET word') })); doc.catalog.set(PDFName.of('StructTreeRoot'), doc.context.obj({ Type: 'StructTreeRoot', K: [element] }));
    const item = doc.context.register(doc.context.obj({ Title: PDFString.of('Chapter SECRET') })); doc.catalog.set(PDFName.of('Outlines'), doc.context.obj({ First: item, Last: item, Count: 1 }));
    const result = await run(doc, [around(page, 1, font, 'The SECRET word', 'SECRET', 40, 340, 20)]), all = await everything(result.bytes);
    expect(all).not.toContain('SECRET'); expect(all).toContain('Unrelated note'); expect(all).not.toContain('Someone');
    expect(result.info).toMatchObject({ comments: 1, fields: 1, attachments: 1, bookmarks: 1, propertiesCleared: true });
    const saved = await PDFDocument.load(result.bytes); expect(saved.getForm().getFields().map(value => value.getName())).toEqual(['other']);
  });
  it('removes letters that were saved as drawings and keeps lines and backgrounds', async () => {
    const doc = await PDFDocument.create(), page = doc.addPage([400, 400]), curve = 'M0 0 C 5 0 10 5 10 10 C 10 15 5 20 0 20 Z';
    page.drawRectangle({ x: 20, y: 280, width: 360, height: 60, color: rgb(.9, .95, 1) }); page.drawLine({ start: { x: 20, y: 270 }, end: { x: 380, y: 270 }, thickness: 1 });
    for (let i = 0; i < 8; i++) page.drawSvgPath(curve, { x: 40 + i * 30, y: 320, color: rgb(.1, .1, .1) });
    const result = await run(doc, [mark(page, 1, 95, 295, 80, 30)]); expect(result.info).toMatchObject({ drawings: 3, picturePages: '' });
    const content = await everything(result.bytes); expect(content.match(/ c\b/g)!.length).toBe(10);
  });
  it('turns only the page with an inseparable drawing into a picture and keeps its other text selectable', async () => {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), page = doc.addPage([400, 400]);
    page.drawText('Selectable heading', { x: 40, y: 360, size: 18, font }); page.drawText('SECRET', { x: 150, y: 200, size: 18, font }); page.drawSvgPath('M0 0 ' + Array.from({ length: 40 }, (_, i) => `C ${i * 8 + 2} ${i % 2 * 200} ${i * 8 + 5} ${i % 3 * 90} ${i * 8 + 8} ${i % 2 * 180}`).join(' '), { x: 40, y: 300, borderColor: rgb(0, 0, 1) });
    doc.addPage([400, 400]).drawText('Next page', { x: 40, y: 200, size: 18, font });
    const result = await run(doc, [mark(page, 1, 145, 190, 80, 30)]); expect(result.info.picturePages).toBe('1');
    expect(await texts(result.bytes)).toEqual(['Selectable heading', 'Next page']); expect(await everything(result.bytes)).not.toContain('SECRET');
  });
  it('changes a shared picture only on the marked page and destroys its pixels', async () => {
    const doc = await PDFDocument.create(), pixels = new Uint8Array(await readFile('public/icons/icon-192.png')), image = await doc.embedPng(pixels), pages = [1, 2].map(() => { const page = doc.addPage([400, 400]); page.drawImage(image, { x: 100, y: 100, width: 200, height: 200 }); return page; });
    const result = await run(doc, [mark(pages[0]!, 1, 100, 100, 200, 100)]), saved = await PDFDocument.load(result.bytes);
    const picture = (index: number) => { const objects = saved.getPage(index).node.Resources()!.lookup(PDFName.of('XObject'), PDFDict); return Buffer.from(decodePDFRawStream(objects.lookup(objects.keys()[0]!) as PDFRawStream).decode()); };
    const [first, second] = [picture(0), picture(1)], row = 192 * 3, tail = first.subarray(150 * row, 151 * row); expect(new Set(tail).size).toBe(1); expect(new Set(second.subarray(second.length - second.length / 4, second.length)).size).toBeGreaterThan(1); expect(result.info.pictures).toBe(1);
  });
  it('writes the chosen label, reports the same words elsewhere and works on a second pass', async () => {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), page = doc.addPage([400, 400]), next = doc.addPage([400, 400]);
    page.drawText('Dear Miller family', { x: 40, y: 340, size: 20, font }); next.drawText('Yours, Miller', { x: 40, y: 340, size: 20, font });
    const result = await run(doc, [around(page, 1, font, 'Dear Miller family', 'Miller', 40, 340, 20)], { label: 'NAME' });
    expect(await texts(result.bytes)).toEqual(['Dear family NAME', 'Yours, Miller']); expect(JSON.parse(String(result.info.leftover))).toEqual([{ text: 'Miller', pages: [2] }]);
    const again = await redactWith(engine, result.bytes, [around(next, 2, font, 'Yours, Miller', 'Miller', 40, 340, 20)], settings); expect((await texts(new Uint8Array(again.outputs[0]!.buffer)))[1]).toBe('Yours,');
  });
  it('judges drawings: letters go, long lines stay, big curves need a picture', () => {
    const area = { left: 100, right: 200, bottom: 100, top: 120 }, part = (left: number, bottom: number, right: number, top: number, simple = false) => ({ box: { left, bottom, right, top }, simple });
    expect(judgePath([part(0, 110, 400, 111, true)], [area])).toEqual({ action: 'keep' }); expect(judgePath([part(195, 100, 210, 118)], [area])).toEqual({ action: 'remove' });
    expect(judgePath([part(0, 0, 400, 300)], [area])).toEqual({ action: 'picture' }); expect(judgePath([part(110, 100, 120, 118), part(300, 100, 310, 118)], [area])).toEqual({ action: 'part', keep: [false, true] });
  });
});

describe('finding private information', () => {
  it('finds words exactly, across lines and without regard to accents, on turned pages too', async () => {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.TimesRoman), page = doc.addPage([400, 400]), turned = doc.addPage([400, 300]);
    page.drawText('Mr. José Müller and mullerstrasse, José', { x: 30, y: 340, size: 16, font }); page.drawText('Müller again', { x: 30, y: 320, size: 16, font }); turned.setRotation(degrees(90)); turned.drawText('Turned Jose Muller', { x: 30, y: 200, size: 16, font });
    const source = new Uint8Array(await doc.save()), all = await findWith(engine, source, { query: 'jose  muller' }); expect(all.map(item => item.page)).toEqual([1, 1, 1, 2]);
    const { outputs } = await redactWith(engine, source, all, settings), left = await texts(new Uint8Array(outputs[0]!.buffer)); expect(left).toEqual(['Mr. and mullerstrasse, again', 'Turned']);
    expect(await findWith(engine, source, { query: 'muller' })).toHaveLength(4); expect(await findWith(engine, source, { query: 'muller', whole: true })).toHaveLength(3);
  });
  it('leaves everything else in place when text sits in shifted, turned and scaled groups', async () => {
    const doc = await PDFDocument.create(), page = doc.addPage([600, 800]), font = await doc.embedFont(StandardFonts.Helvetica), { context } = doc;
    const group = (content: string, matrix: number[], inner?: PDFRef): PDFRef => context.register(context.stream(content, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 600, 800], Matrix: matrix, Resources: { Font: { F1: font.ref }, ...(inner ? { XObject: { G: inner } } : {}) } }));
    const deep = group('BT /F1 18 Tf 20 60 Td (SECRET word here) Tj 0 -30 Td (Keep this line) Tj ET', [1, 0, 0, 1, 15, 25]), turned = group('q .9 0 0 .9 5 5 cm /G Do Q BT /F1 12 Tf 10 150 Td (Middle text) Tj ET', [0, 1, -1, 0, 320, 30], deep), outer = group('/G Do q 1 0 0 1 0 330 cm /G Do Q', [1.1, 0, 0, 1.1, 40, 20], turned), key = page.node.newXObject('G', outer);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(.8, 0, 0, .8, 30, 40), drawObject(key), popGraphicsState()); page.drawText('Own text', { x: 400, y: 700, size: 14, font });
    const places = async (bytes: Uint8Array): Promise<string[]> => { const file = await getDocument({ data: bytes.slice() }).promise; try { return (await (await file.getPage(1)).getTextContent()).items.flatMap(item => 'str' in item && item.str.trim() ? [`${item.str.trim()} ${item.transform.map((value: number) => Math.round(value)).join(' ')}`] : []).sort(); } finally { await file.destroy(); } };
    await doc.flush(); const source = new Uint8Array(await doc.save()), { outputs, info } = await redactWith(engine, source, await findWith(engine, source, { query: 'SECRET' }), settings), after = new Uint8Array(outputs[0]!.buffer);
    expect(info).toMatchObject({ letters: 12, picturePages: '' }); expect(await everything(after)).not.toContain('SECRET'); const kept = (list: string[]): string[] => list.filter(text => !/word here/.test(text)); expect(kept(await places(after))).toEqual(kept(await places(source))); expect((await places(after)).filter(text => /^word here/.test(text))).toHaveLength(2);
  });
  it('recognises emails, phone numbers, cards, IBANs, dates and web addresses, and leaves other numbers alone', () => {
    const text = 'Write to anna.b@mail.example.de or call +49 30 1234567, (030) 765 43 21 or 0171-2345678. Card 4111 1111 1111 1111, not 4111 1111 1111 1112. IBAN DE89 3704 0044 0532 0130 00 BIC. Born 24.12.1985, on 3 March 2024 and 2024-05-06. See https://example.org/a?b=1. Invoice 1234567, total 1,234.56 EUR, room 0815.';
    const read = (pattern: RedactPattern): string[] => findPattern(text, pattern).map(([a, b]) => text.slice(a, b));
    expect(read('email')).toEqual(['anna.b@mail.example.de']); expect(read('phone')).toEqual(['+49 30 1234567', '(030) 765 43 21', '0171-2345678']); expect(read('card')).toEqual(['4111 1111 1111 1111']);
    expect(read('iban')).toEqual(['DE89 3704 0044 0532 0130 00']); expect(read('date')).toEqual(['24.12.1985', '3 March 2024', '2024-05-06']); expect(read('web')).toEqual(['https://example.org/a?b=1']);
  });
});
