import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFNumber, PDFObject, PDFObjectCopier, PDFPageLeaf, PDFRef, PDFStream, PDFString, type PDFContext } from 'pdf-lib';
import { dropUnused } from './redactCleanup';

/**
 * Puts the pages of one or more PDFs together. Bookmarks, links, form fields, attached files, layers and page labels follow their pages.
 * Nothing of a page that is left out may stay in the file, not even when another page links to it.
 */
const name = (value: string): PDFName => PDFName.of(value);
const isNothing = (value: PDFObject | undefined): boolean => value === undefined || value === PDFNull;
const dictOf = (context: PDFContext, value: PDFObject | undefined): PDFDict | undefined => { const item = value && context.lookup(value); return item instanceof PDFDict ? item : undefined; };
const arrayOf = (context: PDFContext, value: PDFObject | undefined): PDFArray | undefined => { const item = value && context.lookup(value); return item instanceof PDFArray ? item : undefined; };
const textOf = (value: PDFObject | undefined): string | undefined => value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : value instanceof PDFName ? value.decodeText() : undefined;
const key = (value: PDFObject | undefined): string => value instanceof PDFRef ? value.toString() : '';

/* Name and number trees */
function treeEntries(context: PDFContext, root: PDFObject | undefined, kind: 'Names' | 'Nums'): [PDFObject, PDFObject][] {
  const list: [PDFObject, PDFObject][] = [], seen = new Set<PDFDict>(), walk = (value: PDFObject | undefined): void => {
    const node = dictOf(context, value); if (!node || seen.has(node)) return; seen.add(node);
    const own = arrayOf(context, node.get(name(kind))); if (own) for (let i = 0; i + 1 < own.size(); i += 2) list.push([context.lookup(own.get(i))!, own.get(i + 1)]);
    for (const kid of arrayOf(context, node.get(name('Kids')))?.asArray() ?? []) walk(kid);
  };
  walk(root); return list;
}
function writeTree(context: PDFContext, entries: [PDFObject, PDFObject][], kind: 'Names' | 'Nums'): PDFRef {
  const sorted = [...entries].sort(([a], [b]) => kind === 'Nums' ? (a as PDFNumber).asNumber() - (b as PDFNumber).asNumber() : (textOf(a) ?? '') < (textOf(b) ?? '') ? -1 : 1), list = PDFArray.withContext(context);
  for (const [entry, value] of sorted) { list.push(entry); list.push(value); } return context.register(context.obj({ [kind]: list }));
}

/* Destinations */
const explicit = new WeakSet<PDFDocument>();
/** Links can name their destination. Inside the document that name becomes the page itself, so that it survives in another file. */
function makeExplicit(doc: PDFDocument): void {
  if (explicit.has(doc)) return; explicit.add(doc);
  const { context, catalog } = doc, names = new Map<string, PDFArray>(), pages = doc.getPages().map(page => page.ref);
  const target = (value: PDFObject | undefined): PDFArray | undefined => { const item = value && context.lookup(value); return item instanceof PDFArray ? item : item instanceof PDFDict ? arrayOf(context, item.get(name('D'))) : undefined; };
  for (const [entry, value] of dictOf(context, catalog.get(name('Dests')))?.entries() ?? []) { const found = target(value); if (found) names.set(entry.decodeText(), found); }
  for (const [entry, value] of treeEntries(context, dictOf(context, catalog.get(name('Names')))?.get(name('Dests')), 'Names')) { const found = target(value), text = textOf(entry); if (found && text !== undefined) names.set(text, found); }
  const settle = (dict: PDFDict, field: string): void => {
    const value = dict.get(name(field)) && context.lookup(dict.get(name(field))), text = textOf(value); let list = value instanceof PDFArray ? value : text === undefined ? undefined : names.get(text); if (!list) return;
    // Some programs write the number of the page.
    const first = list.size() ? context.lookup(list.get(0)) : undefined; if (first instanceof PDFNumber && pages[first.asNumber()]) { list = list.clone(context); list.set(0, pages[first.asNumber()]!); }
    dict.set(name(field), list.clone(context));
  };
  const both = (dict: PDFDict): void => { settle(dict, 'Dest'); const action = dictOf(context, dict.get(name('A'))); if (action?.lookup(name('S')) === name('GoTo')) settle(action, 'D'); };
  for (const page of doc.getPages()) for (const entry of page.node.Annots()?.asArray() ?? []) { const dict = dictOf(context, entry); if (dict) both(dict); }
  const seen = new Set<PDFDict>(), stack = [dictOf(context, dictOf(context, catalog.get(name('Outlines')))?.get(name('First')))]; while (stack.length) { const item = stack.pop(); if (!item || seen.has(item)) continue; seen.add(item); both(item); stack.push(dictOf(context, item.get(name('First'))), dictOf(context, item.get(name('Next')))); }
  const open = dictOf(context, catalog.get(name('OpenAction'))); if (open?.lookup(name('S')) === name('GoTo')) settle(open, 'D');
}
/** The page that an item leads to: a page, one that is gone, or nothing inside this document. */
function leadsTo(context: PDFContext, item: PDFDict): PDFObject | undefined {
  const own = arrayOf(context, item.get(name('Dest'))), action = dictOf(context, item.get(name('A'))), list = own ?? (action?.lookup(name('S')) === name('GoTo') ? arrayOf(context, action.get(name('D'))) : undefined);
  return list?.size() ? list.get(0) : undefined;
}

