import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFName, PDFDict, PDFRef } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import { PdfLibOverlayEngine } from '@/engine/export/pdflib-engine';
import type { EditorElement, PageModel, TextElement } from '@/types/editor';
import { createDrawing, createImage, createShape, createText } from '@/editor/factory';
import { extractBlocks, fsFontLoader, pageModels, pageText, renderPixels, sample } from './helpers';

const engine = new PdfLibOverlayEngine();
const run = (sourceBytes: Uint8Array | null, pages: PageModel[], elements: EditorElement[] = []) =>
  engine.export({ sourceBytes, pages, elements, fontLoader: fsFontLoader, fontBase: '/fonts' });

const blankPage = (id = 'b0', w = 400, h = 300): PageModel => ({ id, source: { type: 'blank' }, width: w, height: h, rotation: 0, intrinsicRotation: 0, view: [0, 0, w, h] });

type Px = Awaited<ReturnType<typeof renderPixels>>;
const sum = (p: [number, number, number]) => p[0] + p[1] + p[2];
/** Count pixels in [x,y,w,h] satisfying `pred`. */
function count(px: Px, x: number, y: number, w: number, h: number, pred: (p: [number, number, number]) => boolean): number {
  let n = 0;
  for (let j = Math.max(0, Math.floor(y)); j < Math.min(px.height, Math.ceil(y + h)); j++)
    for (let i = Math.max(0, Math.floor(x)); i < Math.min(px.width, Math.ceil(x + w)); i++) if (pred(px.pixel(i, j))) n++;
  return n;
}
const dark = (p: [number, number, number]) => p[0] < 90 && p[1] < 90 && p[2] < 90;
const nonWhite = (p: [number, number, number]) => sum(p) < 720;
const isRed = (p: [number, number, number]) => p[0] > 200 && p[1] < 60 && p[2] < 60;
const isBlue = (p: [number, number, number]) => p[2] > 200 && p[0] < 60 && p[1] < 60;

/** Font BaseFont names present in a PDF (works with object streams). */
async function fontNames(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const names: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('Font')) {
      const base = obj.get(PDFName.of('BaseFont'));
      if (base) names.push(base.toString().replace(/^\//, ''));
    }
  }
  return names;
}

const pageRotation = async (bytes: Uint8Array, i = 0) => (await PDFDocument.load(bytes)).getPage(i).getRotation().angle;
const png = (r: number, g: number, b: number) => {
  const c = createCanvas(20, 20);
  const g2 = c.getContext('2d');
  g2.fillStyle = `rgb(${r},${g},${b})`;
  g2.fillRect(0, 0, 20, 20);
  return c.toBuffer('image/png');
};
const jpeg = (r: number, g: number, b: number) => {
  const c = createCanvas(20, 20);
  const g2 = c.getContext('2d');
  g2.fillStyle = `rgb(${r},${g},${b})`;
  g2.fillRect(0, 0, 20, 20);
  return c.toBuffer('image/jpeg', 95);
};
const dataUrl = (mime: string, buf: Buffer) => `data:${mime};base64,${buf.toString('base64')}`;

