/**
 * Turns raw PDF.js text items into editable text blocks.
 *
 * PDF.js gives us many small runs (often one per word or even per glyph cluster). We
 * (1) put them in view space, (2) cluster by baseline into lines, (3) split lines into
 * segments at big gaps (table columns) and at font/size changes, and (4) join the items of a
 * segment into one block with sensible spaces.
 *
 * Blocks are LINE-level on purpose: that makes the mask that covers the original text
 * precise and keeps multi-column layouts and tables intact.
 */
import type { TextBlock } from '@/types/editor';
import { guessFont } from './fontmap';

export interface RawTextItem {
  str: string;
  transform: number[];
  width: number;
  height: number;
  fontName: string;
}

export interface FontDetails {
  name?: string;
  ascent?: number;
  descent?: number;
  serif?: boolean;
  mono?: boolean;
  bold?: boolean;
  italic?: boolean;
  embedded?: boolean;
}

/** Same maths as pdfjs Util.transform: m1 × m2 (PDF-style 2D affine, 6 numbers). */
export function multiply(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

interface Desc {
  str: string;
  x: number; // origin x in view
  y: number; // baseline y in view
  w: number;
  fs: number;
  angle: number;
  font: string;
}

const clampN = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function buildBlocks(
  items: RawTextItem[],
  /** PDF.js viewport.transform at scale 1 with the page's intrinsic rotation. */
  viewTransform: number[],
  fonts: Record<string, FontDetails>,
  pageKey: string,
): TextBlock[] {
  const scale = Math.hypot(viewTransform[0], viewTransform[1]) || 1;
  const descs: Desc[] = [];
  for (const it of items) {
    // PDF.js emits whitespace-only items whose width spans the gap; the gap is recomputed from positions instead.
    if (!it.str || it.str.trim() === '') continue;
    const tx = multiply(viewTransform, it.transform);
    const fs = Math.hypot(tx[2], tx[3]);
    if (!(fs > 0.5) || !Number.isFinite(tx[4]) || !Number.isFinite(tx[5]) || !Number.isFinite(it.width)) continue;
    descs.push({
      str: it.str,
      x: tx[4],
      y: tx[5],
      w: it.width * scale,
      fs,
      angle: (Math.atan2(tx[1], tx[0]) * 180) / Math.PI,
      font: it.fontName,
    });
  }

  const axis = descs.filter((d) => Math.abs(d.angle) < 1);
  const rotated = descs.filter((d) => Math.abs(d.angle) >= 1);
  const blocks: TextBlock[] = [];
  let counter = 0;
  const nextId = () => `${pageKey}-b${counter++}`;

  const make = (segment: Desc[], angle: number): TextBlock | null => {
    const first = segment[0];
    let text = '';
    for (let i = 0; i < segment.length; i++) {
      const d = segment[i];
      if (i > 0) {
        const prev = segment[i - 1];
        const gap = d.x - (prev.x + prev.w);
        const needSpace = gap > prev.fs * 0.18 && !/\s$/.test(text) && !/^\s/.test(d.str);
        if (needSpace) text += ' ';
      }
      text += d.str;
    }
    const trimmed = text.replace(/\s+$/g, '');
    if (trimmed.trim() === '') return null;
    const last = segment[segment.length - 1];
    const fi = fonts[first.font] ?? {};
    const guess = guessFont(fi.name ?? first.font, { serif: fi.serif, mono: fi.mono, bold: fi.bold, italic: fi.italic });
    const asc = clampN(Math.abs(fi.ascent ?? 0.82), 0.7, 1.0);
    const desc = clampN(Math.abs(fi.descent ?? 0.21), 0.1, 0.35);
    const fs = first.fs;
    const trailing = text.length - trimmed.length;
    const width = Math.max(1, last.x + last.w - first.x - (trailing > 0 ? 0 : 0)) * 1;
    const height = (asc + desc) * fs;
    const rad = (angle * Math.PI) / 180;
    // Local box: x from origin along the baseline, y from -asc*fs to +desc*fs.
    // Centre in view space:
    const cxLocal = width / 2;
    const cyLocal = (desc * fs - asc * fs) / 2;
    const cx = first.x + cxLocal * Math.cos(rad) - cyLocal * Math.sin(rad);
    const cy = first.y + cxLocal * Math.sin(rad) + cyLocal * Math.cos(rad);
    return {
      id: nextId(),
      kind: 'pdf',
      text: trimmed,
      bbox: { x: cx - width / 2, y: cy - height / 2, width, height },
      baselineOffset: asc * fs,
      fontSize: fs,
      rotation: Math.abs(angle) < 1 ? 0 : angle,
      fontName: fi.name ?? first.font,
      family: guess.family,
      bold: guess.bold,
      italic: guess.italic,
      embedded: fi.embedded,
    };
  };

  // --- axis-aligned: cluster into lines by baseline ---
  axis.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Desc[][] = [];
  for (const d of axis) {
    const line = lines.find((l) => Math.abs(l[0].y - d.y) <= Math.min(l[0].fs, d.fs) * 0.3);
    if (line) line.push(d);
    else lines.push([d]);
  }
  lines.sort((a, b) => a[0].y - b[0].y);
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let segment: Desc[] = [];
    for (const d of line) {
      const prev = segment[segment.length - 1];
      if (prev) {
        const gap = d.x - (prev.x + prev.w);
        const sizeChanged = Math.abs(d.fs - prev.fs) / prev.fs > 0.04;
        const fontChanged = d.font !== prev.font;
        const columnGap = gap > Math.max(prev.fs, d.fs) * 1.2;
        const overlap = gap < -Math.min(prev.fs, d.fs) * 0.5; // duplicated overprint text
        if (sizeChanged || fontChanged || columnGap || overlap) {
          const b = make(segment, 0);
          if (b) blocks.push(b);
          segment = [];
        }
      }
      segment.push(d);
    }
    if (segment.length) {
      const b = make(segment, 0);
      if (b) blocks.push(b);
    }
  }
  // --- rotated text: one block per item (no merging) ---
  for (const d of rotated) {
    const b = make([d], d.angle);
    if (b) blocks.push(b);
  }
  return blocks;
}

/** Number of visible characters; used to flag scanned (image-only) pages. */
export function countChars(items: { str: string }[]): number {
  return items.reduce((n, i) => n + i.str.replace(/\s+/g, '').length, 0);
}
