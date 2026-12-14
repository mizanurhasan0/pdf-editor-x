/**
 * Annotations follow the regions that move them.
 *
 * Form fields (and links, signatures, …) are page ANNOTATIONS: each sits in the page's /Annots array with
 * its own /Rect and its own pre-drawn look (/AP); none of that is in the content stream. A region only
 * re-embeds the content stream, so without this pass its fields would keep their old /Rect — and because
 * viewers paint annotations above page content, they would show on top of the mask that covers the area.
 *
 * An annotation belongs to a region when at least half of it lies inside the region's source area. It then
 * gets the region's move / scale / rotation (and page), or is hidden when the area was deleted. Copies
 * (`keepOriginal`) and regions that were never moved leave the annotations alone.
 *
 * The stored look is rebuilt for scale/rotation because viewers differ in how they map it onto /Rect:
 * with only /Rect changed, Poppler and PDFium stretch a rotated field and PDFKit shrinks it. The field
 * attributes (/DA font size, /BS width, /MK rotation) are scaled too, for viewers that redraw a field
 * themselves (Preview does for text fields; every viewer does once the value changes).
 */
import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFObject, PDFPage, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream,
} from 'pdf-lib';
import type { EditorElement, PageModel, Rect, RegionElement } from '@/types/editor';
import { regionSrcPage, regionNeedsMask, regionNeedsTopMask, regionMap } from '@/engine/regions';
import { pdfToView, viewToPdf, type PageGeom, type Pt } from '@/engine/coords';
import { dropUnreachable, reachableObjects } from './pages';

const N = PDFName.of;
const mod360 = (a: number): number => ((a % 360) + 360) % 360;
/** PDF numbers are plain decimals: never exponent notation, and cos(90°) is exactly 0. */
const clean = (v: number): number => +v.toFixed(4);
const numOf = (o: PDFObject | undefined): number | undefined => (o instanceof PDFNumber ? o.asNumber() : undefined);
const nums = (o: PDFObject | undefined): number[] | undefined => (o instanceof PDFArray ? o.asArray().map((v) => numOf(v) ?? NaN) : undefined);

/** The object itself, or the one it refers to. */
const deref = (doc: PDFDocument, o: PDFObject | undefined): PDFObject | undefined => (o instanceof PDFRef ? doc.context.lookup(o) : o);
const asDict = (doc: PDFDocument, o: PDFObject | undefined): PDFDict | undefined => { const v = deref(doc, o); return v instanceof PDFDict ? v : undefined; };
const asStream = (doc: PDFDocument, o: PDFObject | undefined): PDFStream | undefined => { const v = deref(doc, o); return v instanceof PDFStream ? v : undefined; };

const HIDDEN = 2, PRINT = 4, NO_VIEW = 32;

/** [x, y, w, h] of an annotation in PDF user space, or null when it has no usable /Rect. */
function rectOf(d: PDFDict): number[] | null {
  const n = nums(d.get(N('Rect')));
  if (!n || n.length < 4 || n.some((v) => !Number.isFinite(v))) return null;
  const x0 = Math.min(n[0], n[2]), x1 = Math.max(n[0], n[2]);
  const y0 = Math.min(n[1], n[3]), y1 = Math.max(n[1], n[3]);
  return [x0, y0, x1 - x0, y1 - y0];
}

/** PDF matrices [a b c d e f]: the result applies `first`, then `second`. */
const then = (second: number[], first: number[]): number[] => [
  first[0] * second[0] + first[1] * second[2], first[0] * second[1] + first[1] * second[3],
  first[2] * second[0] + first[3] * second[2], first[2] * second[1] + first[3] * second[3],
  first[4] * second[0] + first[5] * second[2] + second[4], first[4] * second[1] + first[5] * second[3] + second[5],
];

/** The filters pdf-lib can undo. Any other filter keeps its bytes and is transformed through /Matrix. */
const DECODABLE = new Set(['/FlateDecode', '/LZWDecode', '/ASCII85Decode', '/ASCIIHexDecode', '/RunLengthDecode']);
function isDecodable(s: PDFStream): boolean {
  const filters = s.dict.get(N('Filter')) ?? s.dict.get(N('F'));
  const list = filters instanceof PDFName ? [filters] : filters instanceof PDFArray ? filters.asArray() : [];
  return list.every((f) => f instanceof PDFName && DECODABLE.has(f.asString()));
}

