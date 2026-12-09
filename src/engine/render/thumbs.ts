/**
 * Thumbnail snapshots that include the user's edits.
 *
 * The page raster alone (what the sidebar renders from the PDF) knows nothing about moved regions,
 * edited text or added shapes. A mounted PageView therefore takes a small snapshot of its own Konva
 * stage (debounced, ~280 px wide) and publishes it here; the sidebar shows it instead of the original
 * raster whenever the page has overlay content. Snapshots are tiny JPEG blobs behind object URLs.
 */
import { regionMaskPage, regionSrcPage } from '@/engine/regions';
import type { EditorElement } from '@/types/editor';

/** Width in px of a published snapshot (enough for a 140 px thumbnail at 2x). */
export const SNAPSHOT_W = 280;

export interface PageSnapshot {
  url: string;
  /** User rotation the snapshot was taken with (the snapshot is already in display orientation). */
  rotation: number;
  /** Overlay signature at capture time. */
  sig: string;
}

const snaps = new Map<string, PageSnapshot>();
const subs = new Set<() => void>();
const notify = (): void => { for (const f of subs) f(); };

export const subscribeSnapshots = (cb: () => void): (() => void) => { subs.add(cb); return () => { subs.delete(cb); }; };
export const getPageSnapshot = (pageId: string): PageSnapshot | undefined => snaps.get(pageId);

export function setPageSnapshot(pageId: string, blob: Blob, rotation: number, sig: string): void {
  const old = snaps.get(pageId);
  snaps.set(pageId, { url: URL.createObjectURL(blob), rotation, sig });
  if (old) URL.revokeObjectURL(old.url);
  notify();
}

export function clearPageSnapshot(pageId: string): void {
  const old = snaps.get(pageId);
  if (!old) return;
  snaps.delete(pageId);
  URL.revokeObjectURL(old.url);
  notify();
}

/** Drop snapshots of pages that no longer exist (deleted pages, another document). */
export function pruneSnapshots(keep: ReadonlySet<string>): void {
  let changed = false;
  for (const [id, s] of snaps) {
    if (!keep.has(id)) { URL.revokeObjectURL(s.url); snaps.delete(id); changed = true; }
  }
  if (changed) notify();
}

/* ---- change detection: elements are immutable, so a new reference means new content ---- */

const refIds = new WeakMap<object, number>();
let nextRef = 1;
const refId = (o: object): number => {
  let n = refIds.get(o);
  if (n === undefined) { n = nextRef++; refIds.set(o, n); }
  return n;
};

/**
 * For every page: a signature of all overlay content that changes how the page looks (its own
 * elements plus regions of other pages that were lifted from / cover it). Pages without any
 * overlay are absent from the map.
 */
export function overlaySignatures(elements: readonly EditorElement[]): Map<string, string> {
  const parts = new Map<string, number[]>();
  const add = (pageId: string, n: number): void => {
    const l = parts.get(pageId);
    if (l) l.push(n); else parts.set(pageId, [n]);
  };
  for (const e of elements) {
    const n = refId(e);
    add(e.pageId, n);
    if (e.type === 'region') {
      const s = regionSrcPage(e);
      const m = regionMaskPage(e);
      if (s !== e.pageId) add(s, n);
      if (m !== e.pageId && m !== s) add(m, n);
    }
  }
  const out = new Map<string, string>();
  for (const [id, l] of parts) out.set(id, l.sort((a, b) => a - b).join(','));
  return out;
}
