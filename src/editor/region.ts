import type { PageModel, Rect, RegionElement } from '@/types/editor';
import { rectCentre, regionMap, regionSrcPage, regionUnmap } from '@/engine/regions';
import { usePagesStore } from '@/stores/pages';
import { useDocumentStore } from '@/stores/document';
import { useSelectionStore } from '@/stores/selection';
import { useUiStore } from '@/stores/ui';
import { addElement, setToolSafe } from './actions';
import { createRegion } from './factory';

/**
 * Capture a rectangle of the original page as a movable region element.
 * The preview image is cropped from a high-resolution render (display only); the exporter
 * re-embeds the real vector content, so text stays text.
 */
export async function captureRegion(displayPage: PageModel, rectIn: Rect, parent?: RegionElement): Promise<void> {
  let rect = rectIn;
  // A part of a region that lives on another page than it came from is cut from the page it came from.
  const page = (parent && usePagesStore.getState().pages.find((p) => p.id === regionSrcPage(parent))) || displayPage;
  if (parent) {
    // The rectangle was drawn on a moved region: find the source area it shows.
    const q = ((parent.rotation % 90) + 90) % 90;
    if (Math.min(q, 90 - q) > 0.5) {
      useUiStore.getState().toast('info', 'Set the moved region\'s rotation to a multiple of 90° to select a part of it.');
      return;
    }
    const pts = [
      { x: rectIn.x, y: rectIn.y }, { x: rectIn.x + rectIn.width, y: rectIn.y },
      { x: rectIn.x + rectIn.width, y: rectIn.y + rectIn.height }, { x: rectIn.x, y: rectIn.y + rectIn.height },
    ].map((p) => regionUnmap(parent, p));
    const s = parent.srcRect;
    const x0 = Math.max(s.x, Math.min(...pts.map((p) => p.x))), x1 = Math.min(s.x + s.width, Math.max(...pts.map((p) => p.x)));
    const y0 = Math.max(s.y, Math.min(...pts.map((p) => p.y))), y1 = Math.min(s.y + s.height, Math.max(...pts.map((p) => p.y)));
    rect = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  }
  const engine = useDocumentStore.getState().engine;
  if (!engine || page.source.type !== 'pdf') {
    useUiStore.getState().toast('error', 'Regions can only be captured from original PDF pages.');
    return;
  }
  const r: Rect = {
    x: Math.max(0, rect.x),
    y: Math.max(0, rect.y),
    width: Math.min(page.width, rect.x + rect.width) - Math.max(0, rect.x),
    height: Math.min(page.height, rect.y + rect.height) - Math.max(0, rect.y),
  };
  if (r.width < 4 || r.height < 4) return;
  try {
    const scale = Math.min(4, 2400 / Math.max(r.width, r.height));
    const canvas = await engine.renderPage(page.source.index, scale);
    const k = canvas.width / page.width;
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(r.width * k));
    out.height = Math.max(1, Math.round(r.height * k));
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('canvas unavailable');
    ctx.drawImage(canvas, r.x * k, r.y * k, r.width * k, r.height * k, 0, 0, out.width, out.height);
    const src = out.toDataURL('image/png');
    out.width = 0;
    const { background } = await engine.sampleRegion(page.source.index, r);
    const el = createRegion(displayPage.id, r, src, background);
    el.srcPageId = page.id;
    if (parent) {
      // Starts exactly where it is drawn inside the parent; the spot it leaves there gets covered.
      const k = parent.width / parent.srcRect.width;
      const c = regionMap(parent, rectCentre(r));
      el.width = r.width * k;
      el.height = r.height * k;
      el.x = c.x - el.width / 2;
      el.y = c.y - el.height / 2;
      el.rotation = parent.rotation;
      el.maskPageId = displayPage.id;
      el.maskAt = { x: el.x, y: el.y, width: el.width, height: el.height, rotation: el.rotation };
    }
    addElement(el, { label: 'Capture region' });
    useSelectionStore.getState().select([el.id]);
    setToolSafe('select');
  } catch (e) {
    useUiStore.getState().toast('error', `Could not capture the region: ${(e as Error).message}`);
  }
}