/* Page tree */
function setPages(doc: PDFDocument, pages: readonly PDFRef[]): void {
  const { context, catalog } = doc, root = catalog.get(name('Pages')) as PDFRef, tree = context.lookup(root, PDFDict), list = PDFArray.withContext(context);
  for (const ref of pages) {
    const leaf = context.lookup(ref) as PDFPageLeaf;
    for (const entry of PDFPageLeaf.InheritableEntries) if (!leaf.get(name(entry))) { const value = leaf.getInheritableAttribute(name(entry)); if (value) leaf.set(name(entry), value); }
    list.push(ref);
  }
  for (const ref of pages) (context.lookup(ref) as PDFDict).set(name('Parent'), root);
  for (const [entry] of tree.entries()) if (![name('Type')].includes(entry)) tree.delete(entry);
  tree.set(name('Type'), name('Pages')); tree.set(name('Kids'), list); tree.set(name('Count'), PDFNumber.of(pages.length));
}

/* Bookmarks */
interface Bookmark { item: PDFDict; kids: Bookmark[]; open: boolean }
function readBookmarks(doc: PDFDocument, kept: (target: PDFObject | undefined, item: PDFDict) => boolean): Bookmark[] {
  const { context, catalog } = doc, seen = new Set<PDFDict>();
  const level = (first: PDFObject | undefined, depth: number): Bookmark[] => {
    const list: Bookmark[] = [];
    for (let item = dictOf(context, first); item && !seen.has(item) && depth < 60; item = dictOf(context, item.get(name('Next')))) {
      seen.add(item); const kids = level(item.get(name('First')), depth + 1), count = item.lookup(name('Count')), leads = leadsTo(context, item);
      // A chapter whose own page is gone stays as a heading for the parts that are left.
      if (leads !== undefined && !kept(leads, item)) { if (!kids.length) continue; item.delete(name('Dest')); item.delete(name('A')); item.delete(name('SE')); }
      list.push({ item, kids, open: count instanceof PDFNumber && count.asNumber() > 0 });
    }
    return list;
  };
  return level(dictOf(context, catalog.get(name('Outlines')))?.get(name('First')), 0);
}
function writeBookmarks(doc: PDFDocument, list: readonly Bookmark[]): void {
  const { context, catalog } = doc; if (!list.length) { catalog.delete(name('Outlines')); return; }
  const level = (items: readonly Bookmark[], parent: PDFRef, into: PDFDict): number => {
    const refs = items.map(({ item }) => context.getObjectRef(item) ?? context.register(item)); let visible = 0;
    items.forEach(({ item, kids, open }, i) => {
      for (const entry of ['First', 'Last', 'Next', 'Prev', 'Count']) item.delete(name(entry)); item.set(name('Parent'), parent);
      if (i) item.set(name('Prev'), refs[i - 1]!); if (refs[i + 1]) item.set(name('Next'), refs[i + 1]!); visible++;
      if (kids.length) { const inner = level(kids, refs[i]!, item); item.set(name('Count'), PDFNumber.of(open ? inner : -inner)); if (open) visible += inner; }
    });
    into.set(name('First'), refs[0]!); into.set(name('Last'), refs.at(-1)!); return visible;
  };
  const root = context.obj({ Type: 'Outlines' }) as PDFDict, ref = context.register(root); root.set(name('Count'), PDFNumber.of(level(list, ref, root))); catalog.set(name('Outlines'), ref);
}

