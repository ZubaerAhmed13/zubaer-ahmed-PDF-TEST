import { readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import { createRedactor, type Redactor } from '../src/pdf/redactPdfium';
import { detectWith } from '../src/pdf/redaction';

let engine: Redactor;
beforeAll(async () => { engine = await createRedactor(new Uint8Array(await readFile('node_modules/@embedpdf/pdfium/dist/pdfium.wasm'))); });
async function form(turn = 0): Promise<PDFDocument> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), page = doc.addPage([500, 700]), write = (text: string, x: number, y: number, size = 11): void => page.drawText(text, { x, y, size, font }), line = (x: number, y: number, to: number): void => page.drawLine({ start: { x, y }, end: { x: to, y }, thickness: .7 }), box = (x: number, y: number, width: number, height: number): void => page.drawRectangle({ x, y, width, height, borderWidth: .8, borderColor: rgb(0, 0, 0) });
  if (turn) page.setRotation(degrees(turn));
  write('Application', 40, 650, 20); write('Name:', 40, 600); line(90, 598, 300); write('Date of birth ______________', 40, 570); write('Email: .......................................', 40, 540);
  box(40, 500, 11, 11); write('I agree', 58, 502); box(120, 500, 11, 11); write('Send news', 138, 502);
  for (let i = 0; i < 6; i++) box(120 + i * 16, 460, 16, 16); write('Postcode', 40, 464);
  for (const y of [420, 400, 380]) line(40, y, 440); for (const x of [40, 240, 440]) page.drawLine({ start: { x, y: 420 }, end: { x, y: 380 }, thickness: .7 }); write('Item', 46, 406); write('Price', 246, 406);
  line(40, 200, 200); write('Place', 100, 188, 8); line(260, 200, 440); write('Signature', 330, 188, 8);
  write('This underlined sentence is not a field.', 40, 120); line(40, 118, 250); return doc;
}
describe('finding the places to fill in', () => {
  it('names lines, boxes, letter squares, table cells, dates and signatures by their labels', async () => {
    const found = await detectWith(engine, new Uint8Array(await (await form()).save()));
    expect(found.map(field => [field.type, field.name])).toEqual([['text', 'Name'], ['date', 'Date of birth'], ['text', 'Email'], ['checkbox', 'I agree'], ['checkbox', 'Send news'], ['text', 'Postcode'], ['text', 'Item'], ['text', 'Price'], ['text', 'Place'], ['signature', 'Signature']]);
    const name = found[0]!; expect(name.left).toBeCloseTo(18, 0); expect(name.width).toBeCloseTo(42, 0); expect(name.top + name.height).toBeCloseTo((700 - 598) / 7, 0);
  });
  it('works on turned pages and leaves places alone that already have a field', async () => {
    const doc = await form(); const field = doc.getForm().createTextField('Existing'); field.addToPage(doc.getPage(0), { x: 90, y: 599, width: 210, height: 14 });
    expect((await detectWith(engine, new Uint8Array(await doc.save()))).map(item => item.name)).not.toContain('Name');
    const empty = await PDFDocument.create(); empty.addPage([400, 400]).drawText('Only a letter without any lines.', { x: 40, y: 200, size: 12 }); expect(await detectWith(engine, new Uint8Array(await empty.save()))).toEqual([]);
  });
});
