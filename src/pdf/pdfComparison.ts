import { abortable, cancellationScope, renderBoundedPage } from './pdfCancellation';
import { openLocalPdf } from './pdfjsPolicy';
import { alignPages, diffWords, type TextChange, type PageSignature } from './pageAlignment';
import { pageWords, type Word } from '../v2/pageWords';
import type { Rect } from './editModel';
import * as pdfjs from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

export interface PageDifference {
  page: number;
  leftPage: number | null;
  rightPage: number | null;
  moved: boolean;
  uncertain: boolean;
  changes: TextChange[];
  /** Places of the changed words, in points of the displayed page. */
  removed: Rect[];
  added: { lines: Rect[]; text: string; before: string }[];
  textLimited: boolean;
  status: 'same' | 'different' | 'missing-left' | 'missing-right';
  textChanged: boolean;
  pixelDifferencePercent: number | null;
  leftExcerpt: string;
  rightExcerpt: string;
}
export interface ComparisonPreview {
  left: Blob;
  right: Blob;
  overlay: Blob;
  page: number;
}
export interface ComparisonResult {
  leftPages: number;
  rightPages: number;
  pagesCompared: number;
  changedPages: number;
  rows: PageDifference[];
  preview: ComparisonPreview | null;
  previews: (ComparisonPreview | null)[];
  htmlReport: Blob;
  report: Blob;
  limited: boolean;
}

const RENDER_W = 880;
const RENDER_H = 1200;
export const MAX_COMPARED_PAGES = 500;
/** Unchanged pages after these are only described, to save memory. */
const SAME_PREVIEWS = 40;

function textOf(items: readonly unknown[]): string {
  const tokens: string[] = [];
  for (const item of items) {
    if (item && typeof item === 'object' && 'str' in item && typeof item.str === 'string') {
      tokens.push(item.str + ('hasEOL' in item && item.hasEOL ? '\n' : ' '));
    }
  }
  return tokens.join('').replace(/[ \t]+/g, ' ').trim();
}
export function normalizedComparisonText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}
export function classifyPagePair(left: string | null, right: string | null): Pick<PageDifference, 'status' | 'textChanged'> {
  if (left === null) return { status: 'missing-left', textChanged: true };
  if (right === null) return { status: 'missing-right', textChanged: true };
  const textChanged = normalizedComparisonText(left) !== normalizedComparisonText(right);
  return { status: textChanged ? 'different' : 'same', textChanged };
}
function makeCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = RENDER_W;
  canvas.height = RENDER_H;
  return canvas;
}
async function rasterize(page: PDFPageProxy | null, signal: AbortSignal): Promise<HTMLCanvasElement> {
  const canvas = makeCanvas();
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) throw Error('Canvas rendering is unavailable.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, RENDER_W, RENDER_H);
  if (!page) return canvas;
  const unscaled = page.getViewport({ scale: 1 });
  const scale = Math.min((RENDER_W - 14) / unscaled.width, (RENDER_H - 14) / unscaled.height, 3);
  try {
    const docCanvas = await renderBoundedPage(page,scale,signal);
    try {ctx.drawImage(docCanvas,Math.floor((RENDER_W-docCanvas.width)/2),Math.floor((RENDER_H-docCanvas.height)/2));}
    finally {docCanvas.width=docCanvas.height=1;}
  } catch(error) {canvas.width=canvas.height=1;throw error;}
  return canvas;
}
function pixels(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw Error('Canvas pixel inspection is unavailable.');
  return ctx.getImageData(0, 0, RENDER_W, RENDER_H).data;
}
export function pixelDifference(left: Uint8ClampedArray, right: Uint8ClampedArray, threshold = 34): { percent: number; mask: Uint8ClampedArray } {
  if (left.length !== right.length || left.length % 4 !== 0) throw Error('Images have mismatched pixel buffers.');
  const mask = new Uint8ClampedArray(left.length);
  let changed = 0;
  for (let i = 0; i < left.length; i += 4) {
    const delta = Math.max(Math.abs(left[i]! - right[i]!), Math.abs(left[i + 1]! - right[i + 1]!), Math.abs(left[i + 2]! - right[i + 2]!));
    const different = delta > threshold;
    if (different) changed += 1;
    mask[i] = different ? 224 : Math.round((left[i]! + right[i]!) / 2);
    mask[i + 1] = different ? 57 : Math.round((left[i + 1]! + right[i + 1]!) / 2);
    mask[i + 2] = different ? 47 : Math.round((left[i + 2]! + right[i + 2]!) / 2);
    mask[i + 3] = 255;
  }
  return { percent: Math.round(changed / (left.length / 4) * 10000) / 100, mask };
}
/** Words on one line become one box. */
function linesOf(words: readonly Word[]): Rect[] {
  const lines: Rect[] = []; let line = -1;
  for (const word of words) { const last = lines[lines.length - 1]; if (last && word.line === line && word.x >= last.x) { const right = Math.max(last.x + last.width, word.x + word.width), bottom = Math.max(last.y + last.height, word.y + word.height); last.y = Math.min(last.y, word.y); last.width = right - last.x; last.height = bottom - last.y; } else lines.push({ x: word.x, y: word.y, width: word.width, height: word.height }); line = word.line; }
  return lines;
}
/** Colours the changed words on the small page picture. */
function tint(canvas: HTMLCanvasElement, page: PDFPageProxy | null, areas: readonly Rect[], colour: string): void {
  const ctx = canvas.getContext('2d'); if (!page || !ctx || !areas.length) return; const size = page.getViewport({ scale: 1 }), scale = Math.min((RENDER_W - 14) / size.width, (RENDER_H - 14) / size.height, 3), left = Math.floor((RENDER_W - Math.floor(size.width * scale)) / 2), top = Math.floor((RENDER_H - Math.floor(size.height * scale)) / 2);
  ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = colour; for (const area of areas) ctx.fillRect(left + (area.x - 1) * scale, top + (area.y - 1) * scale, (area.width + 2) * scale, (area.height + 2) * scale); ctx.restore();
}
async function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(Error('Failed to encode comparison image')), 'image/jpeg', .86));
}

