/**
 * pdf-lib overlay export engine.
 *
 * IMPORTANT (honesty note): pdf-lib cannot edit existing text objects in arbitrary PDFs.
 * Edited original text is therefore exported as: [opaque mask over the original text box]
 * + [new text drawn on top]. The original text operators remain in the content stream
 * underneath the mask (so it can still be extracted by tools that ignore painting order).
 * See docs/ENGINES.md for engines that can truly rewrite content streams.
 */
import {
  PDFDict, PDFDocument, PDFEmbeddedPage, PDFFont, PDFImage, PDFName, PDFPage, PDFOperator, degrees, LineCapStyle, LineJoinStyle,
  beginText, endText, popGraphicsState, pushGraphicsState, setCharacterSqueeze, setFillingRgbColor, setFontAndSize, setGraphicsState,
  setLineCap, setLineJoin, setLineWidth, setStrokingRgbColor, setTextMatrix, setTextRenderingMode, showText, TextRenderingMode,
  appendBezierCurve, closePath, fill, fillAndStroke, lineTo, moveTo, stroke,
} from 'pdf-lib';
import type { DrawingElement, EditorElement, ImageElement, PageModel, RegionElement, ShapeElement, TextBlock, TextElement } from '@/types/editor';
import { regionActive, regionMaskPage, regionNeedsMask, regionNeedsTopMask, regionSrcPage } from '@/engine/regions';
import { hexToRgb } from '@/lib/colors';
import { boxCorners, localToView, pdfToView, viewAngleToPdf, viewToPdf, type Box, type PageGeom, type Pt } from '@/engine/coords';
import { layoutText } from '@/engine/text/layout';
import { sanitizeText } from '@/engine/text/sanitize';
import { ExportError, type ExportEngine, type ExportInput } from './engine';
import { FontBook, browserFontLoader } from './fonts';
import { assemblePagesInPlace } from './pages';
import { applyRegionsToAnnotations } from './annotations';

const rgbOps = (hex: string) => {
  const { r, g, b } = hexToRgb(hex);
  return [r / 255, g / 255, b / 255] as const;
};

const fin = (...n: number[]): boolean => n.every((v) => Number.isFinite(v));
const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);