describe('export: identity and text overlays', () => {
  it('identity export keeps page count, sizes and text', async () => {
    const src = sample('sample-text.pdf');
    const pages = await pageModels(src);
    const out = await run(src, pages);
    const outPages = await pageModels(out);
    expect(outPages.length).toBe(pages.length);
    outPages.forEach((p, i) => {
      expect(p.width).toBeCloseTo(pages[i].width, 1);
      expect(p.height).toBeCloseTo(pages[i].height, 1);
    });
    expect(await pageText(out, 0)).toContain('Quarterly Report');
    expect(await pageText(out, 1)).toContain('Page two');
  });

  it('draws a new text element at the expected position and makes it extractable', async () => {
    const src = sample('sample-text.pdf');
    const pages = await pageModels(src);
    const t = createText(pages[0].id, 60, 600, { fontSize: 40, color: '#000000' }, { text: 'HELLO', width: 150, height: 48 });
    const out = await run(src, pages, [t]);
    expect(await pageText(out, 0)).toContain('HELLO');
    const px = await renderPixels(out, 0);
    const inside = count(px, 60, 600, 150, 48, dark);
    expect(inside).toBeGreaterThan(150);
    // nothing dark elsewhere in the (otherwise empty) band, so the text is not shifted
    expect(count(px, 60, 540, 300, 50, nonWhite)).toBe(0);
    expect(count(px, 60, 660, 300, 60, nonWhite)).toBe(0);
    expect(count(px, 0, 600, 55, 50, nonWhite)).toBe(0);
  });

  it('masks edited original text, leaves untouched origin elements alone', async () => {
    const src = sample('sample-text.pdf');
    const pages = await pageModels(src);
    const blocks = await extractBlocks(src, 0);
    const title = blocks.find((b) => b.text === 'Quarterly Report')!;
    const original = await renderPixels(src, 0);
    const b = title.bbox;
    expect(count(original, b.x, b.y, b.width, b.height, nonWhite)).toBeGreaterThan(100);

    const mk = (patch: Partial<TextElement['origin'] & object>, move = 0): TextElement => ({
      ...createText(pages[0].id, b.x, b.y + move, { fontSize: 30, color: '#aa0000' }, { text: 'Annual Summary' }),
      origin: { blockId: title.id, kind: 'pdf', bbox: b, rotation: 0, maskColor: '#ffffff', originalText: title.text, dirty: true, removed: false, ...patch },
    });

    // dirty + moved far away: old position masked, new text appears at the new position
    const out = await run(src, pages, [mk({}, 300)]);
    const px = await renderPixels(out, 0);
    expect(count(px, b.x, b.y, b.width, b.height, nonWhite)).toBe(0);
    expect(count(px, b.x, b.y + 300, 200, 36, (p) => p[0] > 120 && p[1] < 60)).toBeGreaterThan(50);
    expect(await pageText(out, 0)).toContain('Annual Summary');

    // not dirty → byte-for-byte identical rendering to no element at all
    const clean = await renderPixels(await run(src, pages, [mk({ dirty: false })]), 0);
    expect(Buffer.from(clean.data).equals(Buffer.from(original.data))).toBe(true);
    expect(await pageText(await run(src, pages, [mk({ dirty: false })]), 0)).not.toContain('Annual Summary');

    // removed → only the mask is drawn
    const removed = await renderPixels(await run(src, pages, [mk({ removed: true })]), 0);
    expect(count(removed, b.x, b.y, b.width, b.height, nonWhite)).toBe(0);
    expect(count(removed, 0, 0, removed.width, 120, (p) => p[0] > 120 && p[1] < 60)).toBe(0);
    expect(await pageText(await run(src, pages, [mk({ removed: true })]), 0)).not.toContain('Annual Summary');
  });

  it('uses the mask colour on coloured backgrounds', async () => {
    const src = sample('sample-text.pdf');
    const pages = await pageModels(src);
    const blocks = await extractBlocks(src, 0);
    const blk = blocks.find((x) => x.text === 'Text on a coloured box')!;
    const el: TextElement = {
      ...createText(pages[0].id, blk.bbox.x, blk.bbox.y, {}, { text: '' }),
      origin: { blockId: blk.id, kind: 'pdf', bbox: blk.bbox, rotation: 0, maskColor: '#fff2b3', originalText: blk.text, dirty: true, removed: false },
    };
    const px = await renderPixels(await run(src, pages, [el]), 0);
    const c = px.pixel(blk.bbox.x + blk.bbox.width / 2, blk.bbox.y + blk.bbox.height / 2);
    expect(Math.abs(c[0] - 255)).toBeLessThan(4);
    expect(Math.abs(c[1] - 0xf2)).toBeLessThan(4);
    expect(Math.abs(c[2] - 0xb3)).toBeLessThan(4);
  });

  it('renders rotated text (30 degrees) about the box centre', async () => {
    const pages = [blankPage('b0', 400, 400)];
    const t = createText('b0', 50, 180, { fontSize: 30, align: 'center' }, { text: 'ROTATED TEXT SAMPLE', width: 300, height: 36, fixedWidth: true, rotation: 30 });
    const px = await renderPixels(await run(null, pages, [t]), 0);
    let n = 0, sx = 0, sy = 0;
    for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) if (dark(px.pixel(x, y))) { n++; sx += x; sy += y; }
    expect(n).toBeGreaterThan(100);
    const mx = sx / n, my = sy / n;
    expect(Math.abs(mx - 200)).toBeLessThan(20);
    expect(Math.abs(my - 198)).toBeLessThan(20);
    let cxx = 0, cyy = 0, cxy = 0;
    for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) if (dark(px.pixel(x, y))) { cxx += (x - mx) ** 2; cyy += (y - my) ** 2; cxy += (x - mx) * (y - my); }
    const angle = (0.5 * Math.atan2(2 * cxy, cxx - cyy) * 180) / Math.PI; // screen coords, y down → clockwise
    expect(angle).toBeGreaterThan(22);
    expect(angle).toBeLessThan(38);
  });

  it('supports alignment, wrapping, underline, strike, letter spacing and background', async () => {
    const pages = [blankPage()];
    const els = [
      createText('b0', 20, 20, { fontSize: 14, align: 'right', underline: true, strike: true, background: '#ffff00', letterSpacing: 1 }, { text: 'right aligned', width: 300, height: 20, fixedWidth: true }),
      createText('b0', 20, 80, { fontSize: 12, align: 'justify' }, { text: 'This is a long paragraph that must wrap across several lines when exported to PDF.', width: 200, height: 60, fixedWidth: true }),
      createText('b0', 20, 200, { fontSize: 14, script: 'super' }, { text: 'x2', width: 50, height: 20 }),
    ];
    const out = await run(null, pages, els);
    const txt = await pageText(out, 0);
    expect(txt).toContain('wrap');
    const px = await renderPixels(out, 0);
    expect(count(px, 20, 20, 300, 20, (p) => p[0] > 240 && p[1] > 240 && p[2] < 40)).toBeGreaterThan(200); // yellow highlight
  });
});

