import { contentTypes, coreProperties, HEAD, relationships, xml, zipOffice } from './officeXml';
import { paragraphsOf, union, type Block, type Cell, type Paragraph, type Piece, type Segment, type Table } from './pageLayout';
import type { OfficePage } from './officeExport';

const twips = (points: number): number => Math.round(points * 20), emu = (points: number): number => Math.round(points * 12700);
const listMark = /^\s*[•◦▪‣·●○■□–—*➢➤✓✔-]\s*/u;
type Run = Omit<Piece, 'x' | 'y' | 'width' | 'height'>;
/** Text of several lines as one flow: line ends become spaces and divided words are joined. */
export function runsOf(lines: readonly Segment[], strip?: RegExp): Run[] {
  const runs: Run[] = [];
  const add = (piece: Piece, text: string): void => {
    const last = runs[runs.length - 1];
    if (last && last.font === piece.font && Math.abs(last.size - piece.size) < .3 && last.bold === piece.bold && last.italic === piece.italic && last.color === piece.color && last.link === piece.link && last.back === piece.back && last.rtl === piece.rtl) last.text += text;
    else runs.push({ text, font: piece.font, size: piece.size, bold: piece.bold, italic: piece.italic, color: piece.color, ...(piece.link ? { link: piece.link } : {}), ...(piece.back ? { back: piece.back } : {}), ...(piece.rtl ? { rtl: true } : {}) });
  };
  lines.forEach((line, index) => {
    const joined = runs[runs.length - 1];
    if (index && joined) {
      if (/\p{L}-$/u.test(joined.text) && /^\p{Ll}/u.test(line.pieces[0]?.text ?? '')) joined.text = joined.text.slice(0, -1);
      else if (!/\s$/.test(joined.text)) joined.text += ' ';
    }
    line.pieces.forEach(piece => add(piece, (piece.space ? ' ' : '') + piece.text));
  });
  if (strip) for (const run of runs) { const before = run.text; run.text = run.text.replace(strip, ''); if (run.text) { run.text = run.text.replace(/^\s+/, ''); break; } if (before.trim() && !run.text) continue; }
  const list = runs.filter(run => run.text); for (const run of list) run.text = run.text.replace(/[^\S\t]+/g, ' ');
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
    const size = Math.max(2, Math.round(item.size * 2)), properties = `${item.font !== family ? `<w:rFonts w:ascii="${xml(item.font)}" w:hAnsi="${xml(item.font)}" w:cs="${xml(item.font)}"/>` : ''}${item.bold ? '<w:b/><w:bCs/>' : '<w:b w:val="0"/>'}${item.italic ? '<w:i/><w:iCs/>' : ''}<w:color w:val="${item.color}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${item.link ? '<w:u w:val="single"/>' : ''}${item.back ? `<w:shd w:val="clear" w:color="auto" w:fill="${item.back}"/>` : ''}${item.rtl ? '<w:rtl/>' : ''}`;
    const text = `<w:r><w:rPr>${properties}</w:rPr>${item.text.split('\t').map(part => part ? `<w:t xml:space="preserve">${xml(part)}</w:t>` : '').join('<w:tab/>')}</w:r>`;
    if (!item.link) return text;
    let id = links.get(item.link); if (!id) { id = 'rIdLink' + links.size; links.set(item.link, id); relations.push({ id, type: 'hyperlink', target: item.link, external: true }); }
    return `<w:hyperlink r:id="${id}">${text}</w:hyperlink>`;
  };
  const columnBreak = '<w:r><w:br w:type="column"/></w:r>';
  const paragraph = (item: Paragraph, before: number, section = '', newColumn = false): string => {
    const gaps = item.lines.slice(1).map((line, i) => line.baseline - item.lines[i]!.baseline), ratio = gaps.length ? Math.max(.9, Math.min(2.6, gaps.reduce((a, b) => a + b, 0) / gaps.length / (item.size * 1.15))) : 1;
    const bullet = item.list === 'bullet', runs = runsOf(item.lines, bullet ? listMark : undefined), rtl = runs.filter(part => part.rtl).length > runs.length / 2;
    const align = { left: rtl ? 'right' : '', center: 'center', right: rtl ? 'left' : 'right', justify: 'both' }[item.align];
    const tabs = !item.list && item.lines.length === 1 ? item.lines[0]!.pieces.filter(piece => piece.text.startsWith('\t')).map(piece => `<w:tab w:val="left" w:pos="${twips(piece.x - item.x + item.indent)}"/>`).join('') : '';
    let indent = '';
    if (item.list) { const mark = item.lines[0]!.pieces.find(piece => piece.text.startsWith('\t')), hang = Math.max(12, Math.min(40, item.first < -4 ? -item.first : mark ? mark.x - item.lines[0]!.x : item.size * 1.5)), left = Math.max(0, item.indent + item.first) + hang; indent = `<w:ind w:left="${twips(left)}" w:hanging="${twips(hang)}"/>`; }
    else if (item.indent > 3 || Math.abs(item.first) > 3) indent = `<w:ind w:left="${twips(item.indent)}"${item.first > 3 ? ` w:firstLine="${twips(item.first)}"` : item.first < -3 ? ` w:hanging="${twips(-item.first)}"` : ''}/>`;
    return `<w:p><w:pPr>${item.heading ? `<w:pStyle w:val="Heading${item.heading}"/>` : ''}${item.heading ? '<w:keepNext/>' : ''}${bullet ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ''}${tabs ? `<w:tabs>${tabs}</w:tabs>` : ''}${rtl ? '<w:bidi/>' : ''}<w:spacing w:before="${twips(before)}" w:after="0" w:line="${Math.round(240 * ratio)}" w:lineRule="auto"/>${indent}${align ? `<w:jc w:val="${align}"/>` : ''}${section}</w:pPr>${newColumn ? columnBreak : ''}${runs.map(run).join('')}</w:p>`;
  };
  const cell = (item: Cell, width: number, columnX: number, columnWidth: number, ruled: boolean): string => {
    const parts = item.lines.length ? paragraphsOf([...item.lines].sort((a, b) => a.baseline - b.baseline), { ...union(item.lines), x: columnX + 3, width: Math.max(4, columnWidth - 6) }, body) : [];
    parts.forEach(part => { part.align = item.align; part.indent = 0; part.first = 0; delete part.heading; });
    return `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${item.span ? `<w:gridSpan w:val="${item.span}"/>` : ''}${ruled ? '' : '<w:noWrap w:val="0"/>'}</w:tcPr>${parts.length ? parts.map((part, i) => paragraph(part, i ? Math.max(0, part.y - (parts[i - 1]!.y + parts[i - 1]!.height)) : 0)).join('') : '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr></w:p>'}</w:tc>`;
  };
  const table = (item: Table, left: number): string => {
    const widths = item.columns.map(column => Math.max(60, twips(column.width))), border = item.ruled ? ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('') : '';
    return `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblInd w:w="${twips(Math.max(0, item.x - left))}" w:type="dxa"/>${border ? `<w:tblBorders>${border}</w:tblBorders>` : ''}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="70" w:type="dxa"/><w:right w:w="70" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map(width => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${item.rows.map((row, r) => `<w:tr><w:trPr><w:trHeight w:val="${twips(Math.max(4, item.heights[r]! - 1))}" w:hRule="atLeast"/></w:trPr>${row.map((entry, c) => { if (row.slice(0, c).some((other, o) => o + (other.span ?? 1) > c)) return ''; const covered = item.columns.slice(c, c + (entry.span ?? 1)); return cell(entry, widths.slice(c, c + (entry.span ?? 1)).reduce((a, b) => a + b, 0), item.columns[c]!.x, covered.reduce((sum, column) => sum + column.width, 0), item.ruled); }).join('')}</w:tr>`).join('')}</w:tbl>`;
  };
  const drawing = (page: OfficePage, index: number, before: number, origin: number, width: number, section: string, newColumn: boolean): string => {
    const image = page.pictures[index]!, number = ++images, name = `image${number}.${image.type}`; media[`word/media/${name}`] = image.data; relations.push({ id: 'rIdImage' + number, type: 'image', target: 'media/' + name });
    const scale = Math.min(1, width / image.box.width), w = emu(image.box.width * scale), h = emu(image.box.height * scale), left = image.box.x - origin, free = width - image.box.width * scale, centered = left > 12 && Math.abs(left - free / 2) < 14;
    return `<w:p><w:pPr><w:spacing w:before="${twips(before)}" w:after="0"/>${centered ? '<w:jc w:val="center"/>' : left > 6 ? `<w:ind w:left="${twips(Math.max(0, Math.min(left, free)))}"/>` : ''}${section}</w:pPr>${newColumn ? columnBreak : ''}<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="${number}" name="Picture ${number}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${number}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImage${number}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  };
  let text = '';
  pages.forEach((page, index) => {
    const { layout } = page, left = Math.max(18, Math.min(layout.left, page.width * .4)), rightSide = Math.max(18, Math.min(page.width - layout.right, Math.max(left, 42))), top = Math.max(18, Math.min(layout.top, page.height * .5)), low = Math.max(14, Math.min(40, (page.height - layout.bottom) * .7));
    const { zones } = layout, pageLeft = Math.min(left, ...zones.map(zone => zone.x)), last = index === pages.length - 1, zoneOf = (block: Block): number => block.zone ?? 0;
    const cols = (set: number): string => {
      const list = zones.filter(zone => zone.set === set), ends: { x: number; to: number }[] = []; if (!set) return '';
      for (const zone of list) { const known = ends[zone.column]; if (known) { known.x = Math.min(known.x, zone.x); known.to = Math.max(known.to, zone.x + zone.width); } else ends[zone.column] = { x: zone.x, to: zone.x + zone.width }; }
      const filled = ends.filter(Boolean); if (filled.length < 2) return '';
      return `<w:cols w:num="${filled.length}" w:equalWidth="0">${filled.map((end, i) => { const next = filled[i + 1]; return `<w:col w:w="${twips(end.to - end.x + 1)}"${next ? ` w:space="${Math.max(40, twips(next.x - end.to - 1))}"` : ''}/>`; }).join('')}</w:cols>`;
    };
    const properties = (set: number, first: boolean): string => `<w:sectPr>${index || !first ? `<w:type w:val="${first ? 'nextPage' : 'continuous'}"/>` : ''}<w:pgSz w:w="${twips(page.width)}" w:h="${twips(page.height)}"${page.width > page.height ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${twips(top)}" w:right="${twips(rightSide)}" w:bottom="${twips(low)}" w:left="${twips(pageLeft)}" w:header="360" w:footer="360" w:gutter="0"/>${cols(set)}</w:sectPr>`;
    let end = layout.top, first = true, content = '';
    layout.blocks.forEach((block, i) => {
      const zone = zones[zoneOf(block)]!, before = layout.blocks[i - 1], after = layout.blocks[i + 1], previous = before && zones[zoneOf(before)], next = after && zones[zoneOf(after)];
      const newColumn = !!previous && previous.set === zone.set && zone.set > 0 && previous.column !== zone.column, sectionEnds = !!next && next.set !== zone.set;
      if (newColumn || previous && previous.set !== zone.set && zone.set) end = Math.max(newColumn ? 0 : end, zone.top);
      const gap = block.y >= end - 4 ? Math.max(0, Math.min(200, block.y - end)) : 6; end = newColumn || block.y >= end - 4 ? block.y + block.height : Math.max(end, block.y + block.height);
      // The settings of a section stand in its last paragraph; the last section of the document follows the text.
      let section = ''; if (sectionEnds || !after && !last) { section = properties(zone.set, first); first = false; }
      // Space above columns is given to the text before them, because programs ignore it at the top of a section.
      const tail = sectionEnds && next.set ? Math.max(0, Math.min(300, next.top - block.y - block.height)) : 0, spaced = (part: string): string => tail > 1 ? part.replace(/(.*)w:after="0"/s, `$1w:after="${twips(tail)}"`) : part;
      if (block.kind === 'paragraph') content += spaced(paragraph(block, gap, section, newColumn));
      else if (block.kind === 'picture') content += spaced(drawing(page, block.index, gap, zone.x, zone.set ? zone.width : page.width - pageLeft - rightSide, section, newColumn));
      else content += (gap > 3 || newColumn ? `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="${twips(Math.max(1, gap))}" w:lineRule="exact"/></w:pPr>${newColumn ? columnBreak : ''}</w:p>` : '') + table(block, zone.x) + `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${section}</w:pPr></w:p>`;
      if (sectionEnds && zone.set) end = Math.max(...layout.blocks.filter(other => zones[zoneOf(other)]!.set === zone.set).map(other => other.y + other.height));
    });
    if (!layout.blocks.length) content = last ? '<w:p/>' : `<w:p><w:pPr>${properties(0, true)}</w:pPr></w:p>`;
    text += content; if (last) text += properties(layout.blocks.length ? zones[zoneOf(layout.blocks[layout.blocks.length - 1]!)]!.set : 0, first);
  });
  const heading = (level: number, size: number): string => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const names = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"', word = 'application/vnd.openxmlformats-officedocument.wordprocessingml.';
  return zipOffice({
    '[Content_Types].xml': contentTypes([['/word/document.xml', word + 'document.main+xml'], ['/word/styles.xml', word + 'styles+xml'], ['/word/numbering.xml', word + 'numbering+xml'], ['/word/settings.xml', word + 'settings+xml'], ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml']]),
    '_rels/.rels': relationships([{ id: 'rId1', type: 'officeDocument', target: 'word/document.xml' }, { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }]),
    'docProps/core.xml': coreProperties(title),
    'word/document.xml': `${HEAD}<w:document ${names}><w:body>${text}</w:body></w:document>`,
    'word/_rels/document.xml.rels': relationships(relations),
    'word/settings.xml': `${HEAD}<w:settings ${names}><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
    'word/numbering.xml': `${HEAD}<w:numbering ${names}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="360" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    'word/styles.xml': `${HEAD}<w:styles ${names}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${xml(family)}" w:hAnsi="${xml(family)}" w:eastAsia="${xml(family)}" w:cs="${xml(family)}"/><w:sz w:val="${Math.round(body * 2)}"/><w:szCs w:val="${Math.round(body * 2)}"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading(1, 36)}${heading(2, 28)}${heading(3, 24)}</w:styles>`,
    ...media
  });
}
