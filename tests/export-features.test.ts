import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { PdfLibOverlayEngine } from '@/engine/export/pdflib-engine';
import { localToView, viewToPdf } from '@/engine/coords';
import type { EditorElement, PageModel, TextBlock } from '@/types/editor';
import { createText } from '@/editor/factory';
import { fsFontLoader, openWithPdfJs, pageModels, pageText, renderPixels, root, sample } from './helpers';

const engine = new PdfLibOverlayEngine();
type Extra = Partial<Parameters<PdfLibOverlayEngine['export']>[0]>;
const run = (sourceBytes: Uint8Array | null, pages: PageModel[], elements: EditorElement[] = [], extra: Extra = {}) =>
  engine.export({ sourceBytes, pages, elements, fontLoader: fsFontLoader, fontBase: '/fonts', ...extra });
const blankPage = (id = 'b0', w = 400, h = 300): PageModel => ({ id, source: { type: 'blank' }, width: w, height: h, rotation: 0, intrinsicRotation: 0, view: [0, 0, w, h] });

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
const bundled = (n: string) => new Uint8Array(readFileSync(join(root, 'public/fonts', n)));
const ttf = () => new Uint8Array(readFileSync(join(root, 'node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf')));

describe('custom fonts', () => {
  const family = 'Brand Lato (custom)';
  const mk = (text: string, extra: Partial<Parameters<typeof createText>[4]> = {}) =>
    createText('b0', 20, 20, { fontFamily: family as never, fontSize: 24 }, { text, width: 360, ...extra });

  it('embeds a .woff custom font (subset) instead of Arial', async () => {
    const out = await run(null, [blankPage()], [mk('Custom Lato text')], { customFonts: { [family]: bundled('lato-400-normal.woff') } });
    const names = await fontNames(out);
    expect(names.some((n) => /Lato/i.test(n))).toBe(true);
    expect(names.some((n) => /Helvetica/i.test(n))).toBe(false);
    expect(await pageText(out, 0)).toContain('Custom Lato text');
    const px = await renderPixels(out, 0);
    let ink = 0;
    for (let y = 0; y < px.height; y++) for (let x = 0; x < px.width; x++) { const p = px.pixel(x, y); if (p[0] + p[1] + p[2] < 400) ink++; }
    expect(ink).toBeGreaterThan(100);
  });

  it('embeds a .ttf custom font and uses it for bold/italic variants too', async () => {
    const out = await run(null, [blankPage()], [mk('Bold TTF', { bold: true, italic: true })], { customFonts: { [family]: ttf() } });
    expect((await fontNames(out)).some((n) => /Liberation/i.test(n))).toBe(true);
    expect(await pageText(out, 0)).toContain('Bold TTF');
  });

  it('embeds a .woff2 custom font', async () => {
    const file = join(root, 'node_modules/@fontsource/lato/files/lato-latin-400-normal.woff2');
    const warnings: string[] = [];
    const out = await run(null, [blankPage()], [mk('Woff two')], { customFonts: { [family]: new Uint8Array(readFileSync(file)) }, onWarning: (m) => warnings.push(m) });
    expect(warnings).toEqual([]);
    expect((await fontNames(out)).some((n) => /Lato/i.test(n))).toBe(true);
    expect(await pageText(out, 0)).toContain('Woff two');
  });

  it('only the glyphs used are embedded (subset keeps the file small)', async () => {
    const full = readFileSync(join(root, 'node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf')).length;
    const out = await run(null, [blankPage()], [mk('Hi')], { customFonts: { [family]: ttf() } });
    expect(out.length).toBeLessThan(full / 4);
  });

  it('characters the custom font lacks fall back to bundled fonts instead of boxes', async () => {
    const out = await run(null, [blankPage()], [mk('Latin и বাংলা')], { customFonts: { [family]: bundled('lato-400-normal.woff') } });
    const t = await pageText(out, 0);
    expect(t).toContain('Latin');
    expect(t).toContain('и');
  });

  it('an unreadable font file falls back to Arial and reports a warning', async () => {
    const warnings: string[] = [];
    const out = await run(null, [blankPage()], [mk('Fallback text')], { customFonts: { [family]: new Uint8Array([1, 2, 3, 4]) }, onWarning: (m) => warnings.push(m) });
    expect((await fontNames(out)).some((n) => /Helvetica/i.test(n))).toBe(true);
    expect(await pageText(out, 0)).toContain('Fallback text');
    expect(warnings.join(' ')).toMatch(/custom font/i);
  });

  it('a custom family that was not handed to the exporter is exported in Arial (no crash)', async () => {
    const out = await run(null, [blankPage()], [mk('No file given')]);
    expect((await fontNames(out)).some((n) => /Helvetica/i.test(n))).toBe(true);
    expect(await pageText(out, 0)).toContain('No file given');
  });
});