describe('export: pages', () => {
  it('reorders, deletes, duplicates and inserts blank pages', async () => {
    const src = sample('sample-multipage.pdf');
    const p = await pageModels(src);
    const reordered = await run(src, [p[2], p[0], p[1]]);
    expect((await pageModels(reordered)).length).toBe(3);
    expect(await pageText(reordered, 0)).toContain('Chapter 3');
    expect(await pageText(reordered, 1)).toContain('Chapter 1');
    expect(await pageText(reordered, 2)).toContain('Chapter 2');

    const deleted = await run(src, p.filter((_, i) => i !== 4));
    const dm = await pageModels(deleted);
    expect(dm.length).toBe(11);
    let all = '';
    for (let i = 0; i < dm.length; i++) all += (await pageText(deleted, i)) + '\n';
    expect(all).not.toMatch(/Chapter 5\b/);
    expect(all).toMatch(/Chapter 4\b/);
    expect(all).toMatch(/Chapter 6\b/);

    const dup = await run(src, [p[0], { ...p[0], id: 'dup' }, p[1]]);
    expect((await pageModels(dup)).length).toBe(3);
    expect(await pageText(dup, 1)).toContain('Chapter 1');
    expect(await pageText(dup, 2)).toContain('Chapter 2');

    const withBlank = await run(src, [p[0], blankPage('blank', 300, 200), p[1]]);
    const bm = await pageModels(withBlank);
    expect(bm.length).toBe(3);
    expect(bm[1].width).toBeCloseTo(300, 1);
    expect(bm[1].height).toBeCloseTo(200, 1);
    expect((await pageText(withBlank, 1)).trim()).toBe('');
    expect(await pageText(withBlank, 2)).toContain('Chapter 2');
  });

  it('keeps overlays on the right page after reordering', async () => {
    const src = sample('sample-multipage.pdf');
    const p = await pageModels(src);
    const t = createText(p[0].id, 100, 300, {}, { text: 'ONFIRST' });
    const out = await run(src, [p[1], p[0]], [t]);
    expect(await pageText(out, 0)).not.toContain('ONFIRST');
    expect(await pageText(out, 1)).toContain('ONFIRST');
  });

  it('applies user rotation on top of the intrinsic /Rotate', async () => {
    const src = sample('sample-text.pdf');
    const p = await pageModels(src);
    const out = await run(src, [{ ...p[0], rotation: 90 }, p[1]]);
    expect(await pageRotation(out, 0)).toBe(90);
    expect(await pageRotation(out, 1)).toBe(0);

    const rsrc = sample('sample-rotated.pdf');
    const rp = await pageModels(rsrc);
    expect(rp[0].intrinsicRotation).toBe(90);
    const out2 = await run(rsrc, [{ ...rp[0], rotation: 90 }]);
    expect(await pageRotation(out2, 0)).toBe(180);
  });

  it('places overlays correctly on a /Rotate 90 page (end-to-end coordinate check)', async () => {
    const rsrc = sample('sample-rotated.pdf');
    const [pg] = await pageModels(rsrc);
    expect(pg.width).toBe(400);
    expect(pg.height).toBe(600);
    // base view: red 60x40 rect at (50,100), blue marker at the top-right corner area
    const red = createShape(pg.id, 'rect', 50, 100, 60, 40, { fill: '#ff0000', stroke: null, strokeWidth: 0 });
    const blue = createShape(pg.id, 'rect', 330, 20, 40, 40, { fill: '#0000ff', stroke: null, strokeWidth: 0 });
    const out = await run(rsrc, [pg], [red, blue]);
    const px = await renderPixels(out, 0);
    expect(px.width).toBe(400);
    expect(px.height).toBe(600);
    expect(isRed(px.pixel(80, 120))).toBe(true);
    expect(isRed(px.pixel(40, 120))).toBe(false);
    expect(isRed(px.pixel(120, 120))).toBe(false);
    expect(isRed(px.pixel(80, 90))).toBe(false);
    expect(isRed(px.pixel(80, 150))).toBe(false);
    expect(isBlue(px.pixel(350, 40))).toBe(true);

    // with an extra user rotation of 90° cw, base (x,y) → display (H - y, x), canvas is 600x400
    const out2 = await run(rsrc, [{ ...pg, rotation: 90 }], [red, blue]);
    const px2 = await renderPixels(out2, 0);
    expect(px2.width).toBe(600);
    expect(px2.height).toBe(400);
    expect(isRed(px2.pixel(600 - 120, 80))).toBe(true);
    expect(isRed(px2.pixel(600 - 120, 40))).toBe(false);
    expect(isBlue(px2.pixel(600 - 40, 350))).toBe(true);
  });

  it('keeps text overlays upright relative to the page on rotated pages', async () => {
    const rsrc = sample('sample-rotated.pdf');
    const [pg] = await pageModels(rsrc);
    const t = createText(pg.id, 100, 400, { fontSize: 24 }, { text: 'UPRIGHT', width: 120, height: 30 });
    const px = await renderPixels(await run(rsrc, [pg], [t]), 0);
    // text runs left→right in the base view, so its dark pixels span more x than y
    let minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
    for (let y = 380; y < 460; y++) for (let x = 90; x < 300; x++) if (dark(px.pixel(x, y))) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    expect(maxX - minX).toBeGreaterThan((maxY - minY) * 2);
    expect(minX).toBeGreaterThanOrEqual(98);
    expect(minY).toBeGreaterThanOrEqual(400);
  });
});

