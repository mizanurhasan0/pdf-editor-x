import { boxBounds, displayToBase, type Pt } from '@/engine/coords';
import type { EditorElement, PageModel, Rotation } from '@/types/editor';

export const PRIMARY = '#2563eb';

export const normDeg = (d: number): number => {
  const n = ((d % 360) + 360) % 360;
  return Math.round(n * 100) / 100 === 360 ? 0 : Math.round(n * 100) / 100;
};

/** Size of the page in base-view points (no user rotation). */
export const baseSize = (p: Pick<PageModel, 'width' | 'height'>) => ({ width: p.width, height: p.height });

/** Display size in points (user rotation applied). */
export function pageDisplaySize(p: Pick<PageModel, 'width' | 'height' | 'rotation'>): { width: number; height: number } {
  return p.rotation % 180 === 0 ? { width: p.width, height: p.height } : { width: p.height, height: p.width };
}

/** Konva attrs of the Group that maps base-view points onto the (rotated) display. */
export function rotationGroupAttrs(p: Pick<PageModel, 'width' | 'height' | 'rotation'>): { x: number; y: number; rotation: number } {
  switch (p.rotation as Rotation) {
    case 90: return { x: p.height, y: 0, rotation: 90 };
    case 180: return { x: p.width, y: p.height, rotation: 180 };
    case 270: return { x: 0, y: p.width, rotation: 270 };
    default: return { x: 0, y: 0, rotation: 0 };
  }
}

/** Client (viewport) pixels → base-view points. */
export function clientToBase(rect: { left: number; top: number }, clientX: number, clientY: number, zoom: number, page: PageModel): Pt {
  const d = { x: (clientX - rect.left) / zoom, y: (clientY - rect.top) / zoom };
  return displayToBase(d, baseSize(page), page.rotation);
}

export const boxOf = (e: Pick<EditorElement, 'x' | 'y' | 'width' | 'height' | 'rotation'>) => ({ x: e.x, y: e.y, width: e.width, height: e.height, rotation: e.rotation });
export const boundsOf = (e: Pick<EditorElement, 'x' | 'y' | 'width' | 'height' | 'rotation'>) => boxBounds(boxOf(e));

export interface SnapResult { dx: number; dy: number; guides: { orientation: 'v' | 'h'; position: number }[] }

/**
 * Snap a moving rectangle (axis-aligned bounds, base-view points) to page edges/centre and
 * to the bounds of `others`. Returns the correction to add plus the guides to draw.
 */
export function computeSnap(
  moving: { x: number; y: number; width: number; height: number },
  page: { width: number; height: number },
  others: { x: number; y: number; width: number; height: number }[],
  threshold: number,
): SnapResult {
  const xs = [moving.x, moving.x + moving.width / 2, moving.x + moving.width];
  const ys = [moving.y, moving.y + moving.height / 2, moving.y + moving.height];
  const tx: number[] = [0, page.width / 2, page.width];
  const ty: number[] = [0, page.height / 2, page.height];
  for (const o of others) {
    tx.push(o.x, o.x + o.width / 2, o.x + o.width);
    ty.push(o.y, o.y + o.height / 2, o.y + o.height);
  }
  const best = (cands: number[], targets: number[]): { d: number; at: number[] } => {
    let bd = Infinity;
    for (const c of cands) for (const t of targets) if (Math.abs(t - c) < Math.abs(bd)) bd = t - c;
    if (Math.abs(bd) > threshold) return { d: 0, at: [] };
    const at = new Set<number>();
    for (const c of cands) for (const t of targets) if (Math.abs(t - c - bd) < 0.01) at.add(Math.round(t * 100) / 100);
    return { d: bd, at: [...at] };
  };
  const bx = best(xs, tx);
  const by = best(ys, ty);
  return {
    dx: bx.d,
    dy: by.d,
    guides: [
      ...bx.at.map((position) => ({ orientation: 'v' as const, position })),
      ...by.at.map((position) => ({ orientation: 'h' as const, position })),
    ],
  };
}

export function unionBounds(rs: { x: number; y: number; width: number; height: number }[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rs) {
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width); y1 = Math.max(y1, r.y + r.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
