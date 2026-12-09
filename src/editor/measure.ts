import { fontCss } from '@/lib/constants';
import type { MeasureFn } from '@/engine/text/layout';

let ctx: CanvasRenderingContext2D | null = null;

/** Canvas-based text measurement (editor side). Same wrapping code as export, different metrics source. */
export const canvasMeasure: MeasureFn = (text, face, size) => {
  if (!ctx) ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * size * 0.5;
  ctx.font = canvasFont(face, size);
  return ctx.measureText(text).width;
};

export const canvasFont = (face: { fontFamily: Parameters<typeof fontCss>[0]; bold: boolean; italic: boolean }, size: number): string =>
  `${face.italic ? 'italic ' : ''}${face.bold ? '700' : '400'} ${size}px ${fontCss(face.fontFamily)}`;
