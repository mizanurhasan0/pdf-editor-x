import { describe, expect, it } from 'vitest';
import { PDFDocument, degrees, rgb, StandardFonts } from 'pdf-lib';
import { PdfLibOverlayEngine } from '@/engine/export/pdflib-engine';
import type { EditorElement, PageModel, TextElement } from '@/types/editor';
import { createDrawing, createRegion, createShape, createText } from '@/editor/factory';
import { fsFontLoader, pageModels, pageText, renderPixels, sample } from './helpers';

const engine = new PdfLibOverlayEngine();
const run = (sourceBytes: Uint8Array | null, pages: PageModel[], elements: EditorElement[] = []) =>
  engine.export({ sourceBytes, pages, elements, fontLoader: fsFontLoader, fontBase: '/fonts' });

type Px = Awaited<ReturnType<typeof renderPixels>>;
const dark = (p: [number, number, number]) => p[0] + p[1] + p[2] < 300;
const nonWhite = (p: [number, number, number]) => p[0] + p[1] + p[2] < 720;
function count(px: Px, x: number, y: number, w: number, h: number, pred: (p: [number, number, number]) => boolean = nonWhite): number {
  let n = 0;
  for (let j = Math.max(0, Math.floor(y)); j < Math.min(px.height, Math.ceil(y + h)); j++)
    for (let i = Math.max(0, Math.floor(x)); i < Math.min(px.width, Math.ceil(x + w)); i++) if (pred(px.pixel(i, j))) n++;
  return n;
}
function bbox(px: Px, pred: (p: [number, number, number]) => boolean = nonWhite) {
  let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let j = 0; j < px.height; j++) for (let i = 0; i < px.width; i++) if (pred(px.pixel(i, j))) { x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j); }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}
const blankPage = (id = 'b0', w = 400, h = 300): PageModel => ({ id, source: { type: 'blank' }, width: w, height: h, rotation: 0, intrinsicRotation: 0, view: [0, 0, w, h] });

const SAMPLES = ['sample-text.pdf', 'sample-bangla-english.pdf', 'sample-images.pdf', 'sample-multipage.pdf', 'sample-rotated.pdf', 'sample-scanned.pdf'];

function diff(a: Px, b: Px): number {
  expect([b.width, b.height]).toEqual([a.width, a.height]);
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 30) n++;
  return n;
}

describe('adversarial: samples round trip', () => {
  for (const name of SAMPLES) {
    it(`${name}: identity export renders identically`, async () => {
      const src = sample(name);
      const pages = await pageModels(src);
      const out = await run(src, pages);
      for (let i = 0; i < Math.min(pages.length, 3); i++) {
        expect(await pageText(out, i)).toBe(await pageText(src, i));
        expect(diff(await renderPixels(src, i), await renderPixels(out, i))).toBe(0);
      }
    });

    it(`${name}: user-rotated 90 with an overlay swaps the page size and keeps content`, async () => {
      const src = sample(name);
      const pages = (await pageModels(src)).slice(0, 1).map((p) => ({ ...p, rotation: 90 as const }));
      const sh = createShape(pages[0].id, 'rect', 20, 20, 60, 40, { fill: '#ff0000', stroke: null, strokeWidth: 0 });
      const out = await run(src, pages, [sh]);
      const px = await renderPixels(out, 0);
      const orig = await renderPixels(src, 0);
      // base view w x h  → display h x w
      expect(px.width).toBe(orig.height);
      expect(px.height).toBe(orig.width);
      // The red box at base (20..80, 20..60) → display x = baseH - y ... 90° cw: (x,y) -> (baseH - y, x)
      const baseH = pages[0].height;
      const cx = baseH - 40, cy = 50;
      const p = px.pixel(cx, cy);
      expect(p[0]).toBeGreaterThan(200); expect(p[1]).toBeLessThan(60);
    });
  }
});

