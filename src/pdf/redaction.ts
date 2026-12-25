import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import wasmUrl from '@embedpdf/pdfium/pdfium.wasm?url';
import { visibleFrame } from './directEdit';
import { displaySize, pdfBounds, toDisplay } from './editModel';
import { findPattern, findWords, redactPatterns, type RedactPattern } from './redactPatterns';
import { cleanAfterRedaction, separatePages, settleGroups } from './redactCleanup';
import type { Area, EncodeJpeg, Redactor } from './redactPdfium';
import { asNewField, detectFields, type PageLayout } from './formDetection';
import { MAX_NEW_FIELDS, type NewFormField } from './formFieldDefinitions';
import type { InputFile, OperationProgress, OperationResult } from './types';

export interface RedactionMark { page: number; x: number; y: number; width: number; height: number }
export interface RedactionSettings { color: string; label: string; sanitize: boolean }
export const MAX_REDACTIONS = 5000;

/** Marks use fractions of the displayed page; the engine needs PDF coordinates. */
export function areasByPage(doc: PDFDocument, marks: readonly RedactionMark[]): Map<number, Area[]> {
  const result = new Map<number, Area[]>();
  for (const mark of marks) {
    const frame = visibleFrame(doc.getPage(mark.page - 1)), size = displaySize(frame), box = pdfBounds(frame, { x: mark.x * size.width, y: mark.y * size.height, width: mark.width * size.width, height: mark.height * size.height });
    result.set(mark.page, [...result.get(mark.page) ?? [], { left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height }]);
  }
  return result;
}
/** Marks every place of some words or of a kind of information. */
export async function findWith(engine: Redactor, source: Uint8Array, search: { query?: string; whole?: boolean; pattern?: RedactPattern }): Promise<RedactionMark[]> {
  const doc = await PDFDocument.load(source, { updateMetadata: false }), found = engine.find(source, text => search.pattern ? findPattern(text, search.pattern) : findWords(text, search.query ?? '', search.whole), MAX_REDACTIONS);
  return found.flatMap(({ page, areas }) => {
    const frame = visibleFrame(doc.getPage(page - 1)), size = displaySize(frame);
    return areas.map(area => {
      const a = toDisplay(frame, area.left, area.bottom), b = toDisplay(frame, area.right, area.top), left = Math.max(0, Math.min(a[0], b[0]) - .3), top = Math.max(0, Math.min(a[1], b[1]) - .6), right = Math.min(size.width, Math.max(a[0], b[0]) + .3), bottom = Math.min(size.height, Math.max(a[1], b[1]) + .6);
      return { page, x: left / size.width, y: top / size.height, width: (right - left) / size.width, height: (bottom - top) / size.height };
    }).filter(mark => mark.width > 0 && mark.height > 0);
  });
}
export async function redactWith(engine: Redactor, source: Uint8Array, marks: readonly RedactionMark[], settings: RedactionSettings, encode?: EncodeJpeg, progress: (done: number, total: number) => void = () => {}): Promise<OperationResult> {
  if (!marks.length || marks.length > MAX_REDACTIONS) throw Error(`Choose between one and ${MAX_REDACTIONS.toLocaleString('en')} redaction areas.`);
  const before = await PDFDocument.load(source, { updateMetadata: false }), areas = areasByPage(before, marks);
  const numbers = [...areas.keys()], separated = separatePages(before, numbers), input = settleGroups(before, numbers) || separated ? await before.save({ updateFieldAppearances: false }) : source;
  const { bytes, pages, leftover } = await engine.redact(input, areas, { color: rgb(settings.color), label: settings.label.slice(0, 60) }, encode, progress);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false }), report = cleanAfterRedaction(doc, areas, pages.flatMap(page => page.removed), settings.sanitize);
  const output = await doc.save({ useObjectStreams: true, updateFieldAppearances: false }), pictures = pages.filter(page => page.asPicture).map(page => page.page);
  const sum = (key: 'letters' | 'pictures' | 'drawings'): number => pages.reduce((total, page) => total + page[key], 0);
  return { outputs: [{ name: 'redacted.pdf', type: 'application/pdf', buffer: output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength) as ArrayBuffer }],
    info: { pageCount: doc.getPageCount(), marks: marks.length, markedPages: pages.length, letters: sum('letters'), pictures: sum('pictures'), drawings: sum('drawings'), picturePages: pictures.join(', '), pictureReasons: [...new Set(pages.map(page => page.reason).filter(Boolean))].join(', '), comments: report.comments, fields: report.fields, attachments: report.attachments, scripts: report.scripts, bookmarks: report.bookmarks, propertiesCleared: report.properties, leftover: JSON.stringify(leftover.slice(0, 50)) } };
}
function rgb(value: string): [number, number, number] { const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value); return match ? [parseInt(match[1]!, 16), parseInt(match[2]!, 16), parseInt(match[3]!, 16)] : [0, 0, 0]; }