/** The look's content wrapped in `q <matrix> cm … Q`, or undefined when its filter cannot be undone here. */
function wrappedContent(s: PDFStream, matrix: number[]): Uint8Array | undefined {
  try {
    if (!isDecodable(s)) return undefined;
    const content = decodePDFRawStream(s as PDFRawStream).decode();
    const head = new TextEncoder().encode(`q\n${matrix.map(clean).join(' ')} cm\n`);
    const tail = new TextEncoder().encode('\nQ\n');
    const bytes = new Uint8Array(head.length + content.length + tail.length);
    bytes.set(head); bytes.set(content, head.length); bytes.set(tail, head.length + content.length);
    return bytes;
  } catch { return undefined; }
}

/**
 * A new appearance stream that draws the old one scaled by `k` and turned `cw` degrees clockwise about
 * its box centre. The content is wrapped in a `cm` and /BBox becomes the transformed box, anchored where
 * the old lower-left corner lands, so the look does not depend on how a viewer maps the box onto /Rect.
 * A stream that cannot be decoded keeps its content and carries the transform in /Matrix instead.
 */
function transformedLook(doc: PDFDocument, s: PDFStream, k: number, cw: number): PDFRef | undefined {
  const ctx = doc.context;
  const box = nums(s.dict.get(N('BBox')));
  if (!box || box.length < 4 || box.some((v) => !Number.isFinite(v)) || box[2] - box[0] <= 0 || box[3] - box[1] <= 0) return undefined;
  const [x1, y1, x2, y2] = box;
  const a = (cw * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
  const turn = [k * cos, -k * sin, k * sin, k * cos, k * (cx - cos * cx - sin * cy), k * (cy + sin * cx - cos * cy)];
  const corners = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]].map(([x, y]) => [turn[0] * x + turn[2] * y + turn[4], turn[1] * x + turn[3] * y + turn[5]]);
  const minX = Math.min(...corners.map((c) => c[0])), maxX = Math.max(...corners.map((c) => c[0]));
  const minY = Math.min(...corners.map((c) => c[1])), maxY = Math.max(...corners.map((c) => c[1]));
  const bbox = [k * x1, k * y1, k * x1 + (maxX - minX), k * y1 + (maxY - minY)].map(clean);
  const matrix = then([1, 0, 0, 1, bbox[0] - minX, bbox[1] - minY], turn);
  let next: PDFRawStream;
  const wrapped = wrappedContent(s, matrix);
  if (wrapped) {
    next = ctx.flateStream(wrapped, {});
    // The content is stored afresh, so the old filter (and its parameters) must not come along.
    for (const [key, v] of s.dict.entries()) if (key.asString() !== '/Filter' && key.asString() !== '/DecodeParms') next.dict.set(key, v);
    next.dict.set(N('BBox'), ctx.obj(bbox));
  } else {
    // Viewers map the box that /BBox × /Matrix describes onto /Rect, so the look follows the rectangle.
    next = ctx.stream(s.getContents(), {});
    for (const [key, v] of s.dict.entries()) next.dict.set(key, v);
    next.dict.set(N('Matrix'), ctx.obj(then(matrix, nums(s.dict.get(N('Matrix'))) ?? [1, 0, 0, 1, 0, 0]).map(clean)));
  }
  return ctx.register(next);
}

/** Rebuild the stored look (/AP) of an annotation for a scale/rotation. Returns true when something was replaced. */
function transformLook(doc: PDFDocument, d: PDFDict, k: number, cw: number): boolean {
  if (Math.abs(k - 1) < 1e-4 && cw === 0) return false;
  const ap = asDict(doc, d.get(N('AP')));
  if (!ap) return false; // nothing stored: viewers draw the field from /Rect and its attributes
  // The look is often shared (every "Off" state of a radio group, for instance), so a new /AP is built
  // for this annotation and the shared dictionaries and streams are left untouched.
  const ctx = doc.context;
  const next = PDFDict.withContext(ctx);
  let changed = false;
  for (const [key, value] of ap.entries()) {
    const name = key.asString();
    if (name !== '/N' && name !== '/D' && name !== '/R') { next.set(key, value); continue; }
    const single = asStream(doc, value);
    if (single) {
      const made = transformedLook(doc, single, k, cw);
      if (!made) return false;
      next.set(key, made);
    } else {
      // checkbox / radio button: one appearance stream per state
      const states = asDict(doc, value);
      if (!states) { next.set(key, value); continue; }
      const copy = PDFDict.withContext(ctx);
      for (const [state, target] of states.entries()) {
        const s = asStream(doc, target);
        const made = s ? transformedLook(doc, s, k, cw) : undefined;
        if (!made) return false;
        copy.set(state, made);
      }
      next.set(key, copy);
    }
    changed = true;
  }
  if (changed) d.set(N('AP'), next);
  return changed;
}

