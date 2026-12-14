import { describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObject, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream, degrees } from 'pdf-lib';
import { PdfLibOverlayEngine } from '@/engine/export/pdflib-engine';
import { createRegion } from '@/editor/factory';
import type { RegionElement } from '@/types/editor';
import { sample, pageModels, renderPixels, fsFontLoader } from './helpers';

/**
 * Form fields are annotations, not page content. A region only re-embeds the content stream, so the
 * exporter has to carry the fields along. Companion of tests/region.test.ts, on sample-form.pdf.
 */

const N = PDFName.of;
const numOf = (o: PDFObject | undefined): number | undefined => (o instanceof PDFNumber ? o.asNumber() : undefined);
const textOf = (o: PDFObject | undefined): string => (o && 'decodeText' in o ? String((o as { decodeText(): string }).decodeText()) : '');
const dark = (p: [number, number, number]) => p[0] + p[1] + p[2] < 300;

interface Look { ref: string; bbox: number[]; matrix: number[]; content: string; stored: Uint8Array; filter: string }
interface Widget {
  page: number;
  /** [x, y, x2, y2] in PDF user space. */
  raw: number[];
  /** [x, top, w, h] in top-down view points (pages without /Rotate). */
  view: number[];
  flags: number;
  da: string;
  mkRotation: number;
  /** The normal appearance: itself, or its "Off" state for checkboxes and radio buttons. */
  look: Look | null;
}

const deref = (doc: PDFDocument, o: PDFObject | undefined): PDFObject | undefined => (o instanceof PDFRef ? doc.context.lookup(o) : o);
const asDict = (doc: PDFDocument, o: PDFObject | undefined): PDFDict | undefined => { const v = deref(doc, o); return v instanceof PDFDict ? v : undefined; };
const asStream = (doc: PDFDocument, o: PDFObject | undefined): PDFStream | undefined => { const v = deref(doc, o); return v instanceof PDFStream ? v : undefined; };
/** The field's full name: pdf-lib nests "g1.title" as a parent field "g1" with a child "title". */
function fieldName(doc: PDFDocument, d: PDFDict): string {
  const parts: string[] = [];
  for (let cur: PDFDict | undefined = d; cur; cur = asDict(doc, cur.get(N('Parent')))) { const t = textOf(cur.get(N('T'))); if (t) parts.unshift(t); }
  return parts.join('.');
}
const annotsOf = (bytes: Uint8Array): Promise<PDFDocument> => PDFDocument.load(bytes);

/** Field name -> widget(s), numbered when a field has several ("auth.only", "auth.only#2"). */
async function widgets(bytes: Uint8Array): Promise<Map<string, Widget>> {
  const doc = await PDFDocument.load(bytes);
  const out = new Map<string, Widget>();
  const seen = new Map<string, number>();
  doc.getPages().forEach((page, pi) => {
    const H = page.getHeight();
    page.node.Annots()?.asArray().forEach((entry) => {
      const d = asDict(doc, entry);
      if (!d) return;
      const name = fieldName(doc, d);
      const n = (d.get(N('Rect')) as PDFArray | undefined)?.asArray().map((v) => numOf(v) ?? NaN);
      if (!name || !n || n.length < 4 || n.some((v) => !Number.isFinite(v))) return; // not a usable field
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      let look: Look | null = null;
      const normal = asDict(doc, d.get(N('AP')))?.get(N('N'));
      const stream = asStream(doc, normal) ?? asStream(doc, asDict(doc, normal)?.get(N('Off')));
      if (stream) {
        const matrix = (o: PDFObject | undefined) => (o instanceof PDFArray ? o.asArray().map((v) => numOf(v) ?? NaN) : [1, 0, 0, 1, 0, 0]);
        const filter = stream.dict.get(N('Filter'));
        look = {
          ref: String(doc.context.getObjectRef(stream) ?? 'direct'),
          bbox: matrix(stream.dict.get(N('BBox'))),
          matrix: matrix(stream.dict.get(N('Matrix'))),
          content: new TextDecoder().decode(contentOf(stream)).replace(/\s+/g, ' '),
          stored: (stream as PDFRawStream).getContents(),
          filter: filter instanceof PDFName ? filter.asString() : '', // "/FlateDecode", "/DCTDecode", …
        };
      }
      out.set(count > 1 ? `${name}#${count}` : name, {
        page: pi,
        raw: n,
        view: [Math.min(n[0], n[2]), H - Math.max(n[1], n[3]), Math.abs(n[2] - n[0]), Math.abs(n[3] - n[1])],
        flags: numOf(d.get(N('F'))) ?? 0,
        da: textOf(d.get(N('DA'))),
        mkRotation: numOf(asDict(doc, d.get(N('MK')))?.get(N('R'))) ?? 0,
        look,
      });
    });
  });
  return out;
}

