import { describe, expect, it } from 'vitest';
import { buildBlocks, countChars, multiply, type FontDetails, type RawTextItem } from '@/engine/text/group';

/** Identity-ish view: PDF y-up page of height 800 → view y-down. */
const VIEW = [1, 0, 0, -1, 0, 800];

/** Item at PDF position (x, y) with font size fs and advance width w. */
const item = (str: string, x: number, y: number, fs = 12, w?: number, fontName = 'f1'): RawTextItem => ({
  str,
  transform: [fs, 0, 0, fs, x, y],
  width: w ?? str.length * fs * 0.5,
  height: fs,
  fontName,
});
const build = (items: RawTextItem[], fonts: Record<string, FontDetails> = {}, view = VIEW) => buildBlocks(items, view, fonts, 'pg');

describe('buildBlocks', () => {
  it('joins adjacent items on one baseline and inserts spaces at gaps', () => {
    const b = build([item('Hello', 50, 700), item('world', 50 + 30 + 3, 700)]); // gap 3pt > 0.18 × 12
    expect(b.length).toBe(1);
    expect(b[0].text).toBe('Hello world');
    expect(b[0].bbox.x).toBeCloseTo(50);
    expect(b[0].bbox.width).toBeCloseTo(63, 0);
  });

  it('does not insert a space between touching items', () => {
    const b = build([item('Hel', 50, 700), item('lo', 50 + 18, 700)]);
    expect(b[0].text).toBe('Hello');
  });

  it('ignores whitespace-only items and recomputes the gap itself', () => {
    const b = build([item('A', 50, 700), item(' ', 56, 700, 12, 40), item('B', 70, 700)]);
    expect(b.length).toBe(1);
    expect(b[0].text).toBe('A B');
  });

  it('sorts items on a line by x, whatever order PDF.js emitted them', () => {
    const b = build([item('world', 90, 700), item('Hello', 50, 700)]);
    expect(b[0].text).toBe('Hello world');
  });

  it('splits lines with different baselines and orders them top to bottom', () => {
    const b = build([item('second', 50, 680), item('first', 50, 700)]);
    expect(b.map((x) => x.text)).toEqual(['first', 'second']);
    expect(b[0].bbox.y).toBeLessThan(b[1].bbox.y);
  });

  it('keeps tiny baseline jitter in one line', () => {
    const b = build([item('a', 50, 700), item('b', 56, 700.8)]);
    expect(b.length).toBe(1);
  });

  it('splits at font changes', () => {
    const b = build([item('Bold', 50, 700, 12, 24, 'fb'), item('plain', 78, 700, 12, 30, 'fp')], { fb: { name: 'Arial-BoldMT' }, fp: { name: 'Arial' } });
    expect(b.map((x) => x.text)).toEqual(['Bold', 'plain']);
    expect(b[0].bold).toBe(true);
    expect(b[1].bold).toBe(false);
  });

  it('splits at font size changes', () => {
    const b = build([item('Big', 50, 700, 20, 30), item('small', 85, 700, 10, 25)]);
    expect(b.length).toBe(2);
    expect(b[0].fontSize).toBeCloseTo(20);
    expect(b[1].fontSize).toBeCloseTo(10);
  });

  it('splits columns at large gaps (tables)', () => {
    const b = build([item('Item', 50, 700), item('Qty', 250, 700), item('Total', 420, 700)]);
    expect(b.map((x) => x.text)).toEqual(['Item', 'Qty', 'Total']);
  });

  it('splits duplicated overprint text (overlapping items)', () => {
    const b = build([item('Hello', 50, 700, 12, 30), item('Hello', 50, 700, 12, 30)]);
    expect(b.length).toBe(2);
  });

  it('computes the box from font metrics and keeps the baseline offset', () => {
    const b = build([item('Hi', 50, 700, 20, 20)], { f1: { ascent: 0.9, descent: -0.2, name: 'Helvetica' } });
    expect(b[0].fontSize).toBeCloseTo(20);
    expect(b[0].baselineOffset).toBeCloseTo(18);
    expect(b[0].bbox.height).toBeCloseTo(22);
    expect(b[0].bbox.y + b[0].baselineOffset).toBeCloseTo(100); // 800 - 700
  });

  it('clamps absurd ascent/descent values', () => {
    const b = build([item('Hi', 50, 700, 10, 10)], { f1: { ascent: 5, descent: 0 } });
    expect(b[0].baselineOffset).toBeLessThanOrEqual(10);
    expect(b[0].bbox.height).toBeLessThanOrEqual(13.6);
  });

  it('drops empty and microscopic text', () => {
    expect(build([item('', 50, 700), item('x', 50, 700, 0.2)])).toEqual([]);
  });

  it('gives each block a unique id with the page key', () => {
    const b = build([item('a', 50, 700), item('b', 50, 600)]);
    expect(b.map((x) => x.id)).toEqual(['pg-b0', 'pg-b1']);
  });

  it('takes family/serif/mono info from font details', () => {
    const b = build([item('code', 50, 700)], { f1: { name: 'ABCDEF+Mystery', mono: true } });
    expect(b[0].family).toBe('Courier New');
    expect(b[0].fontName).toBe('ABCDEF+Mystery');
  });

  describe('rotated text', () => {
    // 90° page rotation: view transform maps PDF (x,y) → (y, x)
    const ROT90 = [0, 1, 1, 0, 0, 0];
    it('emits one block per item with the rotation angle and does not merge them', () => {
      const b = build([item('This', 60, 300, 12, 24), item('page', 90, 300, 12, 24)], {}, ROT90);
      expect(b.length).toBe(2);
      expect(Math.abs(b[0].rotation - 90)).toBeLessThan(1);
    });

    it('rotated blocks have a box whose rotated centre sits on the text', () => {
      const b = build([item('Rot', 100, 200, 10, 15)], {}, ROT90)[0];
      expect(b.rotation).toBeCloseTo(90, 0);
      // the text baseline starts at view (200,100) and runs downwards (+y) for 15pt
      const cx = b.bbox.x + b.bbox.width / 2;
      const cy = b.bbox.y + b.bbox.height / 2;
      expect(cy).toBeGreaterThan(100);
      expect(cy).toBeLessThan(120);
      expect(Math.abs(cx - 200)).toBeLessThan(10);
    });

    it('keeps axis-aligned text separate from rotated text on the same page', () => {
      const m = [Math.cos(Math.PI / 6) * 12, Math.sin(Math.PI / 6) * 12, -Math.sin(Math.PI / 6) * 12, Math.cos(Math.PI / 6) * 12, 300, 400];
      const b = build([item('flat', 50, 700), { str: 'tilt', transform: m, width: 24, height: 12, fontName: 'f1' }]);
      expect(b.length).toBe(2);
      expect(b.filter((x) => x.rotation === 0).length).toBe(1);
      const tilt = b.find((x) => x.rotation !== 0)!;
      expect(Math.abs(tilt.rotation + 30)).toBeLessThan(1); // y-flipped view: counter-clockwise on screen
    });
  });
});

describe('helpers', () => {
  it('multiply composes affine matrices like PDF.js Util.transform', () => {
    expect(multiply([1, 0, 0, 1, 0, 0], [2, 0, 0, 3, 5, 7])).toEqual([2, 0, 0, 3, 5, 7]);
    expect(multiply([2, 0, 0, 2, 0, 0], [1, 0, 0, 1, 10, 20])).toEqual([2, 0, 0, 2, 20, 40]);
    expect(multiply(VIEW, [1, 0, 0, 1, 10, 20])).toEqual([1, 0, 0, -1, 10, 780]);
  });

  it('countChars ignores whitespace', () => {
    expect(countChars([{ str: 'a b' }, { str: '  ' }, { str: 'cd\n' }])).toBe(4);
  });
});
