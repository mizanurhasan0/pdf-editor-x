/**
 * Page assembly for export: reorder / delete / duplicate / insert-blank edit the ORIGINAL document in
 * place, so the catalog (AcroForm, outlines, named destinations, metadata, page labels) survives.
 *
 *  - kept pages keep their objects (and therefore every reference to them: outline items, links, fields);
 *  - duplicates are shallow clones that share the heavy objects (content streams, fonts, images);
 *  - deleted pages are cleaned out of outlines / links / destinations / form fields, emptied, and then
 *    every object that is no longer reachable from the catalog is dropped, so their content does not
 *    stay in the file.
 */
import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFObject, PDFPage, PDFPageLeaf, PDFRef, PDFStream, PDFString,
} from 'pdf-lib';
import type { PageModel } from '@/types/editor';

const N = (s: string) => PDFName.of(s);

function cloneDict(d: PDFDict): PDFDict {
  const c = PDFDict.withContext(d.context);
  for (const [k, v] of d.entries()) c.set(k, v instanceof PDFDict ? cloneDict(v) : v);
  return c;
}

export function isIdentityOrder(models: PageModel[], count: number): boolean {
  return models.length === count && models.every((p, i) => p.source.type === 'pdf' && p.source.index === i);
}

/** Copy inheritable page attributes onto the leaf so it survives being re-parented. */
function materializeInherited(leaf: PDFPageLeaf): void {
  for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
    const name = N(key);
    if (leaf.has(name)) continue;
    const inherited = leaf.getInheritableAttribute(name);
    if (inherited) leaf.set(name, inherited);
  }
}

/** A page that shares the original's content/resources objects but owns its Contents array and resource dicts. */
function clonePage(doc: PDFDocument, orig: PDFPage): PDFPage {
  const ctx = doc.context;
  const src = orig.node;
  const leaf = PDFPageLeaf.withContextAndParent(ctx, src.get(N('Parent')) as PDFRef);
  for (const [k, v] of src.entries()) {
    const key = k.asString();
    // Annotations (links, form widgets) belong to exactly one page; a second page must not share them.
    if (key === '/Parent' || key === '/Annots' || key === '/StructParents' || key === '/Contents' || key === '/Resources') continue;
    leaf.set(k, v);
  }
  const contents = src.lookup(N('Contents'));
  if (contents instanceof PDFArray) leaf.set(N('Contents'), ctx.obj([...contents.asArray()]));
  else if (contents instanceof PDFStream) leaf.set(N('Contents'), ctx.obj([src.get(N('Contents'))]));
  const res = src.lookupMaybe(N('Resources'), PDFDict);
  if (res) {
    const copy = cloneDict(res);
    // Font / XObject / ExtGState are often indirect and shared: give the clone its own so drawing on one page never leaks into the other.
    for (const sub of ['Font', 'XObject', 'ExtGState']) {
      const d = res.lookupMaybe(N(sub), PDFDict);
      if (d) copy.set(N(sub), cloneDict(d));
    }
    leaf.set(N('Resources'), copy);
  }
  return PDFPage.of(leaf, ctx.register(leaf), doc);
}

export interface Assembled { pages: PDFPage[] }

