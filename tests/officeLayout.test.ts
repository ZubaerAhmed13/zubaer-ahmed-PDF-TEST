import { expect, it } from 'vitest';
import { layoutPage, textOf, type Block, type Piece, type Rules } from '../src/pdf/pageLayout';
import { decimalMark, readNumber } from '../src/pdf/xlsxWriter';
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
