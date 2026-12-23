import JSZip from 'jszip';
import {
  PDFDocument,
  PDFDict,
  PDFName,
  PDFRef,
  PDFCheckBox,
  PDFDropdown,
  PDFOptionList,
  PDFPage,
  PDFRadioGroup,
  PDFTextField,
  StandardFonts,
  degrees,
  rgb
} from 'pdf-lib';
import { PdfOperationError } from './errors';
import { displaySize, toPdf } from './editModel';
import { visibleFrame } from './directEdit';
import { MAX_FILE_BYTES, MAX_PAGES, MAX_TOTAL_BYTES } from './resourceBudget';
import { parsePageOrder, parsePageSelection, parseRequiredPageSelection, parseSplitRanges } from './pageRanges';
import {pdfChoiceOptions,setPdfChoiceValues,updatePdfChoiceAppearance} from './formChoices';
import type { InputFile, OperationProgress, OperationResult, OutputFile } from './types';

type Progress = (progress: OperationProgress) => void;

const progress = (emit: Progress, stage: OperationProgress['stage'], completed: number, total: number, message: string): void => {
  const safeTotal = Math.max(total, 1);
  emit({ stage, completed, total, percent: Math.min(100, Math.round((completed / safeTotal) * 100)), message });
};

function asNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}
function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}
function pdfOutput(name: string, bytes: Uint8Array): OutputFile {
  return { name, type: 'application/pdf', buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
}
function ensurePdf(file: InputFile): void {
  const header = new Uint8Array(file.buffer, 0, Math.min(5, file.buffer.byteLength));
  if (new TextDecoder('ascii').decode(header) !== '%PDF-') throw new PdfOperationError('INVALID_PDF', `${file.name} is not a valid PDF file.`);
}
async function loadPdf(file: InputFile): Promise<PDFDocument> {
  ensurePdf(file);
  try {
    const doc = await PDFDocument.load(file.buffer, { updateMetadata: false });
    // pdf-lib can accept a malformed container and fail only when its page tree is traversed.
    // Validate that lazy structure here so every structural tool reports INVALID_PDF consistently.
    doc.getPages();
    return doc;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) throw new PdfOperationError('PASSWORD_REQUIRED', `${file.name} is encrypted or requires a password.`, message);
    throw new PdfOperationError('INVALID_PDF', `${file.name} could not be parsed.`, message);
  }
}
function getAcroForm(file: InputFile, doc: PDFDocument) {
  try {
    const form = doc.getForm();
    const fields = form.getFields();
    return { form, fields };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PdfOperationError('INVALID_PDF', `${file.name} contains a malformed AcroForm structure.`, message);
  }
}
async function savePdf(doc: PDFDocument): Promise<Uint8Array> {
  return doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: true });
}

export async function mergePdf(files: InputFile[], _options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  if (files.length < 2) throw new PdfOperationError('INPUT_REQUIRED', 'Choose at least two PDFs to merge.');
  const output = await PDFDocument.create();
  progress(emit, 'preparing', 0, files.length, 'Preparing documents');
  for (let index = 0; index < files.length; index += 1) {
    const source = await loadPdf(files[index]!);
    const pages = await output.copyPages(source, source.getPageIndices());
    pages.forEach((page) => output.addPage(page));
    progress(emit, 'processing', index + 1, files.length, `Merged ${index + 1} of ${files.length} documents`);
  }
  progress(emit, 'writing', files.length, files.length, 'Writing merged PDF');
  return { outputs: [pdfOutput('merged.pdf', await savePdf(output))] };
}