/* Form fields */
const annotsOf = (context: PDFContext, page: PDFRef): PDFObject[] => arrayOf(context, (context.lookup(page) as PDFDict).get(name('Annots')))?.asArray() ?? [];
function dropAnnots(context: PDFContext, page: PDFRef, gone: (entry: PDFObject, dict: PDFDict | undefined) => boolean): void {
  const list = arrayOf(context, (context.lookup(page) as PDFDict).get(name('Annots'))); if (list) for (let i = list.size() - 1; i >= 0; i--) if (gone(list.get(i), dictOf(context, list.get(i)))) list.remove(i);
}
/** Removes the places of a field that no page shows. A field without places goes completely. */
function pruneField(context: PDFContext, ref: PDFObject, shown: ReadonlySet<string>, depth = 0): boolean {
  const field = dictOf(context, ref); if (!field || depth > 30) return false; const kids = arrayOf(context, field.get(name('Kids')));
  if (!kids) return shown.has(key(ref)) || field.lookup(name('Subtype')) !== name('Widget') && depth === 0 && field.has(name('FT')) && !field.has(name('Rect'));
  for (let i = kids.size() - 1; i >= 0; i--) if (!pruneField(context, kids.get(i), shown, depth + 1)) kids.remove(i); return kids.size() > 0;
}
const isSigned = (context: PDFContext, ref: PDFObject): boolean => { const field = dictOf(context, ref); return !!field && field.lookup(name('FT')) === name('Sig') && field.has(name('V')); };
/** The look of a signature stays on the page. It can no longer be valid once pages have changed. */
function settleForm(doc: PDFDocument, pages: readonly PDFRef[]): void {
  const { context, catalog } = doc, form = dictOf(context, catalog.get(name('AcroForm'))); if (!form) return;
  const shown = new Set(pages.flatMap(page => annotsOf(context, page).map(key))), fields = arrayOf(context, form.get(name('Fields'))), left = PDFArray.withContext(context), alive = new Set<string>();
  for (const field of fields?.asArray() ?? []) if (!isSigned(context, field) && pruneField(context, field, shown)) { left.push(field); }
  const walk = (ref: PDFObject, depth: number): void => { alive.add(key(ref)); if (depth < 30) for (const kid of arrayOf(context, dictOf(context, ref)?.get(name('Kids')))?.asArray() ?? []) walk(kid, depth + 1); }; left.asArray().forEach(field => walk(field, 0));
  const order = arrayOf(context, form.get(name('CO'))); if (order) for (let i = order.size() - 1; i >= 0; i--) if (!alive.has(key(order.get(i)))) order.remove(i);
  form.delete(name('XFA')); form.delete(name('SigFlags')); catalog.delete(name('Perms')); catalog.delete(name('DSS'));
  if (left.size()) form.set(name('Fields'), left); else catalog.delete(name('AcroForm'));
}

