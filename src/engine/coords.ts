/**
 * Coordinate conversion between the three spaces used by PDF Editor X.
 *
 *  1. PDF user space      – origin bottom-left, y up, points, relative to the page's
 *                           (unrotated) visible box [x0,y0,x1,y1].
 *  2. Base view space     – what PDF.js shows at zoom 1 with the page's intrinsic /Rotate applied:
 *                           origin top-left, y DOWN, points. ALL overlay data is stored here.
 *  3. Display space       – base view with the user's extra page rotation applied (what you see).
 *
 * Canvas px = display points × zoom.
 */
import type { Rotation } from '@/types/editor';

export interface Pt { x: number; y: number }

export interface PageGeom {
  /** Visible box in PDF user space (unrotated): [x0, y0, x1, y1]. */
  view: [number, number, number, number];
  /** The page's own /Rotate. */
  intrinsicRotation: Rotation;
}

const mod360 = (a: number): number => ((a % 360) + 360) % 360;

/** Size (points) of the unrotated visible box. */
export function unrotatedSize(g: PageGeom): { width: number; height: number } {
  return { width: g.view[2] - g.view[0], height: g.view[3] - g.view[1] };
}

/** Size of the base view (intrinsic rotation applied). */
export function baseViewSize(g: PageGeom): { width: number; height: number } {
  const { width, height } = unrotatedSize(g);
  return g.intrinsicRotation % 180 === 0 ? { width, height } : { width: height, height: width };
}

/** Size of the display (base view + user rotation). */
export function displaySize(base: { width: number; height: number }, userRotation: Rotation): { width: number; height: number } {
  return userRotation % 180 === 0 ? base : { width: base.height, height: base.width };
}

/**
 * Base view (top-left, y-down, intrinsic rotation applied) → PDF user space.
 * Derivation: let (ux,uy) be the point in the UNROTATED page with top-left origin
 * (ux = px-x0, uy = y1-py). A page rotated r° clockwise maps (ux,uy) to
 *   r=90 : (h-uy, ux)   r=180: (w-ux, h-uy)   r=270: (uy, w-ux)
 * and the inverse is used below.
 */
export function viewToPdf(p: Pt, g: PageGeom): Pt {
  const [x0, y0, x1, y1] = g.view;
  switch (g.intrinsicRotation) {
    case 90: return { x: x0 + p.y, y: y0 + p.x };
    case 180: return { x: x1 - p.x, y: y0 + p.y };
    case 270: return { x: x1 - p.y, y: y1 - p.x };
    default: return { x: x0 + p.x, y: y1 - p.y };
  }
}

/** PDF user space → base view. Exact inverse of {@link viewToPdf}. */
export function pdfToView(p: Pt, g: PageGeom): Pt {
  const [x0, y0, x1, y1] = g.view;
  switch (g.intrinsicRotation) {
    case 90: return { x: p.y - y0, y: p.x - x0 };
    case 180: return { x: x1 - p.x, y: p.y - y0 };
    case 270: return { x: y1 - p.y, y: x1 - p.x };
    default: return { x: p.x - x0, y: y1 - p.y };
  }
}

/**
 * A clockwise view-space angle θ (degrees; text baseline direction on screen) →
 * counter-clockwise PDF-space angle (what pdf-lib's `rotate` expects).
 */
export function viewAngleToPdf(thetaDeg: number, g: PageGeom): number {
  return mod360(g.intrinsicRotation - thetaDeg);
}

/** Display ← base view for the user's extra rotation (clockwise). */
export function baseToDisplay(p: Pt, base: { width: number; height: number }, rot: Rotation): Pt {
  switch (rot) {
    case 90: return { x: base.height - p.y, y: p.x };
    case 180: return { x: base.width - p.x, y: base.height - p.y };
    case 270: return { x: p.y, y: base.width - p.x };
    default: return p;
  }
}

/** Base view ← display. */
export function displayToBase(p: Pt, base: { width: number; height: number }, rot: Rotation): Pt {
  switch (rot) {
    case 90: return { x: p.y, y: base.height - p.x };
    case 180: return { x: base.width - p.x, y: base.height - p.y };
    case 270: return { x: base.width - p.y, y: p.x };
    default: return p;
  }
}

/** Rotate point (px,py) clockwise (screen sense, y down) by `deg` about (cx,cy). */
export function rotateAbout(px: number, py: number, cx: number, cy: number, deg: number): Pt {
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = px - cx;
  const dy = py - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

export interface Box { x: number; y: number; width: number; height: number; rotation: number }

/** Point in the element's local (unrotated, top-left origin) frame → base view. */
export function localToView(box: Box, lx: number, ly: number): Pt {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return rotateAbout(box.x + lx, box.y + ly, cx, cy, box.rotation);
}

/** The four corners of a rotated box in base view, clockwise from top-left. */
export function boxCorners(box: Box): Pt[] {
  return [
    localToView(box, 0, 0),
    localToView(box, box.width, 0),
    localToView(box, box.width, box.height),
    localToView(box, 0, box.height),
  ];
}

/** Axis-aligned bounds of a rotated box. */
export function boxBounds(box: Box): { x: number; y: number; width: number; height: number } {
  const pts = boxCorners(box);
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
