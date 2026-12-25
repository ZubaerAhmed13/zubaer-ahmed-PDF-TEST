import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream, degrees, popGraphicsState, pushGraphicsState } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { TextWriter, fontPaths, setFontSource, standardCanWrite } from '../src/pdf/allText';
import { addPageNumbers, addWatermark, fillForms } from '../src/pdf/core';
import { addImageWatermark } from '../src/pdf/imageWatermark';
import { createFormFields } from '../src/pdf/formCreation';
import type { InputFile, OperationResult } from '../src/pdf/types';

beforeAll(() => setFontSource(async path => new Uint8Array(await readFile('public/' + path))));
const quiet = (): void => {};
const input = (bytes: Uint8Array, name = 'a.pdf'): InputFile => ({ name, type: 'application/pdf', buffer: bytes.slice().buffer as ArrayBuffer });
const outputOf = (result: OperationResult): Uint8Array => new Uint8Array(result.outputs[0]!.buffer);
interface Item { str: string; transform: number[]; width: number }
async function items(bytes: Uint8Array, page = 1): Promise<Item[]> {
  const doc = await getDocument({ data: bytes.slice(), standardFontDataUrl: new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
  try { return (await (await doc.getPage(page)).getTextContent()).items.filter((item): item is typeof item & Item => 'str' in item) as Item[]; } finally { await doc.destroy(); }
}
/** The same letters, however a program orders the parts of joined ones. */
const letters = (text: string): string => [...text.normalize('NFD').replace(/[\s\u200b]+/g, '')].sort().join('');

describe('text of every alphabet', () => {
  it('stays with the standard fonts whenever they have the letters', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
    expect(standardCanWrite(font, 'Grüße – 5 €\nnext')).toBe(true); expect(standardCanWrite(font, 'বাংলা')).toBe(false);
    expect(fontPaths('বাংলা', true)).toContain('office-fonts/NotoSansBengali-Bold.ttf'); expect(fontPaths('Привет', false)).not.toContain('office-fonts/NotoSansBengali-Regular.ttf');
  });
  it.each(['Привет Ελληνικά Tiếng Việt', 'আমার সোনার বাংলা', 'हिन्दी क्षत्रिय', '日本語のテキスト 中文 한국어', 'ภาษาไทย ខ្មែរ', '✓ ★ → ∑'])('writes %s and keeps it readable', async text => {
    const doc = await PDFDocument.create(), page = doc.addPage([600, 100]), writer = await TextWriter.create(doc, [text]), line = writer.line(text);
    page.pushOperators(pushGraphicsState(), ...writer.operators(line, 20, 40, 20), popGraphicsState()); writer.addFonts(page.node.normalizedEntries().Resources);
    const bytes = await doc.save(), found = await items(bytes); expect(line.width).toBeGreaterThan(2);
    expect(letters(found.map(item => item.str).join(''))).toBe(letters(text));
  });
  it('orders right-to-left words with numbers and Latin words', async () => {
    const doc = await PDFDocument.create(), writer = await TextWriter.create(doc, ['שלום 12 abc']), line = writer.line('שלום 12 abc');
    // Seen from the left: abc, 12, then the Hebrew word from its last letter to its first.
    const shown = line.parts.flatMap(part => part.glyphs.flatMap(glyph => glyph.codes)).map(code => String.fromCodePoint(code)).join('').replace(/\s/g, ''); expect(shown).toBe('abc12םולש');
  });
  it('breaks lines between words, also without spaces, and names letters without a font', async () => {
    const doc = await PDFDocument.create(), text = 'ภาษาไทยไม่มีช่องว่างระหว่างคำแต่ก็ตัดบรรทัดได้', writer = await TextWriter.create(doc, [text]), lines = writer.wrap(text, 8);
    expect(lines.length).toBeGreaterThan(2); expect(lines.every(line => line.width <= 8)).toBe(true); expect(lines.map(line => line.text).join('')).toBe(text);
    await expect(TextWriter.create(doc, ['abc 𐎀'])).rejects.toThrow('𐎀');
  });
});

describe('watermarks and numbers belong to the page as it is seen', () => {
  const page = async (rotation: number, crop?: [number, number, number, number], size: [number, number] = [600, 800]): Promise<Uint8Array> => { const doc = await PDFDocument.create(), sheet = doc.addPage(size); if (crop) sheet.setCropBox(...crop); sheet.setRotation(degrees(rotation)); return doc.save(); };
  /** The middle and the direction of the text on the displayed page. */
  const seen = async (bytes: Uint8Array): Promise<{ x: number; y: number; angle: number; width: number; view: [number, number] }> => {
    const doc = await getDocument({ data: bytes.slice(), standardFontDataUrl: new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
    try {
      const sheet = await doc.getPage(1), view = sheet.getViewport({ scale: 1 }), item = (await sheet.getTextContent()).items.find((entry): entry is typeof entry & Item => 'str' in entry && entry.str.trim() !== '') as Item, [a, b, c, d, e, f] = item.transform as [number, number, number, number, number, number], size = Math.hypot(a, b);
      const middle = [e + a / size * item.width / 2 + c * .36, f + b / size * item.width / 2 + d * .36], [x, y] = view.convertToViewportPoint(middle[0]!, middle[1]!) as [number, number], start = view.convertToViewportPoint(e, f) as [number, number], end = view.convertToViewportPoint(e + a, f + b) as [number, number];
      return { x, y, angle: Math.round(Math.atan2(start[1]! - end[1]!, end[0]! - start[0]!) * 180 / Math.PI), width: item.width, view: [view.width, view.height] };
    } finally { await doc.destroy(); }
  };
  it.each([[0, undefined], [90, undefined], [180, undefined], [270, undefined], [90, [100, 150, 400, 500]], [0, [100, 150, 400, 500]]] as [number, [number, number, number, number] | undefined][])('text watermark sits in the middle at %i° with crop %j', async (rotation, crop) => {
    const result = await seen(outputOf(await addWatermark([input(await page(rotation, crop))], { text: 'CONFIDENTIAL' }, quiet)));
    expect(result.angle).toBe(-35); expect(Math.abs(result.x - result.view[0] / 2)).toBeLessThan(2); expect(Math.abs(result.y - result.view[1] / 2)).toBeLessThan(2);
  });
  it('shrinks long text on small pages until all of it is visible', async () => {
    const result = await seen(outputOf(await addWatermark([input(await page(0, undefined, [200, 200]))], { text: 'STRICTLY CONFIDENTIAL DO NOT DISTRIBUTE', fontSize: 60 }, quiet))); expect(result.width * Math.cos(35 * Math.PI / 180)).toBeLessThanOrEqual(200);
  });
  it('writes a watermark and Bates numbers in other alphabets', async () => {
    expect(letters((await items(outputOf(await addWatermark([input(await page(90))], { text: 'গোপনীয় নথি' }, quiet)))).map(item => item.str).join(''))).toBe(letters('গোপনীয় নথি'));
    expect((await items(outputOf(await addPageNumbers([input(await page(0))], { format: 'bates', prefix: 'Дело-', digits: 4 }, quiet)))).map(item => item.str).join('')).toBe('Дело-0001');
  });
  it('places a picture in the corner that people see', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8AAQgxQAAAX+AH/2Vyq/QAAAABJRU5ErkJggg==', 'base64'), bytes = outputOf(await addImageWatermark([input(await page(90)), { name: 'a.png', type: 'image/png', buffer: new Uint8Array(png).buffer }], { imagePosition: 'top-left', imageWidthPercent: 25, imageMargin: 20 }, quiet));
    const doc = await getDocument({ data: bytes.slice() }).promise;
    try { const sheet = await doc.getPage(1), list = await sheet.getOperatorList(), matrix = list.argsArray.filter((args, i) => list.fnArray[i] === 12 && args).map(args => args as number[]).reduce(([a, b, c, d, e, f], [g, h, i, j, k, l]) => [a! * g! + c! * h!, b! * g! + d! * h!, a! * i! + c! * j!, b! * i! + d! * j!, a! * k! + c! * l! + e!, b! * k! + d! * l! + f!], [1, 0, 0, 1, 0, 0]), view = sheet.getViewport({ scale: 1 }), at = (x: number, y: number): number[] => view.convertToViewportPoint(matrix[0]! * x + matrix[2]! * y + matrix[4]!, matrix[1]! * x + matrix[3]! * y + matrix[5]!); expect(at(0, 1).map(Math.round)).toEqual([20, 20]); expect(at(1, 0)[0]).toBeCloseTo(20 + view.width / 4, 0); } finally { await doc.destroy(); }
  });
  it('counts to the last number that is really written', async () => {
    const doc = await PDFDocument.create(); for (let i = 0; i < 3; i++) doc.addPage(); const bytes = outputOf(await addPageNumbers([input(await doc.save())], { pages: '2-3', start: 5 }, quiet));
    expect((await items(bytes, 2)).map(item => item.str).join('')).toBe('Page 5 of 6'); expect((await items(bytes, 3)).map(item => item.str).join('')).toBe('Page 6 of 6');
  });
});

describe('forms in every alphabet', () => {
  const form = async (): Promise<Uint8Array> => { const doc = await PDFDocument.create(), sheet = doc.addPage([400, 400]), fields = doc.getForm(); fields.createTextField('name').addToPage(sheet, { x: 20, y: 340, width: 200, height: 24 }); const notes = fields.createTextField('notes'); notes.enableMultiline(); notes.addToPage(sheet, { x: 20, y: 200, width: 200, height: 100 }); const town = fields.createDropdown('town'); town.addToPage(sheet, { x: 20, y: 150, width: 200, height: 24 }); town.setOptions(['ঢাকা', 'Berlin']); const short = fields.createTextField('short'); short.setMaxLength(3); short.addToPage(sheet, { x: 20, y: 100, width: 60, height: 24 }); return doc.save(); };
  const values = { name: 'জুবায়ের আহমেদ', notes: 'Привет\nمرحبا 25', town: 'ঢাকা' };
  it('keeps the typed value and draws it, also when the form is flattened', async () => {
    const filled = outputOf(await fillForms([input(await form())], { values: JSON.stringify(values) }, quiet)), doc = await PDFDocument.load(filled); expect(doc.getForm().getTextField('name').getText()).toBe(values.name); expect(doc.getForm().getTextField('notes').getText()).toBe(values.notes); expect(doc.getForm().getDropdown('town').getSelected()).toEqual(['ঢাকা']);
    const flat = outputOf(await fillForms([input(await form())], { values: JSON.stringify(values), flatten: true }, quiet)); expect((await PDFDocument.load(flat)).catalog.has(PDFName.of('AcroForm'))).toBe(false); expect(letters((await items(flat)).map(item => item.str).join(''))).toBe(letters(values.name + values.notes + values.town));
  });
  it('says which text is too long', async () => { await expect(fillForms([input(await form())], { values: JSON.stringify({ short: 'abcd' }) }, quiet)).rejects.toThrow('up to 3 characters'); });
  it('creates lists with choices in other alphabets', async () => {
    const doc = await PDFDocument.create(); doc.addPage([400, 400]); const made = outputOf(await createFormFields([input(await doc.save())], { fieldDefinitions: JSON.stringify([{ type: 'list', name: 'towns', page: 1, required: false, left: 10, top: 10, width: 50, height: 20, choices: ['ঢাকা', 'Berlin'] }]) }, quiet)), list = (await PDFDocument.load(made)).getForm().getOptionList('towns');
    expect(list.getOptions()).toEqual(['ঢাকা', 'Berlin']); const look = list.acroField.getWidgets()[0]!.dict.lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N')) as PDFRawStream, content = Buffer.from(decodePDFRawStream(look).decode()).toString('latin1'); expect(content.match(/ Tj/g)!.length).toBe(10);
  });
});