/* Tags for screen readers */
function pruneTags(doc: PDFDocument, gone: ReadonlySet<string>, numbers: ReadonlySet<number>): void {
  const { context, catalog } = doc, root = dictOf(context, catalog.get(name('StructTreeRoot'))); if (!root) return; const removed = new Set<PDFDict>();
  const clean = (item: PDFDict, inherited: string, depth: number): boolean => {
    const own = item.get(name('Pg')), page = own instanceof PDFRef ? key(own) : inherited, value = item.get(name('K')), list = value === undefined ? [] : context.lookup(value) instanceof PDFArray ? (context.lookup(value) as PDFArray).asArray() : [value]; if (!list.length || depth > 400) return !gone.has(page);
    const left = list.filter(kid => {
      const inner = context.lookup(kid); if (inner instanceof PDFNumber) return !gone.has(page); if (!(inner instanceof PDFDict)) return false; const type = inner.lookup(name('Type'));
      if (type === name('MCR') || type === name('OBJR')) return !gone.has(inner.get(name('Pg')) instanceof PDFRef ? key(inner.get(name('Pg'))) : page);
      const stays = clean(inner, page, depth + 1); if (!stays) removed.add(inner); return stays;
    });
    if (left.length !== list.length) item.set(name('K'), context.obj(left)); if (left.length && own && gone.has(page)) item.delete(name('Pg')); return left.length > 0;
  };
  clean(root, '', 0);
  if (root.has(name('ParentTree'))) root.set(name('ParentTree'), writeTree(context, treeEntries(context, root.get(name('ParentTree')), 'Nums').filter(([number, value]) => !numbers.has((number as PDFNumber).asNumber()) && !removed.has(context.lookup(value) as PDFDict)), 'Nums'));
  if (root.has(name('IDTree'))) root.set(name('IDTree'), writeTree(context, treeEntries(context, root.get(name('IDTree')), 'Names').filter(([, value]) => !removed.has(context.lookup(value) as PDFDict)), 'Names'));
}

/* Page labels such as i, ii, 1, 2 */
type Label = { style?: PDFObject; prefix?: PDFObject; number: number };
function readLabels(doc: PDFDocument, count: number): Label[] | null {
  const { context, catalog } = doc; if (!catalog.has(name('PageLabels'))) return null;
  const ranges = treeEntries(context, catalog.get(name('PageLabels')), 'Nums').map(([from, value]) => ({ from: (from as PDFNumber).asNumber(), dict: dictOf(context, value) })).sort((a, b) => a.from - b.from), list: Label[] = [];
  for (let page = 0; page < count; page++) { const range = ranges.filter(item => item.from <= page).at(-1), start = range?.dict?.lookup(name('St')), style = range?.dict?.get(name('S')), prefix = range?.dict?.get(name('P')); list.push({ ...(style ? { style } : {}), ...(prefix ? { prefix } : {}), number: (start instanceof PDFNumber ? start.asNumber() : 1) + page - (range?.from ?? 0) }); }
  return list;
}
function writeLabels(doc: PDFDocument, labels: readonly Label[]): void {
  const { context, catalog } = doc, same = (a: PDFObject | undefined, b: PDFObject | undefined): boolean => String(a) === String(b), entries: [PDFObject, PDFObject][] = [];
  labels.forEach((label, i) => { const before = labels[i - 1]; if (before && same(before.style, label.style) && same(before.prefix, label.prefix) && before.number + 1 === label.number) return; const dict = context.obj({ St: Math.max(1, label.number) }) as PDFDict; if (label.style) dict.set(name('S'), label.style); if (label.prefix) dict.set(name('P'), label.prefix); entries.push([PDFNumber.of(i), dict]); });
  catalog.set(name('PageLabels'), writeTree(context, entries, 'Nums'));
}