export async function comparePdfs(
  leftBuffer: ArrayBuffer, rightBuffer: ArrayBuffer,
  options: { mode: 'text' | 'visual' | 'both'; maxPages: number; threshold?: number; tolerance?: number },
  progress: (done: number, total: number) => void, cancelled: () => boolean
): Promise<ComparisonResult> {
  const scope = cancellationScope(cancelled);
  let leftLoading:ReturnType<typeof openLocalPdf>|null=null,rightLoading:ReturnType<typeof openLocalPdf>|null=null;
  try {leftLoading=openLocalPdf(leftBuffer,scope.signal);rightLoading=openLocalPdf(rightBuffer,scope.signal);}
  catch(error){scope.dispose();void leftLoading?.destroy();throw error;}
  let leftDoc: import('pdfjs-dist').PDFDocumentProxy | null = null;
  let rightDoc: Awaited<typeof rightLoading.promise> | null = null;
  const check = (): void => { if (cancelled()) throw new DOMException('Comparison cancelled', 'AbortError'); };
  try {
    [leftDoc, rightDoc] = await Promise.all([leftLoading.promise, rightLoading.promise]);
    const limit = Math.max(1, Math.min(MAX_COMPARED_PAGES, Math.floor(options.maxPages) || MAX_COMPARED_PAGES));
    const threshold = Math.max(0, Math.min(255, options.threshold ?? 60)), tolerance = Math.max(0, Math.min(100, options.tolerance ?? .05));
    const signatures = async (doc: NonNullable<typeof leftDoc>): Promise<PageSignature[]> => {
      const result: PageSignature[] = [];
      for (let i = 1; i <= Math.min(limit, doc.numPages); i++) {
        check(); const page = await doc.getPage(i);
        try {
          const text = textOf((await abortable(page.getTextContent(),scope.signal)).items);
          let fingerprint: number[] | undefined;
          if (!text && options.mode !== 'text') {
            const canvas = await rasterize(page,scope.signal), tiny = document.createElement('canvas'); tiny.width = 24; tiny.height = 32;
            const ctx = tiny.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(canvas, 0, 0, 24, 32);
            const data = ctx.getImageData(0, 0, 24, 32).data; fingerprint = [];
            for (let k = 0; k < data.length; k += 4) fingerprint.push((data[k]! + data[k + 1]! + data[k + 2]!) / 3);
            canvas.width = canvas.height = tiny.width = tiny.height = 1;
          }
          result.push({ text, fingerprint });
        } finally { page.cleanup(); }
      }
      return result;
    };
    const ls = await signatures(leftDoc), rs = await signatures(rightDoc);
    const pairs = alignPages(ls, rs), rows: PageDifference[] = [], previews: (ComparisonPreview | null)[] = [];
    for (const [index, pair] of pairs.entries()) {
      check();
      const l = pair.left ? await leftDoc.getPage(pair.left) : null, r = pair.right ? await rightDoc.getPage(pair.right) : null;
      try {
        const lt = pair.left ? ls[pair.left - 1]!.text : '', rt = pair.right ? rs[pair.right - 1]!.text : '';
        let pixelDifferencePercent: number | null = null, preview: ComparisonPreview | null = null;
        // Every change with its place on the page. Slanted text has no upright place and is compared as plain text.
        const plain = (text: string): string[] => text.normalize('NFKC').split(/\s+/u).filter(Boolean), wordsOf = async (page: PDFPageProxy | null, text: string): Promise<{ list: string[]; places: Word[] | null }> => { if (!page) return { list: [], places: [] }; const places = await pageWords(page), all = plain(text); return places.length === all.length || places.map(word => word.text).join('') === all.join('') ? { list: places.map(word => word.text.normalize('NFKC')), places } : { list: all, places: null }; };
        const lw = options.mode === 'visual' ? { list: [], places: null } : await wordsOf(l, lt), rw = options.mode === 'visual' ? { list: [], places: null } : await wordsOf(r, rt), diff = diffWords(lw.list, rw.list), removedAreas: Rect[] = [], addedAreas: PageDifference['added'] = [], changes: TextChange[] = [];
        diff.runs.forEach((run, at) => {
          const text = (run.kind === 'added' ? rw.list.slice(...run.b) : lw.list.slice(...run.a)).join(' '), before = diff.runs[at - 1]; changes.push({ kind: run.kind, text });
          if (run.kind === 'removed' && lw.places) removedAreas.push(...linesOf(lw.places.slice(...run.a)));
          if (run.kind === 'added' && rw.places) addedAreas.push({ lines: linesOf(rw.places.slice(...run.b)), text, before: before?.kind === 'removed' ? lw.list.slice(...before.a).join(' ') : '' });
        });
        if (options.mode !== 'text') {
          const lc = await rasterize(l,scope.signal); let rc:HTMLCanvasElement|null=null;
          try {
            rc = await rasterize(r,scope.signal);
            const { percent, mask } = pixelDifference(pixels(lc), pixels(rc), threshold); pixelDifferencePercent = percent;
            const overlay = makeCanvas(), ctx = overlay.getContext('2d')!;
            const data = ctx.createImageData(RENDER_W, RENDER_H); data.data.set(mask); ctx.putImageData(data, 0, 0);
            tint(lc, l, removedAreas, '#ffb3ab'); tint(rc, r, addedAreas.flatMap(item => item.lines), '#9fe8b4');
            if (percent > tolerance || lt !== rt || !l || !r || previews.filter(Boolean).length < SAME_PREVIEWS) preview = { page: index + 1, left: await toBlob(lc), right: await toBlob(rc), overlay: await toBlob(overlay) }; overlay.width = overlay.height = 1;
          } finally { lc.width = lc.height = 1; if(rc)rc.width=rc.height=1; }
          check();
        }
        const classification = classifyPagePair(l ? lt : null, r ? rt : null);
        const changed = classification.status.startsWith('missing') || (options.mode !== 'visual' && classification.textChanged) || (pixelDifferencePercent !== null && pixelDifferencePercent > tolerance);
        rows.push({ page: index + 1, leftPage: pair.left, rightPage: pair.right, moved: pair.moved, uncertain: pair.uncertain, changes: options.mode === 'visual' ? [] : changes, removed: removedAreas, added: addedAreas, textLimited: diff.truncated,
          status: changed ? classification.status === 'missing-left' ? 'missing-left' : classification.status === 'missing-right' ? 'missing-right' : 'different' : 'same',
          textChanged: options.mode !== 'visual' && classification.textChanged, pixelDifferencePercent, leftExcerpt: lt.slice(0, 180), rightExcerpt: rt.slice(0, 180) });
        previews.push(preview);
      } finally { l?.cleanup(); r?.cleanup(); }
      progress(index + 1, pairs.length);
    }
    const changedPages = rows.filter(p => p.status !== 'same' || p.moved).length, limited = ls.length < leftDoc.numPages || rs.length < rightDoc.numPages;
    const label = (row: PageDifference): string => `Page ${row.page}: ${row.status} · A ${row.leftPage ?? '—'} ↔ B ${row.rightPage ?? '—'}${row.moved ? ' · moved' : ''}${row.uncertain ? ' · uncertain match: review manually' : ''}`;
    const disclaimer = `Mode: ${options.mode}. Visual threshold: ${threshold}/255; changed area tolerance: ${tolerance}%. Downscaled visual comparison can miss small changes. Page matching is heuristic; repeated/empty or heavily revised pages may be uncertain. Very long rewrites are shown as replaced. This is not semantic or legal review.`;
    const reportText = ['DocFlow PDF comparison — local analysis', `Document A: ${leftDoc.numPages} pages`, `Document B: ${rightDoc.numPages} pages`, disclaimer,
      limited ? 'WARNING: Incomplete comparison. Pages outside the selected first-page limits were not matched.' : 'All pages compared.',
      ...rows.map(row => [label(row), row.pixelDifferencePercent === null ? '' : `Changed pixels: ${row.pixelDifferencePercent}%`, ...row.changes.filter(c => c.kind !== 'same').map(c => `${c.kind}: ${c.text}`), row.textLimited ? 'NOTE: a very long part was rewritten and is shown as replaced.' : ''].filter(Boolean).join('\n'))].join('\n\n');
    const escape = (value: string): string => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
    // Long unchanged parts are cut, so the changes are easy to find.
    const shorten = (text: string): string => { const words = text.split(' '); return words.length > 60 ? words.slice(0, 25).join(' ') + ' … ' + words.slice(-25).join(' ') : text; };
    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>DocFlow comparison report</title><style>body{font:16px system-ui;max-width:900px;margin:32px auto;padding:0 20px;line-height:1.6}section{border-top:1px solid #bbb;padding:20px 0}ins{background:#d9f6df}del{background:#ffe0dc}a{color:#a33126}</style><h1>PDF comparison report</h1><p>${escape(disclaimer)}</p><p>${limited ? 'Incomplete comparison: pages beyond the limit were not matched.' : 'All pages compared.'} A: ${leftDoc.numPages} pages; B: ${rightDoc.numPages} pages.</p><nav aria-label="Page matches">${rows.map(row => `<a href="#pair-${row.page}">${escape(label(row))}</a><br>`).join('')}</nav>${rows.map(row => `<section id="pair-${row.page}"><h2>${escape(label(row))}</h2><p>${row.pixelDifferencePercent === null ? 'Text comparison' : `Changed pixels: ${row.pixelDifferencePercent}%`}</p><p>${row.changes.map(c => c.kind === 'added' ? `<ins>${escape(c.text)}</ins> ` : c.kind === 'removed' ? `<del>${escape(c.text)}</del> ` : escape(shorten(c.text)) + ' ').join('')}</p>${row.textLimited ? '<p>A very long part was rewritten and is shown as replaced.</p>' : ''}<a href="#">Back to page matches</a></section>`).join('')}</html>`;
    return { leftPages: leftDoc.numPages, rightPages: rightDoc.numPages, pagesCompared: rows.length, changedPages, rows, previews, preview: previews[rows.findIndex(r => r.status !== 'same')] ?? previews[0] ?? null, limited, report: new Blob([reportText], { type: 'text/plain;charset=utf-8' }), htmlReport: new Blob([html], { type: 'text/html;charset=utf-8' }) };
  } finally { scope.dispose(); await Promise.allSettled([leftDoc ? leftDoc.destroy() : leftLoading.destroy(), rightDoc ? rightDoc.destroy() : rightLoading.destroy()]); }
}
