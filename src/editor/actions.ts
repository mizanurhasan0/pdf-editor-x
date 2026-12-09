/**
 * All editor mutations go through here so that history, selection and the dirty flag stay consistent.
 * UI components call these functions; they never write to the element/page stores directly.
 */
import { regionMap } from '@/engine/regions';
import type { EditorElement, FontFamilyId, PageModel, RegionElement, Rotation, TextBlock, TextElement } from '@/types/editor';
import { useOcrStore } from '@/stores/ocr';
import { useElementsStore } from '@/stores/elements';
import { usePagesStore } from '@/stores/pages';
import { useSelectionStore } from '@/stores/selection';
import { useHistoryStore, type Snapshot } from '@/stores/history';
import { useDocumentStore } from '@/stores/document';
import { useTextEditStore } from '@/stores/textEdit';
import { useUiStore } from '@/stores/ui';
import { useViewStore } from '@/stores/view';
import { useToolbarStore } from '@/stores/toolbar';
import { autoSize } from '@/engine/text/layout';
import { canvasMeasure } from './measure';
import { uid, clamp, stripExtension } from '@/lib/utils';
import { DEFAULT_PAGE, MAX_ZOOM, MIN_ZOOM } from '@/lib/constants';
import { baselineInLine } from '@/engine/text/layout';

const els = () => useElementsStore.getState().elements;
const pgs = () => usePagesStore.getState().pages;

/* ------------------------------------------------------------------ history */

export function snapshot(label: string): Snapshot {
  return { label, pages: pgs(), elements: els() };
}

/** Record the current model as a history step. Same `key` within 1s merges into one step. */
export function commit(label: string, key?: string): void {
  useHistoryStore.getState().record(snapshot(label), key);
  useUiStore.getState().set({ dirty: true });
}

/** The history entry that matches what was last saved / downloaded (dirty = current entry differs). */
let savedEntry: Snapshot | null = null;

export function currentEntry(): Snapshot | null {
  const h = useHistoryStore.getState();
  return h.entries[h.index] ?? null;
}

export function resetHistory(): void {
  useHistoryStore.getState().reset(snapshot('Open'));
  savedEntry = currentEntry();
}

/** Mark the current state as saved (session stored or PDF downloaded). */
export function markSaved(entry: Snapshot | null = currentEntry()): void {
  savedEntry = entry;
  useUiStore.getState().set({ dirty: currentEntry() !== entry });
}

function restore(s: Snapshot | null): void {
  if (!s) return;
  useTextEditStore.getState().stop();
  const prevPages = pgs();
  usePagesStore.getState().setPages(s.pages);
  useElementsStore.getState().setElements(s.elements);
  const pages = usePagesStore.getState();
  const cur = clamp(pages.current, 0, Math.max(0, s.pages.length - 1));
  pages.setCurrent(cur);
  // Page structure changed (add/delete/reorder): bring the view back in line with the current page.
  if (prevPages.length !== s.pages.length || prevPages.some((p, i) => p.id !== s.pages[i]?.id)) useViewStore.getState().requestScrollTo(cur);
  const alive = new Set(s.elements.map((e) => e.id));
  const sel = useSelectionStore.getState();
  const keep = sel.ids.filter((i) => alive.has(i));
  if (keep.length !== sel.ids.length) sel.select(keep);
  useUiStore.getState().set({ dirty: s !== savedEntry });
}
export const undo = (): void => restore(useHistoryStore.getState().undo());
export const redo = (): void => restore(useHistoryStore.getState().redo());

/* --------------------------------------------------------------- elements */

export function getElement(id: string): EditorElement | undefined {
  return els().find((e) => e.id === id);
}
export function selectedElements(): EditorElement[] {
  const ids = new Set(useSelectionStore.getState().ids);
  return els().filter((e) => ids.has(e.id));
}

/** Re-measure auto-width/auto-height text boxes after a change. */
function reflow(e: EditorElement): EditorElement {
  if (e.type !== 'text') return e;
  const { width, height } = autoSize(e, canvasMeasure);
  if (Math.abs(width - e.width) < 0.01 && Math.abs(height - e.height) < 0.01) return e;
  return { ...e, width, height };
}

export function addElement(el: EditorElement, opts: { select?: boolean; label?: string } = {}): void {
  useElementsStore.getState().setElements([...els(), reflow(el)]);
  if (opts.select !== false) useSelectionStore.getState().select([el.id]);
  commit(opts.label ?? `Add ${el.type}`);
}