/** A second copy of a page, with its own comments and form fields that share the value of the first ones. */
function copyPage(doc: PDFDocument, ref: PDFRef): PDFRef {
  const { context } = doc, leaf = (context.lookup(ref) as PDFPageLeaf).clone(context), twin = context.register(leaf), twins = new Map<string, PDFRef>(); leaf.delete(name('StructParents')); leaf.delete(name('B'));
  const list = annotsOf(context, ref); if (!list.length) return twin; const copies = PDFArray.withContext(context);
  for (const entry of list) { const dict = dictOf(context, entry); if (!dict) continue; const own = dict.clone(context), at = context.register(own); own.set(name('P'), twin); own.delete(name('StructParent')); own.delete(name('NM')); if (entry instanceof PDFRef) twins.set(key(entry), at); copies.push(at); }
  for (const entry of copies.asArray()) { const dict = context.lookup(entry) as PDFDict; for (const link of ['Popup', 'IRT', 'Parent']) { const other = twins.get(key(dict.get(name(link)))); if (other && !(link === 'Parent' && dict.lookup(name('Subtype')) === name('Widget'))) dict.set(name(link), other); } }
  for (const entry of list) {
    const widget = dictOf(context, entry), at = twins.get(key(entry)); if (!widget || !at || widget.lookup(name('Subtype')) !== name('Widget')) continue; const copy = context.lookup(at) as PDFDict; let parent = widget.get(name('Parent'));
    if (widget.has(name('T'))) {
      // Field and place were one object. The field becomes the parent of both places.
      const field = context.obj({}) as PDFDict, above = parent, up = context.register(field); for (const entryName of ['FT', 'T', 'TU', 'TM', 'Ff', 'V', 'DV', 'DA', 'Q', 'MaxLen', 'Opt', 'TI', 'I', 'DS', 'RV', 'Lock', 'SV', 'AA']) { const value = widget.get(name(entryName)); if (value === undefined) continue; field.set(name(entryName), value); if (entryName !== 'DA' && entryName !== 'Q') widget.delete(name(entryName)); copy.delete(name(entryName)); if (entryName === 'DA' || entryName === 'Q') copy.set(name(entryName), value); }
      if (above) field.set(name('Parent'), above); const owner = above ? arrayOf(context, dictOf(context, above)?.get(name('Kids'))) : arrayOf(context, dictOf(context, doc.catalog.get(name('AcroForm')))?.get(name('Fields'))), index = owner?.asArray().findIndex(item => key(item) === key(entry)) ?? -1; if (owner && index >= 0) owner.set(index, up);
      field.set(name('Kids'), context.obj([entry as PDFRef])); widget.set(name('Parent'), up); parent = up;
    }
    const kids = arrayOf(context, dictOf(context, parent)?.get(name('Kids'))); if (kids && parent) { copy.set(name('Parent'), parent); kids.push(at); }
  }
  leaf.set(name('Annots'), copies); return twin;
}
function blankPage(doc: PDFDocument, size: readonly [number, number]): PDFRef {
  const { context, catalog } = doc, leaf = PDFPageLeaf.withContextAndParent(context, catalog.get(name('Pages')) as PDFRef); leaf.set(name('MediaBox'), context.obj([0, 0, ...size])); return context.register(leaf);
}

/** One page of the result: a page of a document, or a blank one with a size. */
export type Pick = { source: number; page: number; turn?: number } | { blank: readonly [number, number] };