export async function splitPdf(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF to split.');
  const source = await loadPdf(file);
  const total = source.getPageCount();
  const mode = asString(options.mode, 'ranges');
  let groups: number[][] = [];
  if (mode === 'individual') groups = source.getPageIndices().map((page) => [page]);
  else if (mode === 'every') {
    const every = Math.max(1, Math.floor(asNumber(options.every, 5)));
    for (let start = 0; start < total; start += every) groups.push(source.getPageIndices().slice(start, start + every));
  } else if (mode === 'selected') groups = [parseRequiredPageSelection(asString(options.pages), total)];
  else groups = parseSplitRanges(asString(options.ranges, `1-${total}`), total);

  const separate = options.individualPdfResults === true;
  const zip = new JSZip();
  const outputs: OperationResult['outputs'] = [];
  let totalOutput = 0;
  for (let index = 0; index < groups.length; index += 1) {
    const doc = await PDFDocument.create();
    const pages = await doc.copyPages(source, groups[index]!);
    pages.forEach((page) => doc.addPage(page));
    const name = `split-${String(index + 1).padStart(2, '0')}.pdf`;
    const bytes = await savePdf(doc);
    if (separate) {
      totalOutput += bytes.byteLength;
      if (bytes.byteLength > MAX_FILE_BYTES || totalOutput > MAX_TOTAL_BYTES) {
        throw new PdfOperationError('RESOURCE_LIMIT', 'Separate PDFs are limited to 150 MB each and 250 MB combined. Choose ZIP or split fewer pages.');
      }
      outputs.push(pdfOutput(name, bytes));
    } else zip.file(name, bytes);
    progress(emit, 'processing', index + 1, groups.length, `Created ${index + 1} of ${groups.length} files`);
  }
  if (separate) return { outputs };
  progress(emit, 'writing', groups.length, groups.length, 'Creating ZIP archive');
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return { outputs: [{ name: 'split-pdf.zip', type: 'application/zip', buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer }] };
}

export async function removePages(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF to remove pages from.');
  const source = await loadPdf(file);
  const removed = new Set(parseRequiredPageSelection(asString(options.pages), source.getPageCount(), 'Enter at least one page to remove.'));
  const keep = source.getPageIndices().filter((page) => !removed.has(page));
  if (!keep.length) throw new PdfOperationError('EMPTY_DOCUMENT', 'At least one page must remain in the PDF.');
  const output = await PDFDocument.create();
  const pages = await output.copyPages(source, keep);
  pages.forEach((page, index) => {
    output.addPage(page);
    progress(emit, 'processing', index + 1, pages.length, `Kept page ${index + 1} of ${pages.length}`);
  });
  progress(emit, 'writing', pages.length, pages.length, 'Writing PDF with selected pages removed');
  return { outputs: [pdfOutput('pages-removed.pdf', await savePdf(output))] };
}

export async function extractPages(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF to extract pages from.');
  const source = await loadPdf(file);
  const selected = parseRequiredPageSelection(asString(options.pages), source.getPageCount(), 'Enter at least one page to extract.');
  const output = await PDFDocument.create();
  const pages = await output.copyPages(source, selected);
  pages.forEach((page, index) => {
    output.addPage(page);
    progress(emit, 'processing', index + 1, pages.length, `Extracted page ${index + 1} of ${pages.length}`);
  });
  progress(emit, 'writing', pages.length, pages.length, 'Writing extracted-pages PDF');
  return { outputs: [pdfOutput('extracted-pages.pdf', await savePdf(output))] };
}

