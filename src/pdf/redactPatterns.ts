/** Kinds of private information that can be found by their form. */
export const redactPatterns = { email: 'Email addresses', phone: 'Phone numbers', card: 'Credit card numbers', iban: 'Bank accounts (IBAN)', date: 'Dates', web: 'Web addresses' } as const;
export type RedactPattern = keyof typeof redactPatterns;
type Span = [start: number, end: number];

const months = 'jan(?:uary|uar)?|feb(?:ruary|ruar)?|mar(?:ch)?|märz?|apr(?:il)?|may|mai|june?|juni|july?|juli|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|dez(?:ember)?';
const shapes: Record<RedactPattern, RegExp> = {
  email: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu,
  phone: /(?<![\p{L}\p{N}.,/-]|\d )(?:\+|00|0|\()\d?[\d ()/.\u2010-\u2013-]{5,20}\d(?![\p{L}\p{N}])/gu,
  card: /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/gu,
  iban: /(?<![\p{L}\p{N}])\p{Lu}{2}\d{2}(?: ?[\p{Lu}\d]){11,30}(?![\p{L}\p{N}])/gu,
  date: new RegExp(`(?<![\\d.])(?:\\d{1,2}[./-]\\d{1,2}[./-](?:\\d{4}|\\d{2})|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}(?:\\.|st|nd|rd|th)? ?(?:${months})\\.?,? \\d{4}|(?:${months})\\.? \\d{1,2}(?:st|nd|rd|th)?,? \\d{4})(?!\\d)`, 'giu'),
  web: /(?:https?:\/\/|www\.)[^\s<>"'()]+[^\s<>"'().,;:!?]/giu
};
/** Check digit of card numbers (Luhn). */
export function cardNumber(value: string): boolean {
  const digits = value.replace(/\D/g, ''); if (digits.length < 13 || digits.length > 19 || /^(\d)\1+$/.test(digits)) return false;
  let sum = 0; [...digits].reverse().forEach((digit, i) => { const n = Number(digit) * (i % 2 ? 2 : 1); sum += n > 9 ? n - 9 : n; }); return sum % 10 === 0;
}
/** Longest valid account number at the start; the words after it can look like part of it. */
export function ibanLength(value: string): number {
  for (let end = value.length; end > 14; end--) {
    const text = value.slice(0, end); if (text.endsWith(' ')) continue; const plain = text.replace(/ /g, ''); if (plain.length < 15 || plain.length > 34) continue;
    let rest = 0; for (const char of plain.slice(4) + plain.slice(0, 4)) rest = Number(String(rest) + (/\d/.test(char) ? char : String(char.charCodeAt(0) - 55))) % 97;
    if (rest === 1) return end;
  }
  return 0;
}
export function findPattern(text: string, pattern: RedactPattern): Span[] {
  const spans: Span[] = [];
  for (const match of text.matchAll(shapes[pattern])) {
    let length = match[0].length; const digits = match[0].replace(/\D/g, '').length;
    if (pattern === 'card' && !cardNumber(match[0])) continue;
    if (pattern === 'iban') length = ibanLength(match[0]);
    if (pattern === 'phone' && (digits < 7 || digits > 15 || new RegExp(`^${shapes.date.source}`, 'iu').test(match[0]))) continue;
    if (length) spans.push([match.index, match.index + length]);
  }
  return spans;
}
/** Finds words without regard to capitals, accents and line breaks, and returns places in the original text. */
export function findWords(text: string, query: string, whole = false): Span[] {
  const fold = (value: string): string => value.normalize('NFKD').replace(/\p{M}+/gu, '').toLocaleLowerCase(), chars = [...text], places: number[] = []; let flat = '', at = 0;
  for (const char of chars) {
    const plain = /\s/.test(char) ? flat.endsWith(' ') || !flat ? '' : ' ' : /[\u00AD\u200B-\u200F]/.test(char) ? '' : fold(char);
    for (let i = 0; i < plain.length; i++) places.push(at); flat += plain; at += char.length;
  }
  const needle = fold(query).replace(/\s+/g, ' ').trim(), spans: Span[] = []; if (!needle) return spans;
  for (let i = flat.indexOf(needle); i >= 0; i = flat.indexOf(needle, i + needle.length)) {
    if (whole && (/[\p{L}\p{N}]/u.test(flat[i - 1] ?? ' ') || /[\p{L}\p{N}]/u.test(flat[i + needle.length] ?? ' '))) continue;
    const last = places[i + needle.length - 1]!; spans.push([places[i]!, last + String.fromCodePoint(text.codePointAt(last)!).length]);
  }
  return spans;
}