/** The look's content: decoded when its filter can be undone, the stored bytes otherwise. */
function contentOf(stream: PDFStream): Uint8Array {
  try { return decodePDFRawStream(stream as PDFRawStream).decode(); } catch { return (stream as PDFRawStream).getContents(); }
}

type Img = Awaited<ReturnType<typeof renderPixels>>;
/** Dark pixels inside a box given in view points; the render is at `scale` px per point. */
function darkCount(img: Img, x0: number, y0: number, w: number, h: number, scale: number) {
  let n = 0;
  for (let y = y0 * scale; y < (y0 + h) * scale; y += 1) for (let x = x0 * scale; x < (x0 + w) * scale; x += 1) if (dark(img.pixel(x, y))) n++;
  return n;
}

async function exportWith(elements: RegionElement[], source = src, models = page, onWarning?: (w: string) => void) {
  return new PdfLibOverlayEngine().export({ sourceBytes: source, pages: models, elements, fontLoader: fsFontLoader, onWarning });
}

const src = sample('sample-form.pdf');
/** "the first / second guardian only": two 9×9 circles at x 46, the rest is label text. */
const RADIO_ROWS = { x: 38, y: 260, width: 416, height: 32 };
/** Title / First name / Date of birth of the first guardian: three 180×15 text fields at x 210. */
const TEXT_ROWS = { x: 40, y: 120, width: 360, height: 76 };
/** Only the circles: the labels start at x 60. */
const CIRCLES = { x: 44, y: 264, width: 14, height: 28 };
const page = await pageModels(src);
const region = (rect: { x: number; y: number; width: number; height: number }, patch: Partial<RegionElement> = {}): RegionElement => ({
  ...createRegion(page[0].id, rect, 'data:image/png;base64;', '#ebebeb'),
  ...patch,
});
/** Where a point of the region's source ends up after a clockwise turn about the region's centre (view points). */
const turned = (p: [number, number], centre: [number, number], deg: number): [number, number] => {
  const a = (deg * Math.PI) / 180, dx = p[0] - centre[0], dy = p[1] - centre[1];
  return [centre[0] + dx * Math.cos(a) - dy * Math.sin(a), centre[1] + dx * Math.sin(a) + dy * Math.cos(a)];
};