export async function organizePdf(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF to organize.');
  const source = await loadPdf(file);
  const output = await PDFDocument.create();
  const turns = asString(options.rotations).split(',').map(Number);
  const sources = asString(options.sources).split(',').map(Number), mixed = sources.some(value => value > 0) || /(^|,)\s*0\s*(,|$)/.test(asString(options.order));
  const pages: PDFPage[] = [];
  if (!mixed) pages.push(...await output.copyPages(source, parsePageOrder(asString(options.order), source.getPageCount())));
  else {
    // Pages from several PDFs and blank pages (number 0) are put together in the chosen order.
    const documents = [source];
    for (const extra of files.slice(1)) documents.push(await loadPdf(extra));
    const order = asString(options.order).split(',').map(Number);
    if (order.length > MAX_PAGES) throw new PdfOperationError('RESOURCE_LIMIT', 'Organized PDFs support at most 1,000 output pages. Remove pages or duplicate fewer pages.');
    const wanted = documents.map((_, d) => order.flatMap((page, i) => (sources[i] ?? 0) === d && page > 0 ? [page - 1] : []));
    const copies: PDFPage[][] = [];
    for (const [d, document] of documents.entries()) {
      if (wanted[d]!.some(page => !Number.isInteger(page) || page >= document.getPageCount())) throw new PdfOperationError('INVALID_PAGE_ORDER', 'Invalid page in order.');
      copies.push(wanted[d]!.length ? await output.copyPages(document, wanted[d]!) : []);
    }
    const next = documents.map(() => 0), first = copies.flat()[0];
    let size: [number, number] = first ? visibleSize(first) : [595.28, 841.89];
    order.forEach((page, i) => {
      if (page === 0) { pages.push(blankPage(output, size)); return; }
      const d = sources[i] ?? 0, copy = copies[d]?.[next[d]!++];
      if (!copy) throw new PdfOperationError('INVALID_PAGE_ORDER', 'Invalid page in order.');
      size = visibleSize(copy); pages.push(copy);
    });
  }
  pages.forEach((page, index) => {
    const turn = turns[index];
    if (turn && Number.isInteger(turn)) page.setRotation(degrees((((page.getRotation().angle + turn * 90) % 360) + 360) % 360));
    output.addPage(page);
    progress(emit, 'processing', index + 1, pages.length, `Applied page ${index + 1} of ${pages.length}`);
  });
  return { outputs: [pdfOutput(options.extract === true ? 'extracted-pages.pdf' : 'organized.pdf', await savePdf(output))] };
}
/** A blank page takes the size of the page before it, as it appears on screen. */
function visibleSize(page: PDFPage): [number, number] {
  const box = page.getCropBox();
  return Math.abs(page.getRotation().angle) % 180 === 90 ? [box.height, box.width] : [box.width, box.height];
}
function blankPage(output: PDFDocument, size: [number, number]): PDFPage {
  const page = PDFPage.create(output);
  page.setSize(...size);
  return page;
}

export async function rotatePdf(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF to rotate.');
  const doc = await loadPdf(file);
  const pages = doc.getPages();
  const target = asString(options.target, 'all');
  const selection = new Set(target === 'selected' ? parsePageSelection(asString(options.pages), pages.length) : []);
  const amount = asNumber(options.degrees, 90);
  pages.forEach((page, index) => {
    const apply = target === 'all' || (target === 'odd' && index % 2 === 0) || (target === 'even' && index % 2 === 1) || selection.has(index);
    if (apply) page.setRotation(degrees((page.getRotation().angle + amount) % 360));
    progress(emit, 'processing', index + 1, pages.length, `Processed page ${index + 1} of ${pages.length}`);
  });
  return { outputs: [pdfOutput('rotated.pdf', await savePdf(doc))] };
}

export async function addPageNumbers(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF.');
  const doc = await loadPdf(file);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const selection = new Set(parsePageSelection(asString(options.pages), pages.length));
  const start = Math.floor(asNumber(options.start, 1));
  const size = Math.max(6, Math.min(72, asNumber(options.fontSize, 11)));
  const margin = Math.max(4, asNumber(options.margin, 24));
  const format = asString(options.format, 'page-total');
  const position = asString(options.position, 'bottom-center');
  const digits = Math.max(1, Math.min(12, Math.floor(asNumber(options.digits, 6))));
  const prefix = asString(options.prefix).slice(0, 60), suffix = asString(options.suffix).slice(0, 60);
  let number = start;
  pages.forEach((page, index) => {
    if (selection.has(index)) {
      const text = format === 'number' ? `${number}` : format === 'page' ? `Page ${number}` : format === 'fraction' ? `${number} / ${selection.size}` : format === 'bates' ? `${prefix}${String(number).padStart(digits, '0')}${suffix}` : `Page ${number} of ${selection.size}`;
      let width: number;
      try { width = font.widthOfTextAtSize(text, size); } catch { throw new PdfOperationError('UNSUPPORTED_TEXT', 'The text before or after the number contains characters this font does not support. Use Latin letters and numbers.'); }
      // Numbers stand upright in the page as it is seen, also when it is turned or cropped.
      const frame = visibleFrame(page), view = displaySize(frame), x = position.endsWith('left') ? margin : position.endsWith('right') ? view.width - margin - width : Math.max(margin, (view.width - width) / 2);
      const [px, py] = toPdf(frame, Math.max(0, x), position.startsWith('top') ? margin + size * .75 : view.height - margin);
      page.drawText(text, { x: px, y: py, size, font, color: rgb(0.12, 0.12, 0.12), rotate: degrees(frame.rotation) });
      number += 1;
    }
    progress(emit, 'processing', index + 1, pages.length, `Numbered page ${index + 1} of ${pages.length}`);
  });
  return { outputs: [pdfOutput(format === 'bates' ? 'bates-numbered.pdf' : 'numbered.pdf', await savePdf(doc))] };
}

