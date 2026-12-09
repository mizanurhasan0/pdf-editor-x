import { describe, expect, it } from 'vitest';
import { extractBlocks, sample } from './helpers';
import { boxBounds } from '@/engine/coords';

describe('text extraction and block grouping', () => {
  it('extracts line-level blocks with positions from a text PDF', async () => {
    const blocks = await extractBlocks(sample('sample-text.pdf'), 0);
    const texts = blocks.map((b) => b.text);
    expect(texts).toContain('Quarterly Report');
    const title = blocks.find((b) => b.text === 'Quarterly Report')!;
    // 30pt text, baseline at PDF y=780 → view y = 841.89-780 = 61.89
    expect(title.fontSize).toBeCloseTo(30, 0);
    expect(title.bbox.x).toBeCloseTo(50, 0);
    expect(title.bbox.y + title.baselineOffset).toBeCloseTo(61.89, 0);
    expect(title.bbox.height).toBeGreaterThan(30);
  });

  it('keeps table cells as separate blocks (column gaps split lines)', async () => {
    const blocks = await extractBlocks(sample('sample-text.pdf'), 0);
    const notebook = blocks.find((b) => b.text === 'Notebook');
    const qty = blocks.filter((b) => b.text === '4');
    expect(notebook).toBeTruthy();
    expect(qty.length).toBeGreaterThan(0);
    expect(blocks.some((b) => b.text.includes('Notebook') && b.text.includes('14.00'))).toBe(false);
  });

  it('detects size differences as separate sizes', async () => {
    const blocks = await extractBlocks(sample('sample-text.pdf'), 0);
    const sizes = new Set(blocks.map((b) => Math.round(b.fontSize)));
    expect(sizes.has(30)).toBe(true);
    expect(sizes.has(7)).toBe(true);
    expect(sizes.has(40)).toBe(true);
  });

  it('extracts Bangla and English text as Unicode', async () => {
    const blocks = await extractBlocks(sample('sample-bangla-english.pdf'), 0);
    const all = blocks.map((b) => b.text).join('\n');
    expect(all).toContain('Bangla and English');
    expect(all).toMatch(/[ঀ-৿]/);
    // NOTE: conjunct glyphs written by pdf-lib have lossy ToUnicode maps, so exact Bangla words are not asserted.
  });

  it('uses the rotated base view for /Rotate 90 pages', async () => {
    const blocks = await extractBlocks(sample('sample-rotated.pdf'), 0);
    const b = blocks.find((x) => x.text.startsWith('This page has'))!;
    expect(b).toBeTruthy();
    // The text is upright in the unrotated page, so in the rotated base view it runs top→bottom (90° cw).
    expect(b.rotation).toBeCloseTo(90, 0);
    const bounds = boxBounds({ ...b.bbox, rotation: b.rotation });
    // base view is 400 wide × 600 tall after rotation
    expect(bounds.x).toBeGreaterThan(0);
    expect(bounds.x + bounds.width).toBeLessThan(401);
    expect(bounds.y + bounds.height).toBeLessThan(601);
  });

  it('finds no text on a scanned page', async () => {
    const blocks = await extractBlocks(sample('sample-scanned.pdf'), 0);
    expect(blocks.length).toBe(0);
  });
});
