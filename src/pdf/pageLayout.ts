/** Works out lines, paragraphs, columns and tables from positioned text. It uses no browser features, so it can be tested alone. */
export interface Piece { text: string; /** Source object, kept through the analysis for editing. */ id?: string; rtl?: boolean; x: number; y: number; width: number; height: number; size: number; font: string; bold: boolean; italic: boolean; color: string; link?: string; space?: boolean; /** Colour behind light text, which would be invisible on white paper. */ back?: string }
export interface Box { x: number; y: number; width: number; height: number }
export interface Segment extends Box { pieces: Piece[]; size: number; baseline: number }
export interface Row extends Box { segments: Segment[]; baseline: number }
export type Align = 'left' | 'center' | 'right' | 'justify';
export interface Zone { x: number; width: number; top: number; set: number; column: number }
export interface Paragraph extends Box { zone?: number; kind: 'paragraph'; lines: Segment[]; align: Align; indent: number; first: number; list?: 'bullet' | 'number'; heading?: 1 | 2 | 3; size: number }
export interface Cell { lines: Segment[]; align: Align; /** Number of columns that the cell covers. */ span?: number }
export interface Table extends Box { zone?: number; kind: 'table'; columns: { x: number; width: number }[]; rows: Cell[][]; ruled: boolean; heights: number[] }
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
const base = (piece: Piece): number => piece.y + piece.height * .8;
/** Pieces on one baseline become a row; wide gaps in a row separate its cells or columns. */
export function rowsOf(pieces: readonly Piece[]): Row[] {
  const lines: Piece[][] = [];
  for (const piece of [...pieces].sort((a, b) => base(a) - base(b) || a.x - b.x)) {
    let line: Piece[] | undefined;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 6) && !line; i--) {
      const last = lines[i]!, reference = last.reduce((a, b) => (a.size >= b.size ? a : b));
      // Raised and lowered figures belong to the line that they sit in.
      const reach = Math.abs(piece.size - reference.size) < Math.max(piece.size, reference.size) * .25 ? .35 : .55;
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
      const box = union(current), size = median(current.flatMap(piece => Array(Math.max(1, Math.min(200, piece.text.length))).fill(piece.size) as number[]), 10);
      segments.push({ ...box, pieces: current, size, baseline: Math.max(...current.filter(piece => piece.size >= size * .8).map(base), base(current[0]!)) });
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
function alignOf(lines: readonly Box[], area: Box, size: number): Align {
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
function ruledTables(rules: Rules, segments: readonly Segment[]): Table[] {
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
    const rows: Cell[][] = ys.slice(1).map(() => xs.slice(1).map(() => ({ lines: [], align: 'left' as Align })));
    let filled = 0;
    for (const segment of segments) {
      const cx = segment.x + Math.min(segment.width / 2, 12), cy = segment.y + segment.height / 2;
      if (cx < area.x - 2 || cx > right(area) + 2 || cy < area.y - 2 || cy > bottom(area) + 2) continue;
      const column = Math.max(0, lastIndex(xs, x => x <= cx + 1)), row = Math.max(0, lastIndex(ys, y => y <= cy));
      const cell = rows[Math.min(row, rows.length - 1)]![Math.min(column, xs.length - 2)]!;
      if (!cell.lines.length) filled++;
      cell.lines.push(segment);
    }
    if (filled < 3) continue;
    for (const row of rows) row.forEach((cell, i) => { if (cell.lines.length) { const inner = { x: xs[i]! + 2, y: 0, width: xs[i + 1]! - xs[i]! - 4, height: 1 }, box = union(cell.lines), before = box.x - inner.x, after = right(inner) - right(box); cell.align = before > after * 2.2 + 3 ? 'right' : before > 6 && Math.abs(before - after) < Math.max(4, inner.width * .08) ? 'center' : 'left'; } });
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
  const zones: Zone[] = [], segments = rowsOf(pieces).flatMap(row => row.segments), tables = ruledTables(rules, segments), blocks: Block[] = [];
  const inTable = (segment: Segment): boolean => tables.some(table => table.rows.some(row => row.some(cell => cell.lines.includes(segment))));
  const loose = segments.filter(segment => !inTable(segment));
  const content = [...segments, ...tables, ...pictures], whole = content.length ? union(content) : { x: 56, y: 56, width: page.width - 112, height: page.height - 112 };
  const order: { block: Block; area: number }[] = [], areas = areasOf(loose);
  areas.forEach(({ segments: part, set, column: position }, index) => {
    const area = union(part), rows = rowsOf(part.flatMap(segment => segment.pieces)), column = set ? area : { ...area, x: whole.x, width: whole.width };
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