describe('adversarial: text content', () => {
  const mk = async (text: string, patch: Partial<TextElement> = {}) => {
    const pages = [blankPage()];
    const t = createText(pages[0].id, 20, 40, { fontSize: 24 }, { text, width: 360, height: 40, ...patch });
    const out = await run(null, pages, [t]);
    return { out, px: await renderPixels(out, 0), text: await pageText(out, 0) };
  };

  it('empty and whitespace-only text export nothing and do not throw', async () => {
    for (const s of ['', ' ', '\n\n', '\t']) {
      const { px } = await mk(s);
      expect(count(px, 0, 0, px.width, px.height)).toBe(0);
    }
  });

  it('tabs and control characters do not crash and are not drawn as boxes', async () => {
    const { text, px } = await mk('A\tB\u0000C\u0007D​E');
    expect(text.replace(/\s/g, '')).toContain('ABCDE');
    expect(count(px, 0, 0, px.width, px.height)).toBeGreaterThan(50);
  });

  it('very long text (50k chars, wrapped) exports and wraps within the box', async () => {
    const long = 'lorem ipsum dolor sit amet '.repeat(2000);
    const pages = [blankPage('b0', 400, 300)];
    const t = createText(pages[0].id, 20, 20, { fontSize: 8 }, { text: long, width: 360, height: 40, fixedWidth: true });
    const t0 = Date.now();
    const out = await run(null, pages, [t]);
    expect(Date.now() - t0).toBeLessThan(15000);
    expect((await pageText(out, 0)).length).toBeGreaterThan(1000);
  });

  it('a very long single word without spaces wraps by characters', async () => {
    const pages = [blankPage()];
    const t = createText(pages[0].id, 20, 20, { fontSize: 12 }, { text: 'W'.repeat(300), width: 200, height: 20, fixedWidth: true });
    const px = await renderPixels(await run(null, pages, [t]), 0);
    const bb = bbox(px)!;
    expect(bb.x1).toBeLessThan(230);
  });

  it('Bangla + English mix renders both scripts', async () => {
    const { text, px } = await mk('Hello বাংলা world আমি', { fixedWidth: false });
    expect(text).toContain('Hello');
    expect(text).toContain('world');
    expect(count(px, 0, 0, px.width, px.height)).toBeGreaterThan(200);
  });

  it('RTL (Arabic/Hebrew) text does not crash', async () => {
    const { px } = await mk('Hello مرحبا שלום');
    expect(count(px, 0, 0, px.width, px.height)).toBeGreaterThan(50);
  });

  it('emoji, surrogate pairs, combining marks and lone surrogates do not crash', async () => {
    const { px } = await mk('a😀b é \ud83d x');
    expect(count(px, 0, 0, px.width, px.height)).toBeGreaterThan(50);
  });

  it('smart quotes, bullets, euro sign and non-breaking space use real glyphs', async () => {
    const { text } = await mk('“Hi” • €5 a b — ok');
    expect(text).toContain('€5');
    expect(text).toContain('•');
  });

  it('right-aligned text ends at the box edge even with kerning pairs (AWAY)', async () => {
    const pages = [blankPage()];
    const t = createText(pages[0].id, 20, 40, { fontSize: 40, align: 'right' }, { text: 'AVAVAVAVAV', width: 360, height: 48, fixedWidth: true });
    const px = await renderPixels(await run(null, pages, [t]), 0);
    const bb = bbox(px, dark)!;
    // right edge of the box = 380; the glyph ink must end within 3px of it, never beyond
    expect(bb.x1).toBeLessThanOrEqual(381);
    expect(bb.x1).toBeGreaterThan(374);
  });

  it('letter spacing and justify keep text inside the box', async () => {
    const pages = [blankPage()];
    const t = createText(pages[0].id, 20, 20, { fontSize: 12, align: 'justify', letterSpacing: 1 }, { text: 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda', width: 200, height: 60, fixedWidth: true });
    const px = await renderPixels(await run(null, pages, [t]), 0);
    const bb = bbox(px, dark)!;
    expect(bb.x0).toBeGreaterThanOrEqual(19);
    expect(bb.x1).toBeLessThanOrEqual(222);
  });
});

describe('adversarial: degenerate geometry', () => {
  it('zero-size and non-finite elements do not abort the export', async () => {
    const pages = [blankPage()];
    const id = pages[0].id;
    const els: EditorElement[] = [
      createShape(id, 'rect', 10, 10, 0, 0),
      { ...createShape(id, 'ellipse', 50, 50, 20, 20), width: 0, height: 0 },
      { ...createShape(id, 'rounded', 50, 50, 20, 20), width: 0, height: 0 },
      { ...createShape(id, 'arrow', 50, 50, 20, 20), width: 0 },
      { ...createShape(id, 'rect', 50, 50, 20, 20), x: NaN },
      { ...createShape(id, 'rect', 50, 50, 20, 20), opacity: NaN },
      { ...createShape(id, 'rect', 50, 50, 20, 20), rotation: Infinity },
      { ...createShape(id, 'rect', 80, 50, 20, 20), fill: null, stroke: null },
      createText(id, 10, 10, {}, { text: 'zero', width: 0, height: 0, fixedWidth: true }),
      createText(id, 10, 10, { fontSize: 0 }, { text: 'fs0' }),
      createText(id, 10, 10, { fontSize: NaN }, { text: 'nan' }),
      createText(id, 10, 10, { lineHeight: 0 }, { text: 'lh0' }),
      createDrawing(id, [5, 5], '#000', 2),
      { ...createDrawing(id, [0, 0, 10, 10, 20, 0], '#000', 2), width: 0, height: 0 },
      { ...createDrawing(id, [], '#000', 2) },
    ];
    const out = await run(null, pages, els);
    const px = await renderPixels(out, 0);
    // the fill-less, stroke-less shape draws nothing
    expect(count(px, 80, 50, 20, 20)).toBe(0);
  });
});

describe('adversarial: many elements', () => {
  it('500 mixed elements export quickly and render', async () => {
    const pages = [blankPage('b0', 600, 800)];
    const els: EditorElement[] = [];
    for (let i = 0; i < 500; i++) {
      const x = (i % 25) * 24, y = Math.floor(i / 25) * 38;
      if (i % 3 === 0) els.push(createText(pages[0].id, x, y, { fontSize: 8, fontFamily: i % 2 ? 'Roboto' : 'Arial' }, { text: `n${i}`, opacity: i % 5 === 0 ? 0.5 : 1 }));
      else if (i % 3 === 1) els.push(createShape(pages[0].id, 'rect', x, y, 18, 18, { fill: '#ff0000', stroke: null, strokeWidth: 0 }));
      else els.push(createShape(pages[0].id, 'ellipse', x, y, 18, 18, { fill: '#0000ff', stroke: '#000000', strokeWidth: 1 }));
    }
    const out = await run(null, pages, els);
    const px = await renderPixels(out, 0);
    expect(count(px, 0, 0, px.width, px.height)).toBeGreaterThan(5000);
  });
});

// ---------------------------------------------------------------------------------------------
// Page operations edit the document in place (forms / outlines / metadata survive)
// ---------------------------------------------------------------------------------------------
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFString } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';

/** 4 pages ("Page 1".."Page 4"), a text field on pages 1 and 3, an outline with one entry per page, metadata, and a big noisy image on page 2. */
async function buildRich(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Rich doc'); doc.setAuthor('Tester'); doc.setSubject('Subj');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const form = doc.getForm();
  const c = createCanvas(300, 300);
  const g = c.getContext('2d');
  const img = g.createImageData(300, 300);
  let seed = 12345; // mulberry32: deterministic but incompressible
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = 0; i < img.data.length; i += 4) { img.data[i] = rnd() * 256; img.data[i + 1] = rnd() * 256; img.data[i + 2] = rnd() * 256; img.data[i + 3] = 255; }
  g.putImageData(img, 0, 0);
  const noise = await doc.embedPng(c.toBuffer('image/png'));
  const pages = [] as ReturnType<typeof doc.addPage>[];
  for (let i = 0; i < 4; i++) {
    const p = doc.addPage([400, 300]);
    pages.push(p);
    p.drawText(`Page ${i + 1}`, { x: 20, y: 250, size: 30, font });
    if (i === 1) p.drawImage(noise, { x: 20, y: 20, width: 200, height: 200 });
    if (i === 0 || i === 2) {
      const f = form.createTextField(`field${i + 1}`);
      f.setText(`value${i + 1}`);
      f.addToPage(p, { x: 200, y: 100, width: 150, height: 24 });
    }
  }
  const ctx = doc.context;
  const outlinesRef = ctx.nextRef();
  const refs = pages.map(() => ctx.nextRef());
  pages.forEach((p, i) => {
    const d: Record<string, unknown> = {
      Title: PDFHexString.fromText(`Chapter ${i + 1}`),
      Parent: outlinesRef,
      Dest: ctx.obj([p.ref, PDFName.of('Fit')]),
    };
    if (i > 0) d.Prev = refs[i - 1];
    if (i < pages.length - 1) d.Next = refs[i + 1];
    ctx.assign(refs[i], ctx.obj(d as never));
  });
  ctx.assign(outlinesRef, ctx.obj({ Type: 'Outlines', First: refs[0], Last: refs[refs.length - 1], Count: pages.length }));
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  // A link annotation on page 1 pointing at page 3 and one pointing at page 2.
  const link = (target: PDFRef) => ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 20, 100, 40], Border: [0, 0, 0], Dest: [target, PDFName.of('Fit')] }));
  pages[0].node.set(PDFName.of('Annots'), ctx.obj([...(pages[0].node.lookup(PDFName.of('Annots'), PDFArray).asArray()), link(pages[2].ref), link(pages[1].ref)]));
  return doc.save();
}