export async function addWatermark(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF.');
  const text = asString(options.text, 'CONFIDENTIAL').trim();
  if (!text) throw new PdfOperationError('INVALID_WATERMARK', 'Watermark text cannot be empty.');
  const doc = await loadPdf(file);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pages = doc.getPages();
  const selected = new Set(parsePageSelection(asString(options.pages), pages.length));
  const opacity = Math.max(0.05, Math.min(1, asNumber(options.opacity, 0.18)));
  const rotation = asNumber(options.rotation, -35);
  const fontSize = Math.max(12, Math.min(120, asNumber(options.fontSize, 42)));
  pages.forEach((page, index) => {
    if (!selected.has(index)) return;
    const textWidth = font.widthOfTextAtSize(text, fontSize);
    page.drawText(text, { x: (page.getWidth() - textWidth) / 2, y: page.getHeight() / 2, size: fontSize, font, rotate: degrees(rotation), opacity, color: rgb(0.25, 0.25, 0.25) });
    progress(emit, 'processing', index + 1, pages.length, `Watermarked page ${index + 1} of ${pages.length}`);
  });
  return { outputs: [pdfOutput('watermarked.pdf', await savePdf(doc))] };
}

export async function imagesToPdf(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  if (!files.length) throw new PdfOperationError('INPUT_REQUIRED', 'Choose at least one JPEG or PNG image.');
  const doc = await PDFDocument.create();
  const margin = Math.max(0, Math.min(150, asNumber(options.margin, 24)));
  const pageSize = asString(options.pageSize, 'a4');
  const orientation = asString(options.orientation, 'auto');
  const upscale = asBoolean(options.upscale, false);
  if (!['a4', 'letter', 'original'].includes(pageSize)) throw new PdfOperationError('INVALID_OPTION', 'Choose a supported page size.');
  if (!['auto', 'portrait', 'landscape'].includes(orientation)) throw new PdfOperationError('INVALID_OPTION', 'Choose a supported orientation.');
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index]!;
    let image;
    if (file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')) image = await doc.embedPng(file.buffer);
    else if (/image\/(jpeg|jpg)/.test(file.type) || /\.jpe?g$/i.test(file.name)) image = await doc.embedJpg(file.buffer);
    else throw new PdfOperationError('UNSUPPORTED_IMAGE', file.name + ' is not a supported JPEG or PNG image.');
    const naturalW = Math.max(36, Math.min(14400, image.width * .75));
    const naturalH = Math.max(36, Math.min(14400, image.height * .75));
    let paperW = pageSize === 'letter' ? 612 : pageSize === 'original' ? naturalW + margin * 2 : 595.28;
    let paperH = pageSize === 'letter' ? 792 : pageSize === 'original' ? naturalH + margin * 2 : 841.89;
    const landscape = orientation === 'auto' ? image.width > image.height : orientation === 'landscape';
    if (landscape !== (paperW > paperH)) [paperW, paperH] = [paperH, paperW];
    const maxW = paperW - margin * 2;
    const maxH = paperH - margin * 2;
    if (maxW <= 10 || maxH <= 10) throw new PdfOperationError('INVALID_MARGIN', 'Page margin is too large for the selected page size.');
    const scale = Math.min(maxW / image.width, maxH / image.height, upscale ? Infinity : 1);
    const width = image.width * scale;
    const height = image.height * scale;
    const page = doc.addPage([paperW, paperH]);
    page.drawImage(image, { x: (paperW - width) / 2, y: (paperH - height) / 2, width, height });
    progress(emit, 'processing', index + 1, files.length, 'Added image ' + (index + 1) + ' of ' + files.length);
  }
  return { outputs: [pdfOutput('images.pdf', await savePdf(doc))] };
}

