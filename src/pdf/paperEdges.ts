import type { Point } from './scanProcessing';

/**
 * Finds a sheet of paper in a photo, so that nobody has to enter its corners by hand.
 * The picture is split into paper and background by brightness, colour strength and distance from the colour at the edge of the photo.
 * The answer with the cleanest four-sided shape wins. Without a clear shape there is no answer: a wrong cut is worse than none.
 */
const area = (points: readonly Point[]): number => Math.abs(points.reduce((sum, a, i) => { const b = points[(i + 1) % points.length]!; return sum + a.x * b.y - b.x * a.y; }, 0)) / 2;
const cross = (o: Point, a: Point, b: Point): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function threshold(values: Uint8Array, use: (value: number) => boolean): number {
  const counts = new Float64Array(256); let total = 0, sum = 0;
  for (const value of values) if (use(value)) { counts[value]!++; total++; sum += value; }
  let below = 0, belowSum = 0, best = -1, at = -1;
  for (let i = 0; i < 255; i++) { below += counts[i]!; belowSum += i * counts[i]!; const above = total - below; if (!below || !above) continue; const gap = belowSum / below - (sum - belowSum) / above, spread = below * above * gap * gap; if (spread > best) { best = spread; at = i; } }
  return at;
}
function blurred(values: Uint8Array, width: number, height: number): Uint8Array {
  const row = new Float32Array(values.length), result = new Uint8Array(values.length), r = 2;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { let sum = 0; for (let d = -r; d <= r; d++) sum += values[y * width + Math.min(width - 1, Math.max(0, x + d))]!; row[y * width + x] = sum / (2 * r + 1); }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { let sum = 0; for (let d = -r; d <= r; d++) sum += row[Math.min(height - 1, Math.max(0, y + d)) * width + x]!; result[y * width + x] = Math.round(sum / (2 * r + 1)); }
  return result;
}
/** The largest connected region, with everything inside it (letters, pictures) filled. */
function region(mask: Uint8Array, width: number, height: number): Uint8Array | null {
  const seen = new Uint8Array(mask.length), stack = new Int32Array(mask.length); let best: number[] = [];
  const fill = (start: number, value: number, visit: (index: number) => void) => { let top = 0; stack[top++] = start; seen[start] = 1; while (top) { const i = stack[--top]!, x = i % width; visit(i); for (const next of [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) if (next >= 0 && next < mask.length && !seen[next] && mask[next] === value) { seen[next] = 1; stack[top++] = next; } } };
  for (let i = 0; i < mask.length; i++) if (mask[i] && !seen[i]) { const list: number[] = []; fill(i, 1, index => list.push(index)); if (list.length > best.length) best = list; }
  if (!best.length) return null;
  mask.fill(0); for (const i of best) mask[i] = 1; seen.fill(0);
  const outside = new Uint8Array(mask.length), edge = (i: number) => { if (!mask[i] && !seen[i]) fill(i, 0, index => { outside[index] = 1; }); };
  for (let x = 0; x < width; x++) { edge(x); edge((height - 1) * width + x); } for (let y = 0; y < height; y++) { edge(y * width); edge(y * width + width - 1); }
  return outside.map(value => value ? 0 : 1);
}
function hull(mask: Uint8Array, width: number, height: number): Point[] {
  const points: Point[] = []; for (let y = 0; y < height; y++) { let left = -1, right = -1; for (let x = 0; x < width; x++) if (mask[y * width + x]) { if (left < 0) left = x; right = x; } if (left >= 0) points.push({ x: left, y }, { x: right + 1, y }, { x: left, y: y + 1 }, { x: right + 1, y: y + 1 }); }
  points.sort((a, b) => a.x - b.x || a.y - b.y); const half = (list: Point[]) => { const line: Point[] = []; for (const p of list) { while (line.length > 1 && cross(line.at(-2)!, line.at(-1)!, p) <= 0) line.pop(); line.push(p); } line.pop(); return line; };
  return [...half(points), ...half(points.slice().reverse())];
}
/** Takes away the side that matters least until four are left. */
function fourSides(outline: Point[]): Point[] | null {
  const shape = outline.slice();
  while (shape.length > 4) {
    let cost = Infinity, at = -1, corner: Point | null = null;
    for (let i = 0; i < shape.length; i++) {
      const a = shape[(i + shape.length - 1) % shape.length]!, b = shape[i]!, c = shape[(i + 1) % shape.length]!, d = shape[(i + 2) % shape.length]!, det = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
      if (Math.abs(det) < 1e-9) continue; const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / det; if (t < 1 - 1e-9) continue;
      const p = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }, added = Math.abs(cross(b, p, c)) / 2; if ((p.x - c.x) * (d.x - c.x) + (p.y - c.y) * (d.y - c.y) > 1e-6) continue; if (added < cost) { cost = added; at = i; corner = p; }
    }
    if (!corner) return null; shape[at] = corner; shape.splice((at + 1) % shape.length, 1);
  }
  return shape.length === 4 ? shape : null;
}