async function outlineOf(bytes: Uint8Array): Promise<{ title: string; page: number }[]> {
  const doc = await PDFDocument.load(bytes);
  const refs = doc.getPages().map((p) => p.ref);
  const out: { title: string; page: number }[] = [];
  const outlines = doc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  let it = outlines?.lookupMaybe(PDFName.of('First'), PDFDict);
  while (it) {
    const title = (it.lookup(PDFName.of('Title')) as PDFHexString | PDFString).decodeText();
    const dest = it.lookupMaybe(PDFName.of('Dest'), PDFArray);
    const first = dest?.get(0);
    out.push({ title, page: first instanceof PDFRef ? refs.indexOf(first) : -1 });
    it = it.lookupMaybe(PDFName.of('Next'), PDFDict);
  }
  return out;
}
const fieldNames = async (bytes: Uint8Array) => (await PDFDocument.load(bytes)).getForm().getFields().map((f) => f.getName()).sort();

describe('pages: in-place editing keeps the catalog', () => {
  const sel = (pages: PageModel[], order: number[]) => order.map((i) => pages[i]);

  it('identity export keeps form + outline + metadata (baseline)', async () => {
    const src = await buildRich();
    const pages = await pageModels(src);
    const out = await run(src, pages);
    expect(await fieldNames(out)).toEqual(['field1', 'field3']);
    expect((await outlineOf(out)).map((o) => o.page)).toEqual([0, 1, 2, 3]);
  });

  it('reorder keeps the form, the outline (re-pointed), links and metadata', async () => {
    const src = await buildRich();
    const pages = await pageModels(src);
    const out = await run(src, sel(pages, [3, 2, 1, 0]));
    expect(await fieldNames(out)).toEqual(['field1', 'field3']);
    // chapter k now lives at the page that used to be page k
    expect(await outlineOf(out)).toEqual([
      { title: 'Chapter 1', page: 3 }, { title: 'Chapter 2', page: 2 }, { title: 'Chapter 3', page: 1 }, { title: 'Chapter 4', page: 0 },
    ]);
    const d = await PDFDocument.load(out);
    expect(d.getTitle()).toBe('Rich doc');
    expect(d.getAuthor()).toBe('Tester');
    expect(d.getSubject()).toBe('Subj');
    expect(await pageText(out, 0)).toContain('Page 4');
    expect(await pageText(out, 3)).toContain('Page 1');
    // widgets stay on their own page
    const kinds = d.getPages().map((p) => (p.node.lookupMaybe(PDFName.of('Annots'), PDFArray)?.size() ?? 0));
    expect(kinds).toEqual([0, 1, 0, 3]); // page1 has widget + 2 links, page3 has widget
  });

  it('delete a page: form fields of the deleted page go, outline entry loses its destination, links to it are removed', async () => {
    const src = await buildRich();
    const pages = await pageModels(src);
    const out = await run(src, sel(pages, [0, 1, 3])); // drop page 3 (index 2)
    expect(await fieldNames(out)).toEqual(['field1']);
    const ol = await outlineOf(out);
    expect(ol.map((o) => o.title)).toEqual(['Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
    expect(ol.map((o) => o.page)).toEqual([0, 1, -1, 2]);
    const d = await PDFDocument.load(out);
    const annots = d.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    const dests: (number | null)[] = [];
    const refs = d.getPages().map((p) => p.ref);
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i, PDFDict);
      if (a.get(PDFName.of('Subtype')) !== PDFName.of('Link')) continue;
      const dest = a.lookupMaybe(PDFName.of('Dest'), PDFArray);
      dests.push(dest ? refs.indexOf(dest.get(0) as PDFRef) : null);
    }
    expect(dests).toEqual([null, 1]); // link to the deleted page lost its target, the other still points at page 2
    expect(await pageText(out, 2)).toContain('Page 4');
  });

  it('deleting the page that holds a big image drops its bytes from the file', async () => {
    const src = await buildRich();
    const pages = await pageModels(src);
    expect(src.length).toBeGreaterThan(200_000);
    const out = await run(src, sel(pages, [0, 2, 3]));
    expect(out.length).toBeLessThan(src.length - 200_000);
    // still renders every kept page
    for (let i = 0; i < 3; i++) expect(count(await renderPixels(out, i), 0, 0, 400, 300)).toBeGreaterThan(100);
  });

  it('duplicate: each copy takes its own overlays; widgets are not shared; the original survives', async () => {
    const src = await buildRich();
    const base = await pageModels(src);
    const dup: PageModel = { ...base[0], id: 'dup0' };
    const pages = [base[0], dup, base[1]];
    const a = createText(base[0].id, 20, 120, { fontSize: 20 }, { text: 'ONLY-ON-ORIGINAL' });
    const b = createText('dup0', 20, 120, { fontSize: 20 }, { text: 'ONLY-ON-COPY' });
    const out = await run(src, pages, [a, b]);
    const t0 = await pageText(out, 0), t1 = await pageText(out, 1);
    expect(t0).toContain('ONLY-ON-ORIGINAL'); expect(t0).not.toContain('ONLY-ON-COPY');
    expect(t1).toContain('ONLY-ON-COPY'); expect(t1).not.toContain('ONLY-ON-ORIGINAL');
    expect(t0).toContain('Page 1'); expect(t1).toContain('Page 1');
    expect(await fieldNames(out)).toEqual(['field1']); // page 3 (field3) is not in this page list
    const d = await PDFDocument.load(out);
    expect(d.getPageCount()).toBe(3);
  });

  it('blank pages inserted between kept pages', async () => {
    const src = await buildRich();
    const base = await pageModels(src);
    const pages = [base[0], blankPage('nb', 200, 100), base[1]];
    const t = createText('nb', 10, 10, {}, { text: 'ON-BLANK' });
    const out = await run(src, pages, [t]);
    const d = await PDFDocument.load(out);
    expect(d.getPage(1).getWidth()).toBe(200);
    expect(await pageText(out, 1)).toContain('ON-BLANK');
    expect(await fieldNames(out)).toEqual(['field1']);
  });

  it('removing every PDF page leaves only the blanks', async () => {
    const src = await buildRich();
    const out = await run(src, [blankPage('x', 100, 100)]);
    const d = await PDFDocument.load(out);
    expect(d.getPageCount()).toBe(1);
    expect(out.length).toBeLessThan(20_000);
  });

  it('pages whose MediaBox/Resources are inherited from the page tree survive reorder + overlays + regions', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const ps = [0, 1].map((i) => { const p = doc.addPage([300, 200]); p.drawText(`Inherited ${i}`, { x: 20, y: 100, size: 24, font }); return p; });
    const root = doc.catalog.lookup(PDFName.of('Pages'), PDFDict);
    root.set(PDFName.of('MediaBox'), ps[0].node.get(PDFName.of('MediaBox'))!);
    root.set(PDFName.of('Resources'), ps[0].node.get(PDFName.of('Resources'))!);
    for (const p of ps) { p.node.delete(PDFName.of('MediaBox')); p.node.delete(PDFName.of('Resources')); }
    // each page's text uses font key F1/F2 differently; make page 2 reuse page 1's resources → needs identical resources
    ps[1].node.delete(PDFName.of('Contents'));
    ps[1].node.set(PDFName.of('Contents'), ps[0].node.get(PDFName.of('Contents'))!);
    const src = await doc.save();
    const base = await pageModels(src);
    const pages = [base[1], base[0]];
    const t = createText(base[0].id, 20, 20, { fontSize: 14 }, { text: 'overlay' });
    const r = { ...createRegion(base[0].id, { x: 10, y: 80, width: 200, height: 40 }, 'data:image/png;base64,', '#ffffff'), y: 150 };
    const out = await run(src, pages, [t, r]);
    expect(await pageText(out, 1)).toContain('overlay');
    const px = await renderPixels(out, 1);
    expect(count(px, 10, 80, 200, 40, dark)).toBe(0); // lifted
    expect(count(px, 10, 150, 200, 40, dark)).toBeGreaterThan(50); // placed
    expect((await renderPixels(out, 0)).width).toBe(300);
  });
});