/**
 * Patch elements. Origin text blocks become `dirty` (masked + re-written on export) the
 * first time any visible property changes.
 */
const NUMERIC_LIMITS: Record<string, [number, number]> = {
  x: [-50000, 50000], y: [-50000, 50000], width: [0, 50000], height: [0, 50000],
  opacity: [0, 1], fontSize: [1, 1000], strokeWidth: [0, 1000], lineHeight: [0.1, 10], letterSpacing: [-100, 1000],
};

/** Drop non-finite numbers and clamp geometry/typography to sane ranges so one bad value cannot corrupt the model or export. */
function sanitizePatch<T extends Partial<EditorElement>>(p: T): T {
  let out: Record<string, unknown> | null = null;
  for (const k of Object.keys(p)) {
    const v = (p as Record<string, unknown>)[k];
    if (typeof v !== 'number') continue;
    const lim = NUMERIC_LIMITS[k];
    const fixed = !Number.isFinite(v) ? undefined : lim ? clamp(v, lim[0], lim[1]) : v;
    if (fixed === v) continue;
    out ??= { ...p };
    if (fixed === undefined) delete out[k]; else out[k] = fixed;
  }
  return (out ?? p) as T;
}

export function updateElements(ids: string[], patch: Partial<EditorElement> | ((e: EditorElement) => Partial<EditorElement>), opts: { label?: string; key?: string; silent?: boolean } = {}): void {
  const set = new Set(ids);
  let changed = false;
  const next = els().map((e) => {
    if (!set.has(e.id)) return e;
    const p = sanitizePatch(typeof patch === 'function' ? patch(e) : patch);
    let merged = { ...e, ...p } as EditorElement;
    if (merged.type === 'text' && merged.origin && !merged.origin.dirty) merged = { ...merged, origin: { ...merged.origin, dirty: true } };
    if (merged.type === 'image' && merged.keepAspect && ('width' in p) && !('height' in p)) merged = { ...merged, height: merged.width * (merged.naturalHeight / merged.naturalWidth) };
    if (merged.type === 'region' && !('width' in p && 'height' in p)) {
      const ratio = merged.srcRect.height / merged.srcRect.width;
      merged = 'width' in p ? { ...merged, height: merged.width * ratio } : 'height' in p ? { ...merged, width: merged.height / ratio } : merged;
    }
    merged = reflow(merged);
    changed = true;
    return merged;
  });
  if (!changed) return;
  useElementsStore.getState().setElements(next);
  if (!opts.silent) commit(opts.label ?? 'Edit', opts.key ?? `edit:${ids.join(',')}`);
}

export function deleteElements(ids: string[]): void {
  if (!ids.length) return;
  const set = new Set(ids);
  const next: EditorElement[] = [];
  for (const e of els()) {
    if (!set.has(e.id)) next.push(e);
    else if (e.type === 'region') {
      // Deleting a region erases that area of the page: keep a locked tombstone so the mask is still exported.
      next.push({ ...e, locked: true, removed: true });
    } else if (e.type === 'text' && e.origin) {
      // Deleting an original block keeps a "removed" tombstone so its mask is still exported.
      next.push({ ...e, locked: true, origin: { ...e.origin, dirty: true, removed: true } });
    }
  }
  useElementsStore.getState().setElements(next);
  useSelectionStore.getState().clear();
  useTextEditStore.getState().stop();
  commit('Delete');
}
export const deleteSelection = (): void => deleteElements(useSelectionStore.getState().ids.filter((id) => !getElement(id)?.locked));

export function duplicateElements(ids: string[], offset = 12): string[] {
  const src = els().filter((e) => ids.includes(e.id));
  const copies = src.map((e) => {
    const c = { ...e, id: uid(e.type[0] + '_'), x: e.x + offset, y: e.y + offset, locked: false } as EditorElement;
    if (c.type === 'text' && c.origin) c.origin = undefined; // a copy is a brand-new text box
    if (c.type === 'region') c.keepOriginal = true; // a copy leaves the original area in place
    return c;
  });
  useElementsStore.getState().setElements([...els(), ...copies]);
  useSelectionStore.getState().select(copies.map((c) => c.id));
  commit('Duplicate');
  return copies.map((c) => c.id);
}

