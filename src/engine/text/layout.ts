/**
 * Text layout shared by the editor canvas and the PDF exporter, so what you see is what
 * you get. Only the `measure` function differs (canvas metrics vs. PDF font metrics).
 */
import type { TextElement } from '@/types/editor';

export const ASCENT = 0.9; // em, used to place the baseline inside a line box
export const DESCENT = 0.22;
export const SCRIPT_SCALE = 0.65;
export const SUPER_SHIFT = 0.34; // em
export const SUB_SHIFT = 0.12; // em

export type TextLayoutInput = Pick<
  TextElement,
  'text' | 'fontFamily' | 'fontSize' | 'bold' | 'italic' | 'align' | 'lineHeight' | 'letterSpacing' | 'script' | 'width' | 'fixedWidth'
>;

/** Returns the advance width (points) of `text` at `size` for the given face. */
export type MeasureFn = (text: string, face: { fontFamily: TextElement['fontFamily']; bold: boolean; italic: boolean }, size: number) => number;

export interface LayoutLine {
  text: string;
  /** Natural (unjustified) width. */
  width: number;
  /** x offset from box left. */
  x: number;
  /** y of the baseline from box top. */
  baseline: number;
  /** extra spacing added to each space for justified lines. */
  wordSpacing: number;
}

export interface TextLayout {
  lines: LayoutLine[];
  /** Width of the box used for alignment (max of the stored width and the content width). */
  width: number;
  /** Width of the widest line (what an auto-width box should shrink/grow to). */
  contentWidth: number;
  height: number;
  lineHeightPt: number;
  /** Effective drawn font size (after sub/superscript scaling). */
  drawSize: number;
  /** Baseline shift in points (negative = up) for sub/superscript. */
  scriptShift: number;
}

export function effectiveFontSize(t: Pick<TextElement, 'fontSize' | 'script'>): number {
  return t.script === 'normal' ? t.fontSize : t.fontSize * SCRIPT_SCALE;
}

export function scriptShift(t: Pick<TextElement, 'fontSize' | 'script'>): number {
  if (t.script === 'super') return -t.fontSize * SUPER_SHIFT;
  if (t.script === 'sub') return t.fontSize * SUB_SHIFT;
  return 0;
}

export function baselineInLine(fontSize: number, lineHeightPt: number): number {
  return (lineHeightPt - (ASCENT + DESCENT) * fontSize) / 2 + ASCENT * fontSize;
}

function textWidth(text: string, t: TextLayoutInput, size: number, measure: MeasureFn): number {
  const w = measure(text, t, size);
  const n = [...text].length;
  return w + t.letterSpacing * n;
}

/**
 * Split a paragraph into wrapped lines no wider than `maxWidth`.
 *
 * Widths are accumulated token by token (words and whitespace runs are measured once each and cached)
 * instead of re-measuring the whole growing line for every word, which made wrapping quadratic and was
 * very slow with shaped scripts (Bangla). Words are separated by whitespace, across which neither
 * shaping nor the exporter's glyph advances interact, so the sum equals the width of the joined string.
 */
function wrapParagraph(par: string, maxWidth: number, t: TextLayoutInput, size: number, measure: MeasureFn): string[] {
  if (par === '') return [''];
  const tokens = par.match(/\s+|[^\s]+/g) ?? [par];
  const lines: string[] = [];
  let cur = '';
  let curW = 0;
  const cache = new Map<string, number>();
  const w = (s: string) => {
    let v = cache.get(s);
    if (v === undefined) { v = textWidth(s, t, size, measure); cache.set(s, v); }
    return v;
  };
  for (const tok of tokens) {
    const isSpace = /^\s+$/.test(tok);
    const tw = w(tok);
    if (isSpace) {
      if (cur === '') continue; // no leading space on a wrapped line
      if (curW + tw <= maxWidth) { cur += tok; curW += tw; } else { lines.push(cur); cur = ''; curW = 0; } // trailing space at a wrap point is dropped
      continue;
    }
    if (cur !== '' && curW + tw > maxWidth) {
      lines.push(cur.replace(/\s+$/, ''));
      cur = '';
      curW = 0;
    }
    if (tw > maxWidth) {
      // a single word wider than the box (also when it follows other words): break it by characters
      let chunk = '';
      let chunkW = 0;
      for (const ch of [...tok]) {
        const cw = w(ch);
        if (chunk !== '' && chunkW + cw > maxWidth) { lines.push(chunk); chunk = ch; chunkW = cw; } else { chunk += ch; chunkW += cw; }
      }
      cur = chunk;
      curW = chunkW;
    } else { cur += tok; curW += tw; }
  }
  lines.push(cur.replace(/\s+$/, ''));
  return lines;
}

export function layoutText(t: TextLayoutInput, measure: MeasureFn): TextLayout {
  const drawSize = effectiveFontSize(t);
  const lineHeightPt = t.fontSize * t.lineHeight;
  const paragraphs = t.text.split('\n');
  const raw: { text: string; last: boolean }[] = [];
  for (const par of paragraphs) {
    const lines = t.fixedWidth ? wrapParagraph(par, Math.max(1, t.width), t, drawSize, measure) : [par];
    lines.forEach((l, i) => raw.push({ text: l, last: i === lines.length - 1 }));
  }
  const widths = raw.map((l) => textWidth(l.text, t, drawSize, measure));
  const natural = Math.max(0, ...widths);
  const boxW = t.fixedWidth ? t.width : Math.max(t.width, natural);
  const lines: LayoutLine[] = raw.map((l, i) => {
    const w = widths[i];
    let x = 0;
    let wordSpacing = 0;
    if (t.align === 'center') x = (boxW - w) / 2;
    else if (t.align === 'right') x = boxW - w;
    else if (t.align === 'justify' && !l.last && t.fixedWidth) {
      const spaces = (l.text.match(/ /g) ?? []).length;
      if (spaces > 0) wordSpacing = (boxW - w) / spaces;
    }
    return {
      text: l.text,
      width: w,
      x,
      baseline: i * lineHeightPt + baselineInLine(t.fontSize, lineHeightPt) + scriptShift(t),
      wordSpacing,
    };
  });
  return { lines, width: boxW, contentWidth: natural, height: Math.max(1, raw.length) * lineHeightPt, lineHeightPt, drawSize, scriptShift: scriptShift(t) };
}

/** Size an auto-width box should have for its content (used by the editor after every text change). */
export function autoSize(t: TextLayoutInput, measure: MeasureFn): { width: number; height: number } {
  const l = layoutText({ ...t, width: t.fixedWidth ? t.width : 0 }, measure);
  return { width: t.fixedWidth ? t.width : Math.max(4, l.contentWidth), height: l.height };
}