// ---------------------------------------------------------------------------------------------
// Geometry on unusual pages
// ---------------------------------------------------------------------------------------------
async function buildGeom(opts: { rotate?: number; crop?: [number, number, number, number]; media?: [number, number, number, number] }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const media = opts.media ?? [0, 0, 400, 300];
  const p = doc.addPage([media[2], media[3]]);
  p.setMediaBox(media[0], media[1], media[2] - media[0], media[3] - media[1]);
  if (opts.crop) p.setCropBox(opts.crop[0], opts.crop[1], opts.crop[2] - opts.crop[0], opts.crop[3] - opts.crop[1]);
  if (opts.rotate) p.setRotation(degrees(opts.rotate));
  const [cx0, cy0, cx1, cy1] = opts.crop ?? media;
  // A black block near the top-left of the *unrotated* visible box and a title
  p.drawRectangle({ x: cx0 + 20, y: cy1 - 60, width: 80, height: 40, color: rgb(0, 0, 0) });
  p.drawText('Geometry', { x: cx0 + 120, y: cy1 - 50, size: 24, font });
  void cy0; void cx1;
  return doc.save();
}

describe('adversarial: rotated / cropped / offset pages', () => {
  for (const rotate of [0, 90, 180, 270]) {
    for (const [label, crop, media] of [
      ['plain', undefined, undefined],
      ['cropbox offset', [50, 40, 350, 260] as [number, number, number, number], undefined],
      ['mediabox with non-zero origin', undefined, [30, 20, 430, 320] as [number, number, number, number]],
    ] as const) {
      it(`/Rotate ${rotate}, ${label}: overlays land on top of the matching page content`, async () => {
        const src = await buildGeom({ rotate, crop, media });
        const pages = await pageModels(src);
        const base = pages[0];
        // A red box exactly over the page's black block (block is at base-view (20,20)..(100,60) of the VISIBLE page for rotate 0;
        // for rotated pages the block moves with the page, so find it from the render instead).
        const before = await renderPixels(src, 0);
        const bb = bbox(before, (p) => p[0] < 40 && p[1] < 40 && p[2] < 40 && true)!;
        // The title text is dark as well; take only the biggest solid block by scanning for a 30x30 dark square.
        let bx = -1, by = -1;
        outer: for (let y = 0; y < before.height - 30; y += 3) for (let x = 0; x < before.width - 30; x += 3) {
          if (count(before, x, y, 30, 30, (p) => p[0] < 40 && p[1] < 40 && p[2] < 40) === 900) { bx = x; by = y; break outer; }
        }
        expect(bx).toBeGreaterThanOrEqual(0);
        void bb;
        const red = createShape(base.id, 'rect', bx + 5, by + 5, 20, 20, { fill: '#ff0000', stroke: null, strokeWidth: 0 });
        const redNoStroke = { ...red, stroke: null };
        const out = await run(src, pages, [redNoStroke]);
        const px = await renderPixels(out, 0);
        expect(px.width).toBe(before.width);
        expect(px.height).toBe(before.height);
        expect(count(px, bx + 8, by + 8, 14, 14, (p) => p[0] > 200 && p[1] < 60 && p[2] < 60)).toBe(14 * 14);
        // and the rest of the block is still black around the red square
        expect(count(px, bx, by, 30, 30, (p) => p[0] < 40 && p[1] < 40 && p[2] < 40)).toBeGreaterThan(300);
      });
    }
  }

  it('rotated text on a /Rotate 270 page with user rotation 90 keeps reading direction relative to the page', async () => {
    const src = await buildGeom({ rotate: 270 });
    const base = (await pageModels(src))[0];
    const pages = [{ ...base, rotation: 90 as const }];
    const t = createText(base.id, 30, 150, { fontSize: 30 }, { text: 'Hello', width: 100, height: 40 });
    const out = await run(src, pages, [t]);
    expect(await pageText(out, 0)).toContain('Hello');
    const d = await PDFDocument.load(out);
    expect(d.getPage(0).getRotation().angle).toBe(0); // 270 + 90
  });
});