/** Reorders/deletes/duplicates/inserts pages of `doc` in place so that output page i corresponds to models[i]. */
export function assemblePagesInPlace(doc: PDFDocument, models: PageModel[]): Assembled {
  const orig = doc.getPages();
  if (isIdentityOrder(models, orig.length)) return { pages: orig };

  const ctx = doc.context;
  const snapshot = new Set<PDFRef>();
  for (const [ref] of ctx.enumerateIndirectObjects()) snapshot.add(ref);
  orig.forEach((p) => materializeInherited(p.node));

  const used = new Set<number>();
  const result: PDFPage[] = [];
  for (const m of models) {
    if (m.source.type === 'blank') {
      const p = PDFPage.create(doc);
      p.setSize(m.width, m.height);
      result.push(p);
      continue;
    }
    const idx = m.source.index;
    if (!orig[idx]) throw new Error(`Page ${idx + 1} does not exist in the source PDF.`);
    if (!used.has(idx)) { used.add(idx); result.push(orig[idx]); } else result.push(clonePage(doc, orig[idx]));
  }

  const removed = orig.filter((_, i) => !used.has(i));
  const removedRefs = new Set<PDFRef>(removed.map((p) => p.ref));
  const deadAnnots = new Set<PDFRef>();
  for (const p of removed) {
    const a = p.node.lookupMaybe(N('Annots'), PDFArray);
    if (a) for (const o of a.asArray()) if (o instanceof PDFRef) deadAnnots.add(o);
  }

  for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
  for (const p of result) doc.addPage(p);

  // The page-index based structures no longer line up once pages move.
  const catalog = doc.catalog;
  catalog.delete(N('PageLabels'));
  catalog.delete(N('Threads'));

  if (removed.length) {
    try { cleanReferences(doc, removedRefs, deadAnnots); } catch { /* best effort: a malformed outline must not fail the export */ }
    for (const p of removed) {
      const node = p.node;
      for (const key of ['Contents', 'Resources', 'Annots', 'Thumb', 'B', 'Metadata', 'PieceInfo', 'AA', 'Parent', 'StructParents']) node.delete(N(key));
    }
    try { dropUnreachable(doc, snapshot); } catch { /* keep the unreferenced objects rather than fail */ }
  }
  return { pages: result };
}

const isDeadDest = (o: PDFObject | undefined, dead: Set<PDFRef>): boolean => {
  if (o instanceof PDFArray) { const f = o.get(0); return f instanceof PDFRef && dead.has(f); }
  return false;
};

function actionIsDead(doc: PDFDocument, a: PDFObject | undefined, dead: Set<PDFRef>): boolean {
  const d = a instanceof PDFRef ? doc.context.lookup(a) : a;
  if (!(d instanceof PDFDict)) return false;
  const dest = d.lookup(N('D'));
  return isDeadDest(dest, dead);
}

const nameOf = (o: PDFObject | undefined): string | undefined => {
  if (o instanceof PDFName) return o.decodeText();
  if (o instanceof PDFString || o instanceof PDFHexString) return o.decodeText();
  return undefined;
};