/** Corners in percent, clockwise from the top left, or null when no sheet stands out. */
export function findPaper(data: Uint8ClampedArray, width: number, height: number): Point[] | null {
  const count = width * height, light = new Uint8Array(count), colour = new Uint8Array(count), border: [number[], number[], number[]] = [[], [], []];
  for (let i = 0; i < count; i++) { const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!, x = i % width, y = (i - x) / width; light[i] = Math.round(.299 * r + .587 * g + .114 * b); colour[i] = Math.max(r, g, b) - Math.min(r, g, b); if (x < 3 || y < 3 || x > width - 4 || y > height - 4) { border[0].push(r); border[1].push(g); border[2].push(b); } }
  const middle = border.map(list => list.sort((a, b) => a - b)[list.length >> 1]!), far = new Uint8Array(count); for (let i = 0; i < count; i++) far[i] = Math.min(255, Math.round(Math.hypot(data[i * 4]! - middle[0]!, data[i * 4 + 1]! - middle[1]!, data[i * 4 + 2]! - middle[2]!) / 1.5));
  let best: { score: number; corners: Point[] } | null = null;
  for (const [values, paperIsLow] of [[blurred(light, width, height), false], [blurred(colour, width, height), true], [blurred(far, width, height), false]] as const) {
    const first = threshold(values, () => true); if (first < 0) continue;
    for (const level of [first, threshold(values, value => paperIsLow ? value <= first : value > first)]) {
      if (level < 0) continue; const mask = region(values.map(value => (paperIsLow ? value <= level : value > level) ? 1 : 0), width, height); if (!mask) continue;
      const covered = mask.reduce((sum, value) => sum + value, 0); if (covered < count * .1 || covered > count * .95) continue;
      const shape = fourSides(hull(mask, width, height)); if (!shape || shape.some(p => p.x < -width * .04 || p.y < -height * .04 || p.x > width * 1.04 || p.y > height * 1.04)) continue;
      const score = Math.min(1, covered / area(shape)), sides = shape.map((p, i) => Math.hypot(shape[(i + 1) % 4]!.x - p.x, shape[(i + 1) % 4]!.y - p.y));
      if (score < .9 || Math.min(...sides) < Math.min(width, height) * .15 || shape.some((p, i) => { const a = shape[(i + 3) % 4]!, b = shape[(i + 1) % 4]!, angle = Math.acos(((a.x - p.x) * (b.x - p.x) + (a.y - p.y) * (b.y - p.y)) / (Math.hypot(a.x - p.x, a.y - p.y) * Math.hypot(b.x - p.x, b.y - p.y))) * 180 / Math.PI; return angle < 50 || angle > 130; })) continue;
      if (!best || score > best.score) best = { score, corners: shape };
    }
  }
  if (!best) return null;
  // Clockwise on the screen, starting with the corner that is nearest to the top left.
  let corners = best.corners; if (corners.reduce((sum, a, i) => { const b = corners[(i + 1) % 4]!; return sum + a.x * b.y - b.x * a.y; }, 0) < 0) corners = corners.slice().reverse();
  const start = corners.reduce((at, p, i) => p.x / width + p.y / height < corners[at]!.x / width + corners[at]!.y / height ? i : at, 0), cx = corners.reduce((sum, p) => sum + p.x, 0) / 4, cy = corners.reduce((sum, p) => sum + p.y, 0) / 4;
  // A hair inside the sheet, so that no line of the table stays at the edge.
  return corners.map((_, i) => corners[(start + i) % 4]!).map(p => ({ x: Math.min(100, Math.max(0, (p.x + (cx - p.x) * .008) / width * 100)), y: Math.min(100, Math.max(0, (p.y + (cy - p.y) * .008) / height * 100)) })).map(p => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }));
}
export function findPaperIn(source: HTMLCanvasElement): Point[] | null {
  const scale = Math.min(1, 420 / Math.max(source.width, source.height)), small = document.createElement('canvas'); small.width = Math.max(8, Math.round(source.width * scale)); small.height = Math.max(8, Math.round(source.height * scale));
  const context = small.getContext('2d', { willReadFrequently: true }); if (!context) return null; context.imageSmoothingQuality = 'high'; context.fillStyle = '#fff'; context.fillRect(0, 0, small.width, small.height); context.drawImage(source, 0, 0, small.width, small.height);
  try { return findPaper(context.getImageData(0, 0, small.width, small.height).data, small.width, small.height); } finally { small.width = small.height = 1; }
}