describe('adversarial: regions', () => {
  const rect = { x: 40, y: 262, width: 380, height: 56 };
  const mkRegion = async (patch: Record<string, unknown>) => {
    const bytes = sample('sample-text.pdf');
    const pages = await pageModels(bytes);
    const r = { ...createRegion(pages[0].id, rect, 'data:image/png;base64,', '#ffffff'), ...patch } as ReturnType<typeof createRegion>;
    return { bytes, pages, r };
  };

  it('a scaled (x0.5) region draws at half size', async () => {
    const { bytes, pages, r } = await mkRegion({ x: 40, y: 500, width: 190, height: 28 });
    const out = await run(bytes, pages, [r]);
    const px = await renderPixels(out, 0);
    expect(count(px, 40, 262, 380, 56, dark)).toBe(0);
    const bb = bbox({ ...px, pixel: px.pixel, width: px.width, height: px.height, data: px.data } as Px, dark);
    void bb;
    // ink only within the scaled box area (40..230, 500..528)
    const inside = count(px, 40, 500, 190, 28, dark);
    expect(inside).toBeGreaterThan(100);
    expect(count(px, 232, 500, 200, 40, dark)).toBe(0);
  });

  it('rotated 90 region ends up inside its rotated box', async () => {
    const { bytes, pages, r } = await mkRegion({ x: 150, y: 450, rotation: 90 });
    const out = await run(bytes, pages, [r]);
    const px = await renderPixels(out, 0);
    // centre (340, 478); rotated 90: occupies x 312..368, y 288..668
    expect(count(px, 312, 290, 56, 380, dark)).toBeGreaterThan(300);
    expect(count(px, 400, 600, 150, 150, dark)).toBe(0);
  });

  it('region opacity lightens the result without changing the mask', async () => {
    const { bytes, pages, r } = await mkRegion({ y: 640, opacity: 0.3 });
    const out = await run(bytes, pages, [r]);
    const px = await renderPixels(out, 0);
    expect(count(px, 50, 640, 350, 56, dark)).toBe(0); // light, no fully dark pixels
    expect(count(px, 50, 640, 350, 56, (p) => p[0] + p[1] + p[2] < 650)).toBeGreaterThan(100);
    expect(count(px, 50, 270, 350, 40, dark)).toBe(0); // original spot still masked
  });

  it('region + page reorder: region follows its page and its source stays masked', async () => {
    const { bytes, pages, r } = await mkRegion({ y: 462 });
    const out = await run(bytes, [pages[1], pages[0]], [r]);
    const px = await renderPixels(out, 1); // original page 1 is now second
    expect(count(px, 50, 270, 350, 40, dark)).toBe(0);
    expect(count(px, 50, 470, 350, 40, dark)).toBeGreaterThan(500);
    expect(await pageText(out, 1)).toContain('Large display 40pt');
    expect(await pageText(out, 0)).not.toContain('Large display');
  });

  it('region whose source page was deleted fails with a clear error', async () => {
    const { bytes, pages, r } = await mkRegion({ pageId: 'pg1', srcPageId: 'pg0', y: 400 });
    await expect(run(bytes, [pages[1]], [r])).rejects.toThrow(/deleted/);
  });

  it('zero-size / degenerate regions are ignored instead of failing', async () => {
    const { bytes, pages, r } = await mkRegion({ width: 0, height: 0, x: 10 });
    const out = await run(bytes, pages, [r]);
    expect(await pageText(out, 0)).toContain('Large display 40pt');
  });

  it('overlapping masks of two edited blocks do not erase each other\'s new text', async () => {
    const src = sample('sample-text.pdf');
    const pages = await pageModels(src);
    const blocks = await (await import('./helpers')).extractBlocks(src, 0);
    const a = blocks.find((b) => b.text.includes('Quarterly'))!;
    const mkEl = (blk: typeof a, text: string, dy: number) => ({
      ...createText(pages[0].id, blk.bbox.x, blk.bbox.y + dy, { fontSize: blk.fontSize }, { text }),
      origin: { blockId: blk.id, kind: 'pdf' as const, bbox: blk.bbox, rotation: 0, maskColor: '#ffffff', originalText: blk.text, dirty: true, removed: false },
    });
    // the second element is the first's replacement text sitting right where the first mask is
    const e1 = mkEl(a, 'REPLACED ONE', 0);
    const b2 = blocks.find((b) => b.text.includes('Prepared'))!;
    const e2 = { ...mkEl(b2, 'REPLACED TWO', 0), y: a.bbox.y };
    const out = await run(src, pages, [e1, e2]);
    const t = await pageText(out, 0);
    expect(t).toContain('REPLACED ONE');
    expect(t).toContain('REPLACED TWO');
  });
});