/** Changes the first document itself, so everything that belongs to the whole document stays. Pages of other documents can be put in between. */
export function rearrange(documents: readonly PDFDocument[], picks: readonly Pick[]): PDFDocument {
  const doc = documents[0]!, { context, catalog } = doc, own = doc.getPages().map(page => page.ref), labels = readLabels(doc, own.length), added: Bookmark[] = []; makeExplicit(doc);
  const refs = documents.map((other, d) => { if (!d) return new Map(own.map((ref, i) => [i, ref] as const)); const wanted = [...new Set(picks.flatMap(pick => 'source' in pick && pick.source === d ? [pick.page] : []))]; return wanted.length ? bring(doc, other, wanted, { bookmarks: added }) : new Map<number, PDFRef>(); });
  const used = new Set<string>(), order = picks.map(pick => {
    if ('blank' in pick) return blankPage(doc, pick.blank); const first = refs[pick.source]!.get(pick.page)!, ref = used.has(key(first)) ? copyPage(doc, first) : first; used.add(key(first));
    return ref;
  });
  const kept = new Set(order.map(key)), goneRefs = own.filter(ref => !kept.has(key(ref))), gone = new Set(goneRefs.map(key)), changed = goneRefs.length > 0 || order.length !== own.length || order.some((ref, i) => ref !== own[i]);
  setPages(doc, order);
  picks.forEach((pick, i) => { if ('source' in pick && pick.turn) { const leaf = context.lookup(order[i]!) as PDFDict, now = leaf.lookup(name('Rotate')); leaf.set(name('Rotate'), PDFNumber.of(((((now instanceof PDFNumber ? now.asNumber() : 0) + pick.turn) % 360) + 360) % 360)); } });
  if (labels) writeLabels(doc, picks.map((pick, i) => 'source' in pick && pick.source === 0 ? labels[pick.page]! : { style: name('D'), number: i + 1 }));
  if (gone.size) {
    const lost = (target: PDFObject | undefined): boolean => target !== undefined && (isNothing(target) || gone.has(key(target)));
    for (const page of order) dropAnnots(context, page, (_, dict) => !!dict && dict.lookup(name('Subtype')) === name('Link') && lost(leadsTo(context, dict)));
    writeBookmarks(doc, [...readBookmarks(doc, target => !lost(target)), ...added]);
    const names = dictOf(context, catalog.get(name('Names'))), firstOf = (value: PDFObject): PDFObject | undefined => { const item = context.lookup(value), list = item instanceof PDFDict ? arrayOf(context, item.get(name('D'))) : item instanceof PDFArray ? item : undefined; return list?.get(0); };
    if (names?.has(name('Dests'))) names.set(name('Dests'), writeTree(context, treeEntries(context, names.get(name('Dests')), 'Names').filter(([, value]) => !lost(firstOf(value))), 'Names'));
    const old = dictOf(context, catalog.get(name('Dests'))); if (old) for (const [entry, value] of old.entries()) if (lost(firstOf(value))) old.delete(entry);
    const open = catalog.get(name('OpenAction')), openItem = open && context.lookup(open), opens = openItem instanceof PDFArray ? openItem.get(0) : openItem instanceof PDFDict && openItem.lookup(name('S')) === name('GoTo') ? arrayOf(context, openItem.get(name('D')))?.get(0) : undefined; if (lost(opens)) catalog.delete(name('OpenAction'));
    const numbers = new Set<number>(), note = (dict: PDFDict | undefined, entry: string): void => { const value = dict?.lookup(name(entry)); if (value instanceof PDFNumber) numbers.add(value.asNumber()); };
    for (const ref of goneRefs) { note(dictOf(context, ref), 'StructParents'); for (const entry of annotsOf(context, ref)) note(dictOf(context, entry), 'StructParent'); }
    pruneTags(doc, gone, numbers); catalog.delete(name('Threads')); for (const page of order) (context.lookup(page) as PDFDict).delete(name('B'));
  }
  else if (added.length) writeBookmarks(doc, [...readBookmarks(doc, () => true), ...added]);
  if (changed) settleForm(doc, order);
  forget(doc, gone); return doc;
}
/** Whatever still points to a page that is gone lets go of it. Then the page and its contents leave the file. */
function forget(doc: PDFDocument, gone: ReadonlySet<string>): void {
  if (gone.size) for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (gone.has(key(ref))) continue; const seen = new Set<PDFObject>();
    const walk = (value: PDFObject): void => {
      if (seen.has(value)) return;
      if (value instanceof PDFStream) walk(value.dict);
      else if (value instanceof PDFDict) { seen.add(value); for (const [entry, item] of value.entries()) if (item instanceof PDFRef) { if (gone.has(key(item))) value.delete(entry); } else walk(item); }
      else if (value instanceof PDFArray) { seen.add(value); value.asArray().forEach((item, i) => { if (item instanceof PDFRef) { if (gone.has(key(item))) value.set(i, PDFNull); } else walk(item); }); }
    };
    walk(object);
  }
  dropUnused(doc);
}

