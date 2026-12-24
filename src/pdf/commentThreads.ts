import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString, type PDFObject } from 'pdf-lib';

/** Answers and states of comments, stored as the PDF standard describes them, so other PDF programs show them too. */
export interface CommentReply { id: string; author: string; text: string; date: string }
export const commentStates = ['None', 'Accepted', 'Rejected', 'Cancelled', 'Completed'] as const;
export type CommentState = (typeof commentStates)[number];
export interface CommentThread { id: string; page: number; type: string; author: string; text: string; date: string; replies: CommentReply[]; state: CommentState; stateBy: string }
/** What was added in this session, by comment. */
export interface ThreadChange { replies: CommentReply[]; state?: CommentState }
export const MAX_THREADS = 3000, MAX_REPLY = 5000;

const n = PDFName.of;
const names: Record<string, string> = { '/Text': 'Note', '/Highlight': 'Highlight', '/Underline': 'Underline', '/StrikeOut': 'Strike out', '/Squiggly': 'Squiggly line', '/Ink': 'Drawing', '/Line': 'Line', '/Square': 'Rectangle', '/Circle': 'Oval', '/Polygon': 'Polygon', '/PolyLine': 'Line', '/Stamp': 'Stamp', '/FreeText': 'Text', '/Caret': 'Inserted text', '/FileAttachment': 'Attached file' };
const read = (value: PDFObject | undefined): string => value instanceof PDFString || value instanceof PDFHexString ? value.decodeText().replace(/\r\n?/g, '\n').trim() : '';
/** PDF date as an ISO date, or an empty text when it cannot be read. */
export function isoDate(value: string): string {
  const parts = /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(?:([Zz+-])(\d{2})?'?(\d{2})?)?/.exec(value); if (!parts) return '';
  const [, year, month = '01', day = '01', hour = '00', minute = '00', second = '00', sign, offsetHour = '00', offsetMinute = '00'] = parts, zone = !sign || /z/i.test(sign) ? 'Z' : `${sign}${offsetHour}:${offsetMinute}`, date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${zone}`);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}
export const pdfDate = (iso?: string): PDFString => PDFString.of(`D:${(iso ? new Date(iso) : new Date()).toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z`);
interface Entry { ref: string; page: number; dict: PDFDict; parent: string | null }
function entries(doc: PDFDocument): Map<string, Entry> {
  const list = new Map<string, Entry>();
  doc.getPages().forEach((page, index) => { for (const ref of page.node.Annots()?.asArray() ?? []) { const dict = doc.context.lookup(ref); if (!(dict instanceof PDFDict) || !(ref instanceof PDFRef)) continue; const parent = dict.get(n('IRT')), grouped = dict.lookup(n('RT')) === n('Group'); list.set(ref.toString(), { ref: ref.toString(), page: index + 1, dict, parent: parent instanceof PDFRef && !grouped ? parent.toString() : null }); } });
  return list;
}
function rootOf(list: ReadonlyMap<string, Entry>, entry: Entry): Entry | null {
  let current = entry; for (let i = 0; i < 100; i++) { if (!current.parent) return current; const next = list.get(current.parent); if (!next || next === entry) return null; current = next; } return null;
}
export function readThreads(doc: PDFDocument): CommentThread[] {
  const list = entries(doc), threads = new Map<string, CommentThread>(), later: { root: string; dict: PDFDict; ref: string }[] = [];
  for (const entry of list.values()) {
    const type = names[entry.dict.get(n('Subtype'))?.toString() ?? '']; if (!type) continue;
    const root = rootOf(list, entry); if (root && root !== entry) { later.push({ root: root.ref, dict: entry.dict, ref: entry.ref }); continue; }
    if (threads.size >= MAX_THREADS) break;
    threads.set(entry.ref, { id: `${entry.page - 1}:${entry.ref}`, page: entry.page, type, author: read(entry.dict.lookup(n('T'))), text: read(entry.dict.lookup(n('Contents'))), date: isoDate(read(entry.dict.lookup(n('M'))) || read(entry.dict.lookup(n('CreationDate')))), replies: [], state: 'None', stateBy: '' });
  }
  const dated = later.map(item => ({ ...item, date: isoDate(read(item.dict.lookup(n('M'))) || read(item.dict.lookup(n('CreationDate')))) })).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  for (const { root, dict, ref, date } of dated) {
    const thread = threads.get(root); if (!thread) continue; const author = read(dict.lookup(n('T'))), state = read(dict.lookup(n('State')));
    if (read(dict.lookup(n('StateModel')))) { if ((commentStates as readonly string[]).includes(state)) { thread.state = state as CommentState; thread.stateBy = author; } continue; }
    thread.replies.push({ id: ref, author, text: read(dict.lookup(n('Contents'))), date });
  }
  return [...threads.values()];
}
/** Adds new answers and states. `find` gives the annotation that a comment has in this document. */
export function writeThreads(doc: PDFDocument, changes: Readonly<Record<string, ThreadChange>>, author: string, find: (id: string) => PDFRef | undefined): number {
  let count = 0;
  for (const [id, change] of Object.entries(changes)) {
    if (!change.replies.length && !change.state) continue;
    const ref = find(id), parent = ref && doc.context.lookup(ref); if (!ref || !(parent instanceof PDFDict)) throw new Error('A comment that was answered is no longer in this document.');
    const page = doc.getPages().find(item => item.node.Annots()?.asArray().some(entry => entry.toString() === ref.toString())); if (!page) throw new Error('A comment that was answered is no longer in this document.');
    const add = (values: Record<string, PDFObject | string | number>, date: string, flags: number): void => {
      const dict = doc.context.obj({ Type: 'Annot', Subtype: 'Text', RT: 'R', F: flags, IRT: ref, P: page.ref }), box = parent.get(n('Rect')); if (box) dict.set(n('Rect'), box); dict.set(n('M'), pdfDate(date)); dict.set(n('CreationDate'), pdfDate(date));
      for (const [key, value] of Object.entries(values)) dict.set(n(key), typeof value === 'string' ? PDFHexString.fromText(value) : value as PDFObject); page.node.addAnnot(doc.context.register(dict)); count++;
    };
    for (const reply of change.replies) { const text = reply.text.trim().slice(0, MAX_REPLY); if (text) add({ NM: reply.id, T: reply.author, Contents: text }, reply.date, 28); }
    if (change.state) { if (!commentStates.includes(change.state)) throw new Error('Choose a supported state.'); add({ NM: `${id}-state-${Date.now()}`, T: author, StateModel: PDFString.of('Review'), State: PDFString.of(change.state), Contents: `${change.state} set by ${author}` }, new Date().toISOString(), 30); }
  }
  return count;
}
