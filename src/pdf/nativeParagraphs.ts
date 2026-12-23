import { layoutPage, paragraphsOf, union, type Block, type Paragraph, type Piece, type Segment } from './pageLayout';
import { toDisplay, toPdf, type PageFrame, type Rect } from './editModel';
import type { NativeObject, NativeParagraph } from './nativeModel';

type Styled = NativeObject & { style: NonNullable<NativeObject['style']>; text: string };
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
/** Display rectangle around text that spans the given PDF edges and baselines. */
export function textRect(frame: PageFrame, left: number, right: number, top: number, bottom: number): Rect {
  const a = toDisplay(frame, left, bottom), b = toDisplay(frame, right, top);
  return { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(a[0] - b[0]), height: Math.abs(a[1] - b[1]) };
}
/** Joins the text objects of a page into paragraphs. The same input always gives the same paragraphs, so an ID stays valid. */
export function buildParagraphs(objects: readonly NativeObject[], frame: PageFrame): NativeParagraph[] {
  const texts = objects.filter((object): object is Styled => object.kind === 'text' && !!object.style && !!object.text?.trim()), byId = new Map(texts.map(object => [object.id, object]));
  if (!texts.length || texts.length > 6000) return [];
  // The analysis works downwards, while PDF coordinates point up.
  const pieces: Piece[] = texts.map(({ id, text, style, font }) => ({ id, text: text.replace(/[\r\n\t]+$/, ''), x: style.x, y: -style.y - style.size * .88, width: style.width, height: style.size * 1.1, size: style.size, font: font ?? '', bold: style.bold, italic: style.italic, color: style.color }));
  const sizes = new Map<number, number>(); for (const piece of pieces) { const size = Math.round(piece.size * 2) / 2; sizes.set(size, (sizes.get(size) ?? 0) + piece.text.length); }
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]![0], layout = layoutPage(pieces, [], { horizontal: [], vertical: [] }, { width: frame.width, height: frame.height }, body), result: NativeParagraph[] = [];
  const add = (lines: Segment[], align: NativeParagraph['align'], zone: NativeParagraph['zone']): void => {
    const pieces = lines.flatMap(line => line.pieces), ids = [...new Set(pieces.map(piece => piece.id!))], sources = ids.map(id => byId.get(id)!); if (!ids.length) return;
    let text = ''; const runs: NativeParagraph['runs'] = [];
    lines.forEach((line, index) => {
      if (index && text) { if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(line.pieces[0]?.text ?? '')) { text = text.slice(0, -1); const last = runs[runs.length - 1]; if (last) last.end--; } else if (!/\s$/.test(text)) text += ' '; }
      for (const piece of line.pieces) {
        let part = piece.text.replace(/^\t/, ''); if (piece.space) text += ' '; if (/\s$/.test(text) || !text) part = part.replace(/^\s+/, '');
        const start = text.length; text += part; if (text.length > start) runs.push({ id: piece.id!, start, end: text.length });
      }
    });
    text = text.replace(/\s+$/, ''); if (!text) return;
    for (const run of runs) run.end = Math.min(run.end, text.length);
    const box = union(lines), baselines = lines.map(line => { const main = line.pieces.reduce((a, b) => (a.size >= b.size ? a : b)); return byId.get(main.id!)!.style.y; }), gaps = baselines.slice(1).map((y, i) => baselines[i]! - y).filter(gap => gap > 0);
    const size = median(pieces.flatMap(piece => Array<number>(Math.max(1, Math.min(60, piece.text.length))).fill(piece.size))), right = box.x + box.width, rest = lines.slice(1).map(line => line.x), left = rest.length ? Math.min(...rest) : lines[0]!.x;
    const weights = new Map<string, number>(); for (const piece of pieces) weights.set(piece.color, (weights.get(piece.color) ?? 0) + piece.text.length);
    const blocked = sources.find(source => !source.editable);
    result.push({
      id: ids[0]!, ids, text, runs, rect: textRect(frame, Math.min(left, lines[0]!.x), right, baselines[0]! + size * .92, baselines[baselines.length - 1]! - size * .24), editable: !blocked, ...(blocked?.reason ? { reason: blocked.reason } : {}),
      first: lines[0]!.x, left, right, limit: right, baseline: baselines[0]!, leading: gaps.length ? median(gaps) : size * 1.2, lines: lines.length, size, color: [...weights].sort((a, b) => b[1] - a[1])[0]![0], align, zone
    });
  };
  /** Parts of a line with wide gaps between them are separate texts; a list mark stands apart from its text. */
  const addBlock = (item: Paragraph, zone: NativeParagraph['zone']): void => {
    const [first, ...others] = item.lines; if (!first) return;
    const groups: Piece[][] = [[]]; for (const piece of first.pieces) { if (piece.text.startsWith('\t') && groups[groups.length - 1]!.length) groups.push([]); groups[groups.length - 1]!.push(piece); }
    const segment = (part: Piece[]): Segment => ({ ...first, ...union(part), pieces: part });
    groups.slice(0, -1).forEach(part => add([segment(part)], 'left', zone));
    add([groups.length > 1 ? segment(groups[groups.length - 1]!) : first, ...others], groups.length > 1 && !others.length ? 'left' : item.align, zone);
  };
  layout.blocks.forEach((block: Block) => {
    const area = layout.zones[block.zone ?? 0]!, zone: NativeParagraph['zone'] = area.set ? { left: area.x, right: area.x + area.width, column: true } : { left: layout.left, right: layout.right };
    if (block.kind === 'paragraph') addBlock(block, zone);
    else if (block.kind === 'table') for (const row of block.rows) row.forEach((cell, c) => {
      if (!cell.lines.length) return; const column = block.columns[c]!;
      for (const part of paragraphsOf([...cell.lines].sort((a, b) => a.baseline - b.baseline), { ...union(cell.lines), x: column.x, width: column.width }, body)) add(part.lines, cell.align, { left: column.x, right: column.x + column.width });
    });
  });
  // New text may use the free space up to the edge of its column or the next text beside it.
  const pictures = objects.filter(object => object.kind === 'image').map(({ rect }) => { const a = toPdf(frame, rect.x, rect.y), b = toPdf(frame, rect.x + rect.width, rect.y + rect.height); return { x1: Math.min(a[0], b[0]), y1: Math.min(a[1], b[1]), y2: Math.max(a[1], b[1]) }; });
  for (const item of result) {
    const low = item.baseline - (item.lines - 1) * item.leading - item.size * .2, high = item.baseline + item.size * .8;
    let limit = Math.max(item.right, item.zone.right);
    // A single line, such as a heading, may reach as far as the page margin, which is taken to be the same on both sides.
    if (item.lines === 1 && item.zone.left === layout.left && item.zone.right === layout.right) limit = Math.max(limit, frame.x + frame.width - Math.max(18, layout.left - frame.x));
    for (const { x1, y1, y2 } of pictures) if (x1 >= item.right - 1 && y2 > low && y1 < high) limit = Math.min(limit, Math.max(item.right, x1 - item.size * .6));
    for (const other of texts) if (!item.ids.includes(other.id) && other.style.x > item.left + 1 && other.style.y < high && other.style.y + other.style.size * .7 > low && other.style.x >= item.right - 1) limit = Math.min(limit, Math.max(item.right, other.style.x - item.size * .6));
    item.limit = item.lines === 1 || item.align === 'left' && limit - item.right < (item.right - item.left) * .18 ? limit : item.right;
  }
  return result;
}
export interface StyledChar { char: string; id: string }
/** Unchanged letters keep their own look; new letters take the look of the text they replace or follow. */
export function styleText(paragraph: Pick<NativeParagraph, 'text' | 'runs' | 'id'>, text: string): StyledChar[] {
  const old = paragraph.text, owner = (at: number): string => { let id = paragraph.runs[0]?.id ?? paragraph.id; for (const run of paragraph.runs) if (run.start <= at) id = run.id; else break; return id; };
  let start = 0, end = 0; const most = Math.min(old.length, text.length);
  while (start < most && old[start] === text[start]) start++;
  while (end < most - start && old[old.length - 1 - end] === text[text.length - 1 - end]) end++;
  const replaced = old.length - end > start, chars: StyledChar[] = [];
  for (let at = 0; at < text.length;) {
    const char = String.fromCodePoint(text.codePointAt(at)!), source = at < start ? at : at >= text.length - end ? at - text.length + old.length : replaced ? start : Math.max(0, start - 1);
    chars.push({ char, id: owner(source) }); at += char.length;
  }
  return chars;
}
export interface PlacedText { text: string; id: string; x: number; line: number }
/** Breaks styled text into lines and gives each part its place. */
export function flowText(chars: readonly StyledChar[], box: { first: number; left: number; right: number; align: NativeParagraph['align'] }, measure: (id: string, text: string) => number, joinSpaces: (id: string) => boolean): { parts: PlacedText[]; lines: number; width: number } {
  type Part = { text: string; id: string; width: number }; type Word = { parts: Part[]; width: number; space: Part | null; end: boolean };
  const words: Word[] = []; let word: Word = { parts: [], width: 0, space: null, end: false };
  const push = (): void => { words.push(word); word = { parts: [], width: 0, space: null, end: false }; };
  for (const { char, id } of chars) {
    if (char === '\n') { word.end = true; push(); continue; }
    if (char === ' ') { if (word.space) { word.space.text += ' '; word.space.width += measure(id, ' '); } else word.space = { text: ' ', id, width: measure(id, ' ') }; continue; }
    if (word.space) push();
    const last = word.parts[word.parts.length - 1], width = measure(id, char);
    if (last?.id === id) { last.text += char; last.width += width; } else word.parts.push({ text: char, id, width });
    word.width += width;
  }
  push();
  const lines: { words: Word[]; width: number; end: boolean }[] = [{ words: [], width: 0, end: false }], room = (): number => box.right - (lines.length === 1 ? box.first : box.left) + .5;
  for (const next of words) {
    let line = lines[lines.length - 1]!; const gap = line.words[line.words.length - 1]?.space?.width ?? 0;
    if (line.words.length && line.width + gap + next.width > room()) { line = { words: [], width: 0, end: false }; lines.push(line); }
    // A word longer than the line is divided where the line ends.
    if (!line.words.length && next.width > room()) {
      let rest = [...next.parts.flatMap(part => [...part.text].map(char => ({ char, id: part.id })))];
      while (rest.length) {
        let width = 0, count = 0; while (count < rest.length && (count === 0 || width + measure(rest[count]!.id, rest[count]!.char) <= room())) { width += measure(rest[count]!.id, rest[count]!.char); count++; }
        const parts: Part[] = []; for (const { char, id } of rest.slice(0, count)) { const last = parts[parts.length - 1]; if (last?.id === id) { last.text += char; last.width += measure(id, char); } else parts.push({ text: char, id, width: measure(id, char) }); }
        rest = rest.slice(count); line.words.push({ parts, width, space: rest.length ? null : next.space, end: false }); line.width = width; if (rest.length) { line = { words: [], width: 0, end: false }; lines.push(line); }
      }
    } else { line.width += (line.words.length ? gap : 0) + next.width; line.words.push(next); }
    if (next.end) { line.end = true; lines.push({ words: [], width: 0, end: false }); }
  }
  const parts: PlacedText[] = []; let widest = 0;
  lines.forEach((line, index) => {
    const start = index ? box.left : box.first, free = box.right - start - line.width, gaps = line.words.length - 1, spread = box.align === 'justify' && index < lines.length - 1 && !line.end && gaps > 0 && free > 0 ? free / gaps : 0;
    let x = start + (box.align === 'right' ? free : box.align === 'center' ? free / 2 : 0), open: PlacedText | null = null; widest = Math.max(widest, line.width);
    line.words.forEach((item, w) => {
      for (const part of item.parts) { if (open && open.id === part.id) open.text += part.text; else { open = { text: part.text, id: part.id, x, line: index }; parts.push(open); } x += part.width; }
      if (w === gaps) return;
      const space = item.space; if (!space) return;
      const last = open as PlacedText | null; if (last && last.id === space.id && joinSpaces(space.id)) last.text += space.text; else open = null;
      x += space.width + spread; if (spread || !joinSpaces(space.id)) open = null;
    });
  });
  return { parts, lines: lines.length, width: widest };
}
