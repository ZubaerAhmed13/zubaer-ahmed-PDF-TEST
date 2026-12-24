import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import { visibleFrame } from './directEdit';
import { displaySize, pdfBounds, type EditObject } from './editModel';
import { writeMarkup } from './markup';
import type { PageDifference } from './pdfComparison';

/** A copy of the new version in which every changed place is highlighted and explained in a comment. */
export async function markChanges(bytes: ArrayBuffer, rows: readonly PageDifference[]): Promise<Uint8Array | null> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }); let count = 0;
  for (const row of rows) {
    if (!row.rightPage) continue; const page = doc.getPage(row.rightPage - 1), unit = page.node.lookup(PDFName.of('UserUnit')); if (unit) continue; const frame = visibleFrame(page), size = displaySize(frame);
    const comment = (text: string, x: number, y: number): void => { const box = pdfBounds(frame, { x: Math.max(0, Math.min(size.width - 20, x)), y: Math.max(0, Math.min(size.height - 20, y)), width: 20, height: 20 }); page.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [box.x, box.y, box.x + box.width, box.y + box.height], Contents: PDFHexString.fromText(text), T: PDFHexString.fromText('DocFlow Compare'), Name: 'Comment', C: [.86, .25, .2], F: 4, P: page.ref }))); count++; };
    for (const change of row.added) {
      if (count > 5000) break;
      const lines = change.lines.filter(line => line.width > .5 && line.height > .5 && line.x >= 0 && line.y >= 0 && line.x + line.width <= size.width && line.y + line.height <= size.height); if (!lines.length) continue;
      const x = Math.min(...lines.map(line => line.x)), y = Math.min(...lines.map(line => line.y)), width = Math.max(...lines.map(line => line.x + line.width)) - x, height = Math.max(...lines.map(line => line.y + line.height)) - y;
      const mark: EditObject = { id: `compare-${row.rightPage}-${count}`, page: row.rightPage, kind: 'native-highlight', x, y, width, height, size: 14, color: '#7ee29b', opacity: .5, text: change.before ? `Before: ${change.before.slice(0, 1500)}` : 'New text', parts: lines.map(line => [(line.x - x) / width, (line.y - y) / height, line.width / width, line.height / height]) };
      writeMarkup(doc, frame, mark); count++;
    }
    // Deleted words have no place in the new version, so they are listed at the top of the page.
    const replaced = new Set(row.added.map(change => change.before).filter(Boolean)), deleted = row.changes.filter(change => change.kind === 'removed' && !replaced.has(change.text)).map(change => change.text);
    if (row.leftPage === null) comment('This page is new.', 6, 6);
    else if (deleted.length) comment('Deleted on this page:\n' + deleted.map(text => '• ' + text).join('\n').slice(0, 4000), 6, 6);
  }
  return count ? await doc.save({ useObjectStreams: true }) : null;
}
