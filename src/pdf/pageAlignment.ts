export interface PageSignature { text: string; fingerprint?: readonly number[] }
export interface PageMatch { left: number | null; right: number | null; confidence: number; uncertain: boolean; moved: boolean }
const normal = (s: string): string => s.normalize('NFKC').replace(/\s+/gu, ' ').trim();
type Prepared = { plain: string; words: Set<string>; fingerprint?: readonly number[] | undefined };
const prepare = (page: PageSignature): Prepared => { const plain = normal(page.text); return { plain, words: new Set(plain.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []), fingerprint: page.fingerprint }; };
function similarity(a: Prepared, b: Prepared): number {
  if (a.plain && a.plain === b.plain) return 1;
  if (a.plain && b.plain) {
    const [small, large] = a.words.size < b.words.size ? [a.words, b.words] : [b.words, a.words], total = a.words.size + b.words.size;
    // Pages of very different length cannot reach the lowest useful score.
    if (4 * small.size < .6 * total) return 0;
    let shared = 0; for (const word of small) if (large.has(word)) shared++; return 2 * shared / Math.max(1, total);
  }
  if (!a.plain && !b.plain && a.fingerprint?.length && a.fingerprint.length === b.fingerprint?.length) {
    const delta = a.fingerprint.reduce((sum, v, i) => sum + Math.abs(v - b.fingerprint![i]!), 0) / a.fingerprint.length;
    // Dark content is required: blank sheets have no reliable identity.
    if (a.fingerprint.some(v => v < 220) && delta < 5) return 1 - delta / 255;
  }
  return 0;
}
/** Exact matches first, then mutual best text candidates. Ambiguity is never hidden. */
export function alignPages(left: PageSignature[], right: PageSignature[]): PageMatch[] {
  const usedL = new Set<number>(), usedR = new Set<number>(), pairs: PageMatch[] = [];
  const candidates: { l: number; r: number; score: number }[] = [];
  const ls = left.map(prepare), rs = right.map(prepare); ls.forEach((a, l) => rs.forEach((b, r) => { const score = similarity(a, b); if (score >= .3) candidates.push({ l, r, score }); }));
  candidates.sort((a, b) => b.score - a.score || Math.abs(a.l - a.r) - Math.abs(b.l - b.r));
  const byLeft = new Map<number, typeof candidates>(), byRight = new Map<number, typeof candidates>();
  for (const c of candidates) { byLeft.set(c.l, [...byLeft.get(c.l) ?? [], c]); byRight.set(c.r, [...byRight.get(c.r) ?? [], c]); }
  for (const c of candidates) {
    if (usedL.has(c.l) || usedR.has(c.r)) continue;
    const alternatives = [...byLeft.get(c.l)!, ...byRight.get(c.r)!].filter(v => v !== c && !usedL.has(v.l) && !usedR.has(v.r));
    const ambiguous = alternatives.some(v => v.score >= c.score - .08);
    if (c.score < .98 && ambiguous) continue;
    usedL.add(c.l); usedR.add(c.r); pairs.push({ left: c.l + 1, right: c.r + 1, confidence: c.score, uncertain: ambiguous || c.score < .6, moved: false });
  }
  // Unmatched pages between the same neighbours may be heavily revised; retain reviewable pairs.
  const partner = new Map(pairs.map(pair => [pair.left! - 1, pair.right! - 1])), gaps = new Map<number, { l: number[]; r: number[] }>();
  const gap = (after: number): { l: number[]; r: number[] } => { let entry = gaps.get(after); if (!entry) { entry = { l: [], r: [] }; gaps.set(after, entry); } return entry; };
  let before = -1; left.forEach((_, i) => { if (usedL.has(i)) before = partner.get(i)!; else gap(before).l.push(i); });
  before = -1; right.forEach((_, i) => { if (usedR.has(i)) before = i; else gap(before).r.push(i); });
  for (const { l, r } of gaps.values()) if (l.length === r.length) l.forEach((page, i) => { usedL.add(page); usedR.add(r[i]!); pairs.push({ left: page + 1, right: r[i]! + 1, confidence: 0, uncertain: true, moved: false }); });
  // Longest increasing sequence distinguishes true moves from insertion offsets.
  const ordered = pairs.slice().sort((a, b) => a.right! - b.right!);
  const lengths = ordered.map(() => 1), previous = ordered.map(() => -1);
  for (let i = 0; i < ordered.length; i++) for (let j = 0; j < i; j++) if (ordered[j]!.left! < ordered[i]!.left! && lengths[j]! + 1 > lengths[i]!) { lengths[i] = lengths[j]! + 1; previous[i] = j; }
  const stable = new Set<number>(); let index = lengths.indexOf(Math.max(...lengths));
  while (index >= 0) { stable.add(index); index = previous[index]!; }
  ordered.forEach((pair, i) => { pair.moved = !stable.has(i); });
  for (let i = 0; i < left.length; i++) if (!usedL.has(i)) ordered.push({ left: i + 1, right: null, confidence: 1, uncertain: false, moved: false });
  for (let i = 0; i < right.length; i++) if (!usedR.has(i)) ordered.push({ left: null, right: i + 1, confidence: 1, uncertain: false, moved: false });
  return ordered.sort((a, b) => (a.right ?? (a.left! + .5)) - (b.right ?? (b.left! + .5)));
}
export interface TextChange { kind: 'same' | 'added' | 'removed'; text: string }
/** A run of equal, new or deleted words, as positions in both lists. */
export interface WordRun { kind: TextChange['kind']; a: [number, number]; b: [number, number] }
/** Longest changed part that is compared word by word. Longer rewrites count as replaced. */
export const MAX_CHANGED_WORDS = 4000;
export function diffWords(a: readonly string[], b: readonly string[]): { runs: WordRun[]; truncated: boolean } {
  let start = 0, endA = a.length, endB = b.length; while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const runs: WordRun[] = [], add = (kind: WordRun['kind'], i: number, j: number): void => { const last = runs[runs.length - 1], stepA = kind === 'added' ? 0 : 1, stepB = kind === 'removed' ? 0 : 1; if (last?.kind === kind) { last.a[1] = i + stepA; last.b[1] = j + stepB; } else runs.push({ kind, a: [i, i + stepA], b: [j, j + stepB] }); };
  if (start) runs.push({ kind: 'same', a: [0, start], b: [0, start] });
  const n = endA - start, m = endB - start, truncated = n > MAX_CHANGED_WORDS || m > MAX_CHANGED_WORDS;
  if (truncated) { runs.push({ kind: 'removed', a: [start, endA], b: [start, start] }, { kind: 'added', a: [endA, endA], b: [start, endB] }); }
  else if (n || m) {
    const width = m + 1, matrix = new Uint16Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) matrix[i * width + j] = a[start + i] === b[start + j] ? matrix[(i + 1) * width + j + 1]! + 1 : Math.max(matrix[(i + 1) * width + j]!, matrix[i * width + j + 1]!);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) add('same', start + i++, start + j++);
      else if (i < n && (j === m || matrix[(i + 1) * width + j]! >= matrix[i * width + j + 1]!)) add('removed', start + i++, start + j);
      else add('added', start + i, start + j++);
    }
  }
  if (endA < a.length) { const last = runs[runs.length - 1]; if (last?.kind === 'same') { last.a[1] = a.length; last.b[1] = b.length; } else runs.push({ kind: 'same', a: [endA, a.length], b: [endB, b.length] }); }
  return { runs, truncated };
}
export function wordChanges(a: string, b: string): { changes: TextChange[]; truncated: boolean } {
  const left = normal(a).split(' ').filter(Boolean), right = normal(b).split(' ').filter(Boolean), { runs, truncated } = diffWords(left, right);
  return { changes: runs.map(run => ({ kind: run.kind, text: (run.kind === 'added' ? right.slice(...run.b) : left.slice(...run.a)).join(' ') })), truncated };
}
