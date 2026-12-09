/**
 * Pixel sampling used when a piece of original text is edited:
 *  - the mask colour = dominant colour in a thin ring just OUTSIDE the text box (the page background)
 *  - the text colour = average of the pixels inside the box that differ most from that background
 */
import { rgbToHex } from '@/lib/colors';

export interface Sampled {
  background: string;
  text: string;
}

const dist = (r: number, g: number, b: number, r2: number, g2: number, b2: number) =>
  Math.abs(r - r2) + Math.abs(g - g2) + Math.abs(b - b2);

/**
 * @param data RGBA pixels of a region that is `pad` pixels larger than the text box on every side
 */
export function analyzeRegion(data: Uint8ClampedArray | Uint8Array, w: number, h: number, pad: number): Sampled {
  // 1. background = mode of quantised colours in the outer ring
  const counts = new Map<number, { n: number; r: number; g: number; b: number }>();
  const ring = Math.max(1, Math.min(pad, 3));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inRing = x < ring || y < ring || x >= w - ring || y >= h - ring;
      if (!inRing) continue;
      const i = (y * w + x) * 4;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const e = counts.get(key);
      if (e) { e.n++; e.r += r; e.g += g; e.b += b; } else counts.set(key, { n: 1, r, g, b });
    }
  }
  let best: { n: number; r: number; g: number; b: number } | undefined;
  for (const e of counts.values()) if (!best || e.n > best.n) best = e;
  const br = best ? best.r / best.n : 255;
  const bg = best ? best.g / best.n : 255;
  const bb = best ? best.b / best.n : 255;

  // 2. text colour = mean of the farthest ~12% of interior pixels (if clearly different)
  const interior: { d: number; r: number; g: number; b: number }[] = [];
  for (let y = pad; y < h - pad; y++) {
    for (let x = pad; x < w - pad; x++) {
      const i = (y * w + x) * 4;
      interior.push({ d: dist(data[i], data[i + 1], data[i + 2], br, bg, bb), r: data[i], g: data[i + 1], b: data[i + 2] });
    }
  }
  interior.sort((a, b) => b.d - a.d);
  const take = Math.max(1, Math.floor(interior.length * 0.12));
  const top = interior.slice(0, take);
  let text = '#000000';
  if (top.length && top[0].d > 90) {
    const strong = top.filter((p) => p.d >= top[0].d * 0.8);
    const n = strong.length || 1;
    text = rgbToHex({
      r: strong.reduce((s, p) => s + p.r, 0) / n,
      g: strong.reduce((s, p) => s + p.g, 0) / n,
      b: strong.reduce((s, p) => s + p.b, 0) / n,
    });
  } else if (br < 100 && bg < 100 && bb < 100) text = '#ffffff';
  return { background: rgbToHex({ r: br, g: bg, b: bb }), text };
}