const jpeg: EncodeJpeg = async (rgba, width, height) => {
  const canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d'); if (!context) throw Error('Pictures could not be stored on this device.');
  context.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: .9 }); canvas.width = canvas.height = 1; return new Uint8Array(await blob.arrayBuffer());
};
let loading: Promise<Redactor> | undefined;
function engine(): Promise<Redactor> {
  return loading ??= (async () => {
    const [{ createRedactor }, response] = await Promise.all([import('./redactPdfium'), fetch(wasmUrl)]); if (!response.ok) throw Error('The redaction engine could not load. Reconnect and retry.');
    return createRedactor(new Uint8Array(await response.arrayBuffer()));
  })().catch(error => { loading = undefined; throw error; });
}
export async function redactContent(files: InputFile[], options: Record<string, unknown>, progress: (event: OperationProgress) => void): Promise<OperationResult> {
  return redactWith(await engine(), new Uint8Array(files[0]!.buffer), options.marks as RedactionMark[], { color: String(options.color ?? '#000000'), label: String(options.label ?? ''), sanitize: options.sanitize !== false }, typeof OffscreenCanvas === 'undefined' ? undefined : jpeg,
    (done, total) => progress({ stage: 'processing', completed: done, total, percent: Math.round(done * 95 / Math.max(1, total)), message: `Removing content on page ${done + 1} of ${total}` }));
}
export async function findRedactions(files: InputFile[], options: Record<string, unknown>): Promise<OperationResult> {
  const pattern = typeof options.pattern === 'string' && options.pattern in redactPatterns ? options.pattern as RedactPattern : undefined;
  return { outputs: [], info: { marks: JSON.stringify(await findWith(await engine(), new Uint8Array(files[0]!.buffer), { query: String(options.query ?? ''), whole: options.whole === true, pattern })) } };
}
/** Suggests form fields for every page of a printed form. */
export async function detectWith(engine: Redactor, source: Uint8Array): Promise<NewFormField[]> {
  const doc = await PDFDocument.load(source, { updateMetadata: false }), fields: NewFormField[] = [], names = new Set(doc.getForm().getFields().map(field => field.getName()));
  engine.contents(source, (number, { letters, shapes }) => {
    if (fields.length >= MAX_NEW_FIELDS) return;
    const page = doc.getPage(number - 1), frame = visibleFrame(page), { width, height } = displaySize(frame);
    const place = (box: Area): { x: number; y: number; width: number; height: number } => { const a = toDisplay(frame, box.left, box.bottom), b = toDisplay(frame, box.right, box.top); return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) }; };
    const taken = (page.node.Annots()?.asArray() ?? []).flatMap(ref => { const item = doc.context.lookup(ref); if (!(item instanceof PDFDict) || item.lookup(PDFName.of('Subtype')) !== PDFName.of('Widget')) return []; const rect = item.lookup(PDFName.of('Rect')); if (!(rect instanceof PDFArray)) return []; const { x, y, width: w, height: h } = rect.asRectangle(); return [place({ left: x, bottom: y, right: x + w, top: y + h })]; });
    const layout: PageLayout = { page: number, width, height, letters: letters.map(({ char, box }) => ({ char, ...place(box) })), shapes: shapes.map(({ box, plain }) => ({ plain, ...place(box) })), taken };
    fields.push(...detectFields(layout, names).map(field => asNewField(field, layout)));
  });
  return fields.slice(0, MAX_NEW_FIELDS);
}
export async function detectFormFields(files: InputFile[]): Promise<OperationResult> { return { outputs: [], info: { fields: JSON.stringify(await detectWith(await engine(), new Uint8Array(files[0]!.buffer))) } }; }
