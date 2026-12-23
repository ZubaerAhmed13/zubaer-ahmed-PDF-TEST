/** Free look-alike fonts for letters that the document's own font does not contain. */
export type EditFont = `${'sans' | 'serif' | 'mono' | 'humanist'}-${'regular' | 'bold' | 'italic' | 'bolditalic'}`;
export function similarFont(font: { name: string; bold: boolean; italic: boolean; serif: boolean; mono: boolean }): EditFont {
  const name = font.name.replace(/^[A-Z]{6}\+/, '');
  const family = font.mono || /courier|mono|consol|cousine/i.test(name) ? 'mono' : /calibri|carlito|candara|lato|segoe|corbel/i.test(name) ? 'humanist' : /sans|arial|helvet|verdana|tahoma|gothic|grotesk|roboto|inter\b/i.test(name) ? 'sans' : font.serif || /times|serif|roman|georgia|garamond|cambria|book|palatino|tinos|minion|century/i.test(name) ? 'serif' : 'sans';
  return `${family}-${font.bold && font.italic ? 'bolditalic' : font.bold ? 'bold' : font.italic ? 'italic' : 'regular'}`;
}
export const editFontNames: Record<string, string> = { sans: 'Arial', serif: 'Times New Roman', mono: 'Courier New', humanist: 'Calibri' };
