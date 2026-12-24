import { describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from 'pdf-lib';
import { applyDirectEdit, inspectDirectEdit } from '../src/pdf/directEdit';
import { emptyPlan, type EditPlan } from '../src/pdf/editModel';
import { isoDate, type CommentThread } from '../src/pdf/commentThreads';
import type { InputFile } from '../src/pdf/types';

const input = (buffer: ArrayBuffer | Uint8Array): InputFile => ({ name: 'a.pdf', type: 'application/pdf', buffer: buffer instanceof Uint8Array ? buffer.slice().buffer : buffer });
const threads = async (file: InputFile): Promise<CommentThread[]> => JSON.parse(String((await inspectDirectEdit([file])).info!.threads)) as CommentThread[];
const apply = async (file: InputFile, change: Partial<EditPlan>): Promise<InputFile> => input((await applyDirectEdit([file], { plan: { ...emptyPlan(), ...change } })).outputs[0]!.buffer);
/** Notes as Acrobat writes them: an answer, an answer to the answer, and a state. */
async function reviewed(): Promise<InputFile> {
  const doc = await PDFDocument.create(), page = doc.addPage([400, 400]); doc.addPage([400, 400]);
  const add = (values: Record<string, unknown>) => { const ref = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [50, 300, 70, 320], ...values } as never)); page.node.addAnnot(ref); return ref; };
  const root = add({ T: PDFString.of('Anna'), Contents: PDFHexString.fromText('Is this price right?'), M: PDFString.of("D:20260105100000+01'00'") }), first = add({ T: PDFString.of('Ben'), Contents: PDFString.of('Yes, checked.'), IRT: root, RT: 'R', M: PDFString.of('D:20260106080000Z') });
  add({ T: PDFString.of('Anna'), Contents: PDFString.of('Thanks'), IRT: first, RT: 'R', M: PDFString.of('D:20260107080000Z') }); add({ T: PDFString.of('Ben'), Contents: PDFString.of('Accepted set by Ben'), IRT: root, StateModel: PDFString.of('Review'), State: PDFString.of('Accepted'), F: 30, M: PDFString.of('D:20260108080000Z') });
  return input(await doc.save());
}
describe('comment threads', () => {
  it('reads answers, answers to answers and states as one conversation', async () => {
    const [thread, ...more] = await threads(await reviewed()); expect(more).toEqual([]);
    expect(thread).toMatchObject({ page: 1, type: 'Note', author: 'Anna', text: 'Is this price right?', date: '2026-01-05T09:00:00.000Z', state: 'Accepted', stateBy: 'Ben' }); expect(thread!.replies.map(item => [item.author, item.text])).toEqual([['Ben', 'Yes, checked.'], ['Anna', 'Thanks']]);
    expect(JSON.parse(String((await inspectDirectEdit([await reviewed()])).info!.comments))).toHaveLength(1);
  });
  it('saves answers and states to existing and new comments in the standard form', async () => {
    const file = await reviewed(), [thread] = await threads(file), date = '2026-02-03T04:05:06.000Z';
    const saved = await apply(file, { author: 'Zubaer', objects: [{ id: 'v2-new', page: 2, kind: 'comment', x: 20, y: 20, width: 28, height: 28, size: 14, color: '#db8b38', text: 'New note' }], threads: { [thread!.id]: { replies: [{ id: 'r1', author: 'Zubaer', text: 'Ändern bitte', date }], state: 'Completed' }, 'v2-new': { replies: [{ id: 'r2', author: 'Zubaer', text: 'My own answer', date }] } } });
    const list = await threads(saved); expect(list).toHaveLength(2); expect(list[0]!.replies.at(-1)).toMatchObject({ author: 'Zubaer', text: 'Ändern bitte', date }); expect(list[0]).toMatchObject({ state: 'Completed', stateBy: 'Zubaer' });
    expect(list[1]).toMatchObject({ page: 2, author: 'Zubaer', text: 'New note' }); expect(list[1]!.replies).toMatchObject([{ text: 'My own answer' }]);
    const doc = await PDFDocument.load(saved.buffer), answer = doc.getPage(0).node.Annots()!.asArray().map(ref => doc.context.lookup(ref, PDFDict)).find(item => { const id = item.lookup(PDFName.of('NM')); return id instanceof PDFHexString && id.decodeText() === 'r1'; })!;
    expect(answer.get(PDFName.of('IRT'))!.toString()).toBe(thread!.id.split(':')[1]); expect(answer.get(PDFName.of('RT'))).toBe(PDFName.of('R'));
  });
  it('removes the whole conversation with its comment and refuses unknown comments', async () => {
    const file = await reviewed(), [thread] = await threads(file); const saved = await PDFDocument.load((await apply(file, { removedComments: [thread!.id] })).buffer); expect(saved.getPage(0).node.Annots()!.size()).toBe(0);
    await expect(apply(file, { threads: { '0:99 0 R': { replies: [{ id: 'x', author: 'A', text: 'b', date: '2026-01-01T00:00:00.000Z' }] } } })).rejects.toThrow('no longer in this document');
  });
  it('reads PDF dates with and without a time zone', () => { expect(isoDate("D:20261224061500+01'00'")).toBe('2026-12-24T05:15:00.000Z'); expect(isoDate('D:2026')).toBe('2026-01-01T00:00:00.000Z'); expect(isoDate('yesterday')).toBe(''); });
});
