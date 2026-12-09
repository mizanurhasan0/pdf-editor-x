import { describe, expect, it } from 'vitest';
import { analyzeRegion } from '@/engine/text/sample';

/** Build an RGBA image filled with `bg`, then paint `fn` on top. */
function img(w: number, h: number, bg: [number, number, number], paint?: (set: (x: number, y: number, c: [number, number, number]) => void) => void) {
  const data = new Uint8ClampedArray(w * h * 4);
  const set = (x: number, y: number, c: [number, number, number]) => {
    const i = (y * w + x) * 4;
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) set(x, y, bg);
  paint?.(set);
  return data;
}

describe('analyzeRegion', () => {
  it('finds a white background and black text', () => {
    const d = img(40, 20, [255, 255, 255], (s) => { for (let x = 8; x < 32; x++) for (let y = 8; y < 12; y++) s(x, y, [0, 0, 0]); });
    expect(analyzeRegion(d, 40, 20, 4)).toEqual({ background: '#ffffff', text: '#000000' });
  });

  it('reports coloured backgrounds and coloured text', () => {
    const d = img(40, 20, [255, 242, 179], (s) => { for (let x = 8; x < 32; x++) for (let y = 6; y < 14; y++) s(x, y, [26, 51, 128]); });
    const r = analyzeRegion(d, 40, 20, 4);
    expect(r.background).toBe('#fff2b3');
    expect(r.text).toBe('#1a3380');
  });

  it('uses white text on a dark background', () => {
    const d = img(40, 20, [10, 10, 40], (s) => { for (let x = 8; x < 32; x++) for (let y = 8; y < 12; y++) s(x, y, [255, 255, 255]); });
    const r = analyzeRegion(d, 40, 20, 4);
    expect(r.background).toBe('#0a0a28');
    expect(r.text).toBe('#ffffff');
  });

  it('defaults to black text (and white-on-dark) when the interior is flat', () => {
    expect(analyzeRegion(img(30, 20, [250, 250, 250]), 30, 20, 4)).toEqual({ background: '#fafafa', text: '#000000' });
    expect(analyzeRegion(img(30, 20, [20, 20, 20]), 30, 20, 4).text).toBe('#ffffff');
  });

  it('takes the dominant ring colour, ignoring a few stray pixels', () => {
    const d = img(40, 20, [240, 240, 240], (s) => { s(0, 0, [0, 0, 0]); s(1, 0, [0, 0, 0]); for (let x = 10; x < 30; x++) s(x, 10, [0, 0, 0]); });
    const r = analyzeRegion(d, 40, 20, 4);
    expect(r.background).toBe('#f0f0f0');
    expect(r.text).toBe('#000000');
  });

  it('samples the text colour from the strongest contrast pixels (anti-aliasing ignored)', () => {
    const d = img(40, 20, [255, 255, 255], (s) => {
      for (let x = 8; x < 32; x++) { s(x, 9, [200, 200, 255]); s(x, 10, [200, 0, 0]); s(x, 11, [200, 200, 255]); }
    });
    expect(analyzeRegion(d, 40, 20, 4).text).toBe('#c80000');
  });
});