describe('adversarial: region copies are pixel-faithful on rotated pages', () => {
  /** Copy the page's ink area to a free spot and compare the pixels. */
  async function copyCheck(src: Uint8Array) {
    const pages = await pageModels(src);
    const before = await renderPixels(src, 0);
    const bb = bbox(before, (p) => p[0] + p[1] + p[2] < 600)!;
    const pad = 4;
    const rect = { x: Math.max(0, bb.x0 - pad), y: Math.max(0, bb.y0 - pad), width: 0, height: 0 };
    rect.width = Math.min(before.width - rect.x, bb.x1 - bb.x0 + 1 + pad * 2);
    rect.height = Math.min(before.height - rect.y, bb.y1 - bb.y0 + 1 + pad * 2);
    const cands = [[0, rect.height + 6], [0, -(rect.height + 6)], [rect.width + 6, 0], [-(rect.width + 6), 0]];
    const [dx, dy] = cands.find(([x, y]) => rect.x + x >= 0 && rect.y + y >= 0 && rect.x + x + rect.width <= before.width && rect.y + y + rect.height <= before.height)!;
    const r = { ...createRegion(pages[0].id, rect, 'data:image/png;base64,', '#ffffff'), keepOriginal: true, x: rect.x + dx, y: rect.y + dy };
    const out = await run(src, pages, [r]);
    const after = await renderPixels(out, 0);
    let bad = 0, ink = 0;
    for (let j = 0; j < rect.height; j++) for (let i = 0; i < rect.width; i++) {
      const a = before.pixel(rect.x + i, rect.y + j), b = after.pixel(rect.x + dx + i, rect.y + dy + j);
      if (a[0] + a[1] + a[2] < 600) ink++;
      if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > 120) bad++;
    }
    return { bad, ink, total: rect.width * rect.height };
  }

  for (const rotate of [0, 90, 180, 270] as const) {
    it(`moved copy equals the original area (/Rotate ${rotate}, cropbox offset)`, async () => {
      const res = await copyCheck(await buildGeom({ rotate, crop: [50, 40, 350, 260] }));
      expect(res.ink).toBeGreaterThan(300);
      expect(res.bad / res.total).toBeLessThan(0.01);
    });
  }

  it('moved copy equals the original area on the real /Rotate 90 sample', async () => {
    const res = await copyCheck(sample('sample-rotated.pdf'));
    expect(res.ink).toBeGreaterThan(300);
    expect(res.bad / res.total).toBeLessThan(0.01);
  });
});

