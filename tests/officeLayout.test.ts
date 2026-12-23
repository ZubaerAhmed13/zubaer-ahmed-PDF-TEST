import { expect, it } from 'vitest';
import { freeLayout, layoutPage, textOf, type Block, type Piece, type Rules } from '../src/pdf/pageLayout';
import { decimalMark, readNumber } from '../src/pdf/xlsxWriter';
import { lineEnds, writeDocx } from '../src/pdf/docxWriter';
import JSZip from 'jszip';
const none: Rules = { horizontal: [], vertical: [] }, page = { width: 595, height: 842 };
const piece = (text: string, x: number, y: number, width = text.length * 5, extra: Partial<Piece> = {}): Piece => ({ text, x, y, width, height: 11, size: 10, font: 'Arial', bold: false, italic: false, color: '000000', ...extra });
const words = (block: Block): string => block.kind === 'paragraph' ? block.lines.map(textOf).join(' ') : block.kind;
it('joins lines into paragraphs and recognises headings and lists', () => {
  const long = 'This line is long enough to fill the whole width of the text area on this page';
  const { blocks } = layoutPage([piece('Title of the page', 50, 50, 180, { size: 20, height: 22 }), piece(long, 50, 90, 480), piece(long, 50, 103, 478), piece('and ends here.', 50, 116), piece('•', 50, 140, 4), piece('First point', 65, 140), piece('•', 50, 153, 4), piece('Second point', 65, 153)], [], none, page, 10);
  expect(blocks.map(block => block.kind === 'paragraph' ? block.heading ?? block.list ?? 'text' : block.kind)).toEqual([1, 'text', 'bullet', 'bullet']);
  expect(words(blocks[1]!)).toContain('and ends here.');
});
it('reads two columns one after the other, with a headline and footer around them', () => {
  const pieces = [piece('A headline that crosses both columns of this page', 120, 40, 350)];
  for (let i = 0; i < 12; i++) pieces.push(piece(`Left column line number ${i} with some words`, 50, 90 + i * 13, 230), piece(`Right column line number ${i} with some words`, 315, 90 + i * 13, 230));
  pieces.push(piece('Page footer in the middle', 235, 800, 125));
  const layout = layoutPage(pieces, [], none, page, 10), text = layout.blocks.map(words).join(' | ');
  expect(text.indexOf('headline')).toBeLessThan(text.indexOf('Left column line number 0')); expect(text.indexOf('Left column line number 11')).toBeLessThan(text.indexOf('Right column line number 0')); expect(text.indexOf('Right column line number 11')).toBeLessThan(text.indexOf('footer'));
  expect(new Set(layout.zones.filter(zone => zone.set).map(zone => zone.column)).size).toBe(2);
});
it('finds tables with and without lines', () => {
  const rows = [['Item', 'Amount', 'Total'], ['Paint', '2', '14.50'], ['Brushes and rollers', '10', '120.00'], ['Tape', '1', '3.20']], cells: Piece[] = [];
  rows.forEach((row, r) => row.forEach((text, c) => { const width = text.length * 5; cells.push(piece(text, c === 0 ? 50 : [0, 300, 450][c]! - width, 100 + r * 16, width)); }));
  const open = layoutPage(cells, [], none, page, 10).blocks[0]!; if (open.kind !== 'table') throw Error('table missing');
  expect(open.rows.map(row => row.map(cell => cell.lines.map(textOf).join(' ')))).toEqual(rows); expect(open.rows[1]![2]!.align).toBe('right');
  const lines: Rules = { horizontal: [96, 112, 128, 144, 160].map(y => ({ x: 45, y, width: 410, height: 0 })), vertical: [45, 200, 320, 455].map(x => ({ x, y: 96, width: 0, height: 64 })) };
  const ruled = layoutPage(cells, [], lines, page, 10).blocks[0]!; if (ruled.kind !== 'table') throw Error('table missing');
  expect(ruled.ruled).toBe(true); expect(ruled.rows.map(row => row.map(cell => cell.lines.map(textOf).join(' ')))).toEqual(rows);
});
it('reads amounts in both number styles and leaves codes and dates as text', () => {
  expect(decimalMark(['1.284,90 €', '45,00 €', '2'])).toBe(','); expect(decimalMark(['1,240.50', '980.00'])).toBe('.');
  expect(readNumber('1.284,90 €', ',')).toMatchObject({ value: 1284.9, symbol: '€' }); expect(readNumber('-21%', '.')).toEqual({ value: -.21, format: 'percent' }); expect(readNumber('(1,200.00)', '.')).toMatchObject({ value: -1200 });
  for (const text of ['03.12.2026', '20095 Hamburg', '01234', '040 1234567', '12/345', '=SUM(A1)', '', '1.2.3', '1234567890123456789']) expect(readNumber(text, ',')).toBeNull();
});
const line = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
it('joins the cells of a drawn table where no line separates them', () => {
  const cells = [piece('Garden work', 50, 100), piece('Hedges', 50, 120), piece('288.00', 260, 120, 30), piece('Total', 170, 140, 25), piece('418.00', 260, 140, 30)];
  const lines: Rules = { horizontal: [96, 116, 136, 156].map(y => line(45, y, 250, .5)), vertical: [line(45, 96, .5, 60), line(295, 96, .5, 60), line(150, 116, .5, 20), line(200, 116, .5, 40)] };
  const [table] = freeLayout(cells, lines, [], 10).tables; if (!table) throw Error('table missing');
  expect(table.rows.map(row => row.map(cell => cell.covered ? '-' : cell.lines.map(textOf).join(' ')))).toEqual([['Garden work', '-', '-'], ['Hedges', '', '288.00'], ['Total', '-', '418.00']]);
  expect([table.rows[0]![0]!.span, table.rows[2]![0]!.span, table.rows[2]![0]!.align]).toEqual([3, 2, 'right']);
});
it('keeps text blocks side by side apart, and lines with wide spaces whole', () => {
  const pieces: Piece[] = [];
  for (let i = 0; i < 4; i++) pieces.push(piece(`Left block line ${i} text`, 50, 90 + i * 13, 120), piece(`Side box line ${i}`, 300, 95 + i * 14, 90));
  // A justified line with spaces as wide as a column gap, between two lines that run across them.
  pieces.push(piece('a full line of words that ends here', 50, 200, 200), piece('few', 50, 213, 40), piece('wide words', 120, 213, 80), piece('here', 230, 213, 20), piece('another full line of words down to here', 50, 226, 200));
  const { frames, scattered } = freeLayout(pieces, none, [], 10); expect(scattered).toBe(true); expect(frames.map(frame => frame.paragraphs.flatMap(item => item.lines).length).sort()).toEqual([3, 4, 4]);
  // A line between two texts keeps them apart.
  expect(freeLayout([piece('Above', 50, 50), piece('Below', 50, 63)], { horizontal: [line(40, 61, 100, .5)], vertical: [] }, [], 10).frames).toHaveLength(2);
});
it('keeps line ends only where the next word would have fitted', () => {
  const { frames } = freeLayout([piece('Summer party', 100, 50, 60), piece('in the yard', 102, 63, 55)], none, [], 10), item = frames[0]!.paragraphs[0]!;
  expect(lineEnds(item, { left: 100, right: 160 }).breaks.size).toBe(0); expect([...lineEnds(item, { left: 100, right: 200 }).breaks]).toEqual([1]);
});
it('writes blocks of an exact page at their place, with turned text and coloured cells', async () => {
  const pieces = [piece('Side box & more', 300, 95, 90), piece('A', 50, 100), piece('B', 110, 100), piece('C', 50, 120), piece('D', 110, 120)], lines: Rules = { horizontal: [96, 116, 136].map(y => line(45, y, 120, .5)), vertical: [45, 105, 165].map(x => line(x, 96, .5, 40)) };
  const exact = freeLayout(pieces, lines, [], 10); exact.tables[0]!.rows[0]![0]!.fill = 'dcefe9'; exact.tables[0]!.border = { color: '0b6b5c', width: 1 };
  const layout = layoutPage(pieces, [], lines, page, 10), zip = await JSZip.loadAsync(await (await writeDocx([{ number: 1, ...page, layout, pictures: [], body: 10, exact, rotated: [{ ...piece('Upright', 20, 400), angle: -90 }], lines: [{ box: line(45, 300, 200, 1), color: 'ff0000' }] }], 'Test')).arrayBuffer());
  expect(Object.values(zip.files).some(entry => entry.dir)).toBe(false);
  const text = await zip.file('word/document.xml')!.async('string'), places = [...text.matchAll(/<wp:posOffset>(-?\d+)</g)].map(match => Number(match[1]) / 12700);
  expect(text).toContain('Side box &amp; more'); expect(text).toContain('w:fill="dcefe9"'); expect(text).toContain('w:color="0b6b5c"'); expect(text).toContain('vert="vert270"'); expect(text).toContain('<a:srgbClr val="ff0000"/>');
  expect(places.some((x, i) => i % 2 === 0 && Math.abs(x - 45) < .1 && Math.abs(places[i + 1]! - 300) < .1)).toBe(true); expect(text.match(/<w:sectPr>/g)).toHaveLength(1);
});