function dataUrlToBytes(url: string): Uint8Array {
  const comma = url.indexOf(',');
  const bin = atob(url.slice(comma + 1));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const KAPPA = 0.5522847498;

/** Collects path operators in PDF user space from view-space points. */
class PathBuilder {
  readonly ops: PDFOperator[] = [];
  constructor(private conv: (p: Pt) => Pt) {}
  move(p: Pt) { const q = this.conv(p); this.ops.push(moveTo(q.x, q.y)); return this; }
  line(p: Pt) { const q = this.conv(p); this.ops.push(lineTo(q.x, q.y)); return this; }
  curve(c1: Pt, c2: Pt, p: Pt) {
    const a = this.conv(c1), b = this.conv(c2), c = this.conv(p);
    this.ops.push(appendBezierCurve(a.x, a.y, b.x, b.y, c.x, c.y));
    return this;
  }
  close() { this.ops.push(closePath()); return this; }
}

interface PaintStyle { fill?: string | null; stroke?: string | null; strokeWidth?: number; opacity?: number; join?: LineJoinStyle }

/** True when the element's numbers are all usable (NaN/Infinity would write a corrupt PDF). */
function validElement(el: EditorElement): boolean {
  if (!fin(el.x, el.y, el.width, el.height, el.rotation)) return false;
  switch (el.type) {
    case 'text': return fin(el.fontSize, el.lineHeight, el.letterSpacing) && el.fontSize > 0;
    case 'shape': return fin(el.strokeWidth, el.radius);
    case 'drawing': return fin(el.strokeWidth, el.origW, el.origH) && el.points.every(Number.isFinite);
    case 'region': return fin(el.srcRect.x, el.srcRect.y, el.srcRect.width, el.srcRect.height) && el.srcRect.width > 0 && el.srcRect.height > 0 && el.width > 0;
    default: return true;
  }
}

export class PdfLibOverlayEngine implements ExportEngine {
  readonly id = 'pdf-lib-overlay';
  readonly name = 'pdf-lib overlay engine';
  readonly capabilities = {
    replacesOriginalText: false,
    description:
      'Edited text is drawn over an opaque mask that covers the original. The original text stays in the file underneath.',
  };

  async export(input: ExportInput): Promise<Uint8Array> {
    const { sourceBytes, pages } = input;
    const warn = input.onWarning ?? (() => {});
    let src: PDFDocument | null = null;
    if (sourceBytes) {
      try {
        src = await PDFDocument.load(sourceBytes, { updateMetadata: false });
      } catch (e) {
        const msg = (e as Error)?.message ?? '';
        if (/encrypt/i.test(msg)) throw new ExportError('encrypted', 'This PDF is encrypted and cannot be re-saved by the local export engine.');
        throw new ExportError('parse', `The source PDF could not be parsed for export: ${msg}`);
      }
    }

    // Elements with unusable numbers are skipped (they would corrupt the file), everything else is drawn.
    const elements = input.elements.filter((e) => {
      if (validElement(e)) return true;
      warn(`Skipped a ${e.type} element with invalid geometry.`);
      return false;
    });

    // Pages are edited IN PLACE in the original document (reorder / delete / duplicate / blank), so the
    // catalog (forms, outlines, metadata) survives and deleted pages' content is dropped from the file.
    let out: PDFDocument;
    let outPages: PDFPage[];
    try {
      if (src) {
        out = src;
        outPages = assemblePagesInPlace(src, pages).pages;
      } else {
        out = await PDFDocument.create();
        outPages = pages.map((p) => out.addPage([p.width, p.height]));
      }
    } catch (e) {
      if (e instanceof ExportError) throw e;
      throw new ExportError('parse', `Could not assemble the output pages: ${(e as Error).message}`);
    }

    const indexOf = new Map(pages.map((p, i) => [p.id, i] as const));
    const byPage = new Map<string, EditorElement[]>();
    for (const e of elements) {
      const l = byPage.get(e.pageId);
      if (l) l.push(e); else byPage.set(e.pageId, [e]);
    }

    // OCR blocks that become an invisible text layer: skip the ones the user edited/removed (drawn visibly instead).
    const handledBlocks = new Set<string>();
    for (const e of elements) if (e.type === 'text' && e.origin && (e.origin.dirty || e.origin.removed)) handledBlocks.add(e.origin.blockId);
    const ocrByPage = new Map<string, TextBlock[]>();
    for (const [pid, blocks] of Object.entries(input.ocrBlocks ?? {})) {
      if (!indexOf.has(pid)) continue;
      const keep = blocks.filter((b) => b.kind === 'ocr' && !handledBlocks.has(b.id) && b.text.replace(/\s+/g, '') !== '' && fin(b.bbox.x, b.bbox.y, b.bbox.width, b.bbox.height, b.rotation, b.fontSize, b.baselineOffset) && b.fontSize > 0);
      if (keep.length) ocrByPage.set(pid, keep);
    }

    // Only fonts that will actually be drawn are loaded/embedded.
    const book = new FontBook(out, input.fontLoader ?? browserFontLoader, input.fontBase ?? '/fonts', { customFonts: input.customFonts, onWarning: warn });
    const fontJobs: { face: { fontFamily: TextElement['fontFamily']; bold: boolean; italic: boolean }; text: string }[] = [];
    for (const e of elements) {
      if (e.type !== 'text' || !indexOf.has(e.pageId) || !textIsDrawn(e)) continue;
      fontJobs.push({ face: { fontFamily: e.fontFamily, bold: e.bold, italic: e.italic }, text: sanitizeText(e.text) });
    }
    for (const blocks of ocrByPage.values()) for (const b of blocks) fontJobs.push({ face: { fontFamily: 'Arial', bold: false, italic: false }, text: sanitizeText(b.text) });
    try {
      await book.prefetchTexts(fontJobs);
    } catch (e) {
      throw new ExportError('font', `Could not load fonts for export: ${(e as Error).message}`);
    }

    const imageCache = new Map<string, PDFImage>();
    const geoms: PageGeom[] = pages.map((m) => ({ view: m.view, intrinsicRotation: m.intrinsicRotation }));
    const ctxs = pages.map((_, i) => new DrawContext(out, outPages[i], geoms[i], book, imageCache));

    // Regions are embedded from the ORIGINAL content of the page they came from, so every embed happens
    // before anything is drawn on any page (a region can now live on a different page than its source).
    const embedded = new Map<string, PDFEmbeddedPage>();
    const liftedFrom = new Map<string, RegionElement[]>(); // regions whose source area on this page must be covered
    const topMasks = new Map<string, RegionElement[]>(); // covers for parts moved off this page after being lifted from a moved region on it
    for (const el of elements) {
      if (el.type !== 'region') continue;
      if (regionActive(el)) {
        const si = indexOf.get(regionSrcPage(el));
        if (si === undefined) throw new ExportError('parse', 'A region was moved here from a page that has since been deleted. Delete that region or restore the page.');
        try { embedded.set(el.id, await ctxs[si].embedRegion(el)); } catch (e) { throw new ExportError('parse', `Could not embed a moved region: ${(e as Error).message}`); }
      }
      if (regionNeedsMask(el)) { const k = regionSrcPage(el); (liftedFrom.get(k) ?? liftedFrom.set(k, []).get(k)!).push(el); }
      if (el.pageId !== regionMaskPage(el) && regionNeedsTopMask(el)) { const k = regionMaskPage(el); (topMasks.get(k) ?? topMasks.set(k, []).get(k)!).push(el); }
    }

    for (let i = 0; i < pages.length; i++) {
      const model = pages[i];
      const page = outPages[i];
      const ctx = ctxs[i];
      const own = byPage.get(model.id) ?? [];
      // Total rotation = the page's own /Rotate + whatever the user added.
      page.setRotation(degrees((model.intrinsicRotation + model.rotation) % 360));
      // Areas lifted from THIS page (their regions may now be on another page).
      for (const el of liftedFrom.get(model.id) ?? []) ctx.regionMask(el);
      // Masks first so that moved text never gets covered by another block's mask.
      for (const el of own) if (el.type === 'text' && el.origin && (el.origin.dirty || el.origin.removed) && !el.origin.onTop) ctx.mask(el);
      for (const el of own) {
        if (el.type === 'text') {
          if (el.origin?.onTop && (el.origin.dirty || el.origin.removed)) ctx.mask(el);
          if (el.origin?.removed) continue;
          if (el.origin && !el.origin.dirty) continue;
          ctx.text(el);
        } else if (el.type === 'region') {
          if (regionNeedsTopMask(el) && regionMaskPage(el) === model.id) ctx.coverBox(el.maskAt!, el.maskColor);
          const emb = embedded.get(el.id);
          if (emb) ctx.region(el, emb, geoms[indexOf.get(regionSrcPage(el))!]);
        } else if (el.type === 'image') await ctx.image(el);
        else if (el.type === 'shape') ctx.shape(el);
        else if (el.type === 'drawing') ctx.drawing(el);
      }
      for (const el of topMasks.get(model.id) ?? []) ctx.coverBox(el.maskAt!, el.maskColor);
      for (const b of ocrByPage.get(model.id) ?? []) ctx.invisibleText(b);
      input.onProgress?.(i + 1, pages.length);
    }
    // Form fields are annotations, not page content: they follow the regions that move them.
    try { applyRegionsToAnnotations(out, pages, outPages, geoms, elements, warn); } catch { /* best effort: a malformed annotation must not fail the export */ }
    out.setProducer('PDF Editor X (pdf-lib)');
    out.setModificationDate(new Date());
    if (input.title) out.setTitle(input.title);
    return out.save();
  }
}

/** Will `el` produce visible text on export? */
function textIsDrawn(el: TextElement): boolean {
  if (el.origin?.removed) return false;
  if (el.origin && !el.origin.dirty) return false;
  return !!sanitizeText(el.text).trim();
}

function cloneDict(d: PDFDict): PDFDict {
  const c = PDFDict.withContext(d.context);
  for (const [k, v] of d.entries()) c.set(k, v instanceof PDFDict ? cloneDict(v) : v);
  return c;
}

class DrawContext {
  private gsKeys = new Map<number, PDFName>();
  private fontKeys = new Map<PDFFont, PDFName>();

  constructor(
    private doc: PDFDocument,
    private page: PDFPage,
    private g: PageGeom,
    private book: FontBook,
    private images: Map<string, PDFImage>,
  ) {}

  private pdf = (p: Pt): Pt => viewToPdf(p, this.g);
  private path = () => new PathBuilder(this.pdf);

  /** ExtGState for a constant opacity (cached per page: pdf-lib would add a new dictionary on every call). */
  private gs(opacity: number | undefined): PDFName | undefined {
    const o = opacity === undefined ? 1 : clamp01(opacity);
    if (o >= 1) return undefined;
    let k = this.gsKeys.get(o);
    if (!k) {
      k = this.page.node.newExtGState('GS', this.doc.context.obj({ Type: 'ExtGState', ca: o, CA: o }));
      this.gsKeys.set(o, k);
    }
    return k;
  }

  private fontKey(font: PDFFont): PDFName {
    let k = this.fontKeys.get(font);
    if (!k) { k = this.page.node.newFontDictionary(font.name, font.ref); this.fontKeys.set(font, k); }
    return k;
  }

  private paint(pathOps: PDFOperator[], st: PaintStyle): void {
    const hasFill = !!st.fill;
    const hasStroke = !!st.stroke;
    if (!hasFill && !hasStroke) return;
    const ops: PDFOperator[] = [pushGraphicsState()];
    const g = this.gs(st.opacity);
    if (g) ops.push(setGraphicsState(g));
    if (hasFill) ops.push(setFillingRgbColor(...rgbOps(st.fill!)));
    if (hasStroke) {
      ops.push(setStrokingRgbColor(...rgbOps(st.stroke!)), setLineWidth(Math.max(0, st.strokeWidth ?? 1)), setLineCap(LineCapStyle.Round));
      if (st.join !== undefined) ops.push(setLineJoin(st.join));
    }
    ops.push(...pathOps, hasFill && hasStroke ? fillAndStroke() : hasFill ? fill() : stroke(), popGraphicsState());
    this.page.pushOperators(...ops);
  }

  private polygon(points: Pt[], st: PaintStyle): void {
    const b = this.path().move(points[0]);
    for (let i = 1; i < points.length; i++) b.line(points[i]);
    b.close();
    this.paint(b.ops, st);
  }

  /** Box of a region's source area in PDF user space. */
  private regionPdfBox(r: RegionElement, g: PageGeom = this.g): { left: number; bottom: number; right: number; top: number } {
    const s = r.srcRect;
    const pts = [{ x: s.x, y: s.y }, { x: s.x + s.width, y: s.y }, { x: s.x + s.width, y: s.y + s.height }, { x: s.x, y: s.y + s.height }].map((p) => viewToPdf(p, g));
    return {
      left: Math.min(...pts.map((p) => p.x)),
      right: Math.max(...pts.map((p) => p.x)),
      bottom: Math.min(...pts.map((p) => p.y)),
      top: Math.max(...pts.map((p) => p.y)),
    };
  }

  async embedRegion(r: RegionElement): Promise<PDFEmbeddedPage> {
    // The page's Resources may be inherited from the page tree; copy them from wherever they live.
    const res = this.page.node.getInheritableAttribute(PDFName.of('Resources'));
    const resDict = res instanceof PDFDict ? res : res ? this.doc.context.lookupMaybe(res, PDFDict) : undefined;
    const emb = await this.doc.embedPage(this.page, this.regionPdfBox(r));
    await emb.embed();
    // The form initially SHARES the page's Resources dict. Drawing the form onto the page later adds an
    // /XObject entry to that dict, which would make the form reference itself (viewers recurse forever).
    // Give the form its own deep copy taken now, before anything is drawn.
    const form = this.doc.context.lookup(emb.ref);
    if (resDict && form && 'dict' in form) (form as { dict: PDFDict }).dict.set(PDFName.of('Resources'), cloneDict(resDict));
    return emb;
  }

  /** Cover the area a region was lifted from. */
  regionMask(r: RegionElement): void {
    const s = r.srcRect;
    const pad = 0.5;
    this.polygon(boxCorners({ x: s.x - pad, y: s.y - pad, width: s.width + pad * 2, height: s.height + pad * 2, rotation: 0 }), { fill: r.maskColor });
  }

  /**
   * Draw the embedded (vector) region at its new place. The form's lower-left corner (in unrotated
   * PDF space) is the anchor; we find where that corner lands after scale/rotate/move in view space.
   */
  region(r: RegionElement, emb: PDFEmbeddedPage, srcG: PageGeom = this.g): void {
    const s = r.srcRect;
    const k = r.width / s.width;
    const b = this.regionPdfBox(r, srcG);
    const v0 = pdfToView({ x: b.left, y: b.bottom }, srcG);
    const box: Box = { x: r.x, y: r.y, width: r.width, height: r.height, rotation: r.rotation };
    const p = this.pdf(localToView(box, (v0.x - s.x) * k, (v0.y - s.y) * k));
    this.page.drawPage(emb, { x: p.x, y: p.y, xScale: k, yScale: k, rotate: degrees(-r.rotation - srcG.intrinsicRotation + this.g.intrinsicRotation), opacity: r.opacity < 1 ? clamp01(r.opacity) : undefined });
  }

  /** Opaque cover over a box in view space (used for regions captured from inside a moved region). */
  coverBox(b: { x: number; y: number; width: number; height: number; rotation: number }, fillColor: string): void {
    const pad = 0.5;
    this.polygon(boxCorners({ x: b.x - pad, y: b.y - pad, width: b.width + pad * 2, height: b.height + pad * 2, rotation: b.rotation }), { fill: fillColor });
  }

  /** Opaque rectangle covering the ORIGINAL text of an edited block. */
  mask(el: TextElement): void {
    const o = el.origin!;
    const pad = 0.75;
    const box: Box = { x: o.bbox.x - pad, y: o.bbox.y - pad, width: o.bbox.width + pad * 2, height: o.bbox.height + pad * 2, rotation: o.rotation };
    this.polygon(boxCorners(box), { fill: o.maskColor });
  }

  text(el: TextElement): void {
    const text = sanitizeText(el.text);
    if (!text.trim() && !el.background) return;
    const layout = layoutText({ ...el, text }, this.book.measure);
    const box: Box = { x: el.x, y: el.y, width: el.width, height: el.height, rotation: el.rotation };
    const angle = (viewAngleToPdf(el.rotation, this.g) * Math.PI) / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const face = { fontFamily: el.fontFamily, bold: el.bold, italic: el.italic };
    const size = layout.drawSize;
    const opacity = clamp01(el.opacity);
    const gs = this.gs(opacity);
    const col = rgbOps(el.color);
    const spaced = el.letterSpacing !== 0;

    layout.lines.forEach((line, li) => {
      const lineTop = li * layout.lineHeightPt;
      if (el.background && line.text.length) {
        const pad = el.fontSize * 0.05;
        this.polygon(
          // a justified line is wider than its natural width by the extra word spacing
          boxCorners({ x: el.x + line.x - pad, y: el.y + lineTop, width: line.width + line.wordSpacing * (line.text.split(' ').length - 1) + pad * 2, height: layout.lineHeightPt, rotation: el.rotation }),
          { fill: el.background, opacity },
        );
      }
      if (!line.text) return;
      // One text object per line: font, colour and opacity are set once, each chunk only needs a matrix + string.
      const ops: PDFOperator[] = [pushGraphicsState()];
      if (gs) ops.push(setGraphicsState(gs));
      ops.push(beginText(), setFillingRgbColor(...col));
      let curFont: PDFFont | undefined;
      const words = line.wordSpacing > 0 ? line.text.split(' ') : [line.text];
      let cursor = line.x; // x along the baseline (local units)
      const spaceW = line.wordSpacing > 0 ? this.book.measure(' ', face, size) : 0;
      words.forEach((word, wi) => {
        if (word) {
          for (const run of this.book.runs(word, face)) {
            const chunks = spaced && !run.bengali ? [...run.text] : [run.text];
            for (const chunk of chunks) {
              if (chunk === '') continue;
              const p = this.pdf(localToView(box, cursor, line.baseline));
              if (run.font !== curFont) { ops.push(setFontAndSize(this.fontKey(run.font), size)); curFont = run.font; }
              ops.push(setTextMatrix(cos, sin, -sin, cos, p.x, p.y), showText(run.font.encodeText(chunk)));
              cursor += this.book.widthOf(run.font, chunk, size) + el.letterSpacing * [...chunk].length;
            }
          }
        }
        if (wi < words.length - 1) cursor += spaceW + el.letterSpacing + line.wordSpacing;
      });
      ops.push(endText(), popGraphicsState());
      this.page.pushOperators(...ops);
      const lineEnd = cursor;
      const t = Math.max(0.5, size / 16);
      if (el.underline) this.line(box, line.x, lineEnd, line.baseline + size * 0.12, t, el);
      if (el.strike) this.line(box, line.x, lineEnd, line.baseline - size * 0.28, t, el);
    });
  }

  private line(box: Box, x0: number, x1: number, y: number, thickness: number, el: TextElement): void {
    const b = this.path().move(localToView(box, x0, y)).line(localToView(box, x1, y));
    this.paint(b.ops, { stroke: el.color, strokeWidth: thickness, opacity: el.opacity });
  }

  /**
   * Invisible (render mode 3) text over an OCR block so the page is searchable/selectable. The text is
   * squeezed horizontally (Tz) to the block's measured width so selection boxes line up with the image.
   */
  invisibleText(b: TextBlock): void {
    const text = sanitizeText(b.text).replace(/\s*\n\s*/g, ' ').trim();
    if (!text) return;
    const face = { fontFamily: 'Arial' as const, bold: false, italic: false };
    const size = b.fontSize;
    const runs = this.book.runs(text, face);
    const natural = runs.reduce((w, r) => w + this.book.widthOf(r.font, r.text, size), 0);
    if (!(natural > 0)) return;
    const squeeze = Math.min(500, Math.max(10, (b.bbox.width / natural) * 100));
    const box: Box = { x: b.bbox.x, y: b.bbox.y, width: b.bbox.width, height: b.bbox.height, rotation: b.rotation };
    const a = (viewAngleToPdf(b.rotation, this.g) * Math.PI) / 180;
    const cos = Math.cos(a), sin = Math.sin(a);
    const ops: PDFOperator[] = [pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible), setCharacterSqueeze(squeeze)];
    let cursor = 0;
    let cur: PDFFont | undefined;
    for (const r of runs) {
      const p = this.pdf(localToView(box, cursor, b.baselineOffset));
      if (r.font !== cur) { ops.push(setFontAndSize(this.fontKey(r.font), size)); cur = r.font; }
      ops.push(setTextMatrix(cos, sin, -sin, cos, p.x, p.y), showText(r.font.encodeText(r.text)));
      cursor += (this.book.widthOf(r.font, r.text, size) * squeeze) / 100;
    }
    ops.push(endText(), popGraphicsState());
    this.page.pushOperators(...ops);
  }

  private async embedImage(el: ImageElement): Promise<PDFImage> {
    const hit = this.images.get(el.src);
    if (hit) return hit;
    const bytes = dataUrlToBytes(el.src);
    let img: PDFImage;
    try {
      // Trust the bytes over the declared mime type (e.g. "image/jpg", or a JPEG saved with a .png name).
      const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
      const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
      img = isJpeg || (!isPng && /jpe?g/i.test(el.mime)) ? await this.doc.embedJpg(bytes) : await this.doc.embedPng(bytes);
    } catch (e) {
      throw new ExportError('image', `An inserted image could not be embedded (${el.mime}): ${(e as Error).message}`);
    }
    this.images.set(el.src, img);
    return img;
  }

  async image(el: ImageElement): Promise<void> {
    const img = await this.embedImage(el);
    const box: Box = { x: el.x, y: el.y, width: el.width, height: el.height, rotation: el.rotation };
    // pdf-lib rotates about the image's lower-left corner → that corner in PDF space:
    const bl = this.pdf(localToView(box, 0, el.height));
    this.page.drawImage(img, { x: bl.x, y: bl.y, width: el.width, height: el.height, rotate: degrees(viewAngleToPdf(el.rotation, this.g)), opacity: el.opacity < 1 ? clamp01(el.opacity) : undefined });
  }

  shape(el: ShapeElement): void {
    const box: Box = { x: el.x, y: el.y, width: el.width, height: el.height, rotation: el.rotation };
    const L = (lx: number, ly: number): Pt => localToView(box, lx, ly);
    const w = el.width;
    const h = el.height;
    const style: PaintStyle = { fill: el.fill, stroke: el.stroke, strokeWidth: el.strokeWidth, opacity: el.opacity };
    const b = this.path();
    switch (el.shape) {
      case 'rect':
        b.move(L(0, 0)).line(L(w, 0)).line(L(w, h)).line(L(0, h)).close();
        this.paint(b.ops, style);
        break;
      case 'rounded': {
        const r = Math.max(0, Math.min(el.radius, w / 2, h / 2));
        const k = r * KAPPA;
        b.move(L(r, 0)).line(L(w - r, 0)).curve(L(w - r + k, 0), L(w, r - k), L(w, r))
          .line(L(w, h - r)).curve(L(w, h - r + k), L(w - r + k, h), L(w - r, h))
          .line(L(r, h)).curve(L(r - k, h), L(0, h - r + k), L(0, h - r))
          .line(L(0, r)).curve(L(0, r - k), L(r - k, 0), L(r, 0)).close();
        this.paint(b.ops, style);
        break;
      }
      case 'ellipse':
      case 'circle': {
        const rx = w / 2, ry = h / 2, cx = w / 2, cy = h / 2, kx = rx * KAPPA, ky = ry * KAPPA;
        b.move(L(cx + rx, cy))
          .curve(L(cx + rx, cy + ky), L(cx + kx, cy + ry), L(cx, cy + ry))
          .curve(L(cx - kx, cy + ry), L(cx - rx, cy + ky), L(cx - rx, cy))
          .curve(L(cx - rx, cy - ky), L(cx - kx, cy - ry), L(cx, cy - ry))
          .curve(L(cx + kx, cy - ry), L(cx + rx, cy - ky), L(cx + rx, cy)).close();
        this.paint(b.ops, style);
        break;
      }
      case 'line':
      case 'arrow': {
        const sw = Math.max(0.1, el.strokeWidth);
        const strokeCol = el.stroke ?? '#000000';
        const cy = h / 2;
        if (el.shape === 'line') {
          b.move(L(0, cy)).line(L(w, cy));
          this.paint(b.ops, { stroke: strokeCol, strokeWidth: sw, opacity: el.opacity });
        } else {
          const head = Math.min(Math.max(10, sw * 4), w);
          b.move(L(0, cy)).line(L(w - head * 0.8, cy));
          this.paint(b.ops, { stroke: strokeCol, strokeWidth: sw, opacity: el.opacity });
          this.polygon([L(w, cy), L(w - head, cy - head * 0.45), L(w - head, cy + head * 0.45)], { fill: strokeCol, opacity: el.opacity });
        }
        break;
      }
    }
  }

  drawing(el: DrawingElement): void {
    const box: Box = { x: el.x, y: el.y, width: el.width, height: el.height, rotation: el.rotation };
    const sx = el.origW ? el.width / el.origW : 1;
    const sy = el.origH ? el.height / el.origH : 1;
    const pts: Pt[] = [];
    for (let i = 0; i + 1 < el.points.length; i += 2) pts.push(localToView(box, el.points[i] * sx, el.points[i + 1] * sy));
    if (!pts.length) return;
    if (pts.length === 1) {
      // A single tap: a filled dot of the pen's diameter.
      const c = pts[0];
      const r = Math.max(0.05, el.strokeWidth / 2);
      const k = r * KAPPA;
      const b = this.path().move({ x: c.x + r, y: c.y })
        .curve({ x: c.x + r, y: c.y + k }, { x: c.x + k, y: c.y + r }, { x: c.x, y: c.y + r })
        .curve({ x: c.x - k, y: c.y + r }, { x: c.x - r, y: c.y + k }, { x: c.x - r, y: c.y })
        .curve({ x: c.x - r, y: c.y - k }, { x: c.x - k, y: c.y - r }, { x: c.x, y: c.y - r })
        .curve({ x: c.x + k, y: c.y - r }, { x: c.x + r, y: c.y - k }, { x: c.x + r, y: c.y }).close();
      this.paint(b.ops, { fill: el.stroke, opacity: el.opacity });
      return;
    }
    const b = this.path().move(pts[0]);
    for (let i = 1; i < pts.length; i++) b.line(pts[i]);
    // Round joins: freehand strokes with mitred joins grow spikes at sharp turns.
    this.paint(b.ops, { stroke: el.stroke, strokeWidth: el.strokeWidth, opacity: el.opacity, join: LineJoinStyle.Round });
  }
}

export const defaultExportEngine: ExportEngine = new PdfLibOverlayEngine();

export async function exportPdf(input: ExportInput, engine: ExportEngine = defaultExportEngine): Promise<Uint8Array> {
  try {
    return await engine.export(input);
  } catch (e) {
    if (e instanceof ExportError) throw e;
    throw new ExportError('unknown', `Export failed: ${(e as Error).message}`);
  }
}

export type { EditorElement, PageModel };
