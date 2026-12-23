import type JSZip from 'jszip';
import { asianFile, asianFonts, fontNeeds, plainName, readBinaryFonts, readZipFonts, type AsianFont, type FontNeeds } from './officeFonts';
import { prepareOffice, type PreparedOffice, type SheetFit } from './officePrepare';
import { fontVariant } from './fontVariant';
import { extensionOf, isOffice } from './officeFormats';

export const officeLimit = 100 * 1048576;
export interface OfficeOptions { fit: SheetFit; /** Archive format PDF/A-2b. */ archive: boolean; /** Speaker notes as additional pages. */ notes: boolean; /** Comments as PDF notes. */ comments: boolean; changes: 'show' | 'final' }
export const officeDefaults: OfficeOptions = { fit: 'file', archive: false, notes: false, comments: false, changes: 'show' };
export interface OwnFont { family: string; name: string; data: ArrayBuffer }
export interface OfficeResult { buffer: ArrayBuffer; missing: string[]; /** All fonts the document names, for the fonts of this computer. */ fonts: string[] }

const messages: Record<string, string> = {
  OFFICE_DOWNLOAD: 'The converter could not be downloaded. Check the connection and try again.',
  OFFICE_MEMORY: 'There is not enough free memory for the converter. Close other tabs or apps, or use a computer.',
  OFFICE_START: 'The converter could not start. Close other tabs and try again.',
  OFFICE_OPEN: 'This file could not be opened. It may be damaged. Open it in its original program, save it again, and retry.',
  OFFICE_WRITE: 'The PDF could not be created from this file.',
  OFFICE_TIME: 'The conversion took too long and was stopped. Split the document and try again.'
};
export class OfficeError extends Error { constructor(readonly code: string) { super(messages[code] ?? messages.OFFICE_WRITE); } }
/** The converter needs shared memory, which browsers only allow on isolated pages. The service worker isolates the page after the first visit. */
export const officeReady = (): boolean => typeof SharedArrayBuffer !== 'undefined' && globalThis.crossOriginIsolated === true && typeof DecompressionStream !== 'undefined';

type Report = (message: string, percent?: number) => void;
interface Reply { type: string; id?: number; step?: string; done?: number; total?: number; buffer?: ArrayBuffer; message?: string }
const root = (): string => new URL(import.meta.env.BASE_URL, location.href).href;
const files = new Map<string, Promise<ArrayBuffer>>();
const fontFile = (name: string): Promise<ArrayBuffer> => { let file = files.get(name); if (!file) { file = fetch(root() + 'office-fonts/' + name).then(response => { if (!response.ok) throw new OfficeError('OFFICE_DOWNLOAD'); return response.arrayBuffer(); }); file.catch(() => files.delete(name)); files.set(name, file); } return file; };
const own = new Map<string, OwnFont>();
export const ownFonts = (): OwnFont[] => [...own.values()];
export function addOwnFont(font: OwnFont): void { own.set(font.name, font); close(); }
export function removeOwnFonts(): void { own.clear(); close(); }