interface OpenCopier { traversedObjects: Map<PDFObject, PDFObject>; copy<T extends PDFObject>(object: T): T }
/** Copies pages of another document with everything that belongs to them. Returns the new pages by their old position. */
function bring(target: PDFDocument, source: PDFDocument, wanted: readonly number[], options: { title?: string; whole?: boolean; bookmarks?: Bookmark[] } = {}): Map<number, PDFRef> {
  makeExplicit(source); const from = source.context, to = target.context, copier = PDFObjectCopier.for(from, to) as unknown as OpenCopier, map = copier.traversedObjects, pages = source.getPages(), result = new Map<number, PDFRef>();
  // Links lead to the new pages. Pages that stay behind are nothing here, so their contents cannot come along.
  pages.forEach(page => map.set(page.ref, PDFNull)); for (const entry of ['Pages', 'StructTreeRoot', 'Outlines']) { const ref = source.catalog.get(name(entry)); if (ref instanceof PDFRef) map.set(ref, PDFNull); } if (from.trailerInfo.Root instanceof PDFRef) map.set(from.trailerInfo.Root, PDFNull);
  for (const index of wanted) { const ref = to.nextRef(); result.set(index, ref); map.set(pages[index]!.ref, ref); const beads = pages[index]!.node.get(name('B')); if (beads) map.set(beads, PDFNull); }
  for (const [index, ref] of result) { const leaf = copier.copy(pages[index]!.node); leaf.delete(name('StructParents')); leaf.delete(name('B')); to.assign(ref, leaf); }
  const refs = [...result.values()];
  for (const page of refs) { dropAnnots(to, page, (_, dict) => !dict || dict.lookup(name('Subtype')) === name('Link') && isNothing(leadsTo(to, dict)) && leadsTo(to, dict) !== undefined); for (const entry of annotsOf(to, page)) dictOf(to, entry)?.delete(name('StructParent')); }
  bringForm(target, source, copier, refs); bringLayers(target, source, copier);
  if (options.bookmarks) {
    const chosen = new Set(wanted.map(index => key(pages[index]!.ref))), copy = (items: readonly Bookmark[]): Bookmark[] => items.flatMap(({ item, kids, open }) => {
      const inner = copy(kids), leads = leadsTo(from, item), here = leads === undefined || chosen.has(key(leads)); if (!here && !inner.length || leads === undefined && !inner.length && !options.whole) return [];
      const own = to.obj({}) as PDFDict; for (const entry of ['Title', 'C', 'F', ...(here ? ['Dest', 'A'] : [])]) { const value = item.get(name(entry)); if (value) own.set(name(entry), copier.copy(value)); } return [{ item: own, kids: inner, open }];
    }), found = copy(readBookmarks(source, () => true));
    if (options.title === undefined) options.bookmarks.push(...found); else options.bookmarks.push({ item: to.obj({ Title: PDFHexString.fromText(options.title), Dest: [refs[0]!, 'Fit'] }) as PDFDict, kids: found, open: true });
  }
  if (options.whole) {
    const names = dictOf(from, source.catalog.get(name('Names'))), attached = treeEntries(from, names?.get(name('EmbeddedFiles')), 'Names');
    if (attached.length) {
      const holder = dictOf(to, target.catalog.get(name('Names'))) ?? to.obj({}) as PDFDict, present = treeEntries(to, holder.get(name('EmbeddedFiles')), 'Names'), taken = new Set(present.map(([entry]) => textOf(entry)));
      for (const [entry, value] of attached) { const plain = textOf(entry) ?? 'file'; let own = plain; for (let i = 2; taken.has(own); i++) own = plain.replace(/(\.[^.]*)?$/, ` (${i})$1`); taken.add(own); present.push([PDFHexString.fromText(own), copier.copy(value)]); }
      holder.set(name('EmbeddedFiles'), writeTree(to, present, 'Names')); target.catalog.set(name('Names'), holder);
    }
  }
  return result;
}
function bringForm(target: PDFDocument, source: PDFDocument, copier: OpenCopier, pages: readonly PDFRef[]): void {
  const { context } = target, form = dictOf(source.context, source.catalog.get(name('AcroForm'))); if (!form) return; const roots = new Map<string, PDFRef>(), shown = new Set(pages.flatMap(page => annotsOf(context, page).map(key)));
  for (const page of pages) for (const entry of annotsOf(context, page)) { let at = entry, dict = dictOf(context, at); if (dict?.lookup(name('Subtype')) !== name('Widget')) continue; for (let i = 0; i < 30 && dict?.get(name('Parent')) instanceof PDFRef; i++) { at = dict.get(name('Parent'))!; dict = dictOf(context, at); } if (at instanceof PDFRef && dict?.has(name('T'))) roots.set(key(at), at); }
  const fields = [...roots.values()].filter(ref => !isSigned(context, ref) && pruneField(context, ref, shown)); if (!fields.length) return;
  let own = dictOf(context, target.catalog.get(name('AcroForm'))); if (!own) { own = context.obj({ Fields: [] }) as PDFDict; target.catalog.set(name('AcroForm'), context.register(own)); } let list = arrayOf(context, own.get(name('Fields'))); if (!list) { list = PDFArray.withContext(context); own.set(name('Fields'), list); }
  const taken = new Set(list.asArray().map(ref => textOf(dictOf(context, ref)?.lookup(name('T')))));
  for (const ref of fields) {
    // Two forms can use the same field name for different answers.
    const field = context.lookup(ref) as PDFDict, plain = textOf(field.lookup(name('T'))) ?? 'field'; let unique = plain; for (let i = 2; taken.has(unique); i++) unique = `${plain}_${i}`; taken.add(unique); if (unique !== plain) field.set(name('T'), PDFHexString.fromText(unique));
    for (const entry of ['DA', 'Q']) { const value = form.get(name(entry)); if (value && !field.has(name(entry))) field.set(name(entry), copier.copy(value)); } list.push(ref);
  }
  if (form.lookup(name('NeedAppearances')) === PDFBool.True) own.set(name('NeedAppearances'), PDFBool.True); if (!own.has(name('DA')) && form.get(name('DA'))) own.set(name('DA'), copier.copy(form.get(name('DA'))!));
  const extra = form.get(name('DR')) && dictOf(context, copier.copy(form.get(name('DR'))!)); if (!extra) return; const resources = dictOf(context, own.get(name('DR'))); if (!resources) { own.set(name('DR'), extra); return; }
  for (const [kind, value] of extra.entries()) { const more = dictOf(context, value), have = dictOf(context, resources.get(kind)); if (!more) continue; if (!have) resources.set(kind, value); else for (const [entry, item] of more.entries()) if (!have.has(entry)) have.set(entry, item); }
}
function bringLayers(target: PDFDocument, source: PDFDocument, copier: OpenCopier): void {
  const { context } = target, layers = source.catalog.get(name('OCProperties')); if (!layers || !dictOf(source.context, layers)) return; const copy = dictOf(context, copier.copy(layers))!, own = dictOf(context, target.catalog.get(name('OCProperties')));
  if (!own) { target.catalog.set(name('OCProperties'), copy); return; }
  const add = (into: PDFDict, from: PDFDict | undefined, entry: string): void => { const more = arrayOf(context, from?.get(name(entry))); if (!more) return; const have = arrayOf(context, into.get(name(entry))) ?? PDFArray.withContext(context); more.asArray().forEach(item => have.push(item)); into.set(name(entry), have); };
  const mine = dictOf(context, own.get(name('D'))) ?? context.obj({}) as PDFDict, theirs = dictOf(context, copy.get(name('D'))); own.set(name('D'), mine);
  // A layer that was hidden in its own file has to stay hidden.
  if (theirs?.lookup(name('BaseState')) === name('OFF')) { const on = new Set(arrayOf(context, theirs.get(name('ON')))?.asArray().map(key)); theirs.set(name('OFF'), context.obj((arrayOf(context, copy.get(name('OCGs')))?.asArray() ?? []).filter(ref => !on.has(key(ref))))); }
  add(own, copy, 'OCGs'); for (const entry of ['ON', 'OFF', 'Order', 'RBGroups', 'Locked', 'AS']) add(mine, theirs, entry);
}