describe('adversarial: structural oddities', () => {
  async function inheritedDoc(): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage([300, 200]);
    p.drawText('Inherited', { x: 20, y: 100, size: 24, font });
    const root = doc.catalog.lookup(PDFName.of('Pages'), PDFDict);
    root.set(PDFName.of('MediaBox'), p.node.get(PDFName.of('MediaBox'))!);
    root.set(PDFName.of('Resources'), p.node.get(PDFName.of('Resources'))!);
    p.node.delete(PDFName.of('MediaBox')); p.node.delete(PDFName.of('Resources'));
    return doc.save();
  }

  it('a region moved on a page with INHERITED resources (identity page order) renders and does not self-reference', async () => {
    const src = await inheritedDoc();
    const pages = await pageModels(src);
    const r = { ...createRegion(pages[0].id, { x: 10, y: 80, width: 200, height: 40 }, 'data:image/png;base64,', '#ffffff'), y: 150 };
    const t = createText(pages[0].id, 20, 20, { fontSize: 14 }, { text: 'overlay text' });
    const out = await run(src, pages, [r, t]);
    const px = await renderPixels(out, 0);
    expect(count(px, 10, 80, 200, 40, dark)).toBe(0);
    expect(count(px, 10, 150, 200, 40, dark)).toBeGreaterThan(50);
    expect(await pageText(out, 0)).toContain('overlay text');
  });

  it('pages sharing ONE resources dictionary do not leak overlay fonts into each other', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const a = doc.addPage([300, 200]); a.drawText('A page', { x: 20, y: 100, size: 20, font });
    const b = doc.addPage([300, 200]);
    b.node.set(PDFName.of('Resources'), a.node.get(PDFName.of('Resources'))!);
    b.node.set(PDFName.of('Contents'), a.node.get(PDFName.of('Contents'))!);
    const src = await doc.save();
    const base = await pageModels(src);
    const out = await run(src, base, [createText(base[0].id, 10, 10, { fontFamily: 'Times New Roman' }, { text: 'onlyfirst' }), createText(base[1].id, 10, 10, { fontFamily: 'Courier New' }, { text: 'onlysecond' })]);
    expect(await pageText(out, 0)).toContain('onlyfirst');
    expect(await pageText(out, 0)).not.toContain('onlysecond');
    expect(await pageText(out, 1)).toContain('onlysecond');
    expect(await pageText(out, 1)).not.toContain('onlyfirst');
  });

  it('duplicating one page 40 times with different overlays stays correct and the shared content is stored once', async () => {
    const src = sample('sample-images.pdf');
    const base = await pageModels(src);
    const pages = Array.from({ length: 40 }, (_, i) => ({ ...base[0], id: `d${i}` }));
    const els = pages.map((p, i) => createText(p.id, 20, 20, { fontSize: 12 }, { text: `COPY-${i}` }));
    const out = await run(src, pages, els);
    expect(out.length).toBeLessThan(src.length * 6);
    for (const i of [0, 17, 39]) {
      const t = await pageText(out, i);
      expect(t).toContain(`COPY-${i}`);
      expect(t).not.toContain(`COPY-${i === 0 ? 1 : 0}`);
    }
  });

  it('everything at once: multipage reorder + delete + duplicate + blank + region + text + user rotation', async () => {
    const src = sample('sample-multipage.pdf');
    const base = await pageModels(src);
    const pages: PageModel[] = [base[5], { ...base[0], id: 'dup', rotation: 90 }, blankPage('nb'), base[0], base[11]];
    const els: EditorElement[] = [
      createText(base[5].id, 30, 30, {}, { text: 'T-five' }),
      createText('dup', 30, 30, {}, { text: 'T-dup' }),
      createText('nb', 30, 30, {}, { text: 'T-blank' }),
      createShape(base[11].id, 'rect', 100, 100, 50, 50, { fill: '#00ff00', stroke: null, strokeWidth: 0 }),
    ];
    const out = await run(src, pages, els);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(5);
    expect(await pageText(out, 0)).toContain('T-five');
    expect(await pageText(out, 1)).toContain('T-dup');
    expect(await pageText(out, 2)).toContain('T-blank');
    const dupPx = await renderPixels(out, 1);
    expect(dupPx.width).toBe(792); expect(dupPx.height).toBe(612);
    const last = await renderPixels(out, 4);
    expect(last.pixel(120, 120)[1]).toBeGreaterThan(200);
  });
});