function hasXfa(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('latin1');
  const chunkSize = 1_048_576;
  const overlap = 32;
  for (let start = 0; start < bytes.length; start += chunkSize - overlap) {
    const end = Math.min(bytes.length, start + chunkSize);
    if (/\/XFA\b/.test(decoder.decode(bytes.subarray(start, end)))) return true;
    if (end === bytes.length) break;
  }
  return false;
}

export async function inspectForms(files: InputFile[], _options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF form.');
  if (hasXfa(file.buffer)) throw new PdfOperationError('UNSUPPORTED_FORM', 'This PDF uses XFA forms, which are not currently editable in DocFlow.');
  const doc = await loadPdf(file);
  const { fields } = getAcroForm(file, doc);
  const fieldInfo = fields.map((field) => {
    let type = 'unknown';
    let value = '';
    let choices: string[] = [];
    let selected: string[] = [];
    let multiline = false;
    if (field instanceof PDFTextField) { type = 'text'; value = field.getText() ?? ''; multiline = field.isMultiline(); }
    else if (field instanceof PDFCheckBox) { type = 'checkbox'; value = String(field.isChecked()); }
    else if (field instanceof PDFRadioGroup) { type = 'radio'; value = field.getSelected() ?? ''; choices = field.getOptions(); }
    else if (field instanceof PDFDropdown) { type = 'dropdown'; selected = field.getSelected(); value = selected[0] ?? ''; choices = field.getOptions(); }
    else if (field instanceof PDFOptionList) { type = 'option-list'; selected = field.getSelected(); value = selected.join(', '); choices = field.getOptions(); }
    const radioOnValues=field instanceof PDFRadioGroup?field.acroField.getOnValues():[];
    const radioChoices=new Map<PDFName,string>();radioOnValues.forEach((state,index)=>{if(choices[index]!==undefined&&!radioChoices.has(state))radioChoices.set(state,choices[index]!);});
    const widgets = field.acroField.getWidgets().map(widget => {
      const pageIndex = doc.getPages().findIndex(page => {
        const annots = page.node.Annots();
        for (let i = 0; annots && i < annots.size(); i++) if (doc.context.lookup(annots.get(i)) === widget.dict) return true;
        return false;
      });
      const onValue=widget.getOnValue();
      return { page: pageIndex + 1, rect: widget.getRectangle(), choice: field instanceof PDFRadioGroup?(onValue?radioChoices.get(onValue):undefined):onValue?.decodeText() };
    }).filter(widget => widget.page > 0);
    return { name: field.getName(), type, value, choices, selected, multiline, required: field.isRequired(), readOnly: field.isReadOnly(), widgets,
      ...(field instanceof PDFDropdown||field instanceof PDFOptionList?{multiSelect:field.isMultiselect(),choiceExportValues:field.acroField.getOptions().map(option=>option.value.decodeText())}:{}),
      ...(field instanceof PDFDropdown?{editable:field.isEditable()}: {}) };
  });
  progress(emit, 'finalizing', 1, 1, 'Form inspection complete');
  if (!fieldInfo.length) throw new PdfOperationError('NO_FORM_FIELDS', 'No supported AcroForm fields were detected.');
  return { outputs: [], info: { fields: JSON.stringify(fieldInfo), fieldCount: fieldInfo.length } };
}

