/** Works out lines, paragraphs, columns and tables from positioned text. It uses no browser features, so it can be tested alone. */
export interface Piece { text: string; /** Source object, kept through the analysis for editing. */ id?: string; rtl?: boolean; x: number; y: number; width: number; height: number; /** Baseline, when it is known exactly. */ base?: number; size: number; font: string; bold: boolean; italic: boolean; color: string; link?: string; space?: boolean; underline?: boolean; /** Colour behind light text, which would be invisible on white paper. */ back?: string }
export interface Box { x: number; y: number; width: number; height: number }
export interface Segment extends Box { pieces: Piece[]; size: number; baseline: number }
export interface Row extends Box { segments: Segment[]; baseline: number }
export type Align = 'left' | 'center' | 'right' | 'justify';
export interface Zone { x: number; width: number; top: number; set: number; column: number }
export interface Paragraph extends Box { zone?: number; kind: 'paragraph'; lines: Segment[]; align: Align; indent: number; first: number; list?: 'bullet' | 'number'; heading?: 1 | 2 | 3; size: number; /** Drawn lines directly above or below. */ edges?: { side: 'top' | 'bottom'; color: string; width: number; space: number }[] }
export interface Cell { lines: Segment[]; align: Align; /** Number of columns that the cell covers. */ span?: number; /** Number of rows that the cell covers. */ down?: number; /** Another cell covers this place. */ covered?: boolean; fill?: string }
export interface Table extends Box { zone?: number; kind: 'table'; columns: { x: number; width: number }[]; rows: Cell[][]; ruled: boolean; heights: number[]; border?: { color: string; width: number } }
export interface Picture extends Box { zone?: number; kind: 'picture'; index: number }
export type Block = Paragraph | Table | Picture;
export interface PageLayout { blocks: Block[]; /** Areas of the page in reading order. Areas of one set stand side by side as columns. */ zones: Zone[]; left: number; right: number; top: number; bottom: number }
export interface Rules { horizontal: Box[]; vertical: Box[] }