/** Puts whole documents one after the other. With bookmarks in any of them, every file gets a bookmark with its name. */
export async function combine(count: number, open: (index: number) => Promise<{ doc: PDFDocument; title: string }>, done: (count: number) => void): Promise<PDFDocument> {
  const target = await PDFDocument.create(), pages: PDFRef[] = [], bookmarks: Bookmark[] = [];
  for (let i = 0; i < count; i++) { const { doc, title } = await open(i); pages.push(...bring(target, doc, doc.getPageIndices(), { whole: true, title, bookmarks }).values()); done(i + 1); }
  setPages(target, pages); writeBookmarks(target, bookmarks.some(item => item.kids.length) ? bookmarks : []); dropUnused(target); return target;
}
/** A new document with some pages of another one. */
export async function takePages(source: PDFDocument, wanted: readonly number[]): Promise<PDFDocument> {
  const target = await PDFDocument.create(), bookmarks: Bookmark[] = [], pages = bring(target, source, [...new Set(wanted)], { bookmarks }), used = new Set<number>();
  setPages(target, wanted.map(index => { const ref = pages.get(index)!; if (used.has(index)) return copyPage(target, ref); used.add(index); return ref; })); writeBookmarks(target, bookmarks); dropUnused(target); return target;
}
/** What the original has and a part of it does not get. */
export const attachmentCount = (doc: PDFDocument): number => treeEntries(doc.context, dictOf(doc.context, doc.catalog.get(name('Names')))?.get(name('EmbeddedFiles')), 'Names').length;