export async function fillForms(files: InputFile[], options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF form.');
  if (hasXfa(file.buffer)) throw new PdfOperationError('UNSUPPORTED_FORM', 'This PDF uses XFA forms, which are not currently editable in DocFlow.');
  const doc = await loadPdf(file);
  const { form, fields } = getAcroForm(file, doc);
  for(const field of fields)if(field instanceof PDFDropdown||field instanceof PDFOptionList)pdfChoiceOptions(field);
  const rawValues = typeof options.values === 'string' ? options.values : '{}';
  let values: Record<string, unknown>;
  try { values = JSON.parse(rawValues) as Record<string, unknown>; } catch { throw new PdfOperationError('INVALID_FORM_VALUES', 'Form values must be valid JSON.'); }
  if(!values||typeof values!=='object'||Array.isArray(values))throw new PdfOperationError('INVALID_FORM_VALUES','Form values must be an object.');
  fields.forEach((field, index) => {
    const value = Object.hasOwn(values,field.getName())?values[field.getName()]:undefined;
    if (field.isReadOnly()) return;
    const actual = value === undefined ? (field instanceof PDFTextField ? field.getText() : field instanceof PDFCheckBox ? field.isChecked() : field instanceof PDFRadioGroup ? field.getSelected() : field instanceof PDFDropdown || field instanceof PDFOptionList ? field.getSelected() : undefined) : value;
    const empty = actual === undefined || actual === '' || actual === false || (Array.isArray(actual) && actual.length === 0);
    if (field.isRequired() && empty) throw new PdfOperationError('REQUIRED_FIELD', `Complete the required field: ${field.getName()}`);
    if (value === undefined) return;
    if (field instanceof PDFTextField) field.setText(String(value));
    else if (field instanceof PDFCheckBox) {
      if (asBoolean(value)) field.check();
      else field.uncheck();
    }
    else if (field instanceof PDFRadioGroup) { if (empty) field.clear(); else field.select(String(value)); }
    else if (field instanceof PDFDropdown||field instanceof PDFOptionList) {
      const selected=empty?[]:Array.isArray(value)?value.map(String):[String(value)];
      if(selected.length>1&&!field.isMultiselect())throw new PdfOperationError('INVALID_FORM_VALUES','This field allows only one selection: '+field.getName());
      setPdfChoiceValues(field,selected);form.markFieldAsDirty(field.ref);
    }
    progress(emit, 'processing', index + 1, fields.length, `Updated field ${index + 1} of ${fields.length}`);
  });
  // Untouched appearances are retained. Missing or modified choice appearances
  // must also show labels, including read-only fields and flattening.
  for(const field of fields)if((field instanceof PDFDropdown||field instanceof PDFOptionList)&&field.needsAppearancesUpdate())updatePdfChoiceAppearance(field,form.getDefaultFont());
  if (asBoolean(options.flatten, false)) {
    // pdf-lib 1.17.1 removes fields but can leave their widget references in
    // page /Annots. Capture the actual widget refs before flatten deletes them.
    const widgetDicts = new Set(fields.flatMap(field => field.acroField.getWidgets().map(widget => widget.dict)));
    const widgetRefs = doc.getPages().map(page => {
      const refs = page.node.Annots()?.asArray().filter((ref): ref is PDFRef => {
        const value = doc.context.lookup(ref);
        if (!(value instanceof PDFDict) || value.get(PDFName.of('Subtype'))?.toString() !== '/Widget') return false;
        if (!(ref instanceof PDFRef) || !widgetDicts.has(value)) throw new PdfOperationError('UNSUPPORTED_FORM', 'This PDF has form widgets outside its field tree. Repair the form before flattening.');
        return true;
      }) ?? [];
      return { page, refs };
    });
    form.flatten();
    for (const { page, refs } of widgetRefs) for (const ref of refs) page.node.removeAnnot(ref);
    doc.catalog.delete(PDFName.of('AcroForm'));
  }
  return { outputs: [pdfOutput('filled-form.pdf', await savePdf(doc))] };
}

export async function metadata(files: InputFile[], _options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF.');
  const doc = await loadPdf(file);
  progress(emit, 'finalizing', 1, 1, 'Metadata read');
  return { outputs: [], info: {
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
  }};
}

export async function optimizePdf(files: InputFile[], _options: Record<string, unknown>, emit: Progress): Promise<OperationResult> {
  const file = files[0];
  if (!file) throw new PdfOperationError('INPUT_REQUIRED', 'Choose a PDF.');
  const doc = await loadPdf(file);
  progress(emit, 'writing', 1, 1, 'Writing structurally optimized PDF');
  const bytes = await savePdf(doc);
  return { outputs: [pdfOutput('optimized.pdf', bytes)], info: { structuralOnly: true, originalBytes: file.buffer.byteLength, outputBytes: bytes.byteLength } };
}
