import { describe, expect, it } from 'vitest';
import { PdfLibOverlayEngine } from '@/engine/export/pdflib-engine';
import { createRegion } from '@/editor/factory';
import { sample, pageModels, renderPixels, fsFontLoader, pageText } from './helpers';

const dark = (p: [number, number, number]) => p[0] + p[1] + p[2] < 300;

async function run(file: string, rect: { x: number; y: number; width: number; height: number }, dx: number, dy: number, rotation = 0, keep = false) {
  const bytes = sample(file);
  const pages = await pageModels(bytes);
  const r = createRegion(pages[0].id, rect, 'data:image/png;base64,', '#ffffff');
  const moved = { ...r, x: r.x + dx, y: r.y + dy, rotation, keepOriginal: keep };
  const out = await new PdfLibOverlayEngine().export({ sourceBytes: bytes, pages, elements: [moved], fontLoader: fsFontLoader });
  return { bytes: out, pages };
}

function darkCount(img: Awaited<ReturnType<typeof renderPixels>>, x0: number, y0: number, w: number, h: number) {
  let n = 0;
  for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) if (dark(img.pixel(x, y))) n++;
  return n;
}

describe('region move (vector)', () => {
  // "Large display 40pt" baseline at PDF y=540 → view y≈302; text spans ~x 50..400, y 270..312
  const rect = { x: 40, y: 262, width: 380, height: 56 };

  it('moves vector text and masks the original (r=0)', async () => {
    const { bytes } = await run('sample-text.pdf', rect, 0, 200);
    const img = await renderPixels(bytes, 0);
    expect(darkCount(img, 50, 270, 350, 40)).toBe(0); // original spot is clear
    expect(darkCount(img, 50, 470, 350, 40)).toBeGreaterThan(500); // moved copy is there
    expect(await pageText(bytes, 0)).toContain('Large display 40pt'); // still real text
  });

  it('deleted area is erased and nothing is redrawn', async () => {
    const bytes = sample('sample-text.pdf');
    const pages = await pageModels(bytes);
    const r = { ...createRegion(pages[0].id, rect, 'data:image/png;base64,', '#ffffff'), removed: true, locked: true };
    const out = await new PdfLibOverlayEngine().export({ sourceBytes: bytes, pages, elements: [r], fontLoader: fsFontLoader });
    const img = await renderPixels(out, 0);
    expect(darkCount(img, 50, 270, 350, 40)).toBe(0);
  });

  it('a part of a moved region can be moved again', async () => {
    const bytes = sample('sample-text.pdf');
    const pages = await pageModels(bytes);
    const parent = { ...createRegion(pages[0].id, rect, 'data:image/png;base64,', '#ffffff'), y: rect.y + 200 };
    const sub = { x: 40, y: 262, width: 190, height: 56 };
    const child = {
      ...createRegion(pages[0].id, sub, 'data:image/png;base64,', '#ffffff'),
      x: 40, y: 600, maskAt: { x: 40, y: 462, width: 190, height: 56, rotation: 0 },
    };
    const out = await new PdfLibOverlayEngine().export({ sourceBytes: bytes, pages, elements: [parent, child], fontLoader: fsFontLoader });
    const img = await renderPixels(out, 0);
    expect(darkCount(img, 50, 470, 170, 40)).toBe(0); // left half left the parent's new place
    expect(darkCount(img, 250, 470, 150, 40)).toBeGreaterThan(200); // right half stayed
    expect(darkCount(img, 50, 608, 170, 40)).toBeGreaterThan(200); // left half is at its newest place
    expect(darkCount(img, 50, 270, 350, 40)).toBe(0); // original spot still clear
  });

  it('a region can be moved to another page', async () => {
    const bytes = sample('sample-text.pdf');
    const pages = await pageModels(bytes);
    expect(pages.length).toBeGreaterThan(1);
    const r = { ...createRegion(pages[1].id, rect, 'data:image/png;base64,', '#ffffff'), srcPageId: pages[0].id, y: 400 };
    const out = await new PdfLibOverlayEngine().export({ sourceBytes: bytes, pages, elements: [r], fontLoader: fsFontLoader });
    const p0 = await renderPixels(out, 0);
    const p1 = await renderPixels(out, 1);
    expect(darkCount(p0, 50, 270, 350, 40)).toBe(0); // gone from page 1
    expect(darkCount(p1, 50, 408, 350, 40)).toBeGreaterThan(500); // now on page 2
    expect(await pageText(out, 1)).toContain('Large display 40pt');
  });

  it('copy mode leaves the original', async () => {
    const { bytes } = await run('sample-text.pdf', rect, 0, 200, 0, true);
    const img = await renderPixels(bytes, 0);
    expect(darkCount(img, 50, 270, 350, 40)).toBeGreaterThan(500);
    expect(darkCount(img, 50, 470, 350, 40)).toBeGreaterThan(500);
  });

  it('an unmoved region does not change the page', async () => {
    const { bytes } = await run('sample-text.pdf', rect, 0, 0);
    const img = await renderPixels(bytes, 0);
    expect(darkCount(img, 50, 270, 350, 40)).toBeGreaterThan(500);
  });

  it('works on /Rotate 90 pages', async () => {
    // rotated sample: view 400×600; text runs along the view's y axis near x≈60-100
    const bytes = sample('sample-rotated.pdf');
    const pages = await pageModels(bytes);
    expect(pages[0].width).toBe(400);
    const before = await renderPixels(bytes, 0);
    // find dark bounding box in the whole page
    let minX = 1e9, minY = 1e9, maxX = 0, maxY = 0;
    for (let y = 0; y < before.height; y++) for (let x = 0; x < before.width; x++) if (dark(before.pixel(x, y))) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    const rect2 = { x: minX - 4, y: minY - 4, width: maxX - minX + 8, height: maxY - minY + 8 };
    const r = createRegion(pages[0].id, rect2, 'data:image/png;base64,', '#ffffff');
    const out = await new PdfLibOverlayEngine().export({ sourceBytes: bytes, pages, elements: [{ ...r, x: r.x + 30, y: r.y + 120 }], fontLoader: fsFontLoader });
    const after = await renderPixels(out, 0);
    expect(darkCount(after, minX + 30, minY + 120, maxX - minX, maxY - minY)).toBeGreaterThan(darkCount(before, minX, minY, maxX - minX, maxY - minY) * 0.9);
    expect(darkCount(after, minX, minY, 20, 20)).toBe(0);
  });

  it('rotates a region by 90° about its centre', async () => {
    const { bytes } = await run('sample-text.pdf', rect, 0, 0, 90);
    const img = await renderPixels(bytes, 0);
    // after 90° cw about the centre (230,290) the 380×56 strip becomes 56 wide × 380 tall
    expect(darkCount(img, 205, 100, 50, 380)).toBeGreaterThan(300);
    expect(darkCount(img, 60, 270, 100, 40)).toBe(0);
  });
});