/** One running copy of LibreOffice, with the fonts it was started with. */
interface Engine { worker: Worker; fonts: Set<string>; ask(message: Record<string, unknown>, transfer: Transferable[], report: Report, seconds: number): Promise<Reply> }
let engine: Engine | null = null, idle = 0, sequence = 0;
export function close(): void { clearTimeout(idle); engine?.worker.terminate(); engine = null; }
function open(): Engine {
  const worker = new Worker(root() + 'office-worker.js'), waiting = new Map<number, { resolve(reply: Reply): void; reject(error: Error): void; report: Report }>();
  const fail = (error: Error): void => { for (const item of waiting.values()) item.reject(error); waiting.clear(); };
  worker.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
    if (data.type === 'progress') { for (const { report } of waiting.values()) if (data.step === 'download') { const part = Math.min(1, data.done! / data.total!); report(`Loading the converter · ${Math.round(part * 100)}% of ${Math.round(data.total! / 1048576)} MB`, part * 60); } else report(data.step === 'start' ? 'Starting the converter…' : data.step === 'open' ? 'Reading the document…' : 'Creating the PDF…', data.step === 'start' ? 65 : data.step === 'open' ? 75 : 88); return; }
    if (data.type === 'crash') { fail(new OfficeError('OFFICE_CRASH')); return; }
    const item = waiting.get(data.id!); if (!item) return; waiting.delete(data.id!);
    if (data.type === 'error') item.reject(new OfficeError(/^OFFICE_[A-Z]+/.exec(data.message ?? '')?.[0] ?? 'OFFICE_CRASH')); else item.resolve(data);
  });
  worker.addEventListener('error', event => { event.preventDefault(); fail(new OfficeError('OFFICE_START')); });
  return {
    worker, fonts: new Set(),
    ask: (message, transfer, report, seconds) => new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => { waiting.delete(id); reject(new OfficeError('OFFICE_TIME')); }, seconds * 1000), done = (): void => clearTimeout(timer);
      waiting.set(id, { report, resolve: reply => { done(); resolve(reply); }, reject: error => { done(); reject(error); } }); worker.postMessage({ ...message, id }, transfer);
    })
  };
}
/** Fonts of files that follow, so that the converter does not start again for each of them. */
const upcoming = new Set<string>(), keys = (needs: FontNeeds): string[] => [...needs.files, ...needs.asian.map(kind => 'asian-' + kind)];
export async function expectFiles(files: readonly File[]): Promise<void> {
  upcoming.clear(); if (files.filter(isOffice).length < 2) return;
  for (const file of files) if (isOffice(file) && /^(do[ct][xm]|xls[xm]|xltx|pp[ts][xm]|potx|od[tsp])$/.test(extensionOf(file.name)) && file.size < 30 * 1048576) try {
    const { names, text, embedded } = await readZipFonts(await unzip(await file.arrayBuffer())); keys(fontNeeds(names, text, [...ownFonts().map(font => font.family), ...embedded])).forEach(key => upcoming.add(key));
  } catch { /* The conversion of that file explains what is wrong. */ }
}
async function start(needs: FontNeeds, report: Report): Promise<Engine> {
  const wanted = [...keys(needs), ...own.keys()];
  if (engine && wanted.every(name => engine!.fonts.has(name))) return engine;
  const all = new Set([...(engine?.fonts ?? []), ...upcoming, ...wanted]); close();
  report('Loading fonts…', 2);
  const fonts = await Promise.all([...all].map(async name => {
    const mine = own.get(name); if (mine) return { name: mine.name, data: mine.data.slice(0) };
    if (!name.startsWith('asian-')) return { name, data: (await fontFile(name)).slice(0) };
    const kind = name.slice(6) as AsianFont, style = asianFonts[kind];
    return { name: name + '.ttf', data: fontVariant(new Uint8Array(await fontFile(asianFile('korean' in style))), 'DocFlow Fit ' + kind[0]!.toUpperCase() + kind.slice(1), style).buffer as ArrayBuffer };
  }));
  for (let turn = 0; ; turn++) {
    const next = open(); engine = next;
    // Starting takes seconds once the download is complete. If nothing happens for much longer, a fresh start helps.
    let limit = 0, stuck: (error: Error) => void = () => {}; const stopped = new Promise<never>((_, reject) => { stuck = reject; });
    const watch: Report = (message, percent) => { report(message, percent); if (percent === 65) { clearTimeout(limit); limit = window.setTimeout(() => stuck(new OfficeError('OFFICE_START')), matchMedia('(pointer: coarse)').matches ? 120_000 : 45_000); } };
    try { const copies = fonts.map(font => ({ name: font.name, data: font.data.slice(0) })); await Promise.race([next.ask({ type: 'start', base: root() + 'office/', fonts: copies }, copies.map(font => font.data), watch, 900), stopped]); next.fonts = all; return next; }
    catch (error) { const current = engine === next; if (current) close(); if (!current || turn > 0 || !(error instanceof OfficeError) || error.code !== 'OFFICE_START') throw error; }
    finally { clearTimeout(limit); }
  }
}
/** Settings of the PDF export in the form that LibreOffice reads. */
export function pdfSettings(options: OfficeOptions, emptyPages = false, plain = false): string {
  const flag = (value: boolean) => ({ type: 'boolean', value: String(value) });
  return JSON.stringify({ IsSkipEmptyPages: flag(!emptyPages), ExportBookmarks: flag(true), UseTaggedPDF: flag(!plain), ExportNotes: flag(options.comments), ExportNotesPages: flag(options.notes), ...(options.archive ? { SelectPdfVersion: { type: 'long', value: '2' } } : {}) });
}
const same = (bytes: Uint8Array, values: number[]): boolean => values.every((value, i) => bytes[i] === value);
async function unzip(data: ArrayBuffer): Promise<JSZip> {
  const { default: Zip } = await import('jszip'); let zip: JSZip;
  try { zip = await Zip.loadAsync(data); } catch { throw new OfficeError('OFFICE_OPEN'); }
  // A small file can unpack to an enormous one.
  let size = 0; for (const entry of Object.values(zip.files)) size += (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
  if (size > 1024 * 1048576) throw Error('This file is too large after unpacking. Split it into smaller documents.');
  return zip;
}
/** Some phones close a page that needs too much memory, without any error. The mark is still there when the page comes back. */
const running = (on: boolean): void => { try { if (on) sessionStorage.setItem('docflow-office-running', '1'); else sessionStorage.removeItem('docflow-office-running'); } catch { /* Storage is not available. */ } };
/** Converts one Office file. Nothing leaves the device. */
export async function officeToPdf(file: File, options: OfficeOptions, report: Report, signal?: AbortSignal): Promise<OfficeResult> {
  if (!isOffice(file)) throw Error('Choose a Word, Excel, PowerPoint or OpenDocument file.');
  if (!file.size) throw Error('This file is empty.');
  if (file.size > officeLimit) throw Error('This file is larger than 100 MB. Split it into smaller documents.');
  if (!officeReady()) throw Error('This browser cannot run the converter. Use a current version of Chrome, Edge, Firefox or Safari.');
  const stopped = (): boolean => signal?.aborted === true, check = (): void => { if (stopped()) throw new DOMException('Operation cancelled', 'AbortError'); }, extension = extensionOf(file.name);
  const abort = (): void => close(); signal?.addEventListener('abort', abort, { once: true }); clearTimeout(idle); running(true);
  try {
    let source = await file.arrayBuffer(); const bytes = new Uint8Array(source), zipped = same(bytes, [0x50, 0x4b]), binary = same(bytes, [0xd0, 0xcf, 0x11, 0xe0]); check();
    if (binary && /^(docx|docm|dotx|xlsx|xlsm|xltx|pptx|pptm|ppsx|potx)$/.test(extension)) throw Error('This file is protected with a password. Open it in Office, remove the password, and try again.');
    if (!zipped && /x$|m$|^od/.test(extension)) throw new OfficeError('OFFICE_OPEN');
    const attempt = async (data: ArrayBuffer, needs: FontNeeds, from: string, to: string, filter: (turn: number) => string): Promise<ArrayBuffer> => {
      for (let turn = 0; ; turn++) {
        try { const running = await start(needs, report); check(); const copy = data.slice(0); return (await running.ask({ type: 'convert', data: copy, extension: from, format: to, filter: filter(turn) }, [copy], report, 90 + file.size / 200_000)).buffer!; }
        catch (error) {
          check(); close();
          // LibreOffice sometimes stops for no lasting reason. A fresh copy then usually works.
          if (turn > 0 || error instanceof OfficeError && /DOWNLOAD|MEMORY|OPEN/.test(error.code) || !(error instanceof OfficeError)) throw error;
          report('Trying again…', 5);
        }
      }
    };
    const final = options.changes === 'final', prepare = { fit: options.fit, final, own: ownFonts().map(font => font.family) };
    const none: FontNeeds = { files: [], asian: [], missing: [] }; let from = extension, prepared: PreparedOffice | null = zipped ? await prepareOffice(await unzip(source), source, prepare) : null;
    if (prepared && extension === 'odt' && final) { source = await attempt(prepared.data, prepared.needs, 'odt', 'docx', () => ''); from = 'docx'; prepared = await prepareOffice(await unzip(source), source, prepare); }
    if (!prepared) {
      const { names, text } = readBinaryFonts(bytes), needs = fontNeeds(names, text, ownFonts().map(font => font.family));
      // Page fit and tracked changes are handled in the newer formats, so an old file is converted first.
      const newer = extension === 'xls' && options.fit !== 'file' ? 'xlsx' : /^(doc|rtf)$/.test(extension) && final ? 'docx' : '';
      if (newer) { source = await attempt(source, needs, extension, newer, () => ''); from = newer; prepared = await prepareOffice(await unzip(source), source, prepare); }
      else prepared = { data: source, needs: { ...none, ...needs }, names: [...names] };
    }
    check();
    const buffer = await attempt(prepared.data, prepared.needs, from, 'pdf', turn => pdfSettings(options, prepared!.emptyPages, turn > 0 && !options.archive)); check();
    return { buffer, missing: prepared.needs.missing, fonts: prepared.names };
  } finally {
    signal?.removeEventListener('abort', abort); running(false);
    // LibreOffice holds several hundred megabytes, so it is closed when nobody needs it.
    clearTimeout(idle); if (engine) idle = window.setTimeout(close, matchMedia('(pointer: coarse)').matches ? 15_000 : 120_000);
  }
}
/** Reads the family name of a TrueType or OpenType font. */
export function fontFamilyOf(data: ArrayBuffer): string | null {
  try {
    const view = new DataView(data), count = view.getUint16(4), kind = view.getUint32(0); if (![0x00010000, 0x4f54544f, 0x74727565].includes(kind)) return null;
    for (let i = 0; i < count; i++) {
      const at = 12 + i * 16; if (view.getUint32(at) !== 0x6e616d65) continue;
      const table = view.getUint32(at + 8), texts = table + view.getUint16(table + 4); let found: string | null = null;
      for (let k = 0; k < view.getUint16(table + 2); k++) { const record = table + 6 + k * 12, platform = view.getUint16(record), id = view.getUint16(record + 6); if (id !== 1 || platform !== 3 && platform !== 1) continue; const size = view.getUint16(record + 8), from = texts + view.getUint16(record + 10), text = new TextDecoder(platform === 3 ? 'utf-16be' : 'latin1').decode(new Uint8Array(data, from, size)); if (platform === 3) return text; found = text; }
      return found;
    }
  } catch { /* It is not a font. */ }
  return null;
}
interface LocalFont { family: string; fullName: string; postscriptName: string; blob(): Promise<Blob> }
/** Chrome and Edge can give a website the fonts of the computer when the person allows it. */
export const canReadLocalFonts = (): boolean => 'queryLocalFonts' in globalThis;
export async function useLocalFonts(names: readonly string[]): Promise<string[]> {
  const list = await (globalThis as unknown as { queryLocalFonts(): Promise<LocalFont[]> }).queryLocalFonts(), wanted = new Set(names.map(plainName)), added = new Set<string>();
  for (const font of list) { if (!wanted.has(plainName(font.family)) && !wanted.has(plainName(font.fullName))) continue; const data = await (await font.blob()).arrayBuffer(); if (!fontFamilyOf(data)) continue; addOwnFont({ family: font.family, name: 'own-' + plainName(font.postscriptName) + '.ttf', data }); added.add(font.family); }
  return [...added];
}