/** Keep the attributes in step that viewers use when they rebuild the look from the field itself. */
function transformAttributes(doc: PDFDocument, d: PDFDict, k: number, cw: number): void {
  const ctx = doc.context;
  const field = asDict(doc, d.get(N('Parent'))) ?? d; // kid widget or merged field + widget
  const scale = Math.abs(k - 1) > 1e-4;
  if (scale) {
    // /DA and /BS are inherited: widget, then field, then the form's default. A scaled value is written on the widget.
    const da = d.get(N('DA')) ?? field.get(N('DA')) ?? asDict(doc, doc.catalog.get(N('AcroForm')))?.get(N('DA'));
    if (da instanceof PDFString || da instanceof PDFHexString) {
      const text = da.decodeText();
      const scaled = text.replace(/(\d*\.?\d+)\s+Tf\b/, (_m, size: string) => (parseFloat(size) > 0 ? `${clean(parseFloat(size) * k)} Tf` : `${size} Tf`));
      if (scaled !== text) d.set(N('DA'), PDFHexString.fromText(scaled));
    }
    const src = asDict(doc, d.get(N('BS'))) ?? asDict(doc, field.get(N('BS')));
    const width = src ? numOf(src.get(N('W'))) : undefined;
    if (src && width !== undefined && width > 0) {
      const bs = PDFDict.withContext(ctx);
      for (const [key, v] of src.entries()) bs.set(key, v);
      bs.set(N('W'), PDFNumber.of(clean(width * k)));
      d.set(N('BS'), bs);
    }
    const border = nums(d.get(N('Border'))); // the older border description, when a file carries both
    if (border && border.length >= 3 && border[2] > 0) d.set(N('Border'), ctx.obj([border[0], border[1], clean(border[2] * k)]));
  }
  if (cw !== 0) {
    const src = asDict(doc, d.get(N('MK'))) ?? asDict(doc, field.get(N('MK')));
    const mk = PDFDict.withContext(ctx);
    if (src) for (const [key, v] of src.entries()) mk.set(key, v);
    // /MK /R turns the widget counter-clockwise relative to the page.
    mk.set(N('R'), PDFNumber.of(mod360((src ? numOf(src.get(N('R'))) ?? 0 : 0) - cw)));
    d.set(N('MK'), mk);
  }
}

/** At least half of `a` lies inside `r` (both in the same page's base view). */
function mostlyInside(a: Rect, r: Rect): boolean {
  const area = a.width * a.height;
  if (area < 0.01) { // a point-like annotation: go by its centre
    const cx = a.x + a.width / 2, cy = a.y + a.height / 2;
    return cx >= r.x && cx <= r.x + r.width && cy >= r.y && cy <= r.y + r.height;
  }
  const w = Math.min(a.x + a.width, r.x + r.width) - Math.max(a.x, r.x);
  const h = Math.min(a.y + a.height, r.y + r.height) - Math.max(a.y, r.y);
  return w > 0 && h > 0 && (w * h) / area >= 0.5;
}

export interface AnnotationReport {
  /** Moved, scaled or turned along with a region. */
  moved: number;
  /** Hidden because the region that contains them was deleted. */
  hidden: number;
}

/**
 * Apply every moved / scaled / rotated / deleted region to the annotations inside it. `outPages[i]` must be
 * the page object of `pages[i]` in `doc` (as assembled for export); `geoms[i]` its coordinate geometry.
 * Must run on the document that is saved; it never throws for a malformed annotation.
 */