function cleanReferences(doc: PDFDocument, dead: Set<PDFRef>, deadAnnots: Set<PDFRef>): void {
  const ctx = doc.context;
  const catalog = doc.catalog;
  const deadNames = new Set<string>();

  // Named destinations: /Dests dict (PDF 1.1) and the /Names /Dests name tree.
  const dests = catalog.lookupMaybe(N('Dests'), PDFDict);
  if (dests) {
    for (const [k, v] of [...dests.entries()]) {
      const val = v instanceof PDFRef ? ctx.lookup(v) : v;
      if (isDeadDest(val, dead) || (val instanceof PDFDict && isDeadDest(val.lookup(N('D')), dead))) { dests.delete(k); deadNames.add(k.decodeText()); }
    }
  }
  const walkTree = (node: PDFDict, depth: number): void => {
    if (depth > 32) return;
    const names = node.lookupMaybe(N('Names'), PDFArray);
    if (names) {
      for (let i = names.size() - 2; i >= 0; i -= 2) {
        const v = names.lookup(i + 1);
        if (isDeadDest(v, dead) || (v instanceof PDFDict && isDeadDest(v.lookup(N('D')), dead))) {
          const nm = nameOf(names.lookup(i));
          if (nm !== undefined) deadNames.add(nm);
          names.remove(i + 1);
          names.remove(i);
        }
      }
    }
    const kids = node.lookupMaybe(N('Kids'), PDFArray);
    if (kids) for (let i = 0; i < kids.size(); i++) { const k = kids.lookupMaybe(i, PDFDict); if (k) walkTree(k, depth + 1); }
  };
  const namesDict = catalog.lookupMaybe(N('Names'), PDFDict);
  const destTree = namesDict?.lookupMaybe(N('Dests'), PDFDict);
  if (destTree) walkTree(destTree, 0);

  const fixItem = (item: PDFDict): void => {
    const dest = item.lookup(N('Dest'));
    if (isDeadDest(dest, dead)) item.delete(N('Dest'));
    else { const nm = nameOf(dest); if (nm !== undefined && deadNames.has(nm)) item.delete(N('Dest')); }
    if (actionIsDead(doc, item.get(N('A')), dead)) item.delete(N('A'));
    else {
      const a = item.lookupMaybe(N('A'), PDFDict);
      const nm = nameOf(a?.lookup(N('D')));
      if (a && nm !== undefined && deadNames.has(nm)) item.delete(N('A'));
    }
  };

  // Outline items (bookmarks): drop their destination, keep the entry.
  const outlines = catalog.lookupMaybe(N('Outlines'), PDFDict);
  if (outlines) {
    const seen = new Set<PDFDict>();
    const stack: PDFDict[] = [];
    const first = outlines.lookupMaybe(N('First'), PDFDict);
    if (first) stack.push(first);
    while (stack.length) {
      const it = stack.pop()!;
      if (seen.has(it)) continue;
      seen.add(it);
      fixItem(it);
      const child = it.lookupMaybe(N('First'), PDFDict);
      const next = it.lookupMaybe(N('Next'), PDFDict);
      if (child) stack.push(child);
      if (next) stack.push(next);
    }
  }
  // Open action.
  const open = catalog.get(N('OpenAction'));
  if (open) {
    const v = open instanceof PDFRef ? ctx.lookup(open) : open;
    if (isDeadDest(v, dead) || actionIsDead(doc, v, dead)) catalog.delete(N('OpenAction'));
  }
  // Link annotations on the pages that stay.
  for (const page of doc.getPages()) {
    const annots = page.node.lookupMaybe(N('Annots'), PDFArray);
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookupMaybe(i, PDFDict);
      if (a) fixItem(a);
    }
  }

  // Form fields whose widgets lived on a deleted page.
  const form = catalog.lookupMaybe(N('AcroForm'), PDFDict);
  const fields = form?.lookupMaybe(N('Fields'), PDFArray);
  if (form && fields && deadAnnots.size) {
    const droppedFields = new Set<PDFRef>();
    const prune = (arr: PDFArray, depth: number): void => {
      if (depth > 32) return;
      for (let i = arr.size() - 1; i >= 0; i--) {
        const entry = arr.get(i);
        if (entry instanceof PDFRef && deadAnnots.has(entry)) { arr.remove(i); droppedFields.add(entry); continue; }
        const node = arr.lookupMaybe(i, PDFDict);
        const kids = node?.lookupMaybe(N('Kids'), PDFArray);
        if (kids) {
          prune(kids, depth + 1);
          if (kids.size() === 0) { arr.remove(i); if (entry instanceof PDFRef) droppedFields.add(entry); }
        }
      }
    };
    prune(fields, 0);
    const co = form.lookupMaybe(N('CO'), PDFArray);
    if (co) for (let i = co.size() - 1; i >= 0; i--) { const e = co.get(i); if (e instanceof PDFRef && droppedFields.has(e)) co.remove(i); }
  }
  // Tagged-PDF structure points at pages by reference; with pages gone it would point at nothing.
  if (catalog.has(N('StructTreeRoot'))) { catalog.delete(N('StructTreeRoot')); catalog.delete(N('MarkInfo')); }
  // Pages that stay may still reference the structure tree by number.
  for (const page of doc.getPages()) page.node.delete(N('StructParents'));
}

/** Every object that is reachable from the trailer. */
export function reachableObjects(doc: PDFDocument): Set<PDFRef> {
  const ctx = doc.context;
  const live = new Set<PDFRef>();
  const stack: PDFObject[] = [];
  const t = ctx.trailerInfo;
  for (const r of [t.Root, t.Info, t.Encrypt]) if (r) stack.push(r);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      if (live.has(o)) continue;
      live.add(o);
      const target = ctx.lookup(o);
      if (target) stack.push(target);
    } else if (o instanceof PDFDict) {
      for (const v of o.values()) stack.push(v);
    } else if (o instanceof PDFArray) {
      for (const v of o.asArray()) stack.push(v);
    } else if (o instanceof PDFStream) {
      for (const v of o.dict.values()) stack.push(v);
    }
  }
  return live;
}

/** Drop the objects in `snapshot` that are no longer reachable from the trailer. */
export function dropUnreachable(doc: PDFDocument, snapshot: Set<PDFRef>): void {
  const live = reachableObjects(doc);
  for (const ref of snapshot) if (!live.has(ref)) doc.context.delete(ref);
}
