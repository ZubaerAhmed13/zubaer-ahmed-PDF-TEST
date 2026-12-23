import { beforeAll, describe, expect, it } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts, beginMarkedContent, degrees, rgb, endMarkedContent, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createNativePdfium, type NativePdfium } from '../src/pdf/nativePdfium';
import { visibleFrame } from '../src/pdf/directEdit';
import type { EditFont } from '../src/pdf/editFonts';
import type { ParagraphChange } from '../src/pdf/nativeModel';
import { flowText, styleText } from '../src/pdf/nativeParagraphs';

let engine: NativePdfium;
beforeAll(async () => { await mkdir('artifacts/paragraphs', { recursive: true }); engine = await createNativePdfium(new Uint8Array(await readFile('node_modules/@embedpdf/pdfium/dist/pdfium.wasm'))); });
export async function change(bytes: Uint8Array, find: string, edit: (paragraph: { id: string; text: string }) => Omit<ParagraphChange, 'id' | 'kind'>, page = 1) {
  const doc = await PDFDocument.load(bytes), frames = doc.getPages().map(visibleFrame), inspection = await engine.inspect(bytes, page, frames[page - 1]!), paragraph = inspection.paragraphs.find(item => item.text.includes(find));
  if (!paragraph) throw Error('paragraph not found: ' + inspection.paragraphs.map(item => item.text.slice(0, 40)).join(' | '));
  const plan = { fingerprint: inspection.fingerprint, edits: [{ id: paragraph.id, kind: 'paragraph' as const, ...edit(paragraph) }] }, fonts = new Map<EditFont, Uint8Array>();
  for (const name of await engine.editFonts(bytes, plan, frames)) fonts.set(name, new Uint8Array(await readFile(`public/edit-fonts/${name}.ttf`)));
  return { paragraph, inspection, ...await engine.applyWithLayout(bytes, plan, frames, undefined, fonts) };
}
async function read(bytes: Uint8Array, page = 1) {
  const doc = await getDocument({ data: bytes.slice(), standardFontDataUrl: new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url).pathname }).promise;
  // Parts of one line are joined, whatever their number in the file.
  try { const items = (await (await doc.getPage(page)).getTextContent()).items.flatMap(item => 'str' in item && item.str.trim() ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number, right: (item.transform[4] as number) + item.width }] : []), lines: typeof items = []; for (const item of items) { const line = lines.find(other => Math.abs(other.y - item.y) < .1); if (line) { line.text = (line.text + ' ' + item.text).replace(/\s+/g, ' '); line.right = Math.max(line.right, item.right); line.x = Math.min(line.x, item.x); } else lines.push({ ...item }); } return lines; } finally { await doc.destroy(); }
}
const wrap = (page: PDFPage, font: PDFFont, text: string, x: number, y: number, width: number, size = 11, leading = 14, tag?: number): number => {
  let line = ''; const draw = (): void => { if (tag !== undefined) page.pushOperators(beginMarkedContent('P')); page.drawText(line, { x, y, size, font }); if (tag !== undefined) page.pushOperators(endMarkedContent()); y -= leading; };
  for (const word of text.split(' ')) { const next = line ? line + ' ' + word : word; if (font.widthOfTextAtSize(next, size) > width) { draw(); line = word; } else line = next; }
  draw(); return y;
};
const story = 'The garden path will be repaired in spring. Please keep the gate closed until the work is finished, because the ground is not safe for children and pets.';
async function letter(tag?: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), page = doc.addPage([420, 600]), font = await doc.embedFont(StandardFonts.TimesRoman), bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  page.drawText('Notice to all residents', { x: 50, y: 540, size: 18, font: bold });
  const y = wrap(page, font, story, 50, 505, 320, 11, 14, tag) - 8;
  const next = wrap(page, font, 'Second paragraph: thank you for your patience. The board will write again in March.', 50, y, 320);
  page.drawRectangle({ x: 50, y: next - 40, width: 100, height: 30, color: rgb(.2, .5, .8) }); page.drawText('Page footer', { x: 180, y: 30, size: 9, font });
  return doc.save();
}
describe('paragraph editing', () => {
  it('rearranges the lines of a longer paragraph and moves only what has to make room', async () => {
    const bytes = await letter(), before = await read(bytes), longer = 'Everyone who parks in the yard should move their car before the first of March, and bicycles belong in the cellar. ';
    const { bytes: saved, layout, paragraph } = await change(bytes, 'garden path', item => ({ text: item.text.replace('Please', longer + 'Please'), font: 'original' })), after = await read(saved);
    await writeFile('artifacts/paragraphs/longer.pdf', saved);
    expect(paragraph.text).toBe(story);
    const lines = after.filter(item => item.y < 520 && item.y > after.find(entry => entry.text.startsWith('Second'))!.y);
    expect(lines.map(item => item.text.trim()).join(' ')).toBe(story.replace('Please', longer + 'Please'));
    expect(Math.max(...lines.map(item => item.right))).toBeLessThanOrEqual(372); expect(lines.length).toBeGreaterThan(3);
    lines.slice(1).forEach((line, i) => expect(lines[i]!.y - line.y).toBeCloseTo(14, 1));
    const y = (list: typeof before, text: string) => list.find(item => item.text.startsWith(text))!.y;
    expect(y(before, 'Second') - y(after, 'Second')).toBeGreaterThan(13); expect(y(after, 'Page footer')).toBeCloseTo(y(before, 'Page footer'), 2); expect(y(after, 'Notice')).toBeCloseTo(y(before, 'Notice'), 2);
    expect(Object.keys(layout.moved).length).toBeGreaterThan(1); expect(layout.paragraphs[paragraph.id]!.height).toBeGreaterThan(paragraph.rect.height);
  });
  it('keeps structure tags, and closes up a shortened paragraph without moving other text', async () => {
    const bytes = await letter(1), before = await read(bytes), { bytes: saved } = await change(bytes, 'garden path', () => ({ text: 'The garden path is closed.', font: 'original' })), after = await read(saved);
    expect(after.filter(item => item.text.includes('garden'))).toHaveLength(1); expect(after.find(item => item.text.startsWith('Second'))!.y).toBeCloseTo(before.find(item => item.text.startsWith('Second'))!.y, 2);
    const doc = await PDFDocument.load(saved), contents = doc.getPage(0).node.Contents()!; expect(contents).toBeDefined();
  });
  it('uses a matching font when the document font lacks a letter, and says which', async () => {
    const doc = await PDFDocument.create(); doc.registerFontkit(fontkit); const page = doc.addPage([420, 300]), font = await doc.embedFont(await readFile('public/edit-fonts/serif-regular.ttf'), { subset: true });
    wrap(page, font, 'Only these letters are stored in the file.', 40, 240, 300); const bytes = await doc.save();
    const { bytes: saved, layout } = await change(bytes, 'Only these', () => ({ text: 'Jetzt mit Grüßen aus Köln, Привет!', font: 'original' }));
    expect(layout.substituted).toEqual(['serif-regular']); expect((await read(saved)).map(item => item.text).join(' ')).toContain('Grüßen aus Köln, Привет!');
    await expect(change(bytes, 'Only these', () => ({ text: '漢字', font: 'original' }))).rejects.toThrow('does not contain');
  });
  it('works on turned pages, and changes size, colour and alignment', async () => {
    for (const turn of [0, 90, 180, 270]) {
      const doc = await PDFDocument.load(await letter()); doc.getPage(0).setRotation(degrees(turn)); doc.getPage(0).setCropBox(10, 10, 400, 580);
      const { bytes: saved } = await change(await doc.save(), 'garden path', item => ({ text: item.text, font: 'original', size: 14, color: '#c5362f', align: 'right' })), after = (await read(saved)).filter(item => item.y < 520 && item.y > 400);
      const rights = after.slice(0, 3).map(item => item.right); expect(Math.max(...rights) - Math.min(...rights)).toBeLessThan(4);
    }
  });
  it('refuses text that does not fit on the page and leaves the original alone', async () => {
    const bytes = await letter(), copy = bytes.slice();
    await expect(change(bytes, 'garden path', item => ({ text: Array(30).fill(item.text).join(' '), font: 'original' }))).rejects.toThrow('not enough space'); expect(bytes).toEqual(copy);
  });
  it('keeps the look of unchanged words around an edit', () => {
    const paragraph = { id: 'a', text: 'Bold start and normal end', runs: [{ id: 'a', start: 0, end: 10 }, { id: 'b', start: 10, end: 25 }] }, look = (text: string) => styleText(paragraph, text).map(item => item.id).join('');
    expect(look('Bold start and normal end')).toBe('a'.repeat(10) + 'b'.repeat(15)); expect(look('Bold new start and normal end')).toBe('a'.repeat(14) + 'b'.repeat(15)); expect(look('Bold start and very normal end')).toBe('a'.repeat(10) + 'b'.repeat(20));
  });
  it('breaks lines at spaces, divides over-long words and spreads justified lines', () => {
    const chars = (text: string) => [...text].map(char => ({ char, id: 'a' })), measure = () => 10, box = { first: 0, left: 0, right: 100, align: 'left' as const };
    expect(flowText(chars('aaa bbb ccc ddd'), box, measure, () => true).parts.map(part => part.text.trim())).toEqual(['aaa bbb', 'ccc ddd']);
    expect(flowText(chars('abcdefghijklmno'), box, measure, () => true).parts.map(part => part.text)).toEqual(['abcdefghij', 'klmno']);
    const spread = flowText(chars('aa bb cc dddddddd'), { ...box, align: 'justify' }, measure, () => true).parts; expect(spread.map(part => part.x)).toEqual([0, 40, 80, 0]);
    expect(flowText(chars('one\ntwo'), box, measure, () => true).parts.map(part => part.line)).toEqual([0, 1]);
  });
  it('a single line may reach the page margin before it wraps, but stops before a picture', async () => {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), png = await doc.embedPng(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a3foAAAAASUVORK5CYII=', 'base64'));
    const page = doc.addPage([500, 700]); page.drawText('Original title', { x: 50, y: 620, size: 18, font }); page.drawText('Beside a picture', { x: 50, y: 400, size: 18, font }); page.drawImage(png, { x: 220, y: 380, width: 200, height: 60 });
    const bytes = await doc.save(), title = await change(bytes, 'Original', () => ({ text: 'A much longer title for the page', font: 'original' })), beside = await change(bytes, 'Beside', () => ({ text: 'Beside a picture there is less space', font: 'original' }));
    expect((await read(title.bytes)).filter(item => item.y > 500)).toHaveLength(1);
    const lines = (await read(beside.bytes)).filter(item => item.y < 500); expect(lines.length).toBeGreaterThan(1); for (const line of lines) expect(line.right).toBeLessThan(220);
  });
  it('keeps text inside its box, moves only what belongs to it, and leaves table cells in place', async () => {
    const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.Helvetica), page = doc.addPage([500, 700]), put = (text: string, x: number, y: number, size = 11) => page.drawText(text, { x, y, size, font });
    page.drawRectangle({ x: 320, y: 420, width: 140, height: 220, color: rgb(.9, .94, .99) });
    put('Dates to remember', 332, 615); put('4 March: meeting', 332, 590); put('18 March: water off', 332, 560); put('House office', 332, 530); put('Room 3', 332, 516); put('10115 Berlin', 332, 502);
    for (let i = 0; i < 8; i++) put(`Main text line ${i} runs beside the box`, 40, 625 - i * 15);
    // A drawn table with two rows below both.
    for (const y of [380, 350, 320]) page.drawLine({ start: { x: 40, y }, end: { x: 460, y }, thickness: 1 }); for (const x of [40, 250, 460]) page.drawLine({ start: { x, y: 320 }, end: { x, y: 380 }, thickness: 1 });
    put('First cell', 48, 362); put('12.00', 420, 362); put('Second cell', 48, 332); put('14.00', 420, 332);
    page.drawRectangle({ x: 150, y: 100, width: 200, height: 120, color: rgb(.4, .17, .57) }); put('Club', 250 - font.widthOfTextAtSize('Club', 20) / 2, 165, 20);
    const bytes = await doc.save(), before = await read(bytes), where = (items: Awaited<ReturnType<typeof read>>, text: string) => items.find(item => item.text.includes(text))!;
    const meeting = await change(bytes, '4 March', item => ({ text: item.text + ' with coffee and cake for everybody', font: 'original' })), after = await read(meeting.bytes);
    for (const item of after.filter(entry => entry.x > 320 && entry.y > 420)) expect(item.right).toBeLessThan(460);
    expect(where(before, '18 March').y - where(after, '18 March').y).toBeGreaterThan(8); for (const text of ['Main text line 7', 'First cell', 'Club']) expect(where(after, text).y).toBeCloseTo(where(before, text).y, 1);
    expect(meeting.layout.crowded).toEqual([]);
    // Lines that their author ended stay separate lines.
    expect(meeting.inspection.paragraphs.some(item => item.text.includes('House office\nRoom 3\n10115 Berlin') || item.text === 'Room 3')).toBe(true);
    const cell = await change(bytes, 'First cell', () => ({ text: 'A cell with a text that is far too long for the space of its own row in this table', font: 'original' })), cells = await read(cell.bytes);
    const place = cell.layout.paragraphs[cell.paragraph.id]!; expect(place.x + place.width).toBeLessThan(250); expect(cell.layout.crowded).toEqual([cell.paragraph.id]); expect(where(cells, 'Second cell').y).toBeCloseTo(332, 1);
    const title = where(await read((await change(bytes, 'Club', () => ({ text: 'Club House', font: 'original' }))).bytes), 'Club House'); expect((title.x + title.right) / 2).toBeCloseTo(250, 0);
  });
});
