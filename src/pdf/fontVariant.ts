/** Copies a TrueType font under another name and with another line height, and optionally with narrower full-width letters. */
export function fontVariant(source: Uint8Array, family: string, change: { ascent: number; descent: number; width?: number | undefined }): Uint8Array {
  const view = new DataView(source.buffer, source.byteOffset, source.byteLength), count = view.getUint16(4), tables = Array.from({ length: count }, (_, i) => { const at = 12 + i * 16, start = view.getUint32(at + 8); return { tag: String.fromCharCode(...source.subarray(at, at + 4)), data: source.slice(start, start + view.getUint32(at + 12)) }; });
  const find = (tag: string): DataView => { const table = tables.find(item => item.tag === tag); if (!table) throw Error('FONT_TABLE_MISSING'); return new DataView(table.data.buffer); };
  const units = find('head').getUint16(18), ascent = Math.round(change.ascent * units), descent = Math.round(change.descent * units), hhea = find('hhea'), os2 = find('OS/2');
  hhea.setInt16(4, ascent); hhea.setInt16(6, -descent); hhea.setInt16(8, 0); os2.setInt16(68, ascent); os2.setInt16(70, -descent); os2.setInt16(72, 0); os2.setUint16(74, ascent); os2.setUint16(76, descent);
  if (change.width) { const metrics = find('hmtx'), full = units; for (let i = 0, total = hhea.getUint16(34); i < total; i++) if (metrics.getUint16(i * 4) === full) metrics.setUint16(i * 4, Math.round(full * change.width)); }
  // Names: family, style, full name and PostScript name for Windows.
  const texts: [number, string][] = [[1, family], [2, 'Regular'], [4, family], [6, family.replace(/\s/g, '')]], size = 6 + texts.length * 12, name = new Uint8Array(size + texts.reduce((sum, [, text]) => sum + text.length * 2, 0)), names = new DataView(name.buffer);
  names.setUint16(2, texts.length); names.setUint16(4, size); let offset = 0;
  texts.forEach(([id, text], i) => { const at = 6 + i * 12; [3, 1, 0x409, id, text.length * 2, offset].forEach((value, k) => names.setUint16(at + k * 2, value)); [...text].forEach((char, k) => names.setUint16(size + offset + k * 2, char.charCodeAt(0))); offset += text.length * 2; });
  tables.find(item => item.tag === 'name')!.data = name;
  const padded = (length: number): number => Math.ceil(length / 4) * 4, header = 12 + count * 16, output = new Uint8Array(header + tables.reduce((sum, item) => sum + padded(item.data.length), 0)), out = new DataView(output.buffer);
  const sum = (from: number, length: number): number => { let total = 0; for (let i = from; i < from + padded(length); i += 4) total = (total + out.getUint32(i)) >>> 0; return total; };
  output.set(source.subarray(0, 12)); let at = header, head = 0;
  tables.forEach(({ tag, data }, i) => {
    output.set(data, at); if (tag === 'head') { head = at; out.setUint32(at + 8, 0); }
    const entry = 12 + i * 16; [...tag].forEach((char, k) => { output[entry + k] = char.charCodeAt(0); }); out.setUint32(entry + 4, sum(at, data.length)); out.setUint32(entry + 8, at); out.setUint32(entry + 12, data.length); at += padded(data.length);
  });
  out.setUint32(head + 8, (0xb1b0afba - sum(0, output.length)) >>> 0);
  return output;
}
