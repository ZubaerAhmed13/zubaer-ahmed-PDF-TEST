import type { Rect } from './editModel';
import type { NewFieldType, NewFormField } from './formFieldDefinitions';

/** What a page shows, in points of the displayed page with the origin at the top left. */
export interface PageLetter extends Rect { char: string }
export interface PageShape extends Rect { /** Straight outline with few corners. */ plain: boolean }
export interface PageLayout { page: number; width: number; height: number; letters: PageLetter[]; shapes: PageShape[]; taken: Rect[] }
export interface DetectedField extends Rect { page: number; type: NewFieldType; name: string; multiline: boolean }

const BOX_SIGNS = /[\u2610\u25A1\u25FB\u25FD\u2751\u2752\u274F\u2750\uF06F\uF071\uF0A8\uF072]/u, RING_SIGNS = /[\u25CB\u25EF\u274D\uF0A1\uF06D]/u;
const right = (r: Rect): number => r.x + r.width, bottom = (r: Rect): number => r.y + r.height;
const overlap = (a: Rect, b: Rect): number => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y));
interface Phrase extends Rect { text: string }
/** Letters that stand together on one line, split at wide gaps. */
export function phrasesOf(letters: readonly PageLetter[]): Phrase[] {
  const rows: PageLetter[][] = [];
  for (const letter of [...letters].sort((a, b) => bottom(a) - bottom(b))) { if (!letter.char.trim() || letter.char === '_') continue; const middle = letter.y + letter.height / 2, row = rows.slice(-6).find(items => { const last = items[items.length - 1]!; return middle > last.y - 2 && middle < bottom(last) + 2; }); if (row) row.push(letter); else rows.push([letter]); }
  return rows.flatMap(row => {
    const list: Phrase[] = [];
    for (const letter of row.sort((a, b) => a.x - b.x)) {
      const last = list[list.length - 1], gap = last ? letter.x - right(last) : 0, size = Math.max(6, last?.height ?? 0, letter.height);
      if (last && gap < size * 1.6) { last.text += (gap > size * .22 ? ' ' : '') + letter.char; const top = Math.min(last.y, letter.y), end = Math.max(bottom(last), bottom(letter)); last.width = Math.max(right(last), right(letter)) - last.x; last.y = top; last.height = end - top; } else list.push({ x: letter.x, y: letter.y, width: letter.width, height: letter.height, text: letter.char });
    }
    return list;
  });
}
const clean = (text: string): string => text.replace(/[._\u2026]{3,}.*$/u, '').replace(/[\u2610\u25A1\u25CB]/gu, '').replace(/[.\p{Cc}]/gu, ' ').replace(/^[\s:*•\-–)(]+|[\s:*•\-–(]+$/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
const kindOf = (label: string): NewFieldType => /\b(signature|sign here|signed|unterschrift|firma del|firma)\b/iu.test(label) ? 'signature' : /(^|\b)(date|datum|geburtsdatum|birth ?date|date of birth|fecha|data di|дата)(\b|$)/iu.test(label) ? 'date' : 'text';
interface Line { from: number; to: number; at: number }
/** Joins pieces of a line that touch each other. */
function joined(lines: Line[]): Line[] {
  const list: Line[] = []; for (const line of lines.sort((a, b) => a.at - b.at || a.from - b.from)) { const known = list.slice(-40).find(item => Math.abs(item.at - line.at) < 1.6 && line.from <= item.to + 1.5 && line.to >= item.from - 1.5); if (known) { known.from = Math.min(known.from, line.from); known.to = Math.max(known.to, line.to); } else list.push({ ...line }); } return list;
}
const isDot = (char: string): boolean => char === '.' || char === '\u2026';
/** Dots typed as a line to write on are not part of the words before them. */
function dottedRuns(letters: readonly PageLetter[]): Set<PageLetter> {
  const result = new Set<PageLetter>(), dots = letters.filter(letter => isDot(letter.char)).sort((a, b) => Math.abs(bottom(a) - bottom(b)) < 2 ? a.x - b.x : bottom(a) - bottom(b)); let run: PageLetter[] = [];
  const finish = (): void => { if (run.length && right(run[run.length - 1]!) - run[0]!.x > 24) run.forEach(letter => result.add(letter)); run = []; };
  for (const letter of dots) { const last = run[run.length - 1]; if (last && (Math.abs(bottom(last) - bottom(letter)) > 2 || letter.x - right(last) > 5)) finish(); run.push(letter); } finish(); return result;
}
/** Finds the places of a printed form where somebody is meant to write or tick. */
export function detectFields(layout: PageLayout, names = new Set<string>()): DetectedField[] {
  const { page } = layout, leaders = dottedRuns(layout.letters), letters = layout.letters.filter(letter => !leaders.has(letter)), ink = letters.filter(letter => letter.char.trim() && letter.char !== '_'), phrases = phrasesOf(letters), found: (Omit<DetectedField, 'name' | 'page'> & { label: string })[] = [];
  const empty = (area: Rect): boolean => !ink.some(letter => overlap(letter, area) > letter.width * letter.height * .2);
  const free = (area: Rect): boolean => ![...layout.taken, ...found].some(other => overlap(other, area) > Math.min(other.width * other.height, area.width * area.height) * .2);
  const inPage = (area: Rect): boolean => area.x >= 0 && area.y >= 0 && right(area) <= layout.width + .5 && bottom(area) <= layout.height + .5;
  const words = (phrase: Phrase | undefined): string => phrase ? clean(phrase.text) : '';
  const beside = (area: Rect, reach: number): string => words(phrases.filter(item => right(item) <= area.x + 3 && area.x - right(item) < reach && item.y < bottom(area) + 3 && bottom(item) > area.y && !found.some(other => other.x >= right(item) - 3 && right(other) <= area.x + 3 && other.y < bottom(area) && bottom(other) > area.y)).sort((a, b) => right(b) - right(a))[0]);
  const after = (area: Rect, reach: number): string => words(phrases.filter(item => item.x >= right(area) - 2 && item.x - right(area) < reach && item.y < bottom(area) + 2 && bottom(item) > area.y - 2).sort((a, b) => a.x - b.x)[0]);
  const under = (area: Rect, reach: number): string => words(phrases.filter(item => item.y >= bottom(area) - 1 && item.y - bottom(area) < reach && item.text.length <= 48 && Math.min(right(item), right(area)) - Math.max(item.x, area.x) > Math.min(item.width, area.width) * .5).sort((a, b) => a.y - b.y)[0]);
  const over = (area: Rect, reach: number): string => words(phrases.filter(item => bottom(item) <= area.y + 2 && area.y - bottom(item) < reach && Math.min(right(item), right(area)) - Math.max(item.x, area.x) > Math.min(item.width, area.width) * .5).sort((a, b) => bottom(b) - bottom(a))[0]);
  const add = (area: Rect, type: NewFieldType, label: string, multiline = false): void => { if (inPage(area) && free(area)) found.push({ x: area.x, y: area.y, width: area.width, height: area.height, type, label, multiline }); };
  // Small squares and rings to tick.
  for (const letter of letters) if (BOX_SIGNS.test(letter.char) || RING_SIGNS.test(letter.char)) {
    // Rings inside a word stand for letters.
    if (ink.some(other => other !== letter && Math.abs(other.y - letter.y) < letter.height * .6 && letter.x - right(other) > -2 && letter.x - right(other) < 1.5)) continue; const side = Math.max(8, Math.min(18, Math.max(letter.width, letter.height))), area = { x: letter.x + letter.width / 2 - side / 2, y: letter.y + letter.height / 2 - side / 2, width: side, height: side }; add(area, 'checkbox', after(area, 24) || beside(area, 24) || over(area, 14)); }
  const boxes = layout.shapes.filter(shape => shape.plain && shape.width > 5.5 && shape.height > 5.5), ticks = boxes.filter(box => box.width <= 22 && box.height <= 22 && box.width / box.height > .72 && box.width / box.height < 1.4 && empty(box));
  // Rows of single squares are for one letter each and make one field.
  const used = new Set<Rect>();
  for (const box of [...ticks].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (used.has(box)) continue; const row = [box]; for (;;) { const last = row[row.length - 1]!, next = ticks.find(item => !row.includes(item) && !used.has(item) && Math.abs(item.y - last.y) < 1.5 && item.x - right(last) > -1.5 && item.x - right(last) < 2.5); if (!next) break; row.push(next); }
    if (row.length >= 4) { row.forEach(item => used.add(item)); const area = { x: box.x, y: box.y, width: right(row[row.length - 1]!) - box.x, height: box.height }, label = beside(area, 220) || over(area, 18) || under(area, 14); add(area, kindOf(label) === 'signature' ? 'text' : kindOf(label), label); }
    else if (row.length === 1) add(box, 'checkbox', after(box, 40) || beside(box, 40) || over(box, 14));
  }
  // Underscores and dots typed as a line.
  const typed = layout.letters.filter(letter => letter.char === '_' || leaders.has(letter)).sort((a, b) => Math.abs(bottom(a) - bottom(b)) < 2 ? a.x - b.x : bottom(a) - bottom(b)); let run: PageLetter[] = [];
  const finish = (): void => {
    const first = run[0], last = run[run.length - 1], dots = first?.char !== '_'; if (first && last && (dots || run.length >= 4) && right(last) - first.x > 24) { const line = bottom(last), area = { x: first.x, y: line - 15, width: right(last) - first.x, height: 15 }; const label = beside(area, 240) || under({ ...area, height: 17 }, 12) || over(area, 14); if (empty({ ...area, y: line - 10, height: 7 }) && !(dots && /^\d+$/.test(after(area, 30)))) add(area, kindOf(label), label); } run = [];
  };
  for (const letter of typed) { const last = run[run.length - 1]; if (last && (isDot(last.char) !== isDot(letter.char) || Math.abs(bottom(last) - bottom(letter)) > 2 || letter.x - right(last) > 5)) finish(); run.push(letter); } finish();
  // Lines from the drawing, also as edges of boxes.
  const across: Line[] = [], down: Line[] = [];
  for (const shape of layout.shapes) {
    if (!shape.plain) continue;
    if (shape.height <= 2.5 && shape.width > 4) across.push({ from: shape.x, to: right(shape), at: shape.y + shape.height / 2 });
    else if (shape.width <= 2.5 && shape.height > 4) down.push({ from: shape.y, to: bottom(shape), at: shape.x + shape.width / 2 });
    else if (shape.width > 22 && shape.height > 8) { across.push({ from: shape.x, to: right(shape), at: shape.y }, { from: shape.x, to: right(shape), at: bottom(shape) }); down.push({ from: shape.y, to: bottom(shape), at: shape.x }, { from: shape.y, to: bottom(shape), at: right(shape) }); }
  }
  const rows = joined(across), columns = joined(down);
  // Cells between lines on all four sides.
  if (rows.length < 400 && columns.length < 400) for (const top of rows) for (const left of columns) {
    if (left.at < top.from - 2 || left.at > top.to - 8 || left.from > top.at + 5 || left.to < top.at + 8) continue;
    const side = columns.filter(item => item.at > left.at + 8 && item.at <= top.to + 2 && item.from <= top.at + 5 && item.to >= top.at + 8).sort((a, b) => a.at - b.at)[0]; if (!side) continue;
    const base = rows.filter(item => item.at > top.at + 7 && item.from <= left.at + 2 && item.to >= side.at - 2 && left.to >= item.at - 2 && side.to >= item.at - 2).sort((a, b) => a.at - b.at)[0]; if (!base) continue;
    const cell = { x: left.at, y: top.at, width: side.at - left.at, height: base.at - top.at }; if (cell.width < 26 || cell.height < 9 || cell.height > 320 || cell.width * cell.height > layout.width * layout.height * .35) continue;
    const inside = phrases.filter(item => overlap(item, cell) > item.width * item.height * .5);
    if (!inside.length) { const area = { x: cell.x + 2, y: cell.y + 1.5, width: cell.width - 4, height: cell.height - 3 }, label = beside(area, 260) || over(area, 320) || under(area, 12); if (label && empty(area)) add(area, cell.height > 40 ? kindOf(label) === 'signature' ? 'signature' : 'text' : kindOf(label), label, cell.height > 40); }
    else {
      // A caption at the top or left of a cell with room to write next to it.
      const low = Math.max(...inside.map(bottom)), wide = Math.max(...inside.map(right)), label = clean(inside.sort((a, b) => a.y - b.y || a.x - b.x)[0]!.text), rightEdge = columns.filter(item => item.at > side.at + 8 && item.from <= top.at + 4 && item.to >= top.at + 6).sort((a, b) => a.at - b.at)[0];
      // The answer belongs into an empty cell on the right, and headings have no answer.
      const answered = !!rightEdge && top.to > side.at + 8 && empty({ x: side.at + 1, y: cell.y + 1, width: rightEdge.at - side.at - 2, height: cell.height - 2 }), heading = label.length > 3 && label === label.toUpperCase() && label !== label.toLowerCase() && !/:\s*$/.test(inside[inside.length - 1]!.text);
      const short = inside.length <= 2 && label.length <= 40 && !answered && !heading;
      if (short && bottom(cell) - low >= 13 && low - cell.y < cell.height * .6 && cell.width >= 50) { const area = { x: cell.x + 2, y: low + 1, width: cell.width - 4, height: bottom(cell) - low - 2.5 }; if (empty(area)) add(area, kindOf(label), label, area.height > 40); }
      else if (short && /:\s*$/.test(inside[inside.length - 1]!.text) && right(cell) - wide >= 40) { const area = { x: wide + 3, y: cell.y + 1.5, width: right(cell) - wide - 5, height: cell.height - 3 }; if (empty(area)) add(area, kindOf(label), label, area.height > 40); }
      // A box on its own row with a short caption.
      else if (short && label.length <= 25 && right(cell) - wide > cell.width * .6 && cell.width > 120 && !phrases.some(item => !inside.includes(item) && item.y < bottom(cell) && bottom(item) > cell.y)) add({ x: wide + 4, y: cell.y + 1.5, width: right(cell) - wide - 6, height: cell.height - 3 }, kindOf(label), label, cell.height > 40);
    }
  }
  // Free lines to write on.
  for (const line of rows) {
    const width = line.to - line.from; if (width < 34 || columns.some(item => (Math.abs(item.at - line.from) < 2.5 || Math.abs(item.at - line.to) < 2.5) && item.from < line.at + 1 && item.to > line.at - 1)) continue;
    const area = { x: line.from, y: line.at - 15.5, width, height: 15 }; if (!empty({ ...area, y: line.at - 11, height: 10 })) continue;
    const next = beside(area, 240), below = under({ ...area, height: 16 }, 11), question = phrases.find(item => /[?:]\s*$/.test(item.text) && bottom(item) <= area.y + 6 && area.y - bottom(item) < 26 && item.x < right(area) && right(item) > area.x), label = next || below || words(question) || (width < layout.width * .7 ? over(area, 10) : ''); if (!label || width > layout.width * .72 && !next && !below && !question) continue;
    add(area, kindOf(below && /sign|unterschrift/i.test(below) ? below : label), next || below || label);
  }
  const ordered = found.sort((a, b) => Math.abs(a.y - b.y) < 6 ? a.x - b.x : a.y - b.y);
  return ordered.map(({ label, ...field }, index) => { const base = label || (field.type === 'checkbox' ? 'Checkbox' : 'Field') + ' ' + (index + 1); let name = base; for (let i = 2; names.has(name); i++) name = `${base.slice(0, 74)} ${i}`; names.add(name); return { ...field, page, name }; });
}
/** The builder measures in percent of the displayed page. */
export function asNewField(field: DetectedField, layout: Pick<PageLayout, 'width' | 'height'>): NewFormField {
  const percent = (value: number, whole: number): number => Math.round(value / whole * 1000) / 10, left = Math.max(0, percent(field.x, layout.width)), top = Math.max(0, percent(field.y, layout.height));
  return { type: field.type, name: field.name, page: field.page, left, top, width: Math.min(100 - left, percent(field.width, layout.width)), height: Math.min(100 - top, percent(field.height, layout.height)), required: false, ...(field.multiline ? { multiline: true } : {}) };
}
