import { contentTypes, coreProperties, HEAD, relationships, xml, zipOffice } from './officeXml';
import { paragraphsOf, textOf, union, type Block, type Box, type Cell, type Frame, type Paragraph, type Piece, type Segment, type Table } from './pageLayout';
import type { OfficePage, OfficePicture } from './officeExport';

const twips = (points: number): number => Math.round(points * 20), emu = (points: number): number => Math.round(points * 12700);
const listMark = /^\s*[•◦▪‣·●○■□–—*➢➤✓✔-]\s*/u;
type Run = Omit<Piece, 'x' | 'y' | 'width' | 'height' | 'base' | 'id'>;
/** Height of a normal line compared with the letter size, so the spacing of the PDF can be set exactly. */
const lineHeights: Record<string, number> = { Arial: 1.149, 'Times New Roman': 1.149, 'Courier New': 1.133, Calibri: 1.221, Cambria: 1.172, Verdana: 1.215, Georgia: 1.136, Tahoma: 1.207, 'Trebuchet MS': 1.161, 'Segoe UI': 1.33 };
/** The part of that height above the baseline. */
const ascents: Record<string, number> = { Arial: .905, 'Times New Roman': .891, 'Courier New': .833, Calibri: .952, Cambria: .95, Verdana: 1.005, Georgia: .917, Tahoma: 1, 'Trebuchet MS': .939, 'Segoe UI': 1.079 };
const right = (box: { x: number; width: number }): number => box.x + box.width;
/** Lines that must end where they end, although the next word would still fit, and the room that is left before a word would move up. */
export function lineEnds(item: Paragraph, area: { left: number; right: number }): { breaks: Set<number>; spare: number } {
  const breaks = new Set<number>(); let spare = Infinity;
  item.lines.slice(1).forEach((next, i) => {
    const line = item.lines[i]!, used = item.align === 'center' ? line.width : item.align === 'right' ? area.right - line.x - (area.right - right(line)) : right(line) - area.left, free = area.right - area.left - used;
    const text = textOf(next), first = text.split(' ')[0] ?? '', need = next.width * first.length / Math.max(1, text.length) + item.size * .22;
    if (/\p{L}-$/u.test(textOf(line))) return;
    if (need < free - .5) breaks.add(i + 1); else spare = Math.min(spare, need - free);
  });
  return { breaks, spare };
}
/** Text of several lines as one flow: line ends become spaces and divided words are joined. */
export function runsOf(lines: readonly Segment[], strip?: RegExp, breaks?: ReadonlySet<number>): Run[] {
  const runs: Run[] = [];
  const add = (piece: Piece, text: string): void => {
    const last = runs[runs.length - 1];
    if (last && last.font === piece.font && Math.abs(last.size - piece.size) < .3 && last.bold === piece.bold && last.italic === piece.italic && last.color === piece.color && last.link === piece.link && last.back === piece.back && last.rtl === piece.rtl && last.underline === piece.underline) last.text += text;
    else runs.push({ text, font: piece.font, size: piece.size, bold: piece.bold, italic: piece.italic, color: piece.color, ...(piece.link ? { link: piece.link } : {}), ...(piece.back ? { back: piece.back } : {}), ...(piece.rtl ? { rtl: true } : {}), ...(piece.underline ? { underline: true } : {}) });
  };
  lines.forEach((line, index) => {
    const joined = runs[runs.length - 1];
    if (index && joined && breaks?.has(index)) joined.text = joined.text.trimEnd() + '\n';
    else if (index && joined) {
      if (/\p{L}-$/u.test(joined.text) && /^\p{Ll}/u.test(line.pieces[0]?.text ?? '')) joined.text = joined.text.slice(0, -1);
      else if (!/\s$/.test(joined.text)) joined.text += ' ';
    }
    line.pieces.forEach(piece => add(piece, (piece.space ? ' ' : '') + piece.text));
  });
  if (strip) for (const run of runs) { const before = run.text; run.text = run.text.replace(strip, ''); if (run.text) { run.text = run.text.replace(/^\s+/, ''); break; } if (before.trim() && !run.text) continue; }
  const list = runs.filter(run => run.text); for (const run of list) run.text = run.text.replace(/[^\S\t\n]+/g, ' ');
  if (list.length) { list[0]!.text = list[0]!.text.trimStart(); list[list.length - 1]!.text = list[list.length - 1]!.text.trimEnd(); }
  return list.filter(run => run.text);
}
export async function writeDocx(pages: readonly OfficePage[], title: string): Promise<Blob> {
  const media: Record<string, Uint8Array> = {}, links = new Map<string, string>(), relations: { id: string; type: string; target: string; external?: boolean }[] = [{ id: 'rIdStyles', type: 'styles', target: 'styles.xml' }, { id: 'rIdNumbers', type: 'numbering', target: 'numbering.xml' }, { id: 'rIdSettings', type: 'settings', target: 'settings.xml' }];
  let images = 0;
  const body = pages[0]?.body ?? 11, usual = new Map<string, number>();
  const count = (blocks: readonly Block[]): void => { for (const block of blocks) if (block.kind === 'paragraph') for (const line of block.lines) for (const piece of line.pieces) usual.set(piece.font, (usual.get(piece.font) ?? 0) + piece.text.length); };
  pages.forEach(page => count(page.layout.blocks));
  const family = [...usual].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Arial';
  const run = (item: Run): string => {
    const size = Math.max(2, Math.round(item.size * 2)), properties = `${item.font !== family ? `<w:rFonts w:ascii="${xml(item.font)}" w:hAnsi="${xml(item.font)}" w:cs="${xml(item.font)}"/>` : ''}${item.bold ? '<w:b/><w:bCs/>' : '<w:b w:val="0"/>'}${item.italic ? '<w:i/><w:iCs/>' : ''}<w:color w:val="${item.color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${item.link || item.underline ? '<w:u w:val="single"/>' : ''}${item.back ? `<w:shd w:val="clear" w:color="auto" w:fill="${item.back}"/>` : ''}${item.rtl ? '<w:rtl/>' : ''}`;
    const text = `<w:r><w:rPr>${properties}</w:rPr>${item.text.split(/([\t\n])/).map(part => part === '\t' ? '<w:tab/>' : part === '\n' ? '<w:br/>' : part ? `<w:t xml:space="preserve">${xml(part)}</w:t>` : '').join('')}</w:r>`;
    if (!item.link) return text;
    let id = links.get(item.link); if (!id) { id = 'rIdLink' + links.size; links.set(item.link, id); relations.push({ id, type: 'hyperlink', target: item.link, external: true }); }
    return `<w:hyperlink r:id="${id}">${text}</w:hyperlink>`;
  };
  const columnBreak = '<w:r><w:br w:type="column"/></w:r>';
  const linePitch = (item: Paragraph, natural = false): number => { const gaps = item.lines.slice(1).map((line, i) => line.baseline - item.lines[i]!.baseline); return gaps.length ? Math.max(item.size * .8, gaps.reduce((a, b) => a + b, 0) / gaps.length) : item.size * (natural ? lineHeights[runsOf(item.lines)[0]?.font ?? family] ?? 1.19 : 1.2); };
  const edgeRoom = (item: Paragraph, side: 'top' | 'bottom'): number => { const edge = item.edges?.find(entry => entry.side === side); return edge ? Math.min(31, edge.space) + edge.width : 0; };
  /** Upper edge of the first line of running text. */
  const upper = (item: Paragraph): number => { const font = runsOf(item.lines)[0]?.font ?? family; return item.lines[0]!.baseline - (ascents[font] ?? .93) * item.size - edgeRoom(item, 'top'); };
  interface Style { before: number; /** Fixed distance between lines; otherwise it grows with the letters. */ pitch?: number; section?: string; newColumn?: boolean; breaks?: ReadonlySet<number>; /** Space kept free at the right. */ end?: number }
  const paragraph = (item: Paragraph, { before, pitch, section = '', newColumn = false, breaks, end = 0 }: Style): string => {
    const known = runsOf(item.lines)[0]?.font ?? family, ratio = item.lines.length > 1 ? Math.max(.7, Math.min(2.8, linePitch(item) / (item.size * (lineHeights[known] ?? 1.19)))) : 1;
    const bullet = item.list === 'bullet', runs = runsOf(item.lines, bullet ? listMark : undefined, breaks), rtl = runs.filter(part => part.rtl).length > runs.length / 2;
    const align = { left: rtl ? 'right' : '', center: 'center', right: rtl ? 'left' : 'right', justify: 'both' }[item.align];
    const marks = item.lines[0]!.pieces.filter(piece => piece.text.startsWith('\t')), tabs = !item.list && item.lines.length === 1 ? marks.map(piece => `<w:tab w:val="left" w:pos="${twips(piece.x - item.x + item.indent)}"/>`).join('') : '';
    let left = 0, first = 0;
    if (item.list) { const mark = marks[0], hang = Math.max(8, Math.min(48, item.first < -4 ? -item.first : mark ? mark.x - item.lines[0]!.x : item.size * 1.5)); left = Math.max(0, item.indent + item.first) + hang; first = -hang; }
    else if (item.indent > (pitch ? .2 : 3) || Math.abs(item.first) > (pitch ? .2 : 3)) { left = item.indent; first = Math.abs(item.first) > (pitch ? .2 : 3) ? item.first : 0; }
    const indent = left || first || end > .05 ? `<w:ind w:left="${twips(left)}"${end > .05 ? ` w:right="${twips(end)}"` : ''}${first > 0 ? ` w:firstLine="${twips(first)}"` : first < 0 ? ` w:hanging="${twips(-first)}"` : ''}/>` : '';
    const edges = item.edges?.length ? `<w:pBdr>${(['top', 'bottom'] as const).map(side => { const edge = item.edges!.find(entry => entry.side === side); return edge ? `<w:${side} w:val="single" w:sz="${Math.max(2, Math.round(edge.width * 8))}" w:space="${Math.min(31, edge.space)}" w:color="${edge.color}"/>` : ''; }).join('')}</w:pBdr>` : '';
    return `<w:p><w:pPr>${item.heading ? `<w:pStyle w:val="Heading${item.heading}"/>` : ''}${item.heading && !pitch ? '<w:keepNext/>' : ''}${bullet ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ''}${edges}${tabs ? `<w:tabs>${tabs}</w:tabs>` : ''}${rtl ? '<w:bidi/>' : ''}<w:spacing w:before="${twips(before)}" w:after="0" ${pitch ? `w:line="${twips(pitch)}" w:lineRule="exact"` : `w:line="${Math.round(240 * ratio)}" w:lineRule="auto"`}/>${indent}${align ? `<w:jc w:val="${align}"/>` : ''}${section}</w:pPr>${newColumn ? columnBreak : ''}${runs.map(run).join('')}</w:p>`;
  };
  /** Paragraphs at their exact height. The text of a fixed line stands four fifths below its upper edge. */
  const stack = (parts: readonly Paragraph[], top: number, style: (part: Paragraph) => Omit<Style, 'before' | 'pitch'>, most = Infinity): string => {
    let at = top;
    return parts.map(part => { const pitch = part.lines.length === 1 ? Math.max(part.size * .95, Math.min(linePitch(part), most)) : linePitch(part), before = Math.max(0, part.lines[0]!.baseline - pitch * .8 - at); at += twips(before) / 20 + twips(pitch) / 20 * part.lines.length; return paragraph(part, { ...style(part), before, pitch }); }).join('');
  };
  const cell = (item: Cell, width: number, box: Box, border: number, pad: number, place: { span?: number | undefined; down?: 'restart' | 'continue' | undefined; fill?: string | undefined }): string => {
    const inner = { x: box.x + pad, y: box.y, width: Math.max(4, box.width - pad * 2), height: box.height }, parts = item.lines.length ? paragraphsOf([...item.lines].sort((a, b) => a.baseline - b.baseline), inner, body) : [];
    parts.forEach(part => { if (part.lines.length === 1 || item.align !== 'left') part.align = item.align; if (part.align !== 'left' && part.align !== 'justify') part.indent = part.first = 0; delete part.heading; });
    // The widest line needs no more room than it has.
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${place.span ? `<w:gridSpan w:val="${place.span}"/>` : ''}${place.down ? `<w:vMerge${place.down === 'restart' ? ' w:val="restart"' : ''}/>` : ''}${place.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${place.fill}"/>` : ''}</w:tcPr>${parts.length ? stack(parts, box.y + border, part => ({ breaks: lineEnds(part, { left: inner.x, right: right(inner) }).breaks, ...(part.align === 'right' ? { end: Math.max(0, right(inner) - right(part)) } : {}) }), box.height - border * 2 - .2) : '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>'}</w:tc>`;
  };
  const table = (item: Table, left: number): string => {
    const line = item.border ?? { color: '808080', width: .5 }, eighths = Math.max(2, Math.round(line.width * 8)), border = item.ruled ? ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => `<w:${side} w:val="single" w:sz="${eighths}" w:space="0" w:color="${line.color}"/>`).join('') : '';
    const edges = item.columns.map(column => twips(column.x - item.x)), last = item.columns[item.columns.length - 1]!; edges.push(twips(right(last) - item.x));
    const widths = item.columns.map((_, c) => Math.max(20, edges[c + 1]! - edges[c]!)), box = (r: number, c: number, span: number, down: number): Box => { const x = item.columns[c]!.x, y = item.y + item.heights.slice(0, r).reduce((a, b) => a + b, 0); return { x, y, width: right(item.columns[Math.min(item.columns.length, c + span) - 1]!) - x, height: item.heights.slice(r, r + down).reduce((a, b) => a + b, 0) }; };
    const pads = item.rows.flatMap((row, r) => row.flatMap((entry, c) => { if (!entry.lines.length) return []; const area = box(r, c, entry.span ?? 1, 1), text = union(entry.lines); return [text.x - area.x, right(area) - right(text)]; })), pad = item.ruled ? Math.max(0, Math.min(3.5, Math.min(...pads, 3.5) - .6)) : 0;
    const rows = item.rows.map((row, r) => {
      let cells = '';
      for (let c = 0; c < row.length;) {
        // A place that is covered from above continues the cell above it.
        let owner = row[c]!, from = r; if (owner.covered) { while (from > 0 && item.rows[from]![c]!.covered) from--; owner = item.rows[from]![c]!; }
        const span = Math.min(row.length - c, owner.span ?? 1), start = from === r;
        cells += cell(start ? owner : { lines: [], align: 'left' }, widths.slice(c, c + span).reduce((a, b) => a + b, 0), box(r, c, span, owner.down ?? 1), item.ruled ? line.width / 2 : 0, pad, { span: span > 1 ? span : undefined, down: owner.down ? start ? 'restart' : 'continue' : undefined, fill: owner.fill });
        c += span;
      }
      return `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${twips(item.heights[r]!)}" w:hRule="atLeast"/></w:trPr>${cells}</w:tr>`;
    }).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblInd w:w="${twips(Math.max(0, item.x - left))}" w:type="dxa"/>${border ? `<w:tblBorders>${border}</w:tblBorders>` : ''}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="${twips(pad)}" w:type="dxa"/><w:right w:w="${twips(pad)}" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(width => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`;
  };
  const addImage = (image: OfficePicture): number => { const number = ++images, name = `image${number}.${image.type}`; media[`word/media/${name}`] = image.data; relations.push({ id: 'rIdImage' + number, type: 'image', target: 'media/' + name }); return number; };
  const pictureXml = (number: number, w: number, h: number): string => `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${number}" name="Picture ${number}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImage${number}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
  const drawing = (page: OfficePage, index: number, before: number, origin: number, width: number, section: string, newColumn: boolean): string => {
    const image = page.pictures[index]!, number = addImage(image);
    const scale = Math.min(1, width / image.box.width), w = emu(image.box.width * scale), h = emu(image.box.height * scale), left = image.box.x - origin, free = width - image.box.width * scale, centered = left > 12 && Math.abs(left - free / 2) < 14;
    return `<w:p><w:pPr><w:spacing w:before="${twips(before)}" w:after="0" w:line="240" w:lineRule="auto"/>${centered ? '<w:jc w:val="center"/>' : left > 6 ? `<w:ind w:left="${twips(Math.max(0, Math.min(left, free)))}"/>` : ''}<w:rPr><w:sz w:val="2"/></w:rPr>${section}</w:pPr>${newColumn ? columnBreak : ''}<w:r><w:rPr><w:sz w:val="2"/></w:rPr><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${number}" name="Picture ${number}"/>${pictureXml(number, w, h)}</wp:inline></w:drawing></w:r></w:p>`;
  };
  let shapes = 0;
  /** Something at a fixed place on the page. */
  const anchored = (box: Box, content: string, behind = false, turn = ''): string => { const id = 100000 + ++shapes; return `<w:drawing><wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="${behind ? 1 : 1000 + shapes}" behindDoc="${behind ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="page"><wp:posOffset>${emu(box.x)}</wp:posOffset></wp:positionH><wp:positionV relativeFrom="page"><wp:posOffset>${emu(box.y)}</wp:posOffset></wp:positionV><wp:extent cx="${emu(box.width)}" cy="${emu(box.height)}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${id}" name="${content.startsWith('<w:') ? 'Text' : behind ? 'Background' : content.includes('<pic:') ? 'Picture' : 'Line'} ${shapes}"/><wp:cNvGraphicFramePr/>${content.startsWith('<w:') ? textShape(box, content, turn) : content}</wp:anchor></w:drawing>`; };
  const textShape = (box: Box, content: string, turn: string): string => { const way = turn.includes('vert') ? turn : 'horz', spin = turn.includes('vert') ? '' : turn; return `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr txBox="1"/><wps:spPr><a:xfrm${spin}><a:off x="0" y="0"/><a:ext cx="${emu(box.width)}" cy="${emu(box.height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="${way}" wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t" anchorCtr="0"><a:${turn ? 'no' : 'sp'}AutoFit/></wps:bodyPr></wps:wsp></a:graphicData></a:graphic>`; };
  const textBox = (box: Box, content: string, turn = ''): string => `<mc:AlternateContent><mc:Choice Requires="wps">${anchored(box, content, false, turn)}</mc:Choice></mc:AlternateContent>`;
  const image = (item: OfficePicture, behind = false): string => anchored(item.box, pictureXml(addImage(item), emu(item.box.width), emu(item.box.height)), behind);
  const bar = ({ box, color }: { box: Box; color: string }): string => `<mc:AlternateContent><mc:Choice Requires="wps">${anchored(box, `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(box.width)}" cy="${emu(box.height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></wps:spPr><wps:bodyPr/></wps:wsp></a:graphicData></a:graphic>`)}</mc:Choice></mc:AlternateContent>`;
  const frameBox = (frame: Frame, page: OfficePage): string => {
    const lines = frame.paragraphs.flatMap(part => part.lines), first = frame.paragraphs[0]!, area = { left: frame.x, right: right(frame) }, ends = new Map(frame.paragraphs.map(part => [part, lineEnds(part, area)]));
    // Some room beside the text keeps lines whole when a program draws the letters a little wider.
    const most = lines.length > frame.paragraphs.length ? 14 : 14 + frame.width * .25, room = Math.max(1, Math.min(most, frame.x, page.width - right(frame))), left = frame.x - room, width = frame.width + room * 2, top = first.lines[0]!.baseline - linePitch(first) * .8;
    const parts = frame.paragraphs.map(part => {
      const single = part.lines.length === 1, spare = single ? room : Math.max(.6, Math.min(room, ends.get(part)!.spare * .5, 2 + frame.width * .02)), middle = part.align === 'center', edge = part.align === 'right';
      const copy: Paragraph = { ...part, indent: edge ? room - spare : middle ? room - spare / 2 : room + part.indent }; if (edge || middle) copy.first = 0; delete copy.heading;
      return { copy, end: edge ? room : middle ? room - spare / 2 : room - (part.align === 'justify' ? Math.min(spare, .6) : spare), breaks: ends.get(part)!.breaks };
    });
    const height = lines[lines.length - 1]!.baseline + first.size * .3 - top;
    return textBox({ x: left, y: top, width, height }, stack(parts.map(part => part.copy), top, part => { const own = parts.find(entry => entry.copy === part)!; return { end: own.end, breaks: own.breaks }; }));
  };
  /** A page on which every block keeps its place. All of it hangs on one tiny paragraph, so nothing can flow onto the next page. */
  const exactPage = (page: OfficePage, section: string): string => {
    const free = page.exact!, contains = (item: OfficePicture): boolean => free.tables.some(entry => entry.x > item.box.x - 1 && right(entry) < right(item.box) + 1 && entry.y > item.box.y - 1 && entry.y + entry.height < item.box.y + item.box.height + 1);
    // What is written later lies on top.
    const placedTable = (item: Table): string => { const edge = (item.border?.width ?? 0) / 2; return textBox({ x: item.x, y: item.y - edge, width: item.width + 8, height: item.height + 4 }, table(item, item.x) + '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>'); };
    const turned = ({ angle, ...piece }: OfficePage['rotated'][number]): string => {
      const height = piece.size * 1.3, width = piece.width * 1.04 + 6, turn = angle * Math.PI / 180, along = width / 2, up = height * .3, x = piece.x + Math.cos(turn) * along + Math.sin(turn) * up, y = piece.y + Math.sin(turn) * along - Math.cos(turn) * up;
      const line: Segment = { ...piece, y: 0, x: 0, pieces: [{ ...piece, x: 0, y: 0 }], baseline: height * .8 };
      // Upright text is a setting of the box; every other angle turns the box itself.
      const upright = Math.abs(Math.abs(angle) - 90) < 2;
      return textBox(upright ? { x: x - height / 2, y: y - width / 2, width: height, height: width } : { x: x - width / 2, y: y - height / 2, width, height }, paragraph({ kind: 'paragraph', ...line, lines: [line], align: 'left', indent: 0, first: 0 }, { before: 0, pitch: height }), upright ? angle < 0 ? 'vert270' : 'vert' : ` rot="${Math.round((angle + 360) % 360 * 60000)}"`);
    };
    const runs = [...(page.background ? [image(page.background, true)] : []), ...(page.lines ?? []).map(bar), ...page.pictures.filter(contains).map(item => image(item)), ...free.tables.map(placedTable), ...page.pictures.filter(item => !contains(item)).map(item => image(item)), ...free.frames.map(frame => frameBox(frame, page)), ...page.rotated.map(turned)];
    return `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${section}</w:pPr>${runs.map(item => `<w:r><w:rPr><w:sz w:val="2"/></w:rPr>${item}</w:r>`).join('')}</w:p>`;
  };
  let text = '';
  pages.forEach((page, index) => {
    const { layout } = page, left = Math.max(18, Math.min(layout.left, page.width * .4)), rightSide = Math.max(18, Math.min(page.width - layout.right, Math.max(left, 42))), top = Math.max(18, Math.min(layout.top, ...layout.blocks.filter(block => block.kind === 'paragraph').map(upper), page.height * .5)), low = Math.max(14, Math.min(40, (page.height - layout.bottom) * .5));
    const { zones } = layout, pageLeft = Math.min(left, ...zones.map(zone => zone.x)), last = index === pages.length - 1, zoneOf = (block: Block): number => block.zone ?? 0;
    const cols = (set: number): string => {
      const list = zones.filter(zone => zone.set === set), ends: { x: number; to: number }[] = []; if (!set) return '';
      for (const zone of list) { const known = ends[zone.column]; if (known) { known.x = Math.min(known.x, zone.x); known.to = Math.max(known.to, zone.x + zone.width); } else ends[zone.column] = { x: zone.x, to: zone.x + zone.width }; }
      const filled = ends.filter(Boolean); if (filled.length < 2) return '';
      return `<w:cols w:num="${filled.length}" w:equalWidth="0">${filled.map((end, i) => { const next = filled[i + 1]; return `<w:col w:w="${twips(end.to - end.x + 1)}"${next ? ` w:space="${Math.max(40, twips(next.x - end.to - 1))}"` : ''}/>`; }).join('')}</w:cols>`;
    };
    const properties = (set: number, first: boolean): string => `<w:sectPr>${index || !first ? `<w:type w:val="${first ? 'nextPage' : 'continuous'}"/>` : ''}<w:pgSz w:w="${twips(page.width)}" w:h="${twips(page.height)}"${page.width > page.height ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${twips(top)}" w:right="${twips(rightSide)}" w:bottom="${twips(low)}" w:left="${twips(pageLeft)}" w:header="360" w:footer="360" w:gutter="0"/>${cols(set)}</w:sectPr>`;
    if (page.exact) { text += exactPage(page, last ? '' : properties(0, true)); if (last) text += properties(0, true); return; }
    let end = top, first = true, content = '';
    const roomOf = (zone: { x: number; width: number; set: number }): { left: number; right: number } => zone.set ? { left: zone.x, right: zone.x + zone.width + 1 } : { left: pageLeft, right: page.width - rightSide };
    layout.blocks.forEach((block, i) => {
      const zone = zones[zoneOf(block)]!, before = layout.blocks[i - 1], after = layout.blocks[i + 1], previous = before && zones[zoneOf(before)], next = after && zones[zoneOf(after)];
      const newColumn = !!previous && previous.set === zone.set && zone.set > 0 && previous.column !== zone.column, sectionEnds = !!next && next.set !== zone.set;
      if (newColumn || previous && previous.set !== zone.set && zone.set) end = Math.max(newColumn ? 0 : end, zone.top);
      const high = block.kind === 'paragraph' ? upper(block) : block.y, low = block.kind === 'paragraph' ? high + linePitch(block, true) * block.lines.length + edgeRoom(block, 'top') + edgeRoom(block, 'bottom') : block.y + block.height + (block.kind === 'table' ? 1 : 0);
      const gap = high >= end - 4 ? Math.max(0, Math.min(700, high - end)) : 6; end = newColumn || high >= end - 4 ? Math.max(high, end) + low - high : Math.max(end, low);
      // The settings of a section stand in its last paragraph; the last section of the document follows the text.
      let section = ''; if (sectionEnds || !after && !last) { section = properties(zone.set, first); first = false; }
      // Space above columns is given to the text before them, because programs ignore it at the top of a section.
      const tail = sectionEnds && next.set ? Math.max(0, Math.min(300, next.top - block.y - block.height)) : 0, spaced = (part: string): string => tail > 1 ? part.replace(/(.*)w:after="0"/s, `$1w:after="${twips(tail)}"`) : part;
      if (block.kind === 'paragraph') {
        // Narrower text than its column keeps its own right edge.
        const room = roomOf(zone), edge = right(block), narrow = block.lines.length > 2 && (block.align === 'left' || block.align === 'justify') && room.right - edge > block.size * 2 ? room.right - edge - Math.min(3, block.size * .3) : 0;
        if (!zone.set && block.align !== 'center' && block.align !== 'right') block.indent = Math.max(0, block.indent + zone.x - pageLeft);
        content += spaced(paragraph(block, { before: gap, section, newColumn, end: narrow, breaks: lineEnds(block, { left: room.left, right: room.right - narrow }).breaks }));
      }
      else if (block.kind === 'picture') content += spaced(drawing(page, block.index, gap, zone.x, zone.set ? zone.width : page.width - pageLeft - rightSide, section, newColumn));
      else content += (gap > 1 || newColumn ? `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${twips(Math.max(1, gap))}" w:lineRule="exact"/></w:pPr>${newColumn ? columnBreak : ''}</w:p>` : '') + table(block, zone.set ? zone.x : pageLeft) + `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${section}</w:pPr></w:p>`;
      if (sectionEnds && zone.set) end = Math.max(...layout.blocks.filter(other => zones[zoneOf(other)]!.set === zone.set).map(other => other.y + other.height));
    });
    if (!layout.blocks.length) content = last ? '<w:p/>' : `<w:p><w:pPr>${properties(0, true)}</w:pPr></w:p>`;
    text += content; if (last) text += properties(layout.blocks.length ? zones[zoneOf(layout.blocks[layout.blocks.length - 1]!)]!.set : 0, first);
  });
  const heading = (level: number, size: number): string => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const names = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"', word = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
  return zipOffice({
    '[Content_Types].xml': contentTypes([['/word/document.xml', word + 'document.main+xml'], ['/word/styles.xml', word + 'styles+xml'], ['/word/numbering.xml', word + 'numbering+xml'], ['/word/settings.xml', word + 'settings+xml'], ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml']]),
    '_rels/.rels': relationships([{ id: 'rId1', type: 'officeDocument', target: 'word/document.xml' }, { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }]),
    'docProps/core.xml': coreProperties(title),
    'word/document.xml': `${HEAD}<w:document ${names}><w:body>${text}</w:body></w:document>`,
    'word/_rels/document.xml.rels': relationships(relations),
    'word/settings.xml': `${HEAD}<w:settings ${names}><w:defaultTabStop w:val="720"/><w:compat><w:doNotExpandShiftReturn/><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="${text.includes('w:val="both"') ? 14 : 15}"/></w:compat></w:settings>`,
    'word/numbering.xml': `${HEAD}<w:numbering ${names}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    'word/styles.xml': `${HEAD}<w:styles ${names}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${xml(family)}" w:hAnsi="${xml(family)}" w:eastAsia="${xml(family)}" w:cs="${xml(family)}"/><w:sz w:val="${Math.round(body * 2)}"/><w:szCs w:val="${Math.round(body * 2)}"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 36)}${heading(2, 28)}${heading(3, 24)}</w:styles>`,
    ...media
  });
}