describe('adversarial: text decorations', () => {
  it('the highlight of a justified line spans the whole justified width', async () => {
    const pages = [blankPage('b0', 400, 200)];
    const t = createText('b0', 20, 20, { fontSize: 14, align: 'justify', background: '#ffff00' }, { text: 'one two three four five six seven eight nine ten eleven', width: 200, fixedWidth: true, height: 60 });
    const px = await renderPixels(await run(null, pages, [t]), 0);
    const yellow = (p: [number, number, number]) => p[0] > 240 && p[1] > 240 && p[2] < 80;
    // First line is justified: yellow must reach the right edge of the 200pt box (x=220)
    expect(count(px, 214, 22, 6, 12, yellow)).toBeGreaterThan(20);
  });
});

describe('adversarial: images', () => {
  const jpegBuf = () => { const c = createCanvas(20, 20); const g = c.getContext('2d'); g.fillStyle = 'rgb(255,0,0)'; g.fillRect(0, 0, 20, 20); return c.toBuffer('image/jpeg', 95); };
  const pngBuf = () => { const c = createCanvas(20, 20); const g = c.getContext('2d'); g.fillStyle = 'rgb(0,0,255)'; g.fillRect(0, 0, 20, 20); return c.toBuffer('image/png'); };
  const url = (mime: string, b: Buffer) => `data:${mime};base64,${b.toString('base64')}`;
  it('embeds by content, not by the declared mime type', async () => {
    const pages = [blankPage()];
    const { createImage } = await import('@/editor/factory');
    for (const [mime, buf, isRed] of [['image/jpg', jpegBuf(), true], ['image/png', jpegBuf(), true], ['image/jpeg', pngBuf(), false], ['image/webp', pngBuf(), false]] as const) {
      const el = createImage(pages[0].id, url(mime, buf), mime, 20, 20, 50, 50, 100);
      const px = await renderPixels(await run(null, pages, [el]), 0);
      const p = px.pixel(60, 60);
      expect(isRed ? p[0] > 200 && p[2] < 60 : p[2] > 200 && p[0] < 60).toBe(true);
    }
  });
  it('a corrupt image gives a clear ExportError and not a crash', async () => {
    const pages = [blankPage()];
    const { createImage } = await import('@/editor/factory');
    const el = createImage(pages[0].id, 'data:image/png;base64,AAAA', 'image/png', 20, 20, 50, 50, 100);
    await expect(run(null, pages, [el])).rejects.toThrow(/image/i);
  });
});

describe('adversarial: bad input', () => {
  it('garbage source bytes give a parse ExportError', async () => {
    await expect(run(new Uint8Array([1, 2, 3, 4, 5]), [blankPage()])).rejects.toMatchObject({ code: 'parse' });
  });
  it('a page that points past the end of the source document gives a clear error', async () => {
    const src = sample('sample-images.pdf');
    const pages = await pageModels(src);
    await expect(run(src, [{ ...pages[0], source: { type: 'pdf', index: 7 } }])).rejects.toThrow(/does not exist/);
  });
  it('title is applied and the rest of the metadata is kept', async () => {
    const src = await buildRich();
    const pages = await pageModels(src);
    const out = await engine.export({ sourceBytes: src, pages: [pages[1], pages[0]], elements: [], fontLoader: fsFontLoader, title: 'New title' });
    const d = await PDFDocument.load(out);
    expect(d.getTitle()).toBe('New title');
    expect(d.getAuthor()).toBe('Tester');
  });
});