export function moveElements(ids: string[], dx: number, dy: number, key = 'nudge'): void {
  updateElements(ids.filter((id) => !getElement(id)?.locked), (e) => ({ x: e.x + dx, y: e.y + dy }), { label: 'Move', key: `${key}:${ids.join(',')}` });
}

export function reorder(ids: string[], where: 'front' | 'back' | 'forward' | 'backward'): void {
  const all = [...els()];
  const set = new Set(ids);
  const picked = all.filter((e) => set.has(e.id));
  const rest = all.filter((e) => !set.has(e.id));
  let next: EditorElement[];
  if (where === 'front') next = [...rest, ...picked];
  else if (where === 'back') next = [...picked, ...rest];
  else {
    next = [...all];
    const order = where === 'forward' ? [...picked].reverse() : picked;
    for (const p of order) {
      const i = next.findIndex((e) => e.id === p.id);
      const j = where === 'forward' ? i + 1 : i - 1;
      if (j < 0 || j >= next.length || set.has(next[j].id)) continue;
      [next[i], next[j]] = [next[j], next[i]];
    }
  }
  useElementsStore.getState().setElements(next);
  commit(`Arrange (${where})`);
}

export function setLocked(ids: string[], locked: boolean): void {
  updateElements(ids, { locked }, { label: locked ? 'Lock' : 'Unlock', key: `lock:${ids.join(',')}` });
}

/** Select every unlocked, non-tombstone element on a page. */
export function selectAllOnPage(pageId: string): void {
  useSelectionStore.getState().select(els().filter((e) => e.pageId === pageId && !(e.type === 'text' && e.origin?.removed)).map((e) => e.id));
}

/* ---------------------------------------------------- original text blocks */

/** Existing materialised element for an original block on a page, if any. */
export function elementForBlock(pageId: string, blockId: string): TextElement | undefined {
  return els().find((e): e is TextElement => e.type === 'text' && e.pageId === pageId && e.origin?.blockId === blockId);
}

/**
 * Turn an original PDF/OCR text block into an editable text element (not dirty yet: nothing is
 * masked or exported until the user actually changes something). Colours are sampled from the page.
 */
const inflight = new Map<string, Promise<string>>();

