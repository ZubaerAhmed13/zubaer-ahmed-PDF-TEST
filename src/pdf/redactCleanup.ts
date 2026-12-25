import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFObject, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream } from 'pdf-lib';
import type { Area } from './redactPdfium';

const name = (value: string): PDFName => PDFName.of(value);
const textOf = (value: PDFObject | undefined): string => value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : '';
const plain = (value: string): string => value.replace(/\s+/g, ' ').toLocaleLowerCase();
export interface CleanupReport { comments: number; fields: number; properties: boolean; attachments: number; scripts: number; bookmarks: number }

/** Pictures, groups and page contents that several pages share get their own copy, so a mark changes only its own page. */
export function separatePages(doc: PDFDocument, pages: readonly number[]): boolean {
  const context = doc.context, all = doc.getPages(), used = new Map<string, Set<number>>();
  const resourcesOf = (index: number): PDFDict | undefined => { const value = all[index]!.node.Resources(); return value instanceof PDFDict ? value : undefined; };
  const walk = (resources: PDFDict | undefined, index: number, seen: Set<string>): void => {
    const objects = resources?.lookup(name('XObject')); if (!(objects instanceof PDFDict)) return;
    for (const [, ref] of objects.entries()) {
      if (!(ref instanceof PDFRef) || seen.has(ref.toString())) continue; seen.add(ref.toString());
      used.set(ref.toString(), (used.get(ref.toString()) ?? new Set()).add(index));
      const stream = context.lookup(ref); if (stream instanceof PDFStream) { const inner = stream.dict.lookup(name('Resources')); if (inner instanceof PDFDict) walk(inner, index, seen); }
    }
  };
  const contentUse = new Map<string, number>(), contentsOf = (index: number): PDFRef[] => { const raw = all[index]!.node.get(name('Contents')), value = raw instanceof PDFRef ? context.lookup(raw) : raw; return value instanceof PDFArray ? value.asArray().filter((item): item is PDFRef => item instanceof PDFRef) : raw instanceof PDFRef ? [raw] : []; };
  all.forEach((_, index) => { walk(resourcesOf(index), index, new Set()); for (const ref of contentsOf(index)) contentUse.set(ref.toString(), (contentUse.get(ref.toString()) ?? 0) + 1); });
  const copyStream = (stream: PDFStream): PDFRef => context.register(PDFRawStream.of(stream.dict.clone(context), stream instanceof PDFRawStream ? stream.contents : stream.getContents()));
  let changed = false;
  const own = (resources: PDFDict, depth: number): PDFDict => {
    const copy = resources.clone(context), objects = resources.lookup(name('XObject')); if (!(objects instanceof PDFDict) || depth > 8) return copy;
    const next = objects.clone(context);
    for (const [key, ref] of objects.entries()) {
      if (!(ref instanceof PDFRef) || (used.get(ref.toString())?.size ?? 0) < 2) continue;
      const stream = context.lookup(ref); if (!(stream instanceof PDFStream)) continue;
      const twin = copyStream(stream), dict = (context.lookup(twin) as PDFStream).dict, inner = stream.dict.lookup(name('Resources'));
      if (inner instanceof PDFDict) dict.set(name('Resources'), own(inner, depth + 1));
      const mask = stream.dict.get(name('SMask')); if (mask instanceof PDFRef) { const source = context.lookup(mask); if (source instanceof PDFStream) dict.set(name('SMask'), copyStream(source)); }
      next.set(key, twin); changed = true;
    }
    copy.set(name('XObject'), next); return copy;
  };
  for (const page of pages) {
    const node = all[page - 1]!.node, resources = resourcesOf(page - 1), before: boolean = changed; changed = false;
    if (resources) { const copy = own(resources, 0); if (changed) node.set(name('Resources'), copy); }
    const refs = contentsOf(page - 1); if (refs.some(ref => contentUse.get(ref.toString())! > 1)) { node.set(name('Contents'), context.obj(refs.map(ref => { const stream = context.lookup(ref); return stream instanceof PDFStream ? copyStream(stream) : ref; }))); changed = true; }
    changed ||= before;
  }
  return changed;
}

