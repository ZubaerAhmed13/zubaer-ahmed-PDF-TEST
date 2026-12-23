import { expect, it } from 'vitest';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { addPageNumbers, organizePdf } from '../src/pdf/core';
import type { InputFile } from '../src/pdf/types';
const quiet = () => {};
async function make(name: string, widths: number[], turn = 0): Promise<InputFile> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  widths.forEach((width, i) => { const page = doc.addPage([width, 600]); page.drawText(`${name} ${i + 1}`, { x: 40, y: 500, font, size: 14 }); page.setRotation(degrees(turn)); });
  const bytes = await doc.save(); return { name: name + '.pdf', type: 'application/pdf', buffer: bytes.slice().buffer };
}
it('combines pages of several PDFs with blank pages in the chosen order', async () => {
  const files = [await make('Main', [301, 302, 303]), await make('Extra', [401, 402], 90)];
  const result = await organizePdf(files, { order: '2,0,2,1,1', sources: '0,0,1,0,1', rotations: '1,0,0,0,1' }, quiet);
  const doc = await PDFDocument.load(result.outputs[0]!.buffer);
  expect(doc.getPages().map(page => [page.getWidth(), page.getHeight(), page.getRotation().angle])).toEqual([[302, 600, 90], [302, 600, 0], [402, 600, 90], [301, 600, 0], [401, 600, 180]]);
  await expect(organizePdf(files, { order: '9,0', sources: '1,0' }, quiet)).rejects.toThrow('Invalid page');
  const part = await organizePdf(files, { order: '3', sources: '0', rotations: '0', extract: true }, quiet);
  expect(part.outputs[0]!.name).toBe('extracted-pages.pdf'); expect((await PDFDocument.load(part.outputs[0]!.buffer)).getPageCount()).toBe(1);
});
it('puts numbers in the chosen corner of turned pages and writes Bates numbers', async () => {
  for (const turn of [0, 90, 180, 270]) {
    const result = await addPageNumbers([await make('Doc', [400, 400], turn)], { format: 'bates', prefix: 'ABC-', suffix: '', digits: 6, start: 41, position: 'top-right', margin: 20, fontSize: 10 }, quiet);
    const doc = await getDocument({ data: new Uint8Array(result.outputs[0]!.buffer), useSystemFonts: true }).promise;
    try {
      const page = await doc.getPage(2), view = page.getViewport({ scale: 1 }), item = (await page.getTextContent()).items.find(entry => 'str' in entry && entry.str.includes('ABC-000042'));
      if (!item || !('str' in item)) throw Error('number missing');
      const [x, y] = view.convertToViewportPoint(item.transform[4], item.transform[5]) as [number, number];
      expect(x + item.width).toBeCloseTo(view.width - 20, 0); expect(y).toBeLessThan(32); expect(y).toBeGreaterThan(20);
    } finally { await doc.destroy(); }
  }
});