const right = (box: Box): number => box.x + box.width;
const bottom = (box: Box): number => box.y + box.height;
export const textOf = (segment: Segment): string => segment.pieces.map(piece => (piece.space ? ' ' : '') + piece.text).join('').replace(/\s+/g, ' ').trim();
const lastIndex = <T>(list: readonly T[], test: (item: T) => boolean): number => { for (let i = list.length - 1; i >= 0; i--) if (test(list[i]!)) return i; return -1; };
const median = (values: number[], fallback = 0): number => values.length ? [...values].sort((a, b) => a - b)[values.length >> 1]! : fallback;
export function union(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map(box => box.x)), y = Math.min(...boxes.map(box => box.y));
  return { x, y, width: Math.max(...boxes.map(right)) - x, height: Math.max(...boxes.map(bottom)) - y };
}
const base = (piece: Piece): number => piece.base ?? piece.y + piece.height * .8;
function segmentOf(pieces: Piece[]): Segment {
  const size = median(pieces.flatMap(piece => Array(Math.max(1, Math.min(200, piece.text.length))).fill(piece.size) as number[]), 10);
  return { ...union(pieces), pieces, size, baseline: Math.max(...pieces.filter(piece => piece.size >= size * .8).map(base), base(pieces[0]!)) };
}
/** Pieces on one baseline become a row; wide gaps in a row separate its cells or columns. */
export function rowsOf(pieces: readonly Piece[]): Row[] {
  const lines: Piece[][] = [];
  for (const piece of [...pieces].sort((a, b) => base(a) - base(b) || a.x - b.x)) {
    let line: Piece[] | undefined;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 6) && !line; i--) {
      const last = lines[i]!, reference = last.reduce((a, b) => (a.size >= b.size ? a : b));
      // Raised and lowered figures belong to the line that they sit in.
      const level = Math.abs(piece.size - reference.size) < Math.max(piece.size, reference.size) * .25, reach = level || !last.some(other => piece.x - right(other) < reference.size && other.x - right(piece) < reference.size) ? .35 : .55;
      // Small lines above each other beside a large line are not part of it.
      if (!level && last.some(other => Math.abs(base(other) - base(piece)) > piece.size * .6 && other.x < right(piece) && right(other) > piece.x)) continue;
      if (Math.abs(base(piece) - base(reference)) < Math.max(piece.size, reference.size) * reach) line = last;
    }
    if (line) line.push(piece); else lines.push([piece]);
  }
  return lines.map(line => {
    line.sort((a, b) => a.x - b.x);
    const segments: Segment[] = [];
    let current: Piece[] = [];
    const flush = (): void => {
      if (!current.length) return;
      // Right-to-left lines are read from the right, so gaps belong to the other neighbour.
      if (current.filter(piece => piece.rtl).length > current.length / 2) { const spaces = current.map(piece => piece.space === true); current = current.map((piece, i) => ({ ...piece, space: spaces[i + 1] ?? false })).reverse(); }
      segments.push(segmentOf(current));
      current = [];
    };
    for (const piece of line) {
      const last = current[current.length - 1];
      if (last) {
        const gap = piece.x - right(last), size = Math.max(piece.size, last.size);
        // Letters printed twice for a bold effect are kept once.
        if (gap < -size * .3 && piece.text === last.text && Math.abs(piece.x - last.x) < size * .15) continue;
        if (gap > size * 1.15) flush();
        else if (gap > size * .13 && !/\s$/.test(last.text) && !/^\s/.test(piece.text)) { current.push({ ...piece, space: true }); continue; }
      }
      current.push(piece);
    }
    flush();
    const box = union(segments);
    return { ...box, segments, baseline: Math.max(...segments.map(segment => segment.baseline)) };
  }).sort((a, b) => a.baseline - b.baseline);
}
/** Justified lines can have very wide spaces. Such a gap is no column edge when the line above or below runs across it. */
function mendRows(rows: Row[]): Row[] {
  return rows.map((row, r) => {
    const segments: Segment[] = [];
    for (const segment of row.segments) {
      const last = segments[segments.length - 1], gap = last ? segment.x - right(last) : 0;
      const crossed = !!last && Math.abs(last.size - segment.size) < .6 && gap < segment.size * 3.6 && [-1, 1].some(step => {
        for (let i = r + step, seen = 0; i >= 0 && i < rows.length && seen < 4; i += step, seen++) {
          if (Math.abs(rows[i]!.baseline - row.baseline) > segment.size * 1.9) return false;
          const other = rows[i]!.segments.find(item => item.x < right(last) - segment.size && right(item) > segment.x + segment.size);
          if (other) return Math.abs(other.size - segment.size) < .6 && other.pieces.length + textOf(other).length > 12 && other.x > last.x - segment.size * 2.5 && Math.abs(right(other) - Math.max(...row.segments.filter(item => item.x < right(other)).map(right))) < segment.size * 1.2;
        }
        return false;
      });
      if (crossed) segments[segments.length - 1] = segmentOf([...last.pieces, { ...segment.pieces[0]!, space: true }, ...segment.pieces.slice(1)]); else segments.push(segment);
    }
    return segments.length === row.segments.length ? row : { ...row, segments };
  });
}
/** Text that crosses a possible column gap, such as a headline or footer, divides the page into bands. */
function bandsOf(segments: readonly Segment[], crossing: readonly Segment[]): Segment[][] {
  const bands: Segment[][] = [], sorted = [...crossing].sort((a, b) => a.y - b.y); let rest = segments.filter(segment => !crossing.includes(segment));
  for (const line of sorted) { const middle = line.y + line.height / 2; bands.push(rest.filter(segment => segment.y + segment.height / 2 < middle), [line]); rest = rest.filter(segment => segment.y + segment.height / 2 >= middle); }
  bands.push(rest);
  return bands.filter(band => band.length);
}
/** Tables have short cells. Columns of running text have long lines that mostly fill their width. */
function wordy(list: readonly Segment[]): boolean {
  const long = list.filter(segment => textOf(segment).length >= 22);
  return long.length >= 4 && long.length >= list.length * .4 && median(long.map(segment => segment.width)) > union(long).width * .7;
}
/** A blank vertical strip that runs beside text for several lines separates columns of running text. */
function gutter(segments: readonly Segment[]): { middle: number; crossing: Segment[] } | undefined {
  if (segments.length < 8) return;
  const area = union(segments), size = median(segments.map(segment => segment.size), 10);
  let best: { middle: number; crossing: Segment[] } | undefined, most = 0;
  const edges = new Set(segments.map(segment => Math.ceil(right(segment))).filter(x => x > area.x + area.width * .2 && x < area.x + area.width * .8));
  for (const edge of edges) {
    const next = Math.min(...segments.filter(segment => segment.x >= edge).map(segment => segment.x), Infinity); if (next - edge < size * .7 || next === Infinity) continue;
    const middle = (edge + next) / 2, crossing = segments.filter(segment => segment.x < middle && right(segment) > middle); if (crossing.length > Math.max(4, segments.length * .12)) continue;
    let score = 0;
    for (const band of bandsOf(segments, crossing)) {
      const before = band.filter(segment => right(segment) <= middle), later = band.filter(segment => segment.x >= middle); if (before.length < 4 || later.length < 4 || !wordy(before) || !wordy(later)) continue;
      const overlap = Math.min(bottom(union(before)), bottom(union(later))) - Math.max(union(before).y, union(later).y); if (overlap >= size * 4) score += Math.min(before.length, later.length) * Math.min(next - edge, size * 3);
    }
    if (score > most) { most = score; best = { middle, crossing }; }
  }
  return best;
}
/** Splits a page into areas that are read one after another. */
export interface Area { segments: Segment[]; set: number; column: number }
export function areasOf(segments: readonly Segment[], depth = 0, sets = { next: 1 }): Area[] {
  if (!segments.length) return [];
  const found = depth < 12 ? gutter(segments) : undefined;
  if (!found) return [{ segments: [...segments], set: 0, column: 0 }];
  if (found.crossing.length) return bandsOf(segments, found.crossing).flatMap(band => areasOf(band, depth + 1, sets));
  const set = sets.next++, left = areasOf(segments.filter(segment => right(segment) <= found.middle), depth + 1, sets), later = areasOf(segments.filter(segment => right(segment) > found.middle), depth + 1, sets);
  // Columns inside a column count as further columns of the same set.
  const columns = (list: Area[], from: number): Area[] => { const inner = new Set(list.map(area => area.set)); return list.map(area => ({ ...area, set, column: inner.size === 1 && !inner.has(0) ? from + area.column : from })); };
  const before = columns(left, 0); return [...before, ...columns(later, Math.max(...before.map(area => area.column)) + 1)];
}
export function alignOf(lines: readonly Box[], area: Box, size: number): Align {
  const tolerance = Math.max(2, size * .35), spread = (values: number[]): number => Math.max(...values) - Math.min(...values);
  const lefts = lines.map(line => line.x), rights = lines.map(right), centers = lines.map(line => line.x + line.width / 2);
  if (lines.length > 1) {
    if (spread(lefts.slice(1)) < tolerance && spread(rights.slice(0, -1)) < tolerance * .6 && lines.length > 2 && right(lines[0]!) > right(area) - size * 2) return 'justify';
    if (spread(lefts) < tolerance || spread(lefts.slice(1)) < tolerance && lines.length > 2) return 'left';
    if (spread(centers) < tolerance) return 'center';
    if (spread(rights) < tolerance) return 'right';
    return 'left';
  }
  const line = lines[0]!, before = line.x - area.x, after = right(area) - right(line);
  if (before > area.width * .08 && Math.abs(before - after) < Math.max(4, area.width * .02)) return 'center';
  if (before > area.width * .45 && after < tolerance * 1.5) return 'right';
  return 'left';
}
const bullet = /^[•◦▪‣·●○■□–—*➢➤✓✔-]\s+\S|^[•◦▪‣●○■□➢➤]$/u, numbered = /^(\(?\d{1,3}[.)]|\(?[a-zA-Z][.)]|[ivxIVX]{1,5}[.)])\s+\S|^(\(?\d{1,3}[.)]|\(?[a-zA-Z][.)])$/u;

