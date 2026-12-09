import type { RegionElement, Rect, DrawingElement, ImageElement, ShapeElement, ShapeKind, TextElement, TextStyle } from '@/types/editor';
import { uid } from '@/lib/utils';

export const DEFAULT_TEXT_STYLE: TextStyle = {
  fontFamily: 'Arial',
  fontSize: 16,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  script: 'normal',
  color: '#000000',
  align: 'left',
  lineHeight: 1.2,
  letterSpacing: 0,
  background: null,
};

export function createText(pageId: string, x: number, y: number, style: Partial<TextStyle> = {}, patch: Partial<TextElement> = {}): TextElement {
  return {
    id: uid('t_'),
    type: 'text',
    pageId,
    x,
    y,
    width: 120,
    height: 20,
    rotation: 0,
    opacity: 1,
    locked: false,
    text: 'Text',
    fixedWidth: false,
    ...DEFAULT_TEXT_STYLE,
    ...style,
    ...patch,
  };
}

export interface ShapeStyle { fill: string | null; stroke: string | null; strokeWidth: number }
export const DEFAULT_SHAPE_STYLE: ShapeStyle = { fill: '#dbeafe', stroke: '#2563eb', strokeWidth: 2 };

export function createShape(pageId: string, shape: ShapeKind, x: number, y: number, w: number, h: number, style: ShapeStyle = DEFAULT_SHAPE_STYLE): ShapeElement {
  const isLine = shape === 'line' || shape === 'arrow';
  return {
    id: uid('s_'),
    type: 'shape',
    pageId,
    shape,
    x,
    y,
    width: Math.max(isLine ? 1 : 2, w),
    height: isLine ? Math.max(8, style.strokeWidth * 3) : Math.max(2, h),
    rotation: 0,
    opacity: 1,
    locked: false,
    fill: isLine ? null : style.fill,
    stroke: style.stroke ?? '#2563eb',
    strokeWidth: style.strokeWidth,
    radius: 12,
  };
}

export function createImage(pageId: string, src: string, mime: string, nw: number, nh: number, x: number, y: number, maxW: number, extra: Partial<ImageElement> = {}): ImageElement {
  const k = Math.min(1, maxW / nw);
  return {
    id: uid('i_'),
    type: 'image',
    pageId,
    src,
    mime,
    naturalWidth: nw,
    naturalHeight: nh,
    x,
    y,
    width: nw * k,
    height: nh * k,
    rotation: 0,
    opacity: 1,
    locked: false,
    keepAspect: true,
    ...extra,
  };
}

/** @param pts absolute base-view points [x0,y0,x1,y1,…] */
export function createDrawing(pageId: string, pts: number[], stroke: string, strokeWidth: number): DrawingElement {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i]); maxX = Math.max(maxX, pts[i]);
    minY = Math.min(minY, pts[i + 1]); maxY = Math.max(maxY, pts[i + 1]);
  }
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  return {
    id: uid('d_'),
    type: 'drawing',
    pageId,
    x: minX,
    y: minY,
    width: w,
    height: h,
    rotation: 0,
    opacity: 1,
    locked: false,
    points: pts.map((v, i) => (i % 2 === 0 ? v - minX : v - minY)),
    origW: w,
    origH: h,
    stroke,
    strokeWidth,
  };
}

export function createRegion(pageId: string, srcRect: Rect, src: string, maskColor: string): RegionElement {
  return {
    id: uid('r_'),
    type: 'region',
    pageId,
    x: srcRect.x,
    y: srcRect.y,
    width: srcRect.width,
    height: srcRect.height,
    rotation: 0,
    opacity: 1,
    locked: false,
    srcRect,
    src,
    maskColor,
    keepOriginal: false,
  };
}