describe('regions carry their form fields', () => {
  it('moves the fields with the region and leaves every other field alone', async () => {
    const before = await widgets(src);
    expect(before.size).toBe(11);
    const out = await exportWith([region(RADIO_ROWS, { y: RADIO_ROWS.y + 240 })]);
    const after = await widgets(out);
    expect([...after.keys()]).toEqual([...before.keys()]);
    for (const [name, a] of after) {
      const b = before.get(name)!;
      const isRadio = name.startsWith('auth.only');
      expect(a.view).toEqual([b.view[0], b.view[1] + (isRadio ? 240 : 0), b.view[2], b.view[3]]);
      expect(a.look).toEqual(b.look); // a merely moved field keeps the look it had
    }
    const img = await renderPixels(out, 0, 2);
    expect(darkCount(img, CIRCLES.x, CIRCLES.y, CIRCLES.width, CIRCLES.height, 2)).toBe(0); // nothing left above the mask
    expect(darkCount(img, CIRCLES.x, CIRCLES.y + 240, CIRCLES.width, CIRCLES.height, 2)).toBeGreaterThan(100); // the circles travel with their labels
  });

  it('keeps the document a working form', async () => {
    const out = await exportWith([region(RADIO_ROWS, { y: RADIO_ROWS.y + 240 })]);
    const form = (await PDFDocument.load(out)).getForm();
    const original = (await PDFDocument.load(src)).getForm();
    expect(form.getFields().map((f) => f.getName())).toEqual(original.getFields().map((f) => f.getName()));
    expect(form.getRadioGroup('auth.only').getOptions()).toEqual(['first', 'second']);
    expect(() => { form.getRadioGroup('auth.only').select('second'); form.getCheckBox('auth.joint').check(); }).not.toThrow();
  });

  it('scales the fields, their look and their text size with the region', async () => {
    const k = 1.3;
    const before = await widgets(src);
    const out = await exportWith([region(TEXT_ROWS, { x: 220 - (TEXT_ROWS.width * k) / 2, y: 130 - (TEXT_ROWS.height * k) / 2, width: TEXT_ROWS.width * k, height: TEXT_ROWS.height * k })]);
    const after = await widgets(out);
    for (const name of ['g1.title', 'g1.first', 'g1.dob']) {
      const b = before.get(name)!, a = after.get(name)!;
      expect(a.view[2]).toBeCloseTo(b.view[2] * k, 1);
      expect(a.view[3]).toBeCloseTo(b.view[3] * k, 1);
      // each field's centre follows the region's centre, (220,158) -> (220,130)
      expect(a.view[0] + a.view[2] / 2).toBeCloseTo(220 + (b.view[0] + b.view[2] / 2 - 220) * k, 2);
      expect(a.view[1] + a.view[3] / 2).toBeCloseTo(130 + (b.view[1] + b.view[3] / 2 - 158) * k, 2);
      expect(a.look?.bbox.map((v) => +v.toFixed(3))).toEqual([0, 0, 234, 19.5]);
      expect(a.look?.content).toMatch(/^q\s+1\.3 0 0 1\.3 0 0 cm\s/); // the old content, wrapped in the transform
      expect(a.da).toContain('13 Tf'); // 10 pt scaled, for viewers that redraw the text themselves
    }
    expect(after.get('g2.title')).toEqual(before.get('g2.title')); // outside the region: untouched
    const img = await renderPixels(out, 0, 2);
    expect(darkCount(img, 209, 87, 230, 17, 2)).toBeGreaterThan(0); // the value "Anna-Maria Sample" is drawn in the scaled field
  });

  it('turns the fields with a rotated region', async () => {
    const centre: [number, number] = [220, 158]; // of TEXT_ROWS
    for (const rotation of [90, 180, 45]) {
      const out = await exportWith([region(TEXT_ROWS, { rotation })]);
      const a = (await widgets(out)).get('g1.title')!;
      const [cx, cy] = turned([300, 131.5], centre, rotation);
      expect(a.view[0] + a.view[2] / 2).toBeCloseTo(cx, 1);
      expect(a.view[1] + a.view[3] / 2).toBeCloseTo(cy, 1);
      // an annotation box is always upright: it is the box of the turned field
      const diagonal = (180 + 15) / Math.SQRT2;
      const [w, h] = rotation === 90 ? [15, 180] : rotation === 180 ? [180, 15] : [diagonal, diagonal];
      expect(a.view[2]).toBeCloseTo(w, 1);
      expect(a.view[3]).toBeCloseTo(h, 1);
      expect(a.mkRotation).toBe((360 - rotation) % 360); // /MK /R turns counter-clockwise
    }
  });

  it('moves the fields to another page with the region', async () => {
    expect(page.length).toBe(2);
    const before = await widgets(src);
    const out = await exportWith([region(RADIO_ROWS, { pageId: page[1].id, srcPageId: page[0].id, x: 100, y: 100 })]);
    const after = await widgets(out);
    expect(after.get('auth.only')!.page).toBe(1);
    expect(after.get('auth.only#2')!.page).toBe(1);
    expect([...after.values()].filter((w) => w.page === 0)).toHaveLength(9);
    expect(after.get('auth.only')!.view[0]).toBeCloseTo(100 + (before.get('auth.only')!.view[0] - RADIO_ROWS.x), 5);
    expect(after.get('auth.only')!.view[1]).toBeCloseTo(100 + (before.get('auth.only')!.view[1] - RADIO_ROWS.y), 5);
    expect(after.get('auth.only#2')!.view[1] - after.get('auth.only')!.view[1]).toBeCloseTo(16, 5);
    const img = await renderPixels(out, 1, 2);
    expect(darkCount(img, 102, 102, 16, 30, 2)).toBeGreaterThan(100);
  });

  it('hides the fields of a deleted area', async () => {
    const out = await exportWith([region(RADIO_ROWS, { removed: true, locked: true })]);
    const after = await widgets(out);
    for (const name of ['auth.only', 'auth.only#2']) {
      const f = after.get(name)!.flags;
      expect(f & 2).toBeTruthy(); // hidden
      expect(f & 32).toBeTruthy(); // no view
      expect(f & 4).toBeFalsy(); // and not printed
    }
    expect(after.get('auth.joint')!.flags).toBe(4);
    expect(darkCount(await renderPixels(out, 0, 2), CIRCLES.x, CIRCLES.y, CIRCLES.width, CIRCLES.height, 2)).toBe(0);
  });

  it('leaves the fields alone for a copy and for a region that was not moved', async () => {
    const before = await widgets(src);
    for (const r of [region(RADIO_ROWS, { y: RADIO_ROWS.y + 240, keepOriginal: true }), region(RADIO_ROWS)]) {
      expect([...(await widgets(await exportWith([r]))).values()]).toEqual([...before.values()]);
    }
  });

  it('lets a part cut from a moved region take its fields along', async () => {
    const before = await widgets(src);
    const parent = region(RADIO_ROWS, { y: RADIO_ROWS.y + 240 });
    // the second radio row, in original page coordinates, dragged out of the parent onto blank space
    const child = region({ x: 38, y: 276, width: 416, height: 16 }, { y: 600, maskAt: { x: 38, y: 516, width: 416, height: 16, rotation: 0 } });
    const after = await widgets(await exportWith([parent, child]));
    expect(after.get('auth.only')!.view[1]).toBeCloseTo(before.get('auth.only')!.view[1] + 240, 5); // stayed with the parent
    expect(after.get('auth.only#2')!.view[1]).toBeCloseTo(before.get('auth.only#2')!.view[1] + 324, 5); // went with the child
  });

  it('follows the page coordinates of a /Rotate 90 page', async () => {
    const doc = await annotsOf(src);
    doc.getPages()[0].setRotation(degrees(90));
    const rotated = await doc.save();
    const pages = await pageModels(rotated);
    expect(pages[0].intrinsicRotation).toBe(90);
    const before = await widgets(rotated);
    // in the rotated view the radio rows are a vertical strip at x 550..582
    const out = await exportWith([{ ...createRegion(pages[0].id, { x: 550, y: 38, width: 32, height: 416 }, 'data:image/png;base64;', '#ebebeb'), y: 138 }], rotated, pages);
    const after = await widgets(out);
    for (const name of ['auth.only', 'auth.only#2']) {
      const b = before.get(name)!, a = after.get(name)!;
      // 100 pt down the rotated view is 100 pt along the unrotated page's x axis
      expect(a.raw.map((v, i) => +(v - b.raw[i]).toFixed(4))).toEqual([100, 0, 100, 0]);
    }
    expect(darkCount(await renderPixels(out, 0, 2), 550, 140, 26, 20, 2)).toBeGreaterThan(50);
  });

  it('never fails on a malformed annotation', async () => {
    const doc = await annotsOf(src);
    const annots = doc.getPages()[0].node.Annots()!;
    const ctx = doc.context;
    annots.push(PDFRef.of(999999, 0)); // points at nothing
    const short = PDFDict.withContext(ctx);
    short.set(N('Subtype'), PDFName.of('Widget'));
    short.set(N('Rect'), ctx.obj([1, 2, 3])); // too short
    annots.push(ctx.register(short));
    annots.push(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', Rect: ['a', 2, 3, 4] }))); // not numbers
    const fields = annots.asArray().map((e) => asDict(doc, e)).filter((d): d is PDFDict => !!d);
    fields.find((d) => fieldName(doc, d) === 'auth.joint')!.set(N('AP'), ctx.obj({ N: 7 })); // a look that is not a stream
    fields.find((d) => fieldName(doc, d) === 'auth.either')!.delete(N('AP')); // no stored look at all
    const mangled = await doc.save();
    const pages = await pageModels(mangled);
    const warnings: string[] = [];
    // both checkboxes, scaled ×2
    const out = await exportWith([region({ x: 36, y: 226, width: 44, height: 34 }, { width: 88, height: 68 })], mangled, pages, (w) => warnings.push(w));
    expect(warnings).toEqual([]);
    const after = await widgets(out);
    expect(after.size).toBe(11); // the broken entries are not fields
    const before = await widgets(mangled);
    expect(before.size).toBe(11);
    for (const name of ['auth.joint', 'auth.either']) {
      expect(after.get(name)!.look).toBeNull();
      expect(after.get(name)!.view[2]).toBeCloseTo(before.get(name)!.view[2] * 2, 1); // moved and scaled from /Rect alone
      expect(after.get(name)!.view[3]).toBeCloseTo(before.get(name)!.view[3] * 2, 1);
    }
    expect(after.get('auth.joint')!.da).toBe(''); // nothing to scale: no font size was stored
  });

  it('does not touch a look that another field shares', async () => {
    const doc = await annotsOf(src);
    const ctx = doc.context;
    const list = doc.getPages()[0].node.Annots()!.asArray().map((e) => asDict(doc, e)!);
    const joint = list.find((d) => fieldName(doc, d) === 'auth.joint')!;
    const either = list.find((d) => fieldName(doc, d) === 'auth.either')!;
    const shared = ctx.register(asDict(doc, joint.get(N('AP')))!); // both checkboxes point at ONE /AP object
    joint.set(N('AP'), shared);
    either.set(N('AP'), shared);
    const linked = await doc.save();
    const pages = await pageModels(linked);
    // the "joint" row only, scaled ×2
    const out = await exportWith([region({ x: 36, y: 228, width: 60, height: 12 }, { width: 120, height: 24 })], linked, pages);
    const after = await widgets(out);
    expect(after.get('auth.joint')!.look?.bbox).toEqual([0, 0, 20, 20]); // rebuilt for this field alone
    expect(after.get('auth.either')!.look?.bbox).toEqual([0, 0, 10, 10]); // the other one keeps the shared look as it was
    const linkedBefore = await widgets(linked);
    const sharedStream = linkedBefore.get('auth.either')!.look!.ref;
    expect(after.get('auth.joint')!.look?.ref).not.toBe(sharedStream); // a new stream for the field that moved
    expect(after.get('auth.either')).toEqual(linkedBefore.get('auth.either')); // the other field, look included, is exactly as it was
    expect(after.get('auth.joint')!.view[2]).toBeCloseTo(linkedBefore.get('auth.joint')!.view[2] * 2, 1);
  });

  it('transforms a look it cannot decode through /Matrix instead', async () => {
    const doc = await annotsOf(src);
    const joint = doc.getPages()[0].node.Annots()!.asArray().map((e) => asDict(doc, e)!).find((d) => fieldName(doc, d) === 'auth.joint')!;
    const states = asDict(doc, asDict(doc, joint.get(N('AP')))?.get(N('N')))!;
    const before = await widgets(src);
    for (const key of states.keys()) asStream(doc, states.get(key))!.dict.set(N('Filter'), PDFName.of('DCTDecode')); // not a filter for content
    const odd = await doc.save();
    const pages = await pageModels(odd);
    const out = await exportWith([region({ x: 36, y: 228, width: 60, height: 12 }, { width: 120, height: 24 })], odd, pages);
    const a = (await widgets(out)).get('auth.joint')!;
    expect(a.look?.filter).toBe('/DCTDecode'); // the bytes are kept as they are
    expect(a.look?.stored).toEqual((await widgets(odd)).get('auth.joint')!.look!.stored);
    expect(a.look?.matrix).toEqual([2, 0, 0, 2, 0, 0]); // and the scale travels in the matrix
    expect(a.look?.bbox).toEqual(before.get('auth.joint')!.look!.bbox);
    expect(a.view[2]).toBeCloseTo(before.get('auth.joint')!.view[2] * 2, 1);
  });
});