/** Joins lines into paragraphs by spacing, indent, size and list marks. */
export function paragraphsOf(lines: readonly Segment[], area: Box, body: number): Paragraph[] {
  const result: Segment[][] = [], gaps: number[] = [];
  lines.forEach((line, i) => { const next = lines[i + 1]; if (next && Math.abs(next.size - line.size) < .6) { const gap = next.baseline - line.baseline; if (gap > 0 && gap < line.size * 2.2) gaps.push(gap / line.size); } });
  const usual = median(gaps, 1.2);
  let current: Segment[] = [];
  // The right edge is taken from the neighbouring lines, because text can be narrower than its area.
  const edge = (index: number): number => { const own = lines[index]!; let most = right(own); for (const step of [-1, 1]) for (let i = index + step, seen = 0; i >= 0 && i < lines.length && seen < 6; i += step, seen++) { const other = lines[i]!; if (Math.abs(other.x - own.x) > own.size * 3 || Math.abs(other.size - own.size) > 1 || Math.abs(other.baseline - lines[i - step]!.baseline) > own.size * 2.2) break; most = Math.max(most, right(other)); } return Math.min(most, right(area)); };
  for (const [index, line] of lines.entries()) {
    const last = current[current.length - 1], first = current[0];
    if (last && first) {
      const gap = (line.baseline - last.baseline) / Math.max(line.size, last.size), text = textOf(line), mark = bullet.test(textOf(first)) || numbered.test(textOf(first));
      const bold = (segment: Segment): boolean => segment.pieces.every(piece => piece.bold);
      // Lines of an address or a short list end where their author ended them.
      const limit = edge(index - 1), address = limit - last.x < area.width * .45 && textOf(last).length < 34 && textOf(line).length < 34 && !/[-,]$/.test(textOf(last)), short = address || right(last) < limit - Math.max((limit - last.x) * .16, line.size * 3) && right(last) + (textOf(line).split(' ')[0]?.length ?? 0) * line.size * .55 < limit - line.size * .5;
      const centered = Math.abs(last.x + last.width / 2 - line.x - line.width / 2) < line.size * .4 && last.x > area.x + line.size * 2;
      const indented = !mark && line.x > last.x + line.size * .8 && current.length > 1 && !centered;
      if (gap > Math.max(usual * 1.22, 1.15) || gap < .4 || Math.abs(line.size - last.size) > Math.max(.8, last.size * .08) || bullet.test(text) || numbered.test(text) || bold(line) !== bold(last) && (short || bold(last) && current.length < 3 && last.size >= body) || short && !centered || indented) { result.push(current); current = []; }
    }
    current.push(line);
  }
  if (current.length) result.push(current);
  return result.map(group => {
    const box = union(group), text = textOf(group[0]!), size = median(group.map(line => line.size), body), align = alignOf(group, area, size), list = bullet.test(text) ? 'bullet' as const : numbered.test(text) ? 'number' as const : undefined;
    const rest = group.slice(1).map(line => line.x), hanging = rest.length ? Math.min(...rest) : group[0]!.x, words = group.reduce((sum, line) => sum + textOf(line).length, 0), bold = group.every(line => line.pieces.every(piece => piece.bold || !piece.text.trim()));
    const heading = !list && group.length < 4 && words < 160 && /\p{L}/u.test(text) ? size > body * 1.55 ? 1 : size > body * 1.17 ? 2 : bold && size >= body * .98 && words < 90 && group.length < 3 && !/[.,;:]$/.test(textOf(group[group.length - 1]!)) ? 3 : undefined : undefined;
    return { kind: 'paragraph', ...box, lines: group, align, indent: align === 'left' || align === 'justify' ? Math.max(0, hanging - area.x) : 0, first: align === 'left' || align === 'justify' ? group[0]!.x - hanging : 0, size, ...(list ? { list } : {}), ...(heading ? { heading } : {}) } as Paragraph;
  });
}
/** Joins drawn line pieces and returns the positions of a ruled grid that contains text. */
function ruledTables(rules: Rules, segments: readonly Segment[], used = new Set<Segment>()): Table[] {
  const tables: Table[] = [], vertical = [...rules.vertical], horizontal = [...rules.horizontal];
  const touches = (a: Box, b: Box): boolean => a.x - 3 <= right(b) && b.x - 3 <= right(a) && a.y - 3 <= bottom(b) && b.y - 3 <= bottom(a);
  const all = [...vertical, ...horizontal], seen = new Set<Box>();
  if (all.length > 6000) return tables;
  for (const start of all) {
    if (seen.has(start)) continue;
    const group: Box[] = [], queue = [start]; seen.add(start);
    while (queue.length) { const rule = queue.pop()!; group.push(rule); for (const other of all) if (!seen.has(other) && touches(rule, other)) { seen.add(other); queue.push(other); } }
    const merge = (values: number[]): number[] => { const sorted = values.sort((a, b) => a - b), kept: number[] = []; for (const value of sorted) if (!kept.length || value - kept[kept.length - 1]! > 3.5) kept.push(value); return kept; };
    const xs = merge(group.filter(rule => vertical.includes(rule)).map(rule => rule.x + rule.width / 2)), ys = merge(group.filter(rule => horizontal.includes(rule)).map(rule => rule.y + rule.height / 2));
    if (xs.length < 2 || ys.length < 2 || xs.length * ys.length < 6 || xs.length > 60 || ys.length > 400) continue;
    const area = { x: xs[0]!, y: ys[0]!, width: xs[xs.length - 1]! - xs[0]!, height: ys[ys.length - 1]! - ys[0]! };
    const rows: Cell[][] = ys.slice(1).map(() => xs.slice(1).map((): Cell => ({ lines: [], align: 'left' }))), lines = { vertical: group.filter(rule => vertical.includes(rule)), horizontal: group.filter(rule => horizontal.includes(rule)) };
    // Where no line is drawn between two places of the grid, they are one cell.
    const drawn = (list: readonly Box[], at: number, from: number, to: number, upright: boolean): boolean => list.reduce((sum, rule) => { const place = upright ? rule.x + rule.width / 2 : rule.y + rule.height / 2; return Math.abs(place - at) > 3.5 ? sum : sum + Math.max(0, Math.min(to, upright ? bottom(rule) : right(rule)) - Math.max(from, upright ? rule.y : rule.x)); }, 0) > (to - from) * .5;
    const apart = ys.slice(1).map((y, r) => xs.slice(1, -1).map(x => drawn(lines.vertical, x, ys[r]!, y, true)));
    rows.forEach((row, r) => { for (let c = 0; c < row.length;) { let span = 1; while (c + span < row.length && !apart[r]![c + span - 1]) row[c + span++]!.covered = true; if (span > 1) row[c]!.span = span; c += span; } });
    rows.forEach((row, r) => row.forEach((cell, c) => {
      if (cell.covered) return; const span = cell.span ?? 1; let down = 1;
      while (r + down < rows.length) { const below = rows[r + down]![c]!; if (below.covered || (below.span ?? 1) !== span || drawn(lines.horizontal, ys[r + down]!, xs[c]!, xs[c + span]!, false)) break; below.covered = true; down++; }
      if (down > 1) cell.down = down;
    }));
    const owner = (x: number, y: number): Cell | undefined => {
      if (x < area.x - 2 || x > right(area) + 2 || y < area.y - 2 || y > bottom(area) + 2) return;
      let c = Math.min(xs.length - 2, Math.max(0, lastIndex(xs, at => at <= x))), r = Math.min(ys.length - 2, Math.max(0, lastIndex(ys, at => at <= y))), guard = 0;
      while (rows[r]![c]!.covered && guard++ < 500) { const left = lastIndex(rows[r]!.slice(0, c), cell => !!cell.span); if (left >= 0 && left + rows[r]![left]!.span! > c) c = left; else r--; if (r < 0) return; }
      return rows[r]![c];
    };
    const share: [Cell, Segment[]][] = []; const taken: Segment[] = [];
    for (const segment of segments) {
      const parts: { cell: Cell; pieces: Piece[] }[] = []; let outside = false;
      for (const piece of segment.pieces) { const cell = owner(piece.x + Math.min(piece.width / 2, 12), segment.y + segment.height / 2), last = parts[parts.length - 1]; if (!cell) { outside = true; break; } if (last?.cell === cell) last.pieces.push(piece); else parts.push({ cell, pieces: [parts.length ? { ...piece, space: false } : piece] }); }
      if (outside || !parts.length) continue;
      taken.push(segment); for (const part of parts) share.push([part.cell, [parts.length > 1 ? segmentOf(part.pieces) : segment]]);
    }
    if (new Set(share.map(([cell]) => cell)).size < 3) continue;
    for (const [cell, list] of share) cell.lines.push(...list); for (const segment of taken) used.add(segment);
    for (const row of rows) row.forEach((cell, i) => { if (cell.lines.length) { const end = xs[i + (cell.span ?? 1)]!, inner = { x: xs[i]! + 2, y: 0, width: end - xs[i]! - 4, height: 1 }, box = union(cell.lines), before = box.x - inner.x, after = right(inner) - right(box); cell.align = before > after * 2.2 + 3 ? 'right' : before > 6 && Math.abs(before - after) < Math.max(4, inner.width * .08) ? 'center' : 'left'; } });
    // Numbers in a narrow column stand at its right edge, although little space is left before them.
    xs.slice(1).forEach((_, c) => {
      const list = rows.map(row => row[c]!).filter(cell => !cell.span && cell.lines.length), boxes = list.map(cell => union(cell.lines)), spread = (values: number[]): number => Math.max(...values) - Math.min(...values);
      if (list.length > 2 && spread(boxes.map(right)) < 2 && spread(boxes.map(box => box.x)) > 3) for (const cell of list) cell.align = 'right';
    });
    tables.push({ kind: 'table', ...area, columns: xs.slice(1).map((x, i) => ({ x: xs[i]!, width: x - xs[i]! })), rows, ruled: true, heights: ys.slice(1).map((y, i) => y - ys[i]!) });
  }
  return tables;
}
/** A row that starts with a list mark is part of a list, not of a table. */
const listed = (row: Row): boolean => { const text = textOf(row.segments[0]!); return text.length < 6 && (bullet.test(text) || numbered.test(text)); };
/** Finds tables without lines: neighbouring rows whose cells stand below each other. */
function openTable(rows: readonly Row[], start: number): { table: Table; next: number } | undefined {
  if (rows[start]!.segments.length < 2 || listed(rows[start]!)) return;
  let end = start, misses = 0;
  for (let i = start + 1; i < rows.length; i++) {
    const row = rows[i]!, last = rows[i - 1]!, gap = row.y - bottom(last);
    if (gap > Math.max(row.height, last.height) * 1.9 || listed(row)) break;
    if (row.segments.length > 1) { end = i; misses = 0; } else if (gap > row.height * .6 || ++misses > 1) break;
  }
  if (end - start < 2) return;
  // A large heading with something beside it is not the first row of a table.
  if (rows[start]!.segments[0]!.size > median(rows.slice(start + 1, end + 1).flatMap(row => row.segments.map(segment => segment.size))) * 1.25) return;
  const group = rows.slice(start, end + 1), segments = group.flatMap(row => row.segments), columns: { from: number; to: number; hits: number }[] = [];
  for (const segment of [...segments].sort((a, b) => a.width - b.width)) {
    const meets = columns.filter(column => segment.x < column.to - 1 && right(segment) > column.from + 1);
    if (!meets.length) columns.push({ from: segment.x, to: right(segment), hits: 1 });
    else if (meets.length === 1) { meets[0]!.from = Math.min(meets[0]!.from, segment.x); meets[0]!.to = Math.max(meets[0]!.to, right(segment)); meets[0]!.hits++; }
  }
  columns.sort((a, b) => a.from - b.from);
  for (let i = 1; i < columns.length; i++) if (columns[i]!.from < columns[i - 1]!.to) { columns[i - 1]!.to = Math.max(columns[i - 1]!.to, columns[i]!.to); columns[i - 1]!.hits += columns[i]!.hits; columns.splice(i--, 1); }
  if (columns.length < 2 || columns.length > 40 || columns.filter(column => column.hits >= Math.max(2, group.length * .4)).length < 2) return;
  const area = union(segments), cells = group.map(row => {
    const line: Cell[] = columns.map(() => ({ lines: [], align: 'left' as Align }));
    for (const segment of row.segments) { const middle = Math.min(segment.x + segment.width / 2, segment.x + 14), at = columns.findIndex(column => middle <= column.to + 1); line[at < 0 ? columns.length - 1 : at]!.lines.push(segment); }
    line.forEach((cell, i) => { if (!cell.lines.length) return; const end = Math.max(...cell.lines.map(right)); let span = 1; while (i + span < columns.length && columns[i + span]!.from < end - 1 && !line[i + span]!.lines.length) span++; if (span > 1) cell.span = span; });
    return line;
  });
  columns.forEach((_, c) => {
    const lines = cells.map(row => row[c]!.lines[0]).filter(line => line !== undefined), spread = (values: number[]): number => values.length ? Math.max(...values) - Math.min(...values) : 0;
    const align: Align = lines.length > 1 && spread(lines.map(right)) < 3 && spread(lines.map(line => line.x)) > 4 ? 'right' : lines.length > 1 && spread(lines.map(line => line.x + line.width / 2)) < 3 && spread(lines.map(line => line.x)) > 4 ? 'center' : 'left';
    cells.forEach(row => { row[c]!.align = align; });
  });
  const bounds = columns.map((column, i) => ({ x: i ? (columns[i - 1]!.to + column.from) / 2 : area.x, width: 0 }));
  bounds.forEach((bound, i) => { bound.width = (bounds[i + 1]?.x ?? right(area)) - bound.x; });
  return { table: { kind: 'table', ...area, columns: bounds, rows: cells, ruled: false, heights: group.map((row, i) => (group[i + 1]?.y ?? bottom(row)) - row.y) }, next: end + 1 };
}
export function layoutPage(pieces: readonly Piece[], pictures: readonly Box[], rules: Rules, page: { width: number; height: number }, body: number): PageLayout {
  const zones: Zone[] = [], segments = mendRows(rowsOf(pieces)).flatMap(row => row.segments), used = new Set<Segment>(), tables = ruledTables(rules, segments, used), blocks: Block[] = [];
  const loose = segments.filter(segment => !used.has(segment));
  const content = [...segments, ...tables, ...pictures], whole = content.length ? union(content) : { x: 56, y: 56, width: page.width - 112, height: page.height - 112 };
  const order: { block: Block; area: number }[] = [], areas = areasOf(loose);
  areas.forEach(({ segments: part, set, column: position }, index) => {
    const area = union(part), rows = mendRows(rowsOf(part.flatMap(segment => segment.pieces))), column = set ? area : { ...area, x: whole.x, width: whole.width };
    zones.push({ x: column.x, width: column.width, top: area.y, set, column: position });
    let run: Segment[] = [];
    const flush = (): void => { if (run.length) for (const block of paragraphsOf(run, column, body)) order.push({ block, area: index }); run = []; };
    for (let i = 0; i < rows.length;) {
      const found = openTable(rows, i);
      if (found) { flush(); order.push({ block: found.table, area: index }); i = found.next; continue; }
      const row = rows[i]!;
      // List marks and other text with gaps stay one line, with a tab at each gap.
      const first = row.segments[0]!;
      if (row.segments.length > 1) run.push({ ...union(row.segments), size: median(row.segments.map(segment => segment.size)), baseline: row.baseline, pieces: row.segments.flatMap((segment, s) => segment.pieces.map((piece, p) => (s && !p ? { ...piece, text: '\t' + piece.text } : piece))) });
      else run.push(first);
      i++;
    }
    flush();
  });
  for (const zone of zones) if (zone.set) zone.top = Math.min(...zones.filter(other => other.set === zone.set).map(other => other.top));
  if (!zones.length) zones.push({ x: whole.x, width: whole.width, top: whole.y, set: 0, column: 0 });
  // Tables and pictures go before the first text of their area that stands below them.
  for (const extra of [...tables, ...pictures.map((picture, index): Picture => ({ kind: 'picture', ...picture, index }))]) {
    const middle = extra.y + extra.height / 2;
    let at = order.findIndex(item => item.block.y + item.block.height / 2 > middle && item.block.x < right(extra) && right(item.block) > extra.x);
    if (at < 0) { const above = lastIndex(order, item => item.block.y < middle && item.block.x < right(extra) && right(item.block) > extra.x); at = above >= 0 ? above + 1 : order.findIndex(item => item.block.y > middle); if (at < 0) at = order.length; }
    const fits = (item?: { area: number }): boolean => { const zone = item && zones[item.area]; return !!zone && extra.x > zone.x - 12 && right(extra) < zone.x + zone.width + 12; }, before = order[at - 1], after = order[at];
    order.splice(at, 0, { block: extra, area: (fits(before) ? before : fits(after) ? after : before ?? after)?.area ?? 0 });
  }
  blocks.push(...order.map(item => Object.assign(item.block, { zone: item.area })));
  return { blocks, zones, left: whole.x, right: right(whole), top: whole.y, bottom: bottom(whole) };
}
/** A block of text that stands on its own, with its paragraphs. */
export interface Frame extends Box { paragraphs: Paragraph[]; /** Part of an even column of running text. */ column?: boolean; /** Smallest drawn box around the text. */ box?: Box }
export interface FreeLayout { frames: Frame[]; tables: Table[]; /** Whether text stands side by side outside of tables and even columns. */ scattered: boolean }
/** Groups text by its position only, so every block can keep its exact place on the page. */
export function freeLayout(pieces: readonly Piece[], rules: Rules, fills: readonly Box[], body: number): FreeLayout {
  const used = new Set<Segment>(), rows = mendRows(rowsOf(pieces)), segments = rows.flatMap(row => row.segments), tables = ruledTables(rules, segments, used), lines: Segment[] = [];
  const holds = (box: Box, line: Box): boolean => { const x = line.x + line.width / 2, y = line.y + line.height / 2; return x > box.x && x < right(box) && y > box.y && y < bottom(box); };
  const areaOf = (line: Box): string => fills.map((fill, i) => (fill.height > line.height * 3 && holds(fill, line) ? i : -1)).filter(i => i >= 0).join();
  // Tables without lines are kept as tables when they list amounts, because then their rows surely belong together.
  const groups = new Map<string, Row[]>();
  for (const row of rows) { const parts = new Map<string, Segment[]>(); for (const segment of row.segments) if (!used.has(segment)) { const key = areaOf(segment); parts.set(key, [...parts.get(key) ?? [], segment]); } for (const [key, list] of parts) groups.set(key, [...groups.get(key) ?? [], { ...union(list), segments: list, baseline: row.baseline }]); }
  for (const list of groups.values()) for (let i = 0; i < list.length;) {
    const found = openTable(list, i); if (!found) { i++; continue; }
    const cells = found.table.rows.flatMap(row => row.filter(cell => cell.lines.length)), short = cells.filter(cell => cell.lines.every(line => textOf(line).length < 26)).length;
    const amounts = found.table.columns.some((_, c) => { if (!c) return false; const texts = found.table.rows.flatMap(row => (row[c]!.lines.length ? [row[c]!.lines.map(textOf).join(' ')] : [])), numbers = texts.filter(text => /^[-+−(]?[€$£]?\s?\d[\d\s.,]*[)%]?\s?\S{0,3}$/.test(text)); return numbers.length > 1 && numbers.length >= texts.length / 2; });
    if (!amounts || short < cells.length * .7 || cells.some(cell => cell.lines.length > 1)) { i++; continue; }
    // Its rows begin a little above their letters.
    found.table.y -= 2; found.table.height += 2; found.table.heights[found.table.heights.length - 1]! += 2;
    tables.push(found.table); for (const row of list.slice(i, found.next)) for (const segment of row.segments) used.add(segment); i = found.next;
  }
  for (const row of rows) for (const segment of row.segments) {
    if (used.has(segment)) continue;
    // A list mark belongs to the text behind it.
    const last = lines[lines.length - 1];
    if (last && row.segments.includes(last) && /^([•◦▪‣·●○■□–—*➢➤✓✔-]|\(?(\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)])$/u.test(textOf(last)) && segment.x - right(last) < 40) lines[lines.length - 1] = segmentOf([...last.pieces, { ...segment.pieces[0]!, text: '\t' + segment.pieces[0]!.text }, ...segment.pieces.slice(1)]);
    else lines.push(segment);
  }
  const inside = lines.map(line => fills.map((fill, i) => (holds(fill, line) && fill.x < line.x + 1 && right(fill) > right(line) - 1 && (fill.x < line.x - 2 || right(fill) > right(line) + 2) ? i : -1)).filter(i => i >= 0).join());
  const over = (a: Box, b: Box): number => Math.min(right(a), right(b)) - Math.max(a.x, b.x);
  const next = lines.map((line, i) => { let best = -1, others = 0; lines.forEach((other, k) => { if (k === i || other.baseline < line.baseline + Math.min(line.size, other.size) * .4 || over(line, other) < Math.min(line.width, other.width, 24) * .3) return; if (best < 0 || other.baseline < lines[best]!.baseline - other.size * .4) { best = k; others = 0; } else if (Math.abs(other.baseline - lines[best]!.baseline) <= other.size * .4) others++; }); return others ? -1 : best; });
  const before = lines.map((line, i) => { let best = -1, others = 0; lines.forEach((other, k) => { if (k === i || other.baseline > line.baseline - Math.min(line.size, other.size) * .4 || over(line, other) < Math.min(line.width, other.width, 24) * .3) return; if (best < 0 || other.baseline > lines[best]!.baseline + other.size * .4) { best = k; others = 0; } else if (Math.abs(other.baseline - lines[best]!.baseline) <= other.size * .4) others++; }); return others ? -1 : best; });
  const joined = (i: number): number => {
    const k = next[i]!; if (k < 0 || before[k] !== i || inside[i] !== inside[k]) return -1;
    const a = lines[i]!, b = lines[k]!, size = Math.max(a.size, b.size); if (b.baseline - a.baseline > size * 2.7) return -1;
    if (rules.horizontal.some(rule => { const y = rule.y + rule.height / 2; return y > a.baseline - 1 && y < b.baseline - b.size * .5 && over(rule, a) > 4 && over(rule, b) > 4; })) return -1;
    const even = Math.abs(a.x - b.x) < 3 || Math.abs(right(a) - right(b)) < 3 || Math.abs(a.x + a.width / 2 - b.x - b.width / 2) < 3;
    return even || Math.abs(a.size - b.size) < .6 && Math.abs(a.x - b.x) < size * 4 && b.baseline - a.baseline < size * 1.9 ? k : -1;
  };
  const link = lines.map((_, i) => joined(i)), starts = new Set(lines.keys()); link.forEach(k => { if (k >= 0) starts.delete(k); });
  const frames = [...starts].map((start): Frame => { const list: Segment[] = []; for (let i = start; i >= 0; i = link[i]!) list.push(lines[i]!); const box = union(list); return { ...box, paragraphs: paragraphsOf(list, box, body) }; });
  const count = (frame: Frame): number => frame.paragraphs.reduce((sum, item) => sum + item.lines.length, 0);
  // Even columns of running text, and lines with something at the right edge, also work as flowing text.
  const columns = areasOf(lines).filter(area => area.set), place = (frame: Frame): string | undefined => { const line = frame.paragraphs[0]!.lines[0]!, area = columns.find(item => item.segments.some(segment => segment.baseline === line.baseline && segment.x <= line.x + 1 && right(segment) >= line.x)); return area && area.set + '/' + area.column; };
  for (const frame of frames) { frame.column = place(frame) !== undefined; const around = fills.filter(fill => fill.x < frame.x + 1 && fill.y < frame.y + 2 && right(fill) > right(frame) - 1 && bottom(fill) > bottom(frame) - 2).sort((a, b) => a.width * a.height - b.width * b.height)[0]; if (around) frame.box = around; }
  const scattered = frames.some((a, i) => frames.some((b, k) => k > i && count(a) + count(b) > 3 && Math.min(count(a), count(b)) > 1 && Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y) > 4 && (place(a) === undefined || place(b) === undefined)));
  return { frames, tables, scattered };
}