export function materializeBlock(page: PageModel, block: TextBlock, region?: RegionElement): Promise<string> {
  const existing = elementForBlock(page.id, block.id);
  if (existing) return Promise.resolve(existing.id);
  // Press + click on the same block (or global font + click) must not create two elements.
  const key = `${page.id}:${block.id}`;
  let p = inflight.get(key);
  if (!p) {
    p = doMaterialize(page, block, region).finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return p;
}

async function doMaterialize(page: PageModel, block: TextBlock, region?: RegionElement): Promise<string> {
  let background = '#ffffff';
  let text = '#000000';
  const engine = useDocumentStore.getState().engine;
  if (engine && page.source.type === 'pdf') {
    try {
      const s = await engine.sampleRegion(page.source.index, rotatedBounds(block));
      background = s.background;
      text = s.text;
    } catch { /* keep defaults */ }
  }
  const again = elementForBlock(page.id, block.id);
  if (again) return again.id;
  // The document was closed/replaced, or the page deleted, while sampling: do not resurrect elements.
  if (useDocumentStore.getState().engine !== engine || !pgs().some((p) => p.id === page.id)) return '';
  const lineHeight = 1.2;
  const topPad = baselineInLine(block.fontSize, block.fontSize * lineHeight);
  const el: TextElement = {
    id: uid('t_'),
    type: 'text',
    pageId: page.id,
    x: block.bbox.x,
    // keep the baseline where the original baseline was
    y: block.bbox.y + block.baselineOffset - topPad,
    width: block.bbox.width,
    height: block.fontSize * lineHeight,
    rotation: block.rotation,
    opacity: 1,
    locked: false,
    text: block.text,
    fixedWidth: false,
    fontFamily: block.family,
    fontSize: block.fontSize,
    bold: block.bold,
    italic: block.italic,
    underline: false,
    strike: false,
    script: 'normal',
    color: text,
    align: 'left',
    lineHeight,
    letterSpacing: 0,
    background: null,
    origin: {
      blockId: block.id,
      kind: block.kind,
      bbox: block.bbox,
      rotation: block.rotation,
      maskColor: background,
      originalText: block.text,
      originalFont: block.fontName,
      dirty: false,
      removed: false,
    },
  };
  if (region) {
    // The block lives inside a moved region: place the text where it is drawn now.
    const k = region.width / region.srcRect.width;
    const c = regionMap(region, { x: el.x + el.width / 2, y: el.y + el.height / 2 });
    el.width *= k; el.height *= k; el.fontSize *= k;
    el.x = c.x - el.width / 2; el.y = c.y - el.height / 2;
    el.rotation = (((el.rotation + region.rotation) % 360) + 360) % 360;
    const bc = regionMap(region, { x: block.bbox.x + block.bbox.width / 2, y: block.bbox.y + block.bbox.height / 2 });
    const bw = block.bbox.width * k, bh = block.bbox.height * k;
    el.origin = { ...el.origin!, bbox: { x: bc.x - bw / 2, y: bc.y - bh / 2, width: bw, height: bh }, rotation: el.rotation, onTop: true };
  }
  // Not a history step: selecting a block changes nothing visible.
  useElementsStore.getState().setElements([...els(), el]);
  return el.id;
}

function rotatedBounds(b: TextBlock) {
  if (!b.rotation) return b.bbox;
  const r = (b.rotation * Math.PI) / 180;
  const w = Math.abs(b.bbox.width * Math.cos(r)) + Math.abs(b.bbox.height * Math.sin(r));
  const h = Math.abs(b.bbox.width * Math.sin(r)) + Math.abs(b.bbox.height * Math.cos(r));
  const cx = b.bbox.x + b.bbox.width / 2, cy = b.bbox.y + b.bbox.height / 2;
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

/**
 * Global font change: lift every original text block of the chosen pages into an editable
 * text element (masked + redrawn on export) and set the font family on all text there.
 * One history step. Returns how many text elements were changed.
 */
export async function setGlobalFont(family: FontFamilyId, scope: 'page' | 'all'): Promise<number> {
  const engine = useDocumentStore.getState().engine;
  const all = pgs();
  const targets = scope === 'all' ? all : all.filter((_, i) => i === usePagesStore.getState().current);
  for (const page of targets) {
    if (useDocumentStore.getState().engine !== engine) return 0;
    if (page.source.type !== 'pdf' || !engine) continue;
    let blocks: TextBlock[] = [];
    try { blocks = await engine.getTextBlocks(page.source.index); } catch { /* skip page */ }
    const ocr = useOcrStore.getState().blocks[page.id];
    if (ocr?.length) blocks = [...blocks, ...ocr];
    for (const b of blocks) await materializeBlock(page, b);
  }
  const ids = new Set(targets.map((p) => p.id));
  const textIds = els()
    .filter((e): e is TextElement => e.type === 'text' && ids.has(e.pageId) && !e.locked && !e.origin?.removed && e.fontFamily !== family)
    .map((e) => e.id);
  if (textIds.length) updateElements(textIds, { fontFamily: family }, { label: `Font: ${family}`, key: `globalfont:${family}` });
  return textIds.length;
}

/** Restore an edited original block to its untouched state. */
export function revertOriginal(id: string): void {
  const e = getElement(id);
  if (!e || e.type !== 'text' || !e.origin) return;
  useElementsStore.getState().setElements(els().filter((x) => x.id !== id));
  useSelectionStore.getState().clear();
  commit('Revert text');
}

/* -------------------------------------------------------------- clipboard */

let clipboard: EditorElement[] = [];
let pasteCount = 0;
export const hasClipboard = (): boolean => clipboard.length > 0;

export function copySelection(): void {
  clipboard = selectedElements().filter((e) => !(e.type === 'text' && e.origin?.removed));
  pasteCount = 0;
  if (clipboard.length) useUiStore.getState().toast('info', `Copied ${clipboard.length} element${clipboard.length > 1 ? 's' : ''}`);
}
export function cutSelection(): void {
  copySelection();
  deleteSelection();
}
export function pasteClipboard(): void {
  const page = pgs()[usePagesStore.getState().current];
  if (!page || !clipboard.length) return;
  pasteCount++;
  const off = 14 * (((pasteCount - 1) % 10) + 1);
  const copies = clipboard.map((e) => {
    const c = { ...e, id: uid(e.type[0] + '_'), pageId: page.id, x: e.x + off, y: e.y + off, locked: false } as EditorElement;
    if (c.type === 'text') c.origin = undefined;
    if (c.type === 'region') { c.keepOriginal = true; c.srcPageId = e.type === 'region' ? (e.srcPageId ?? e.pageId) : undefined; if (c.maskAt) c.maskPageId = e.type === 'region' ? (e.maskPageId ?? e.pageId) : undefined; }
    return c;
  });
  useElementsStore.getState().setElements([...els(), ...copies]);
  useSelectionStore.getState().select(copies.map((c) => c.id));
  commit('Paste');
}

/**
 * Move elements to another page. Regions keep showing the page they came from (the area they were
 * lifted from stays covered there); original text becomes a new text box on the destination page.
 */
export function moveToPage(ids: string[], pageId: string, at?: { x: number; y: number }): void {
  const list = pgs();
  const dest = list.find((p) => p.id === pageId);
  if (!dest) return;
  const set = new Set(ids);
  const keep: EditorElement[] = [];
  const moved: EditorElement[] = [];
  const movable = els().filter((e) => set.has(e.id) && e.pageId !== pageId && !e.locked);
  // `at` = where the middle of the moved group should land on the destination page (drag and drop).
  let shiftX = 0, shiftY = 0;
  if (at && movable.length) {
    const x0 = Math.min(...movable.map((e) => e.x)), x1 = Math.max(...movable.map((e) => e.x + e.width));
    const y0 = Math.min(...movable.map((e) => e.y)), y1 = Math.max(...movable.map((e) => e.y + e.height));
    shiftX = at.x - (x0 + x1) / 2;
    shiftY = at.y - (y0 + y1) / 2;
  }
  for (const e of els()) {
    if (!set.has(e.id) || e.pageId === pageId || e.locked) { keep.push(e); continue; }
    const x = clamp(e.x + shiftX, 0, Math.max(0, dest.width - e.width));
    const y = clamp(e.y + shiftY, 0, Math.max(0, dest.height - e.height));
    if (e.type === 'text' && e.origin) {
      keep.push({ ...e, locked: true, origin: { ...e.origin, dirty: true, removed: true } }); // keeps covering the old text
      moved.push({ ...e, id: uid('t_'), pageId, x, y, origin: undefined, locked: false });
    } else if (e.type === 'region') {
      moved.push({ ...e, pageId, x, y, srcPageId: e.srcPageId ?? e.pageId, maskPageId: e.maskAt ? (e.maskPageId ?? e.pageId) : undefined });
    } else {
      moved.push({ ...e, pageId, x, y });
    }
  }
  if (!moved.length) return;
  useElementsStore.getState().setElements([...keep, ...moved]);
  useSelectionStore.getState().select(moved.map((m) => m.id));
  commit(`Move to page ${list.indexOf(dest) + 1}`);
  goToPage(list.indexOf(dest));
  useUiStore.getState().toast('success', `Moved to page ${list.indexOf(dest) + 1}`);
}

/* ------------------------------------------------------------------ pages */

export function updatePages(next: PageModel[], label: string): void {
  usePagesStore.getState().setPages(next);
  commit(label);
}

export function addBlankPage(afterIndex?: number): void {
  const pages = pgs();
  const ref = pages[afterIndex ?? usePagesStore.getState().current] ?? pages[pages.length - 1];
  const w = ref?.width ?? DEFAULT_PAGE.width;
  const h = ref?.height ?? DEFAULT_PAGE.height;
  const page: PageModel = { id: uid('pg_'), source: { type: 'blank' }, width: w, height: h, rotation: 0, intrinsicRotation: 0, view: [0, 0, w, h] };
  const at = (afterIndex ?? usePagesStore.getState().current) + 1;
  const next = [...pages.slice(0, at), page, ...pages.slice(at)];
  updatePages(next, 'Add blank page');
  usePagesStore.getState().setCurrent(at);
  useViewStore.getState().requestScrollTo(at);
}

export function deletePage(index: number): boolean {
  const pages = pgs();
  if (pages.length <= 1) { useUiStore.getState().toast('error', 'A document needs at least one page.'); return false; }
  const gone = pages[index];
  if (!gone) return false;
  usePagesStore.getState().setPages(pages.filter((_, i) => i !== index));
  useElementsStore.getState().setElements(els().filter((e) => e.pageId !== gone.id));
  useSelectionStore.getState().clear();
  commit('Delete page');
  const cur = usePagesStore.getState().current;
  usePagesStore.getState().setCurrent(Math.min(cur, pages.length - 2));
  return true;
}

export function duplicatePage(index: number): void {
  const pages = pgs();
  const src = pages[index];
  if (!src) return;
  const copy: PageModel = { ...src, id: uid('pg_') };
  const clones = els().filter((e) => e.pageId === src.id).map((e) => ({ ...e, id: uid(e.type[0] + '_'), pageId: copy.id }) as EditorElement);
  usePagesStore.getState().setPages([...pages.slice(0, index + 1), copy, ...pages.slice(index + 1)]);
  useElementsStore.getState().setElements([...els(), ...clones]);
  commit('Duplicate page');
  usePagesStore.getState().setCurrent(index + 1);
  useViewStore.getState().requestScrollTo(index + 1);
}

export function rotatePage(index: number, dir: 1 | -1): void {
  const pages = pgs();
  if (!pages[index]) return;
  const next = pages.map((p, i) => (i === index ? { ...p, rotation: ((p.rotation + (dir === 1 ? 90 : 270)) % 360) as Rotation } : p));
  updatePages(next, dir === 1 ? 'Rotate page clockwise' : 'Rotate page counter-clockwise');
}

export function movePage(from: number, to: number): void {
  const pages = [...pgs()];
  if (from === to || from < 0 || to < 0 || from >= pages.length || to >= pages.length) return;
  const [p] = pages.splice(from, 1);
  pages.splice(to, 0, p);
  updatePages(pages, 'Reorder pages');
  usePagesStore.getState().setCurrent(to);
}

export function goToPage(i: number): void {
  const n = pgs().length;
  if (!n) return;
  const idx = clamp(i, 0, n - 1);
  usePagesStore.getState().setCurrent(idx);
  useViewStore.getState().requestScrollTo(idx);
}

/* ------------------------------------------------------------------- zoom */

export function setZoom(z: number): void { useViewStore.getState().setZoom(z, 'custom'); }
export const zoomIn = (): void => setZoom(Math.min(MAX_ZOOM, Math.round((useViewStore.getState().zoom + (useViewStore.getState().zoom >= 1 ? 0.25 : 0.1)) * 100) / 100));
export const zoomOut = (): void => setZoom(Math.max(MIN_ZOOM, Math.round((useViewStore.getState().zoom - (useViewStore.getState().zoom > 1 ? 0.25 : 0.1)) * 100) / 100));
export const fitPage = (): void => useViewStore.getState().setFit('page');
export const fitWidth = (): void => useViewStore.getState().setFit('width');

/* ----------------------------------------------------------------- export */

export function displayName(): string {
  const n = useDocumentStore.getState().meta?.name ?? 'document';
  return stripExtension(n);
}

export async function buildPdf(): Promise<Uint8Array> {
  const doc = useDocumentStore.getState();
  // Loaded on demand: pdf-lib and the font book are not needed until the first export.
  const { exportPdf } = await import('@/engine/export/pdflib-engine');
  const { useCustomFonts } = await import('@/components/editor/toolbar/customFonts');
  const customFonts: Record<string, Uint8Array> = {};
  for (const f of useCustomFonts.getState().fonts) customFonts[f.name] = f.bytes;
  const ocrBlocks = useOcrStore.getState().blocks;
  const warnings = new Set<string>();
  const out = await exportPdf({
    sourceBytes: doc.bytes,
    pages: pgs(),
    elements: els(),
    title: displayName(),
    customFonts,
    ocrBlocks,
    onWarning: (w: string) => warnings.add(w),
  });
  if (warnings.size) useUiStore.getState().toast('info', [...warnings].slice(0, 3).join(' '));
  return out;
}

export async function downloadPdf(): Promise<void> {
  const ui = useUiStore.getState();
  if (ui.exporting) return;
  ui.set({ exporting: true });
  const entry = currentEntry();
  try {
    const bytes = await buildPdf();
    const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${displayName()}-edited.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    markSaved(entry);
    ui.toast('success', 'PDF exported');
  } catch (e) {
    ui.toast('error', (e as Error).message || 'Export failed');
  } finally {
    useUiStore.getState().set({ exporting: false });
  }
}

export function setToolSafe(tool: Parameters<ReturnType<typeof useToolbarStore.getState>['setTool']>[0]): void {
  useTextEditStore.getState().stop();
  useToolbarStore.getState().setTool(tool);
}
