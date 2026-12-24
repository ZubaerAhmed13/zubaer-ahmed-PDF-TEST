import { abortable, renderBoundedPage } from './pdfCancellation';
import { openLocalPdf } from './pdfjsPolicy';
import { assertOfflineOcr } from '../app/offline';
import * as pdfjs from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import { PDFDocument, beginText, endText, setFontAndSize, setTextMatrix, setTextRenderingMode, showText, pushGraphicsState, popGraphicsState, type PDFPage } from 'pdf-lib';
import { hiddenCodes, hiddenFont, seenOrder } from './hiddenText';
import { languageList } from './ocrLanguages';
import { correctedCanvas, defaultScanOptions, type ScanOptions, type Point } from './scanProcessing';
import { parsePageSelection } from './pageRanges';
import type { OperationResult } from './types';
import { createWorker } from 'tesseract.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

/** One language or several joined with a plus sign, like `eng+deu`. */
export type OcrLanguage = string;
export interface OcrOptions { language: OcrLanguage; maxPages?: number; skipExistingText: boolean; pages?: string; preprocessing?: ScanOptions; /** Pages read at the same time. */ helpers?: number }
export const MAX_OCR_PAGES = 1000;
export interface RecognizedWord { text: string; confidence: number; x: number; y: number; w: number; h: number }
export interface OcrResult { output: OperationResult; recognizedPages: number; skippedPages: number; words: number; warnings: string[] }