export function applyRegionsToAnnotations(
  doc: PDFDocument,
  pages: PageModel[],
  outPages: PDFPage[],
  geoms: PageGeom[],
  elements: EditorElement[],
  warn: (message: string) => void = () => {},
): AnnotationReport {
  const report: AnnotationReport = { moved: 0, hidden: 0 };
  const indexOf = new Map(pages.map((p, i) => [p.id, i] as const));
  // A duplicated page shares its source page, but only the first model that uses a source page owns its annotations.
  const primary = new Map<number, number>();
  pages.forEach((p, i) => { if (p.source.type === 'pdf' && !primary.has(p.source.index)) primary.set(p.source.index, i); });
  const covers = (r: RegionElement): boolean => regionNeedsMask(r) || regionNeedsTopMask(r); // moved or deleted, never a copy
  const sourceOf = (r: RegionElement): number | undefined => {
    const si = indexOf.get(regionSrcPage(r));
    return si !== undefined && pages[si].source.type === 'pdf' && primary.get(pages[si].source.index) === si ? si : undefined;
  };
  if (!elements.some((e) => e.type === 'region' && covers(e) && sourceOf(e) !== undefined)) return report;

  // Objects that are reachable now and are not afterwards are the looks this pass replaced.
  // (Only those: whatever the source file left unreachable is none of this pass's business.)
  const liveBefore = reachableObjects(doc);

  interface Annot { page: number; ref: PDFRef | undefined; d: PDFDict; rect: number[]; view: Rect }
  const cache = new Map<number, Annot[]>();
  const annotationsOf = (pageIdx: number): Annot[] => {
    const hit = cache.get(pageIdx);
    if (hit) return hit;
    const list: Annot[] = [];
    cache.set(pageIdx, list);
    try {
      outPages[pageIdx].node.Annots()?.asArray().forEach((entry) => {
        const d = asDict(doc, entry);
        const rect = d ? rectOf(d) : null;
        if (!d || !rect) return;
        const g = geoms[pageIdx];
        const p0 = pdfToView({ x: rect[0], y: rect[1] }, g), p1 = pdfToView({ x: rect[0] + rect[2], y: rect[1] + rect[3] }, g);
        list.push({ page: pageIdx, ref: entry instanceof PDFRef ? entry : undefined, d, rect, view: { x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), width: Math.abs(p1.x - p0.x), height: Math.abs(p1.y - p0.y) } });
      });
    } catch { warn('The annotations of a page could not be read and were left unchanged.'); }
    return list;
  };

  // A later region wins: a part cut from inside a moved region takes its fields along.
  const owner = new Map<PDFDict, { a: Annot; r: RegionElement }>();
  for (const el of elements) {
    if (el.type !== 'region' || !covers(el)) continue;
    const si = sourceOf(el);
    if (si === undefined) continue;
    for (const a of annotationsOf(si)) if (mostlyInside(a.view, el.srcRect)) owner.set(a.d, { a, r: el });
  }

  let replaced = false;
  for (const { a, r } of owner.values()) {
    try {
      const d = a.d;
      if (r.removed) {
        // Nothing is redrawn over a deleted area, so its fields must not show (or print) either.
        d.set(N('F'), PDFNumber.of(((numOf(d.get(N('F'))) ?? 0) | HIDDEN | NO_VIEW) & ~PRINT));
        report.hidden++;
        continue;
      }
      const si = a.page, di = indexOf.get(r.pageId);
      const k = r.width / r.srcRect.width;
      if (di === undefined || !Number.isFinite(k) || k <= 0) continue;
      // Source page → base view → where the region is drawn now → destination page.
      const map = (p: Pt): Pt => viewToPdf(regionMap(r, pdfToView(p, geoms[si])), geoms[di]);
      const [x, y, w, h] = a.rect;
      const c = [map({ x, y }), map({ x: x + w, y }), map({ x: x + w, y: y + h }), map({ x, y: y + h })];
      const x0 = Math.min(...c.map((p) => p.x)), x1 = Math.max(...c.map((p) => p.x));
      const y0 = Math.min(...c.map((p) => p.y)), y1 = Math.max(...c.map((p) => p.y));
      if (x1 - x0 < 0.1 || y1 - y0 < 0.1) continue;
      // Turned clockwise in the destination page's user space, the way the exporter turns the region itself.
      const cw = mod360(r.rotation + geoms[si].intrinsicRotation - geoms[di].intrinsicRotation);
      if (transformLook(doc, d, k, cw)) replaced = true;
      transformAttributes(doc, d, k, cw);
      d.set(N('Rect'), doc.context.obj([x0, y0, x1, y1].map(clean)));
      if (di !== si && a.ref) {
        // An annotation belongs to exactly one page.
        outPages[si].node.Annots()?.remove(outPages[si].node.Annots()!.asArray().indexOf(a.ref));
        const dest = outPages[di].node;
        if (!dest.Annots()) dest.set(N('Annots'), doc.context.obj([]));
        dest.Annots()!.push(a.ref);
        if (d.has(N('P'))) d.set(N('P'), outPages[di].ref);
      }
      report.moved++;
    } catch { warn('A form field inside a moved region could not be moved and stays at its original place.'); }
  }
  if (replaced) {
    try { dropUnreachable(doc, liveBefore); } catch { /* keep the unreferenced objects rather than fail */ }
  }
  return report;
}