describe('OCR searchable layer', () => {
  const block = (over: Partial<TextBlock> = {}): TextBlock => ({
    id: 'ocr1', kind: 'ocr', text: 'Invisible searchable phrase', bbox: { x: 60, y: 120, width: 300, height: 22 },
    baselineOffset: 17, fontSize: 18, rotation: 0, family: 'Arial', bold: false, italic: false, ...over,
  });

  it('adds text that pageText finds, without changing a single pixel', async () => {
    const src = sample('sample-scanned.pdf');
    const pages = await pageModels(src);
    const plain = await run(src, pages);
    const withOcr = await run(src, pages, [], { ocrBlocks: { [pages[0].id]: [block()] } });
    expect(await pageText(plain, 0)).not.toContain('Invisible');
    expect(await pageText(withOcr, 0)).toContain('Invisible searchable phrase');
    const a = await renderPixels(plain, 0), b = await renderPixels(withOcr, 0);
    expect(b.data.length).toBe(a.data.length);
    let diff = 0;
    for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) diff++;
    expect(diff).toBe(0);
  });

  it('places the hidden text on the block (also on a /Rotate 90 page) and matches its width', async () => {
    const src = sample('sample-rotated.pdf');
    const pages = await pageModels(src);
    const b = block({ bbox: { x: 40, y: 60, width: 200, height: 20 }, baselineOffset: 15, fontSize: 14 });
    const out = await run(src, pages, [], { ocrBlocks: { [pages[0].id]: [b] } });
    const doc = await openWithPdfJs(out);
    const tc = await (await doc.getPage(1)).getTextContent();
    const item = tc.items.find((i) => 'str' in i && i.str.includes('Invisible')) as { transform: number[]; width: number; str: string } | undefined;
    expect(item).toBeTruthy();
    const geom = { view: pages[0].view, intrinsicRotation: pages[0].intrinsicRotation };
    const expected = viewToPdf(localToView({ ...b.bbox, rotation: 0 }, 0, b.baselineOffset), geom);
    expect(item!.transform[4]).toBeCloseTo(expected.x, 0);
    expect(item!.transform[5]).toBeCloseTo(expected.y, 0);
    expect(item!.width).toBeGreaterThan(b.bbox.width * 0.9);
    expect(item!.width).toBeLessThan(b.bbox.width * 1.1);
  });

  it('blocks the user edited or removed are not duplicated as hidden text', async () => {
    const src = sample('sample-scanned.pdf');
    const pages = await pageModels(src);
    const b = block();
    const edited = {
      ...createText(pages[0].id, b.bbox.x, b.bbox.y, { fontSize: 18 }, { text: 'Corrected phrase' }),
      origin: { blockId: b.id, kind: 'ocr' as const, bbox: b.bbox, rotation: 0, maskColor: '#ffffff', originalText: b.text, dirty: true, removed: false },
    };
    const out = await run(src, pages, [edited], { ocrBlocks: { [pages[0].id]: [b] } });
    const t = await pageText(out, 0);
    expect(t).toContain('Corrected phrase');
    expect(t).not.toContain('Invisible');
    const removed = { ...edited, origin: { ...edited.origin, removed: true } };
    const out2 = await run(src, pages, [removed], { ocrBlocks: { [pages[0].id]: [b] } });
    expect(await pageText(out2, 0)).not.toContain('Invisible');
  });

  it('works with non-Latin text, user rotation and page reordering', async () => {
    const src = sample('sample-text.pdf');
    const pages = await pageModels(src);
    const reordered = [{ ...pages[1], rotation: 90 as const }, pages[0]];
    const out = await run(src, reordered, [], { ocrBlocks: { [pages[0].id]: [block({ text: 'Привет বাংলা hello' })] } });
    expect(await pageText(out, 1)).toContain('hello');
    expect(await pageText(out, 0)).not.toContain('hello');
  });
});

describe('export input robustness', () => {
  it('reports skipped invalid elements through onWarning', async () => {
    const warnings: string[] = [];
    const bad = { ...createText('b0', 0, 0, {}, { text: 'x' }), x: NaN };
    await run(null, [blankPage()], [bad], { onWarning: (m) => warnings.push(m) });
    expect(warnings.length).toBe(1);
  });
});