describe('export: images, shapes, drawings', () => {
  it('embeds PNG and JPEG images at the right place with the right colour', async () => {
    const pages = [blankPage()];
    const a = createImage('b0', dataUrl('image/png', png(255, 0, 0)), 'image/png', 20, 20, 50, 40, 100, { width: 100, height: 50 });
    const b = createImage('b0', dataUrl('image/jpeg', jpeg(0, 0, 255)), 'image/jpeg', 20, 20, 200, 40, 100, { width: 100, height: 50 });
    const out = await run(null, pages, [a, b]);
    const px = await renderPixels(out, 0);
    expect(isRed(px.pixel(100, 65))).toBe(true);
    expect(isRed(px.pixel(100, 150))).toBe(false);
    expect(isBlue(px.pixel(250, 65))).toBe(true);
    expect(isBlue(px.pixel(300, 65))).toBe(false);
  });

  it('draws rotated images and honours opacity', async () => {
    const pages = [blankPage()];
    const a = createImage('b0', dataUrl('image/png', png(255, 0, 0)), 'image/png', 20, 20, 100, 100, 100, { rotation: 45, opacity: 0.5, width: 100, height: 100 });
    const px = await renderPixels(await run(null, pages, [a]), 0);
    const c = px.pixel(150, 150);
    expect(c[0]).toBeGreaterThan(240);
    expect(c[1]).toBeGreaterThan(100);
    expect(c[1]).toBeLessThan(160);
    // 45° rotated square: the unrotated corner (100,100) is outside, the diamond tip (150, 150-70) is inside
    expect(sum(px.pixel(102, 102))).toBeGreaterThan(740);
    expect(px.pixel(150, 90)[1]).toBeLessThan(230);
  });

  it('reuses one embedded image for identical data', async () => {
    const url = dataUrl('image/png', png(10, 200, 10));
    const els = [1, 2, 3].map((i) => createImage('b0', url, 'image/png', 20, 20, i * 30, 10, 20));
    const out = await run(null, [blankPage()], els);
    const doc = await PDFDocument.load(out);
    let images = 0;
    for (const [, o] of doc.context.enumerateIndirectObjects()) {
      const d = (o as { dict?: PDFDict }).dict;
      if (d && d.get(PDFName.of('Subtype')) === PDFName.of('Image')) images++;
    }
    expect(images).toBe(1);
  });

  it('draws rect, rounded, ellipse with fill and stroke', async () => {
    const st = { fill: '#00ff00', stroke: '#000000', strokeWidth: 4 };
    const els = [
      createShape('b0', 'rect', 20, 20, 80, 50, st),
      createShape('b0', 'rounded', 120, 20, 80, 50, { ...st, fill: '#ff0000' }),
      createShape('b0', 'ellipse', 220, 20, 80, 50, { ...st, fill: '#0000ff' }),
    ];
    const px = await renderPixels(await run(null, [blankPage()], els), 0);
    expect(px.pixel(60, 45)).toEqual([0, 255, 0]);
    expect(dark(px.pixel(20, 45))).toBe(true); // border
    expect(isRed(px.pixel(160, 45))).toBe(true);
    expect(sum(px.pixel(121, 21))).toBeGreaterThan(700); // rounded corner is cut
    expect(isBlue(px.pixel(260, 45))).toBe(true);
    expect(sum(px.pixel(222, 22))).toBeGreaterThan(700); // ellipse corner empty
    expect(sum(px.pixel(60, 90))).toBeGreaterThan(740);
  });

  it('draws stroke-only lines/arrows without filling them black', async () => {
    const line = createShape('b0', 'line', 40, 100, 200, 8, { fill: null, stroke: '#ff0000', strokeWidth: 4 });
    const arrow = createShape('b0', 'arrow', 40, 200, 200, 8, { fill: null, stroke: '#ff0000', strokeWidth: 4 });
    const px = await renderPixels(await run(null, [blankPage()], [line, arrow]), 0);
    expect(isRed(px.pixel(140, 104))).toBe(true);
    expect(sum(px.pixel(140, 90))).toBeGreaterThan(740);
    expect(sum(px.pixel(140, 120))).toBeGreaterThan(740);
    expect(count(px, 0, 0, 400, 300, dark)).toBe(0);
    expect(isRed(px.pixel(100, 204))).toBe(true);
    expect(isRed(px.pixel(230, 204))).toBe(true); // arrow head is filled
    expect(sum(px.pixel(140, 190))).toBeGreaterThan(740);
  });

  it('draws freehand drawings stroke-only, scaled to the box', async () => {
    const d = createDrawing('b0', [50, 50, 150, 50, 150, 150], '#0000ff', 4);
    const px = await renderPixels(await run(null, [blankPage()], [d]), 0);
    expect(isBlue(px.pixel(100, 50))).toBe(true);
    expect(isBlue(px.pixel(150, 100))).toBe(true);
    expect(sum(px.pixel(100, 100))).toBeGreaterThan(740); // not filled
    // resize the element to double its width: the path must follow
    const wide = { ...d, width: d.width * 2 };
    const px2 = await renderPixels(await run(null, [blankPage()], [wide]), 0);
    expect(isBlue(px2.pixel(150, 50))).toBe(true);
    expect(isBlue(px2.pixel(250, 100))).toBe(true);
  });

  it('applies opacity to shapes', async () => {
    const r = createShape('b0', 'rect', 20, 20, 100, 100, { fill: '#ff0000', stroke: null, strokeWidth: 0 });
    const px = await renderPixels(await run(null, [blankPage()], [{ ...r, opacity: 0.5 }]), 0);
    const c = px.pixel(60, 60);
    expect(c[0]).toBeGreaterThan(240);
    expect(c[1]).toBeGreaterThan(110);
    expect(c[1]).toBeLessThan(145);
  });

  it('rotates shapes about their centre', async () => {
    const r = createShape('b0', 'rect', 100, 100, 100, 10, { fill: '#ff0000', stroke: null, strokeWidth: 0 });
    const px = await renderPixels(await run(null, [blankPage()], [{ ...r, rotation: 90 }]), 0);
    // vertical bar centred on (150,105)
    expect(isRed(px.pixel(150, 60))).toBe(true);
    expect(isRed(px.pixel(150, 150))).toBe(true);
    expect(isRed(px.pixel(110, 105))).toBe(false);
  });
});

