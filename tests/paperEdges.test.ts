import { describe, expect, it } from 'vitest';
import { findPaper } from '../src/pdf/paperEdges';
import type { Point } from '../src/pdf/scanProcessing';

/** A photo made of numbers: a table with grain and uneven light, and a printed sheet on it. */
function photo(corners: Point[] | null, { table = [120, 82, 55], paper = [240, 238, 232], shade = 0, seed = 1, w = 300, h = 400 } = {}): Uint8ClampedArray {
  let n = seed; const noise = () => ((n = n * 48271 % 2147483647) / 2147483647 - .5) * 22, data = new Uint8ClampedArray(w * h * 4), points = corners?.map(p => ({ x: p.x * w / 100, y: p.y * h / 100 }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inside = points?.every((a, i) => { const b = points[(i + 1) % 4]!; return (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) >= 0; }), text = inside && y % 14 < 4 && x % 9 < 6 && y > h * .3 && y < h * .6 && x > w * .35 && x < w * .6, base = text ? [40, 40, 45] : inside ? paper : table, light = 1 - shade * x / w, grain = noise();
    for (let c = 0; c < 3; c++) data[(y * w + x) * 4 + c] = base[c]! * light + grain; data[(y * w + x) * 4 + 3] = 255;
  }
  return data;
}
const near = (found: Point[] | null, wanted: Point[], limit = 1.6) => { expect(found).not.toBeNull(); found!.forEach((p, i) => { expect(Math.abs(p.x - wanted[i]!.x), `corner ${i} x`).toBeLessThan(limit); expect(Math.abs(p.y - wanted[i]!.y), `corner ${i} y`).toBeLessThan(limit); }); };
const straight = [{ x: 15, y: 12 }, { x: 84, y: 12 }, { x: 84, y: 88 }, { x: 15, y: 88 }], leaning = [{ x: 24, y: 10 }, { x: 88, y: 17 }, { x: 78, y: 90 }, { x: 12, y: 80 }], perspective = [{ x: 28, y: 20 }, { x: 72, y: 21 }, { x: 90, y: 86 }, { x: 9, y: 84 }];

describe('finding a sheet of paper in a photo', () => {
  it('finds straight, turned and slanted sheets', () => { for (const [i, shape] of [straight, leaning, perspective].entries()) near(findPaper(photo(shape, { seed: i + 3 }), 300, 400), shape); });
  it('copes with shade, a grey table and a coloured sheet', () => {
    near(findPaper(photo(leaning, { shade: .4 }), 300, 400), leaning, 2.2);
    near(findPaper(photo(perspective, { table: [128, 130, 133] }), 300, 400), perspective, 2);
    near(findPaper(photo(leaning, { table: [225, 224, 220], paper: [120, 150, 200] }), 300, 400), leaning, 2);
  });
  it('gives no answer when there is no clear sheet', () => {
    expect(findPaper(photo(null), 300, 400)).toBeNull();
    const disc = photo(null); for (let y = 0; y < 400; y++) for (let x = 0; x < 300; x++) if (Math.hypot(x - 150, y - 200) < 110) disc.fill(235, (y * 300 + x) * 4, (y * 300 + x) * 4 + 3);
    expect(findPaper(disc, 300, 400)).toBeNull();
  });
});