export function parseOcrTsv(value: string): RecognizedWord[] {
  const result: RecognizedWord[] = [];
  for (const line of value.split(/\r?\n/).slice(1)) {
    const cols = line.split('\t');
    if (cols.length < 12 || cols[0] !== '5') continue;
    const text = cols.slice(11).join('\t').trim();
    const [x, y, w, h, confidence] = [Number(cols[6]), Number(cols[7]), Number(cols[8]), Number(cols[9]), Number(cols[10])];
    if (!text || ![x,y,w,h,confidence].every(Number.isFinite) || w <= 0 || h <= 0 || confidence < 38) continue;
    result.push({ text, x, y, w, h, confidence });
    if (result.length >= 3000) break;
  }
  return result;
}
/** Writes recognised words invisibly over the picture of the words. */
export function addOcrWords(page: PDFPage, words: RecognizedWord[], toPdf: (x: number, y: number) => Point): number {
  const key = page.node.newFontDictionary('DocFlowOcr', hiddenFont(page.doc)); let written = 0;
  for (const word of words) {
    const text = seenOrder(word.text.replace(/\p{Cc}/gu, '').slice(0, 150)); if (!text) continue;
    const origin = toPdf(word.x, word.y + word.h * .9), right = toPdf(word.x + word.w, word.y + word.h * .9), top = toPdf(word.x, word.y - word.h * .1), { hex, width } = hiddenCodes(text), height = .9;
    page.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(key, 1), setTextRenderingMode(3), setTextMatrix((right.x - origin.x) / width, (right.y - origin.y) / width, (top.x - origin.x) / height, (top.y - origin.y) / height, origin.x, origin.y), showText(hex), endText(), popGraphicsState()); written++;
  }
  return written;
}
async function render(page: PDFPageProxy, signal = new AbortController().signal): Promise<HTMLCanvasElement> {
  return renderBoundedPage(page,3,signal);
}
export async function ocrPreview(buffer: ArrayBuffer, pageNumber: number, options: ScanOptions) {
  const task = openLocalPdf(buffer);
  const viewer = await task.promise;
  try {
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > viewer.numPages) throw Error('Choose a page inside the document.');
    const page = await viewer.getPage(pageNumber);
    try { const original = await render(page); return { original, corrected: correctedCanvas(original, options).canvas }; }
    finally { page.cleanup(); }
  } finally { await viewer.destroy(); }
}
type Engine = Awaited<ReturnType<typeof createWorker>>;
/** Computers read several pages at once; phones have too little memory for that. */
export function helperCount(pages: number, cores = navigator.hardwareConcurrency || 2, memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 4, small = matchMedia('(pointer: coarse)').matches): number {
  return Math.max(1, Math.min(pages, small || memory < 4 ? 1 : Math.min(4, Math.floor(cores / 2))));
}
export async function ocrPdf(
  buffer: ArrayBuffer,
  options: OcrOptions,
  onProgress: (done: number, total: number, note: string) => void,
  signal: AbortSignal
): Promise<OcrResult> {
  const languages = languageList(options.language), { language, skipExistingText } = options;
  if (signal.aborted) throw new DOMException('OCR cancelled', 'AbortError');
  const pdf = await PDFDocument.load(buffer.slice(0), { updateMetadata: false });
  const maxPages = Math.max(1, Math.min(MAX_OCR_PAGES, Math.floor(options.maxPages ?? MAX_OCR_PAGES) || MAX_OCR_PAGES));
  const selection = parsePageSelection(options.pages ?? '', pdf.getPageCount()), selected = selection.slice(0, maxPages), count = selected.length;
  const preprocessing = options.preprocessing ?? defaultScanOptions, viewer = await openLocalPdf(buffer, signal).promise;
  const local = new URL(import.meta.env.BASE_URL.replace(/\/?$/, '/'), location.origin).href;
  const engines: Engine[] = [], notes = new Map<number, string>(), texts: string[] = [], emptyPages: number[] = [], crowded: number[] = [];
  let recognizedPages = 0, skippedPages = 0, totalWords = 0, done = 0, stopped: unknown = null;
  const say = (note: string): void => { if (!signal.aborted) onProgress(done, count, note); };
  const abort = (): void => { for (const engine of engines) void engine.terminate(); void viewer.destroy().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const start = async (helper: number): Promise<Engine> => {
    if (!engines.length) { say('Loading text recognition'); for (const code of languages) await assertOfflineOcr(code); }
    const loading = createWorker(languages, 1, {
      workerPath: local + 'ocr/worker.min.js', corePath: local + 'ocr/core', langPath: local + 'ocr/lang', gzip: false, workerBlobURL: false, cacheMethod: 'none',
      logger: message => { if (message.status !== 'recognizing text') return; const page = notes.get(helper); if (page) say(page + ' · ' + Math.round(message.progress * 100) + '%'); }
    });
    const engine = await abortable(loading, signal, () => { void loading.then(worker => worker.terminate()).catch(() => {}); }); engines.push(engine);
    if (signal.aborted) throw new DOMException('OCR cancelled', 'AbortError'); return engine;
  };
  const readPage = async (index: number, helper: number, engine: () => Promise<Engine>): Promise<void> => {
    const pageIndex = selected[index]!, pageNumber = pageIndex + 1, page = await viewer.getPage(pageNumber);
    try {
      const existing = (await abortable(page.getTextContent(), signal)).items.reduce((sum, item) => sum + ('str' in item ? item.str : ''), '').trim();
      if (skipExistingText && existing.length >= 12) { skippedPages++; texts[index] = '--- Page ' + pageNumber + ': existing selectable text preserved ---\n' + existing; done++; say('Page ' + pageNumber + ' already has text'); return; }
      const reader = await engine(); notes.set(helper, 'Reading page ' + pageNumber);
      const canvas = await render(page, signal);
      try {
        const corrected = correctedCanvas(canvas, preprocessing);
        try {
          const result = await reader.recognize(corrected.canvas, {}, { tsv: true }); if (signal.aborted) throw new DOMException('OCR cancelled', 'AbortError');
          const words = parseOcrTsv(result.data.tsv ?? ''), viewport = page.getViewport({ scale: 1 }); totalWords += words.length; recognizedPages++;
          texts[index] = '--- Page ' + pageNumber + ' ---\n' + result.data.text.trim();
          if (words.length) addOcrWords(pdf.getPage(pageIndex), words, (x, y) => { const source = corrected.toSource(x, y), [px, py] = viewport.convertToPdfPoint(source.x * viewport.width / canvas.width, source.y * viewport.height / canvas.height); return { x: px!, y: py! }; });
          else emptyPages.push(pageNumber);
          if (words.length === 3000) crowded.push(pageNumber);
        } finally { corrected.canvas.width = corrected.canvas.height = 1; }
      } finally { canvas.width = canvas.height = 1; }
      done++; say('Page ' + pageNumber + ' is ready (' + done + ' of ' + count + ')');
    } finally { notes.delete(helper); page.cleanup(); }
  };
  try {
    let next = 0;
    const work = async (helper: number): Promise<void> => {
      let engine: Promise<Engine> | null = null;
      while (next < count && !stopped) { signal.throwIfAborted(); const index = next++; try { await readPage(index, helper, () => engine ??= start(helper)); } catch (error) { stopped ??= error; throw error; } }
    };
    const results = await Promise.allSettled(Array.from({ length: options.helpers ?? helperCount(count) }, (_, helper) => work(helper)));
    if (signal.aborted) throw new DOMException('OCR cancelled', 'AbortError');
    const failed = results.find(result => result.status === 'rejected'); if (failed) throw stopped ?? failed.reason;
    const untouched = Array.from({ length: viewer.numPages }, (_, i) => i).filter(i => !selected.includes(i)).map(i => i + 1), warnings: string[] = [], list = (pages: number[]): string => { const sorted = pages.sort((a, b) => a - b); return sorted.slice(0, 20).join(', ') + (sorted.length > 20 ? ` and ${sorted.length - 20} more` : ''); };
    if (untouched.length) warnings.push('Unprocessed pages preserved unchanged: ' + list(untouched) + '. Choose these pages to retry from the original document.');
    if (emptyPages.length) warnings.push('No readable words were found on page ' + list(emptyPages) + '. Check the language and the picture quality.');
    if (crowded.length) warnings.push('Page ' + list(crowded) + ' has more than 3,000 words. The text file contains all of them.');
    const output = await pdf.save({ useObjectStreams: true }), recognized = new TextEncoder().encode(texts.join('\n\n'));
    return {
      output: {
        outputs: [
          { name: 'searchable-ocr.pdf', type: 'application/pdf', buffer: output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength) as ArrayBuffer },
          { name: 'ocr-recognized-text.txt', type: 'text/plain;charset=utf-8', buffer: recognized.buffer as ArrayBuffer }
        ],
        info: { recognizedPages, skippedPages, detectedWords: totalWords, totalPages: viewer.numPages, language, selectedPages: selected.map(i => i + 1).join(', '), unprocessedPages: untouched.join(', '), warning: warnings.join(' ') }
      },
      recognizedPages, skippedPages, words: totalWords, warnings
    };
  } finally {
    signal.removeEventListener('abort', abort);
    await Promise.allSettled([...engines.map(engine => engine.terminate()), viewer.destroy()]);
  }
}