describe('export: fonts', () => {
  const face = (t: Partial<TextElement>) => createText('b0', 20, 20, { fontSize: 24 }, { text: 'Hello World', width: 300, height: 30, ...t });

  it('embeds every bundled family', async () => {
    const cases: [TextElement['fontFamily'], RegExp][] = [
      ['Georgia', /gelasio/i],
      ['Verdana', /dejavu/i],
      ['Roboto', /roboto/i],
      ['Open Sans', /opensans/i],
      ['Lato', /lato/i],
      ['Montserrat', /montserrat/i],
    ];
    for (const [family, re] of cases) {
      const out = await run(null, [blankPage()], [face({ fontFamily: family, bold: true, italic: family !== 'Georgia' })]);
      const names = await fontNames(out);
      expect(names.some((n) => re.test(n.replace(/[\s_-]/g, ''))), `${family}: ${names.join(',')}`).toBe(true);
      expect(count(await renderPixels(out, 0), 0, 0, 400, 80, dark)).toBeGreaterThan(100);
    }
  });

  it('uses base-14 fonts for Arial/Times/Courier', async () => {
    const out = await run(null, [blankPage()], [face({ fontFamily: 'Arial' }), face({ fontFamily: 'Times New Roman', y: 60 }), face({ fontFamily: 'Courier New', y: 100 })]);
    const names = await fontNames(out);
    expect(names).toEqual(expect.arrayContaining(['Helvetica', 'Times-Roman', 'Courier']));
  });

  it('falls back to Roboto for characters outside WinAnsi', async () => {
    const out = await run(null, [blankPage()], [face({ fontFamily: 'Arial', text: 'Łódź Ł' })]);
    const names = await fontNames(out);
    expect(names.some((n) => /roboto/i.test(n))).toBe(true);
    expect(count(await renderPixels(out, 0), 0, 0, 400, 80, dark)).toBeGreaterThan(50);
    expect(await pageText(out, 0)).toContain('Ł');
  });

  it('exports Bangla text with Noto Sans Bengali and renders it', async () => {
    const t = face({ fontFamily: 'Noto Sans Bengali', text: 'বাংলা ভাষা', fontSize: 30, width: 300, height: 40 });
    const out = await run(null, [blankPage()], [t]);
    const names = await fontNames(out);
    expect(names.some((n) => /notosansbengali/i.test(n.replace(/[\s_-]/g, '')))).toBe(true);
    expect(count(await renderPixels(out, 0), 20, 15, 300, 50, dark)).toBeGreaterThan(150);
  });

  it('switches to Noto Sans Bengali for Bangla inside a Latin element', async () => {
    const t = face({ fontFamily: 'Arial', text: 'Dhaka (ঢাকা) city' });
    const out = await run(null, [blankPage()], [t]);
    const names = await fontNames(out);
    expect(names).toContain('Helvetica');
    expect(names.some((n) => /notosansbengali/i.test(n.replace(/[\s_-]/g, '')))).toBe(true);
  });
});

