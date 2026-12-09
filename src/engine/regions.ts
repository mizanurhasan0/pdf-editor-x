import type { Rect, RegionElement } from '@/types/editor';

/** A region only changes the page once it has been moved/scaled/rotated (or is a copy). */
/** Page whose content the region shows (where it was captured). */
export const regionSrcPage = (r: RegionElement): string => r.srcPageId ?? r.pageId;
/** Page that `maskAt` covers. */
export const regionMaskPage = (r: RegionElement): string => r.maskPageId ?? r.pageId;

export function regionActive(r: RegionElement): boolean {
  if (r.removed) return false;
  if (r.pageId !== regionSrcPage(r)) return true; // lives on another page than it came from
  const s = r.srcRect;
  const same = Math.abs(r.x - s.x) < 0.01 && Math.abs(r.y - s.y) < 0.01 && Math.abs(r.width - s.width) < 0.01 && Math.abs(r.height - s.height) < 0.01 && Math.abs(r.rotation) < 0.01;
  return !same;
}

const covers = (r: RegionElement): boolean => !!r.removed || (regionActive(r) && !r.keepOriginal);

/** True when the area of the original page must be covered (moved away / deleted, not a copy). */
export const regionNeedsMask = (r: RegionElement): boolean => !r.maskAt && covers(r);

/** Same, for a region captured from inside another region: the cover goes where it sat in the composite. */
export const regionNeedsTopMask = (r: RegionElement): boolean => !!r.maskAt && covers(r);

/** Source-page point (base view) -> where it is drawn now. */
export function regionMap(r: RegionElement, p: { x: number; y: number }): { x: number; y: number } {
  const s = r.srcRect;
  const k = r.width / s.width;
  const a = (r.rotation * Math.PI) / 180;
  const dx = (p.x - (s.x + s.width / 2)) * k;
  const dy = (p.y - (s.y + s.height / 2)) * k;
  return { x: r.x + r.width / 2 + dx * Math.cos(a) - dy * Math.sin(a), y: r.y + r.height / 2 + dx * Math.sin(a) + dy * Math.cos(a) };
}

/** Inverse of `regionMap`: a point on the page as drawn now -> the source point it shows. */
export function regionUnmap(r: RegionElement, q: { x: number; y: number }): { x: number; y: number } {
  const s = r.srcRect;
  const k = r.width / s.width;
  const a = (-r.rotation * Math.PI) / 180;
  const dx = q.x - (r.x + r.width / 2);
  const dy = q.y - (r.y + r.height / 2);
  return { x: s.x + s.width / 2 + (dx * Math.cos(a) - dy * Math.sin(a)) / k, y: s.y + s.height / 2 + (dx * Math.sin(a) + dy * Math.cos(a)) / k };
}

export const rectCentre = (b: Rect): { x: number; y: number } => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