/** When the engine writes a changed group, it applies the group's own shift or scale twice. A group without one is written correctly, so the shift moves into its contents. */
export function settleGroups(doc: PDFDocument, pages: readonly number[]): boolean {
  const context = doc.context, seen = new Set<string>(); let changed = false;
  const numbers = (value: PDFObject | undefined, count: number): number[] | null => { const list = value instanceof PDFArray && value.size() === count ? value.asArray().map(item => context.lookup(item)) : []; return list.length && list.every(item => item instanceof PDFNumber) ? list.map(item => (item as PDFNumber).asNumber()) : null; };
  const walk = (resources: PDFObject | undefined, depth: number): void => {
    const objects = resources instanceof PDFDict ? resources.lookup(name('XObject')) : undefined; if (!(objects instanceof PDFDict) || depth > 30) return;
    for (const [, ref] of objects.entries()) {
      const stream = context.lookup(ref); if (!(stream instanceof PDFStream) || stream.dict.lookup(name('Subtype')) !== name('Form')) continue;
      if (!(ref instanceof PDFRef) || seen.has(ref.toString())) continue; seen.add(ref.toString());
      walk(stream.dict.lookup(name('Resources')), depth + 1);
      const matrix = numbers(stream.dict.lookup(name('Matrix')), 6), box = numbers(stream.dict.lookup(name('BBox')), 4); if (!matrix || !box || matrix.join() === '1,0,0,1,0,0' || !(stream instanceof PDFRawStream)) continue;
      const [a, b, c, d, e, f] = matrix as [number, number, number, number, number, number], [x1, y1, x2, y2] = box as [number, number, number, number], corners = [[x1, y1], [x2, y1], [x1, y2], [x2, y2]].map(([x, y]) => [a * x! + c * y! + e, b * x! + d * y! + f]), xs = corners.map(point => point[0]!), ys = corners.map(point => point[1]!);
      let inner: Uint8Array; try { inner = decodePDFRawStream(stream).decode(); } catch { continue; }
      // The old edge stays as a cut, because a turned group is larger than its new box.
      const encode = (text: string): Uint8Array => new TextEncoder().encode(text), parts = [encode(`q ${matrix.map(value => +value.toFixed(6)).join(' ')} cm ${x1} ${y1} ${x2 - x1} ${y2 - y1} re W n\n`), inner, encode('\nQ')], contents = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { contents.set(part, at); at += part.length; }
      const dict = stream.dict.clone(context); for (const key of ['Filter', 'DecodeParms', 'Length']) dict.delete(name(key));
      dict.set(name('Matrix'), context.obj([1, 0, 0, 1, 0, 0])); dict.set(name('BBox'), context.obj([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)])); context.assign(ref, PDFRawStream.of(dict, contents)); changed = true;
    }
  };
  for (const page of pages) walk(doc.getPage(page - 1).node.Resources(), 0);
  return changed;
}

