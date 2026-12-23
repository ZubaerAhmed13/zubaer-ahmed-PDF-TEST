import { contentTypes, coreProperties, HEAD, relationships, xml, zipOffice } from './officeXml';
import type { Segment } from './pageLayout';
import type { OfficePage } from './officeExport';

export type Reading = { value: number; format: 'general' | 'thousands' | 'decimal' | 'percent' | 'percent2'; symbol?: string };
/** Decides from the whole document whether a comma or a point marks the decimals. */
export function decimalMark(texts: readonly string[]): ',' | '.' {
  let comma = 0, point = 0;
  for (const text of texts) {
    if (/\d\.\d{3},\d|(^|[^\d.,])\d{1,3},\d{1,2}(?!\d)/.test(text)) comma++;
    if (/\d,\d{3}\.\d|(^|[^\d.,])\d+\.\d{1,2}(?![\d.])/.test(text)) point++;
  }
  return comma > point ? ',' : '.';
}
/** Reads plain amounts as numbers. Codes, dates, phone numbers and anything unclear stay as text. */
export function readNumber(text: string, mark: ',' | '.'): Reading | null {
  let rest = text.replace(/[\u00a0\u202f\u2009]/g, ' ').trim(), symbol: string | undefined, negative = false;
  const sign = /^(EUR|USD|GBP|CHF|[€$£¥])\s?|\s?(EUR|USD|GBP|CHF|[€$£¥])$/i.exec(rest);
  if (sign) { symbol = (sign[1] ?? sign[2])!; rest = rest.replace(sign[0], '').trim(); }
  if (/^\(.+\)$/.test(rest)) { negative = true; rest = rest.slice(1, -1); }
  if (/^[-−–]\s?/.test(rest)) { negative = !negative; rest = rest.replace(/^[-−–]\s?/, ''); } else rest = rest.replace(/^\+\s?/, '');
  const percent = /\s?%$/.test(rest); if (percent) rest = rest.replace(/\s?%$/, '');
  const group = mark === ',' ? '[. ’\']' : '[, ’\']', decimal = mark === ',' ? ',' : '\\.';
  if (!new RegExp(`^(\\d{1,3}(${group}\\d{3})+|\\d+)(${decimal}\\d+)?$`).test(rest)) return null;
  // A leading zero marks a code such as a postcode, not an amount.
  if (/^0\d/.test(rest)) return null;
  const grouped = new RegExp(group).test(rest), plain = rest.replace(new RegExp(group, 'g'), '').replace(mark, '.');
  if (plain.replace('.', '').length > 15) return null;
  const digits = plain.split('.')[1]?.length ?? 0, value = Number(plain) * (negative ? -1 : 1); if (!Number.isFinite(value)) return null;
  if (percent) return { value: Number((value / 100).toPrecision(15)), format: digits ? 'percent2' : 'percent' };
  return { value, format: digits ? 'decimal' : grouped ? 'thousands' : 'general', ...(symbol ? { symbol } : {}) };
}
const column = (index: number): string => { let name = '', at = index + 1; while (at) { name = String.fromCharCode(65 + (at - 1) % 26) + name; at = Math.floor((at - 1) / 26); } return name; };
type Entry = { text: string; bold: boolean; right: boolean; wrap: boolean };
export async function writeXlsx(pages: readonly OfficePage[]): Promise<Blob> {
  const joined = (lines: readonly Segment[]): string => [...lines].sort((a, b) => a.baseline - b.baseline || a.x - b.x).map((line, i) => (i ? ' ' : '') + line.pieces.map(piece => (piece.space ? ' ' : '') + piece.text).join('').replace(/[^\S\t]+/g, ' ')).join('').trim();
  const bold = (lines: readonly Segment[]): boolean => lines.length > 0 && lines.every(line => line.pieces.every(piece => piece.bold));
  const sheets = pages.map(page => {
    const rows: (Entry | null)[][] = [], widths: number[] = [], merges: string[] = [];
    for (const block of page.layout.blocks) {
      if (block.kind === 'picture') continue;
      if (rows.length) rows.push([]);
      if (block.kind === 'paragraph') { const text = joined(block.lines); if (text) rows.push(text.includes('\t') ? text.split('\t').map(part => ({ text: part.trim(), bold: bold(block.lines), right: false, wrap: false })) : [{ text, bold: bold(block.lines), right: false, wrap: false }]); continue; }
      block.columns.forEach((item, i) => { widths[i] = Math.max(widths[i] ?? 0, item.width / 5.4); });
      if (block.ruled) block.rows.forEach((row, r) => row.forEach((cell, c) => { if (!cell.covered && (cell.span || cell.down)) merges.push(`${column(c)}${rows.length + r + 1}:${column(c + (cell.span ?? 1) - 1)}${rows.length + r + (cell.down ?? 1)}`); }));
      for (const row of block.rows) rows.push(row.map(cell => { const text = joined(cell.lines); if (text && !cell.span) widths[row.indexOf(cell)] = Math.max(widths[row.indexOf(cell)] ?? 0, Math.min(60, text.length * 1.05 + 2)); return text ? { text, bold: bold(cell.lines), right: cell.align === 'right', wrap: text.length > 60 } : null; }));
    }
    return { name: 'Page ' + page.number, rows, widths, merges };
  });
  const mark = decimalMark(sheets.flatMap(sheet => sheet.rows.flatMap(row => row.map(cell => cell?.text ?? ''))));
  const styles: string[] = ['0|0|0|0'], formats: string[] = [], style = (format: number, heavy: boolean, right: boolean, wrap: boolean): number => { const key = `${format}|${heavy ? 1 : 0}|${right ? 1 : 0}|${wrap ? 1 : 0}`; let at = styles.indexOf(key); if (at < 0) at = styles.push(key) - 1; return at; };
  const formatId = (reading: Reading): number => {
    if (reading.symbol) { const symbol = reading.symbol.toUpperCase(), code = `#,##0.00\\ "${symbol}"`, known = formats.indexOf(code); return 164 + (known < 0 ? formats.push(code) - 1 : known); }
    return { general: 0, thousands: 3, decimal: 4, percent: 9, percent2: 10 }[reading.format];
  };
  const bodies = sheets.map(sheet => sheet.rows.map((row, r) => {
    const cells = row.map((cell, c) => {
      if (!cell?.text) return '';
      const reference = column(c) + (r + 1), number = row.length > 1 ? readNumber(cell.text, mark) : null;
      if (number) return `<c r="${reference}" s="${style(formatId(number), cell.bold, false, false)}"><v>${number.value}</v></c>`;
      // Text is always stored as text, so nothing from the PDF can run as a formula.
      return `<c r="${reference}" s="${style(0, cell.bold, cell.right, cell.wrap)}" t="inlineStr"><is><t xml:space="preserve">${xml(cell.text.slice(0, 32000))}</t></is></c>`;
    }).join('');
    return cells ? `<row r="${r + 1}">${cells}</row>` : '';
  }).join(''));
  const main = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', sheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const files: Record<string, string> = {
    '[Content_Types].xml': contentTypes([['/xl/workbook.xml', sheetType + 'sheet.main+xml'], ['/xl/styles.xml', sheetType + 'styles+xml'], ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'], ...sheets.map((_, i): [string, string] => [`/xl/worksheets/sheet${i + 1}.xml`, sheetType + 'worksheet+xml'])]),
    '_rels/.rels': relationships([{ id: 'rId1', type: 'officeDocument', target: 'xl/workbook.xml' }, { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }]),
    'docProps/core.xml': coreProperties(''),
    'xl/workbook.xml': `${HEAD}<workbook ${main} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, i) => `<sheet name="${xml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': relationships([...sheets.map((_, i) => ({ id: 'rId' + (i + 1), type: 'worksheet', target: `worksheets/sheet${i + 1}.xml` })), { id: 'rIdStyles', type: 'styles', target: 'styles.xml' }]),
    'xl/styles.xml': `${HEAD}<styleSheet ${main}>${formats.length ? `<numFmts count="${formats.length}">${formats.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(code)}"/>`).join('')}</numFmts>` : ''}<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${styles.length}">${styles.map(key => { const [format, heavy, right, wrap] = key.split('|'); return `<xf numFmtId="${format}" fontId="${heavy}" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"${right === '1' || wrap === '1' ? ` applyAlignment="1"><alignment${right === '1' ? ' horizontal="right"' : ''}${wrap === '1' ? ' wrapText="1" vertical="top"' : ''}/></xf>` : '/>'}`; }).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
  };
  sheets.forEach((sheet, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = `${HEAD}<worksheet ${main}>${sheet.widths.length ? `<cols>${sheet.widths.map((width, c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.round(Math.max(8, Math.min(70, width ?? 10)) * 10) / 10}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${bodies[i]}</sheetData>${sheet.merges.length ? `<mergeCells count="${sheet.merges.length}">${sheet.merges.map(range => `<mergeCell ref="${range}"/>`).join('')}</mergeCells>` : ''}</worksheet>`; });
  return zipOffice(files);
}
