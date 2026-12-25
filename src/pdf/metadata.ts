import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { PdfOperationError } from './errors';
import type { InputFile, OperationProgress, OperationResult } from './types';

/** Font names as other PDF programs list them: without the marker of a partly stored font. */
function fonts(doc: PDFDocument): string[] {
  const names = new Map<string, boolean>(), text = (value: unknown) => value instanceof PDFName ? value.decodeText() : '';
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict) || text(object.get(PDFName.of('Type'))) !== 'Font' || !text(object.get(PDFName.of('BaseFont'))) || /^CIDFont/.test(text(object.get(PDFName.of('Subtype'))))) continue;
    const name = text(object.get(PDFName.of('BaseFont'))).replace(/^[A-Z]{6}\+/, ''); let descriptor: unknown;
    try { descriptor = object.lookup(PDFName.of('FontDescriptor')) ?? object.lookupMaybe(PDFName.of('DescendantFonts'), PDFArray)?.lookupMaybe(0, PDFDict)?.lookup(PDFName.of('FontDescriptor')); } catch { descriptor = undefined; }
    names.set(name, (names.get(name) ?? true) && (text(object.get(PDFName.of('Subtype'))) === 'Type3' || descriptor instanceof PDFDict && ['FontFile', 'FontFile2', 'FontFile3'].some(key => descriptor.has(PDFName.of(key)))));
  }
  return [...names].map(([name, stored]) => name + (stored ? ' (stored in the file)' : ' (not stored in the file)')).sort();
}

type Progress = (progress: OperationProgress) => void;

function ensurePdf(file: InputFile): void {
  const header = new Uint8Array(file.buffer, 0, Math.min(5, file.buffer.byteLength));
  if (new TextDecoder('ascii').decode(header) !== '%PDF-') {
    throw new PdfOperationError('INVALID_PDF', `${file.name} is not a valid PDF file.`);
  }
}

export async function metadata(files: InputFile[], _options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF.');
  ensurePdf(file);
  try {
    const doc = await PDFDocument.load(file.buffer, { updateMetadata: false });
    const sizes = new Map<string, number>(); for (const page of doc.getPages()) { const { width, height } = page.getSize(), turned = page.getRotation().angle % 180 !== 0, [w, h] = (turned ? [height, width] : [width, height]).map(value => Math.round(value / 72 * 254) / 10), key = `${w} × ${h} mm`; sizes.set(key, (sizes.get(key) ?? 0) + 1); }
    const catalogVersion = doc.catalog.get(PDFName.of('Version')), header = /^%PDF-(\d\.\d)/.exec(new TextDecoder('latin1').decode(new Uint8Array(file.buffer, 0, Math.min(8, file.buffer.byteLength))))?.[1] ?? '', later = catalogVersion instanceof PDFName ? catalogVersion.decodeText() : '';
    const info = {
      version: later > header ? later : header,
      fileSize: file.buffer.byteLength,
      pageSizes: [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([size, count]) => sizes.size > 1 ? `${size} (${count} ${count === 1 ? 'page' : 'pages'})` : size).join('\n'),
      fonts: fonts(doc).slice(0, 60).join('\n'),
      title: doc.getTitle() ?? '',
      author: doc.getAuthor() ?? '',
      subject: doc.getSubject() ?? '',
      keywords: doc.getKeywords() ?? '',
      creator: doc.getCreator() ?? '',
      producer: doc.getProducer() ?? '',
      pageCount: doc.getPageCount(),
      encrypted: false,
      creationDate: doc.getCreationDate()?.toISOString() ?? '',
      modificationDate: doc.getModificationDate()?.toISOString() ?? ''
    };
    emit({ stage: 'finalizing', completed: 1, total: 1, percent: 100, message: 'Metadata read' });
    return { outputs: [], info };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) {
      throw new PdfOperationError('PASSWORD_REQUIRED', `${file.name} is locked. Unlock it first with the tool Unlock PDF.`, message);
    }
    throw new PdfOperationError('INVALID_PDF', `${file.name} could not be parsed.`, message);
  }
}