describe('export: output validity', () => {
  it('opens in pdf.js and pdf-lib after a complex export', async () => {
    const src = sample('sample-multipage.pdf');
    const p = await pageModels(src);
    const els: EditorElement[] = [
      createText(p[0].id, 50, 50, {}, { text: 'Hello Łódź বাংলা' }),
      createShape(p[1].id, 'ellipse', 100, 100, 80, 60),
      createDrawing(p[2].id, [10, 10, 80, 90], '#ff0000', 2),
      createImage(p[3].id, dataUrl('image/png', png(1, 2, 3)), 'image/png', 20, 20, 30, 30, 50),
    ];
    const progress: number[] = [];
    const out = await engine.export({ sourceBytes: src, pages: [p[3], p[2], blankPage('x'), p[1], p[0]], elements: els, fontLoader: fsFontLoader, onProgress: (d) => progress.push(d), title: 'T' });
    expect(progress.at(-1)).toBe(5);
    expect((await pageModels(out)).length).toBe(5);
    const re = await PDFDocument.load(out);
    expect(re.getPageCount()).toBe(5);
    expect(re.getTitle()).toBe('T');
  });

  it('supports documents made only of blank pages', async () => {
    const out = await run(null, [blankPage('a'), blankPage('b', 200, 200)]);
    const m = await pageModels(out);
    expect(m.length).toBe(2);
    expect(m[1].width).toBeCloseTo(200, 1);
  });

  it('reports unparsable input as an ExportError', async () => {
    await expect(run(new Uint8Array([1, 2, 3]), [blankPage()])).rejects.toMatchObject({ name: 'ExportError', code: 'parse' });
  });
});

void PDFRef;