/** Removes everything outside the page picture that could still hold the marked content. */
export function cleanAfterRedaction(doc: PDFDocument, marks: ReadonlyMap<number, Area[]>, removed: readonly string[], sanitize: boolean): CleanupReport {
  const { context, catalog } = doc, report: CleanupReport = { comments: 0, fields: 0, properties: false, attachments: 0, scripts: 0, bookmarks: 0 };
  const secrets = [...new Set(removed.map(plain).filter(text => text.length >= 3))], leaks = (text: string): boolean => { const value = plain(text); return !!value && secrets.some(secret => value.includes(secret)); };
  const marked = new Set([...marks.keys()].map(number => doc.getPage(number - 1).ref.toString()));
  // Comments, links and form fields that a mark touches.
  const gone = new Set<string>(), fieldRoots = new Set<PDFDict>();
  for (const [number, areas] of marks) {
    const node = doc.getPage(number - 1).node, list = node.Annots(); node.delete(name('Thumb')); if (!list) continue;
    for (const entry of list.asArray()) {
      const dict = context.lookup(entry), box = dict instanceof PDFDict ? dict.lookup(name('Rect')) : undefined; if (!(dict instanceof PDFDict) || !(box instanceof PDFArray)) continue;
      const { x, y, width, height } = box.asRectangle(); if (!areas.some(area => x < area.right && x + width > area.left && y < area.top && y + height > area.bottom)) continue;
      if (entry instanceof PDFRef) gone.add(entry.toString());
      if (dict.lookup(name('Subtype')) === name('Widget')) { let root = dict; for (let i = 0; i < 20 && !root.has(name('T')); i++) { const parent = root.lookup(name('Parent')); if (!(parent instanceof PDFDict)) break; root = parent; } fieldRoots.add(root); report.fields++; } else { dict.set(name('DocFlowGone'), context.obj(true)); if (dict.lookup(name('Subtype')) !== name('Popup')) report.comments++; }
    }
  }
  // A field keeps the same value everywhere it is shown, so all of its places go.
  const widgets = (field: PDFDict, depth = 0): void => { field.set(name('DocFlowGone'), context.obj(true)); const kids = field.lookup(name('Kids')); if (depth < 20 && kids instanceof PDFArray) for (const kid of kids.asArray()) { const dict = context.lookup(kid); if (dict instanceof PDFDict) widgets(dict, depth + 1); } };
  fieldRoots.forEach(field => widgets(field));
  const dead = (entry: PDFObject): boolean => { const dict = context.lookup(entry); return dict instanceof PDFDict && dict.has(name('DocFlowGone')); };
  if (gone.size || fieldRoots.size || report.comments) {
    // Answers to a removed comment and its text window follow it.
    for (let again = true; again;) { again = false; for (const page of doc.getPages()) for (const entry of page.node.Annots()?.asArray() ?? []) { const dict = context.lookup(entry); if (!(dict instanceof PDFDict) || dict.has(name('DocFlowGone'))) continue; for (const key of ['IRT', 'Parent']) { const other = dict.get(name(key)); if (other && dead(other) && !(key === 'Parent' && dict.lookup(name('Subtype')) === name('Widget'))) { dict.set(name('DocFlowGone'), context.obj(true)); again = true; } } } }
    const strip = (array: PDFArray): void => { for (let i = array.size() - 1; i >= 0; i--) if (dead(array.get(i))) array.remove(i); };
    for (const page of doc.getPages()) { const list = page.node.Annots(); if (list) strip(list); }
    const fields = (list: PDFObject | undefined, depth: number): void => { if (!(list instanceof PDFArray) || depth > 20) return; strip(list); for (const entry of list.asArray()) { const dict = context.lookup(entry); if (dict instanceof PDFDict) fields(dict.lookup(name('Kids')), depth + 1); } };
    const form = catalog.lookup(name('AcroForm')); if (form instanceof PDFDict) { fields(form.lookup(name('Fields')), 0); fields(form.lookup(name('CO')), 0); }
  }
  const form = catalog.lookup(name('AcroForm')); if (form instanceof PDFDict) form.delete(name('XFA'));
  // Replacement text for screen readers can repeat removed words.
  const structure = catalog.lookup(name('StructTreeRoot')); if (structure instanceof PDFDict) {
    const seen = new Set<PDFDict>(), stack: { dict: PDFDict; page: string | null }[] = [{ dict: structure, page: null }];
    while (stack.length) {
      const { dict, page: inherited } = stack.pop()!; if (seen.has(dict)) continue; seen.add(dict);
      const own = dict.get(name('Pg')), page = own instanceof PDFRef ? own.toString() : inherited;
      for (const key of ['ActualText', 'Alt', 'E', 'T']) { const text = textOf(dict.lookup(name(key))); if (text && (!page || marked.has(page) || leaks(text))) dict.delete(name(key)); }
      const kids = dict.lookup(name('K')); for (const kid of kids instanceof PDFArray ? kids.asArray() : kids ? [kids] : []) { const item = context.lookup(kid); if (item instanceof PDFDict && item.lookup(name('Type')) !== name('MCR') && item.lookup(name('Type')) !== name('OBJR')) stack.push({ dict: item, page }); }
    }
  }
  const outlines = catalog.lookup(name('Outlines')); if (outlines instanceof PDFDict) {
    const seen = new Set<PDFDict>(), stack = [outlines.lookup(name('First'))];
    while (stack.length) { const item = stack.pop(); if (!(item instanceof PDFDict) || seen.has(item)) continue; seen.add(item); stack.push(item.lookup(name('First')), item.lookup(name('Next'))); if (leaks(textOf(item.lookup(name('Title'))))) { item.set(name('Title'), PDFHexString.fromText('Redacted')); report.bookmarks++; } }
  }
  const info = context.lookup(context.trailerInfo.Info); let clear = sanitize;
  if (info instanceof PDFDict) for (const [, value] of info.entries()) if (leaks(textOf(context.lookup(value)))) clear = true;
  if (clear) { report.properties = true; delete context.trailerInfo.Info; }
  const metadata = catalog.lookup(name('Metadata')); if (metadata && (clear || secrets.length)) { catalog.delete(name('Metadata')); report.properties = true; }
  if (sanitize) {
    const names = catalog.lookup(name('Names')), leaves = (node: PDFObject | undefined, depth = 0): number => { if (!(node instanceof PDFDict) || depth > 20) return 0; const own = node.lookup(name('Names')), kids = node.lookup(name('Kids')); return (own instanceof PDFArray ? own.size() / 2 : 0) + (kids instanceof PDFArray ? kids.asArray().reduce<number>((sum, kid) => sum + leaves(context.lookup(kid), depth + 1), 0) : 0); };
    if (names instanceof PDFDict) { report.attachments += leaves(names.lookup(name('EmbeddedFiles'))); report.scripts += leaves(names.lookup(name('JavaScript'))); names.delete(name('EmbeddedFiles')); names.delete(name('JavaScript')); }
    const open = catalog.lookup(name('OpenAction')); if (open instanceof PDFDict && open.lookup(name('S')) === name('JavaScript')) { catalog.delete(name('OpenAction')); report.scripts++; }
    for (const key of ['AA', 'PieceInfo', 'AF', 'Collection', 'SpiderInfo']) catalog.delete(name(key));
    for (const page of doc.getPages()) {
      for (const key of ['AA', 'PieceInfo', 'Metadata', 'Thumb', 'AF']) page.node.delete(name(key));
      const list = page.node.Annots(); if (list) for (let i = list.size() - 1; i >= 0; i--) { const dict = context.lookup(list.get(i)); if (dict instanceof PDFDict && dict.lookup(name('Subtype')) === name('FileAttachment')) { list.remove(i); report.attachments++; } }
    }
    for (const [, object] of context.enumerateIndirectObjects()) { const dict = object instanceof PDFStream ? object.dict : object; if (dict instanceof PDFDict && dict !== catalog) { dict.delete(name('PieceInfo')); const type = dict.lookup(name('Subtype')); if (object instanceof PDFStream && (type === name('Image') || type === name('Form'))) dict.delete(name('Metadata')); } }
  }
  dropUnused(doc); return report;
}

/** Objects that nothing points to would still be written to the file. */
export function dropUnused(doc: PDFDocument): number {
  const { context } = doc, reached = new Set<string>(), stack: PDFObject[] = [context.trailerInfo.Root, context.trailerInfo.Info].filter((value): value is PDFObject => !!value);
  while (stack.length) {
    const value = stack.pop()!;
    if (value instanceof PDFRef) { const key = value.toString(); if (reached.has(key)) continue; reached.add(key); const target = context.lookup(value); if (target) stack.push(target); }
    else if (value instanceof PDFArray) stack.push(...value.asArray());
    else if (value instanceof PDFDict) for (const [, item] of value.entries()) stack.push(item);
    else if (value instanceof PDFStream) for (const [, item] of value.dict.entries()) stack.push(item);
  }
  let count = 0; for (const [ref] of context.enumerateIndirectObjects()) if (!reached.has(ref.toString())) { context.delete(ref); count++; }
  return count;
}
