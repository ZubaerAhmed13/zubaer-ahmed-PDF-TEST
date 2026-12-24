import { PDFDocument, StandardFonts } from 'pdf-lib';
import { documentProperties } from '../src/v2/documentProperties';
import { describe, expect, it } from 'vitest';
import { metadata } from '../src/pdf/metadata';
import type { InputFile } from '../src/pdf/types';

function corruptPdf(): InputFile {
  const bytes = new TextEncoder().encode('%PDF-1.7\nthis is deliberately not a parseable PDF structure\n%%EOF');
  return {
    name: 'corrupt.pdf',
    type: 'application/pdf',
    buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  };
}

describe('metadata malformed-document boundary', () => {
  it('classifies load or post-load structural failures as INVALID_PDF', async () => {
    await expect(metadata([corruptPdf()], {}, () => undefined)).rejects.toMatchObject({
      name: 'PdfOperationError',
      code: 'INVALID_PDF',
      message: 'corrupt.pdf could not be parsed.'
    });
  });

  it('lists the version, page sizes and fonts of a PDF', async () => {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([595.28, 841.89]).drawText('A', { font }); doc.addPage([841.89, 595.28]); doc.addPage([595.28, 841.89]);
    const bytes = await doc.save(), { info } = await metadata([{ name: 'a.pdf', type: 'application/pdf', buffer: new Uint8Array(bytes).buffer }], {}, () => undefined);
    expect(info).toMatchObject({ version: '1.7', fileSize: bytes.length, pageCount: 3, pageSizes: '210 × 297 mm (2 pages)\n297 × 210 mm (1 page)', fonts: 'Helvetica (not stored in the file)' });
    const html = documentProperties('<a>.pdf', info!); expect(html).toContain('&lt;a&gt;.pdf'); expect(html).toContain('297 × 210 mm (1 page)'); expect(html).toContain('Not given');
  });
});
