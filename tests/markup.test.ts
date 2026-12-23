import { expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFHexString, PDFName, StandardFonts, degrees } from 'pdf-lib';
import { mkdir, writeFile } from 'node:fs/promises';
import { applyDirectEdit, inspectDirectEdit } from '../src/pdf/directEdit';
import { emptyPlan, type EditObject } from '../src/pdf/editModel';
import type { InputFile } from '../src/pdf/types';

const input = (bytes: Uint8Array | ArrayBuffer): InputFile => ({ name: 'markup.pdf', type: 'application/pdf', buffer: new Uint8Array(bytes instanceof ArrayBuffer ? bytes : bytes.slice()).buffer });
const objects = async (file: InputFile): Promise<EditObject[]> => JSON.parse(String((await inspectDirectEdit([file])).info!.comments)) as EditObject[];
async function fixture(): Promise<InputFile> {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica);
  for (const angle of [0, 90, 180, 270]) {
    const page = doc.addPage([500, 700]);
    page.setCropBox(35, 55, 390, 540); page.setRotation(degrees(angle));
    page.drawText('Rotated ' + angle, { x: 200, y: 330, size: 14, font });
  }
  return input(await doc.save());
}
const marks = (page: number): EditObject[] => {
  const base = { page, color: '#c5362f', size: 3 };
  return [
    { ...base, id: `u${page}`, kind: 'underline', x: 40, y: 40, width: 200, height: 40, size: 14, parts: [[.2, 0, .8, .45], [0, .55, .5, .45]], text: 'Check this' },
    { ...base, id: `s${page}`, kind: 'strikeout', x: 40, y: 90, width: 120, height: 16, size: 14, parts: [[0, 0, 1, 1]] },
    { ...base, id: `h${page}`, kind: 'native-highlight', x: 40, y: 115, width: 200, height: 40, size: 14, color: '#ffd352', opacity: .4, parts: [[.2, 0, .8, .45], [0, .55, .5, .45]] },
    { ...base, id: `i${page}`, kind: 'ink', x: 40, y: 170, width: 100, height: 50, parts: [[0, .5, .25, 0, .5, .5, .75, 1, 1, .5], [0, 1, 1, 1]] },
    { ...base, id: `l${page}`, kind: 'line', x: 160, y: 170, width: 80, height: 50, parts: [[0, 1, 1, 0]] },
    { ...base, id: `a${page}`, kind: 'arrow', x: 250, y: 170, width: 80, height: 50, parts: [[0, 0, 1, 1]] },
    { ...base, id: `e${page}`, kind: 'ellipse', x: 40, y: 240, width: 90, height: 50 },
    { ...base, id: `o${page}`, kind: 'outline', x: 150, y: 240, width: 90, height: 50 },
    { ...base, id: `t${page}`, kind: 'stamp', x: 40, y: 300, width: 150, height: 44, text: 'Approved' },
    { ...base, id: `c${page}`, kind: 'check', x: 210, y: 300, width: 24, height: 24 },
    { ...base, id: `x${page}`, kind: 'cross', x: 245, y: 300, width: 24, height: 24 },
    { ...base, id: `d${page}`, kind: 'dot', x: 280, y: 300, width: 24, height: 24 }
  ];
};
it('saves comments as standard annotations on rotated pages, reads them back unchanged and lets them be edited or removed', async () => {
  const file = await fixture(), plan = emptyPlan();
  plan.objects = [1, 2, 3, 4].flatMap(marks);
  const saved = input((await applyDirectEdit([file], { plan })).outputs[0]!.buffer), doc = await PDFDocument.load(saved.buffer);
  await mkdir('artifacts/markup', { recursive: true }); await writeFile('artifacts/markup/comments.pdf', new Uint8Array(saved.buffer));
  for (const page of doc.getPages()) {
    const types = page.node.Annots()!.asArray().map(ref => doc.context.lookup(ref, PDFDict)).map(item => { expect(item.has(PDFName.of('AP'))).toBe(true); return String(item.get(PDFName.of('Subtype'))); });
    // Fill & Sign marks are part of the page, not comments.
    expect(types).toEqual(['/Underline', '/StrikeOut', '/Highlight', '/Ink', '/Line', '/Line', '/Circle', '/Square', '/Stamp']);
  }
  const inspected = await inspectDirectEdit([saved]), back = JSON.parse(String(inspected.info!.comments)) as EditObject[];
  expect(back).toHaveLength(36);
  for (const page of [1, 2, 3, 4]) {
    const found = back.filter(o => o.page === page);
    marks(page).slice(0, 9).forEach((mark, i) => {
      const got = found[i]!;
      expect(got.kind).toBe(mark.kind); expect(got.color).toBe(mark.color); expect(got.text ?? '').toBe(mark.text ?? '');
      const parts = mark.parts ?? [];
      const absolute = (o: EditObject) => (o.parts ?? []).map(part => part.map((v, k) => o.kind === 'ink' || o.kind === 'line' || o.kind === 'arrow' ? (k % 2 ? o.y + v * o.height : o.x + v * o.width) : k === 0 ? o.x + v * o.width : k === 1 ? o.y + v * o.height : k === 2 ? v * o.width : v * o.height));
      absolute(mark).flat().forEach((v, k) => expect(absolute(got).flat()[k]).toBeCloseTo(v, 1));
      expect(got.parts?.length ?? 0).toBe(parts.length);
    });
  }
  // The editor draws these itself, so its page picture must not contain them twice.
  expect((await PDFDocument.load(inspected.outputs[0]!.buffer)).getPage(0).node.Annots()?.size() ?? 0).toBe(0);
  plan.objects = back;
  const same = await PDFDocument.load((await applyDirectEdit([saved], { plan })).outputs[0]!.buffer);
  const ref = doc.getPage(0).node.Annots()!.get(0);
  expect(same.context.lookup(ref, PDFDict).toString()).toBe(doc.context.lookup(ref, PDFDict).toString());
  const removed = back.shift()!; back[0]!.color = '#2866c8';
  plan.objects = back; plan.removedComments = [removed.originalId!];
  const changed = await objects(input((await applyDirectEdit([saved], { plan })).outputs[0]!.buffer));
  expect(changed).toHaveLength(35); expect(changed[0]).toMatchObject({ kind: 'strikeout', color: '#2866c8' });
});
it('keeps comments it cannot redraw and rejects damaged drawings', async () => {
  const file = await fixture(), doc = await PDFDocument.load(file.buffer), page = doc.getPage(0);
  const base = { Type: 'Annot', Rect: [100, 200, 180, 260], C: [1, 0, 0], Contents: PDFHexString.fromText('Keep') };
  for (const extra of [{ Subtype: 'Square', BE: { S: 'C', I: 1 } }, { Subtype: 'Circle', IC: [1, 1, 0] }, { Subtype: 'Square', BS: { W: 1, S: 'D', D: [3, 3] } }, { Subtype: 'Stamp', Name: 'Approved' }, { Subtype: 'Line', L: [100, 200, 180, 260], LE: ['ClosedArrow', 'None'].map(PDFName.of) }, { Subtype: 'Ink', InkList: [[1, 2, 3]] }, { Subtype: 'Polygon' }])
    page.node.addAnnot(doc.context.register(doc.context.obj({ ...base, ...extra } as never)));
  const source = input(await doc.save());
  expect(await objects(source)).toEqual([]);
  expect((await PDFDocument.load((await applyDirectEdit([source], { plan: emptyPlan() })).outputs[0]!.buffer)).getPage(0).node.Annots()!.size()).toBe(7);
  for (const bad of [{ kind: 'ink', parts: [] }, { kind: 'ink', parts: [[0, 0, Number.NaN, 1]] }, { kind: 'underline', parts: [[0, 0, 4, 1]] }, { kind: 'line', parts: [[0, 0]] }, { kind: 'stamp', text: ' ' }, { kind: 'stamp', text: '审核' }] as Partial<EditObject>[]) {
    const plan = emptyPlan(); plan.objects = [{ id: 'bad', page: 1, kind: 'ink', x: 20, y: 20, width: 60, height: 30, size: 2, color: '#c5362f', ...bad }];
    await expect(applyDirectEdit([file], { plan })).rejects.toThrow();
  }
});
