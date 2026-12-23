import { contentTypes, coreProperties, HEAD, relationships, xml, zipOffice } from './officeXml';
import { runsOf } from './docxWriter';
import { paragraphsOf, union, type Align, type Box, type Paragraph, type Segment } from './pageLayout';
import type { OfficePage } from './officeExport';

const names = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const group = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
/** Each page becomes a slide: its graphics as the background and its text as editable text boxes in the same places. */
export async function writePptx(pages: readonly OfficePage[], title: string): Promise<Blob> {
  const first = pages[0]!, most = 4032, shrink = Math.min(1, most / Math.max(first.width, first.height)), slide = { width: first.width * shrink, height: first.height * shrink };
  const emu = (points: number): number => Math.round(points * 12700), files: Record<string, string | Uint8Array> = {}, view = 'application/vnd.openxmlformats-officedocument.presentationml.';
  pages.forEach((page, index) => {
    // Pages of another size are fitted into the slide and centred.
    const scale = Math.min(slide.width / page.width, slide.height / page.height), dx = (slide.width - page.width * scale) / 2, dy = (slide.height - page.height * scale) / 2, number = index + 1, links = new Map<string, string>();
    let id = 1; const shapes: string[] = [];
    const frame = (box: Box, turn = 0): string => `<a:xfrm${turn ? ` rot="${Math.round(((turn % 360) + 360) % 360 * 60000)}"` : ''}><a:off x="${emu(box.x * scale + dx)}" y="${emu(box.y * scale + dy)}"/><a:ext cx="${Math.max(1, emu(box.width * scale))}" cy="${Math.max(1, emu(box.height * scale))}"/></a:xfrm>`;
    const textBox = (lines: readonly Segment[], area: Box, align: Align, size: number, turn = 0): void => {
      const gaps = lines.slice(1).map((line, i) => line.baseline - lines[i]!.baseline).filter(gap => gap > 0), spacing = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0, single = lines.length === 1;
      const runs = runsOf(lines), text = runs.map(item => {
        let link = ''; if (item.link) { let known = links.get(item.link); if (!known) { known = 'rIdLink' + links.size; links.set(item.link, known); } link = `<a:hlinkClick r:id="${known}"/>`; }
        return `<a:r><a:rPr lang="en-US" sz="${Math.max(100, Math.min(400000, Math.round(item.size * scale * 100)))}" b="${item.bold ? 1 : 0}" i="${item.italic ? 1 : 0}" dirty="0"><a:solidFill><a:srgbClr val="${item.color.toUpperCase()}"/></a:solidFill><a:latin typeface="${xml(item.font)}"/><a:cs typeface="${xml(item.font)}"/>${link}</a:rPr><a:t>${xml(item.text.replace(/\t/g, '    '))}</a:t></a:r>`;
      }).join('');
      if (!text) return;
      const slack = align === 'center' ? size * .6 : 0, box = { x: area.x - slack, y: area.y - size * .02, width: area.width + slack * 2 + (align === 'right' ? 0 : size * .5), height: area.height };
      shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${frame(box, turn)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="${single ? 'none' : 'square'}" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:noAutofit/></a:bodyPr><a:lstStyle/><a:p><a:pPr algn="${{ left: 'l', center: 'ctr', right: 'r', justify: 'just' }[align]}"${runs.filter(item => item.rtl).length > runs.length / 2 ? ' rtl="1"' : ''}>${spacing ? `<a:lnSpc><a:spcPts val="${Math.round(spacing * scale * 100)}"/></a:lnSpc>` : ''}</a:pPr>${text}</a:p></p:txBody></p:sp>`);
    };
    const paragraph = (item: Paragraph): void => {
      // Lists keep each line in place, because their marks stand outside the text.
      if (item.list && item.lines.length > 1 || item.lines.some(line => line.pieces.some(piece => piece.text.startsWith('\t')))) { for (const line of item.lines) { let part: Segment['pieces'] = []; const flush = (): void => { if (part.length) { const box = union(part); textBox([{ ...line, ...box, pieces: part }], box, 'left', item.size); part = []; } }; for (const piece of line.pieces) { if (piece.text.startsWith('\t')) { flush(); part.push({ ...piece, text: piece.text.slice(1) }); } else part.push(piece); } flush(); } return; }
      textBox(item.lines, item, item.align, item.size);
    };
    for (const block of page.layout.blocks) {
      if (block.kind === 'paragraph') paragraph(block);
      else if (block.kind === 'table') for (const row of block.rows) row.forEach((cell, c) => { if (cell.lines.length) for (const part of paragraphsOf([...cell.lines].sort((a, b) => a.baseline - b.baseline), { ...union(cell.lines), x: block.columns[c]!.x, width: block.columns.slice(c, c + (cell.span ?? 1)).reduce((sum, item) => sum + item.width, 0) }, page.body)) textBox(part.lines, part, cell.align, part.size); });
    }
    for (const item of page.rotated) {
      // PowerPoint turns a box around its middle, so the middle of the turned text is found first.
      const angle = item.angle * Math.PI / 180, cx = item.x + Math.cos(angle) * item.width / 2 + Math.sin(angle) * item.size * .35, cy = item.y + Math.sin(angle) * item.width / 2 - Math.cos(angle) * item.size * .35, box = { x: cx - item.width / 2, y: cy - item.size * .55, width: item.width, height: item.size * 1.1 };
      textBox([{ ...box, pieces: [{ ...item, ...box }], size: item.size, baseline: cy }], box, 'left', item.size, item.angle);
    }
    const image = page.background, relations = [{ id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }];
    if (image) { files[`ppt/media/page${number}.${image.type}`] = image.data; relations.push({ id: 'rId2', type: 'image', target: `../media/page${number}.${image.type}` }); }
    files[`ppt/slides/slide${number}.xml`] = `${HEAD}<p:sld ${names}><p:cSld><p:spTree>${group}${image ? `<p:pic><p:nvPicPr><p:cNvPr id="${++id}" name="Page background"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frame({ x: 0, y: 0, width: page.width, height: page.height })}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>` : ''}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    files[`ppt/slides/_rels/slide${number}.xml.rels`] = relationships([...relations, ...[...links].map(([target, key]) => ({ id: key, type: 'hyperlink', target, external: true }))]);
  });
  const colours = [['dk1', '000000'], ['lt1', 'FFFFFF'], ['dk2', '1D2645'], ['lt2', 'F1F2F8'], ['accent1', '544BD1'], ['accent2', '23805A'], ['accent3', 'D9730D'], ['accent4', '2866C8'], ['accent5', 'C5362F'], ['accent6', '56637B'], ['hlink', '2866C8'], ['folHlink', '544BD1']], fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', line = `<a:ln w="6350">${fill}</a:ln>`, effect = '<a:effectStyle><a:effectLst/></a:effectStyle>', font = '<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>';
  Object.assign(files, {
    '[Content_Types].xml': contentTypes([['/ppt/presentation.xml', view + 'presentation.main+xml'], ['/ppt/slideMasters/slideMaster1.xml', view + 'slideMaster+xml'], ['/ppt/slideLayouts/slideLayout1.xml', view + 'slideLayout+xml'], ['/ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'], ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'], ...pages.map((_, i): [string, string] => [`/ppt/slides/slide${i + 1}.xml`, view + 'slide+xml'])]),
    '_rels/.rels': relationships([{ id: 'rId1', type: 'officeDocument', target: 'ppt/presentation.xml' }, { id: 'rId2', type: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', target: 'docProps/core.xml' }]),
    'docProps/core.xml': coreProperties(title),
    'ppt/presentation.xml': `${HEAD}<p:presentation ${names}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst><p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${Math.max(914400, emu(slide.width))}" cy="${Math.max(914400, emu(slide.height))}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': relationships([...pages.map((_, i) => ({ id: 'rId' + (i + 1), type: 'slide', target: `slides/slide${i + 1}.xml` })), { id: 'rIdMaster', type: 'slideMaster', target: 'slideMasters/slideMaster1.xml' }, { id: 'rIdTheme', type: 'theme', target: 'theme/theme1.xml' }]),
    'ppt/slideMasters/slideMaster1.xml': `${HEAD}<p:sldMaster ${names}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${group}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': relationships([{ id: 'rId1', type: 'slideLayout', target: '../slideLayouts/slideLayout1.xml' }, { id: 'rId2', type: 'theme', target: '../theme/theme1.xml' }]),
    'ppt/slideLayouts/slideLayout1.xml': `${HEAD}<p:sldLayout ${names} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${group}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': relationships([{ id: 'rId1', type: 'slideMaster', target: '../slideMasters/slideMaster1.xml' }]),
    'ppt/theme/theme1.xml': `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="DocFlow"><a:themeElements><a:clrScheme name="DocFlow">${colours.map(([key, value]) => `<a:${key}><a:srgbClr val="${value}"/></a:${key}>`).join('')}</a:clrScheme><a:fontScheme name="DocFlow"><a:majorFont>${font}</a:majorFont><a:minorFont>${font}</a:minorFont></a:fontScheme><a:fmtScheme name="DocFlow"><a:fillStyleLst>${fill.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fill.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
  });
  return zipOffice(files);
}
