'use client';
import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Group, Image as KImage, Layer, Line, Rect, Stage, Transformer } from 'react-konva';
import type Konva from 'konva';
import { useShallow } from 'zustand/react/shallow';
import type { EditorElement, PageModel, RegionElement, ShapeElement, TextBlock, TextElement } from '@/types/editor';
import { useDocumentStore } from '@/stores/document';
import { useElementsStore } from '@/stores/elements';
import { useSelectionStore } from '@/stores/selection';
import { useTextEditStore } from '@/stores/textEdit';
import { useToolbarStore } from '@/stores/toolbar';
import { useOcrStore } from '@/stores/ocr';
import { clearPageSnapshot, overlaySignatures, setPageSnapshot, SNAPSHOT_W } from '@/engine/render/thumbs';
import type { RenderEngine } from '@/engine/render/types';
import { regionActive, regionMap, regionMaskPage, regionNeedsMask, regionNeedsTopMask, regionSrcPage, regionUnmap } from '@/engine/regions';
import { captureRegion } from '@/editor/region';
import { addElement, deleteElements, materializeBlock, moveToPage, setToolSafe, updateElements } from '@/editor/actions';
import { usePagesStore } from '@/stores/pages';
import { createDrawing, createShape, createText } from '@/editor/factory';
import { insertImageFile } from '@/editor/images';
import { boundsOf, clientToBase, computeSnap, normDeg, pageDisplaySize, PRIMARY, rotationGroupAttrs, unionBounds } from './geometry';
import { ElementNode, MaskRect, type NodeHandlers } from './ElementNode';
import { BlockHit } from './BlockHit';
import { TextEditOverlay } from './TextEditOverlay';

const ROTATION_SNAPS = [0, 45, 90, 135, 180, 225, 270, 315];
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const SIDES_H = ['middle-left', 'middle-right'];
const ALL_ANCHORS = [...CORNERS, 'top-center', 'bottom-center', ...SIDES_H];

type Guide = { orientation: 'v' | 'h'; position: number };
type OverlayRect = { x: number; y: number; width: number; height: number; kind: 'marquee' | 'text' | 'region' };

interface Props { page: PageModel; zoom: number; priority?: 'high' | 'low' }

/** Largest canvas (px) Konva may allocate per layer; the pixel ratio is lowered beyond this (high zoom on HiDPI). */
const MAX_LAYER_PIXELS = 12_000_000;
const EMPTY_BLOCKS: TextBlock[] = [];
/** Text blocks already extracted, per engine, so a remounting page paints its hit areas immediately. */
const blockCache = new WeakMap<RenderEngine, Map<number, TextBlock[]>>();
const peekBlocks = (engine: RenderEngine | null, index: number): TextBlock[] | undefined => (engine ? blockCache.get(engine)?.get(index) : undefined);

const isRemoved = (e: EditorElement) => e.type === 'text' && !!e.origin?.removed;
const clientXY = (evt: MouseEvent | TouchEvent | PointerEvent): { x: number; y: number } => {
  if ('touches' in evt) {
    const t = evt.touches[0] ?? evt.changedTouches[0];
    return { x: t?.clientX ?? 0, y: t?.clientY ?? 0 };
  }
  return { x: evt.clientX, y: evt.clientY };
};

function PageViewImpl({ page, zoom: targetZoom, priority = 'high' }: Props) {
  /**
   * While the zoom is changing (wheel / slider) the stage keeps its last committed size and is merely
   * CSS-scaled, which is free; reallocating every Konva canvas per step was the dominant zoom cost.
   * The real resize + re-rasterisation happens once the zoom has settled.
   */
  const [zoom, setViewZoom] = useState(targetZoom);
  useEffect(() => {
    if (targetZoom === zoom) return;
    const t = setTimeout(() => setViewZoom(targetZoom), 140);
    return () => clearTimeout(t);
  }, [targetZoom, zoom]);
  const cssScale = targetZoom / zoom;
  const engine = useDocumentStore((s) => s.engine);
  const tool = useToolbarStore((s) => s.tool);
  const elements = useElementsStore(useShallow((s) => s.elements.filter((e) => e.pageId === page.id)));
  // Only the selection / inline edit that concern THIS page re-render it (other pages stay untouched).
  const idsHere = useMemo(() => new Set(elements.map((e) => e.id)), [elements]);
  const selIds = useSelectionStore(useShallow((s) => s.ids.filter((id) => idsHere.has(id))));
  const editingId = useTextEditStore((s) => (s.editingId && idsHere.has(s.editingId) ? s.editingId : null));
  const ocrBlocks = useOcrStore((s) => s.blocks[page.id]);
  // Regions living on OTHER pages that still cover an area of this page (or a spot inside a region here).
  const otherRegions = useElementsStore(useShallow((s) => s.elements.filter((e): e is RegionElement => e.type === 'region' && e.pageId !== page.id && (regionSrcPage(e) === page.id || regionMaskPage(e) === page.id))));

  const disp = pageDisplaySize(page);
  const width = disp.width * zoom;
  const height = disp.height * zoom;
  const rot = rotationGroupAttrs(page);
  const pdfIndex = page.source.type === 'pdf' ? page.source.index : -1;

  const stageRef = useRef<Konva.Stage>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const trRef = useRef<Konva.Transformer>(null);
  const penLineRef = useRef<Konva.Line>(null);
  const nodesRef = useRef(new Map<string, Konva.Group>());
  const cleanupRef = useRef<(() => void) | null>(null);

  const [guides, setGuides] = useState<Guide[]>([]);
  const [overlayRect, setOverlayRect] = useState<OverlayRect | null>(null);
  const [draft, setDraft] = useState<ShapeElement | null>(null);

  /* ---------------------------------------------------------- page raster */
  const [raster, setRaster] = useState<HTMLCanvasElement | null>(null);
  const rasterRef = useRef<HTMLCanvasElement | null>(null);
  const rasterScaleRef = useRef(0);
  const dpr = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);
  // Quantised so slider/wheel zooming does not re-rasterise on every tiny step.
  const rasterScale = Math.ceil(zoom * dpr * 8) / 8;
  useEffect(() => {
    if (!engine || pdfIndex < 0) return;
    const cur = rasterScaleRef.current;
    // The raster we already have is sharp enough (at most 1.4x too big): just let Konva scale it.
    if (rasterRef.current && rasterScale <= cur && rasterScale >= cur / 1.4) return;
    const ac = new AbortController();
    // Debounced while zooming; the previous raster stays on screen until the new one is ready.
    const t = setTimeout(async () => {
      try {
        // cache:false -> we own this canvas (no private copy needed, no double memory).
        const next = await engine.renderPage(pdfIndex, rasterScale, ac.signal, { priority, cache: false });
        if (ac.signal.aborted || next.width === 0) { next.width = 0; next.height = 0; return; }
        const old = rasterRef.current;
        rasterRef.current = next;
        rasterScaleRef.current = rasterScale;
        setRaster(next);
        if (old) setTimeout(() => { old.width = 0; old.height = 0; }, 400);
      } catch { /* aborted or failed: keep the previous raster */ }
    }, rasterRef.current ? 60 : 0);
    return () => { clearTimeout(t); ac.abort(); };
  }, [engine, pdfIndex, rasterScale, priority]);
  useEffect(() => () => {
    const c = rasterRef.current;
    rasterRef.current = null;
    if (c) { c.width = 0; c.height = 0; }
  }, []);

  /* ------------------------------------------------------ original blocks */
  const [pdfBlocks, setPdfBlocks] = useState<TextBlock[]>(() => peekBlocks(engine, pdfIndex) ?? EMPTY_BLOCKS);
  useEffect(() => {
    const known = peekBlocks(engine, pdfIndex);
    setPdfBlocks(known ?? EMPTY_BLOCKS);
    if (!engine || pdfIndex < 0 || known) return;
    let live = true;
    engine.getTextBlocks(pdfIndex).then((b) => {
      let m = blockCache.get(engine);
      if (!m) { m = new Map(); blockCache.set(engine, m); }
      m.set(pdfIndex, b);
      if (live) setPdfBlocks(b);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [engine, pdfIndex]);

  const interactive = tool === 'select' || tool === 'text-edit';
  const showBlocks = interactive;
  /** Regions (here or on other pages) that were lifted off THIS page and so cover their source area. */
  const liftedRegions = useMemo(
    () => [...elements, ...otherRegions].filter((e): e is RegionElement => e.type === 'region' && regionSrcPage(e) === page.id && regionNeedsMask(e)),
    [elements, otherRegions, page.id],
  );
  const allBlocks = useMemo(() => (ocrBlocks && ocrBlocks.length ? [...pdfBlocks, ...ocrBlocks] : pdfBlocks), [pdfBlocks, ocrBlocks]);
  const freeBlocks = useMemo(() => {
    if (!showBlocks) return EMPTY_BLOCKS;
    const taken = new Set<string>();
    for (const e of elements) if (e.type === 'text' && e.origin) taken.add(e.origin.blockId);
    const all = allBlocks;
    // A selected, not-yet-moved region owns its area: pressing anywhere inside it drags the region.
    const lifted = [
      ...liftedRegions.map((e) => e.srcRect),
      ...elements.filter((e): e is RegionElement => e.type === 'region' && !e.removed && !regionActive(e) && selIds.includes(e.id)).map((e) => e.srcRect),
    ];
    const inLifted = (b: TextBlock) => {
      const cx = b.bbox.x + b.bbox.width / 2, cy = b.bbox.y + b.bbox.height / 2;
      return lifted.some((r) => cx >= r.x && cx <= r.x + r.width && cy >= r.y && cy <= r.y + r.height);
    };
    return all.filter((b) => !taken.has(b.id) && !inLifted(b));
  }, [showBlocks, elements, liftedRegions, allBlocks, selIds]);

  /** Text of the original page that is drawn inside a moved region: hit areas follow the region's transform. */
  const regionHits = useMemo(() => {
    if (!showBlocks) return [];
    const taken = new Set<string>();
    for (const e of elements) if (e.type === 'text' && e.origin) taken.add(e.origin.blockId);
    const all = allBlocks;
    const regs = elements.filter((e): e is RegionElement => e.type === 'region');
    const inside = (r: RegionElement, b: TextBlock) => {
      const cx = b.bbox.x + b.bbox.width / 2, cy = b.bbox.y + b.bbox.height / 2;
      return cx >= r.srcRect.x && cx <= r.srcRect.x + r.srcRect.width && cy >= r.srcRect.y && cy <= r.srcRect.y + r.srcRect.height;
    };
    return regs.map((r, i) => {
      if (!regionActive(r) || r.locked || regionSrcPage(r) !== page.id) return null;
      // a later region captured from inside this one has taken its text with it
      const children = regs.slice(i + 1).filter((c) => c.maskAt);
      const blocks = all.filter((b) => !taken.has(b.id) && inside(r, b) && !children.some((c) => b.bbox.x < c.srcRect.x + c.srcRect.width && b.bbox.x + b.bbox.width > c.srcRect.x && b.bbox.y < c.srcRect.y + c.srcRect.height && b.bbox.y + b.bbox.height > c.srcRect.y));
      return blocks.length ? { r, blocks } : null;
    }).filter((x): x is { r: RegionElement; blocks: TextBlock[] } => !!x);
  }, [showBlocks, elements, page.id, allBlocks]);

  /* ------------------------------------------------------------ live refs */
  const S = useRef({ page, zoom: targetZoom, tool, selIds, elements, editingId });
  S.current = { page, zoom: targetZoom, tool, selIds, elements, editingId };

  const toBase = (cx: number, cy: number) => {
    const r = wrapRef.current!.getBoundingClientRect();
    return clientToBase(r, cx, cy, S.current.zoom, S.current.page);
  };
  const setCursor = (c: string) => { const st = stageRef.current; if (st) st.container().style.cursor = c; };

  /* ------------------------------------------------------------ selection */
  const selectedHere = useMemo(() => {
    const set = new Set(selIds);
    return elements.filter((e) => set.has(e.id) && !isRemoved(e));
  }, [elements, selIds]);
  const transformable = useMemo(() => selectedHere.filter((e) => !e.locked), [selectedHere]);
  const lockedSelected = useMemo(() => selectedHere.filter((e) => e.locked), [selectedHere]);
  const showTr = interactive && !editingId && transformable.length > 0;

  const trConf = useMemo(() => {
    if (!showTr) return { anchors: [] as string[], keepRatio: false };
    if (transformable.length === 1) {
      const e = transformable[0];
      if (e.type === 'text') return { anchors: SIDES_H, keepRatio: false };
      if (e.type === 'shape' && (e.shape === 'line' || e.shape === 'arrow')) return { anchors: SIDES_H, keepRatio: false };
      if (e.type === 'region') return { anchors: CORNERS, keepRatio: true };
      if ((e.type === 'image' && e.keepAspect) || (e.type === 'shape' && e.shape === 'circle')) return { anchors: CORNERS, keepRatio: true };
      return { anchors: ALL_ANCHORS, keepRatio: false };
    }
    const hasFlow = transformable.some((e) => e.type === 'text' || (e.type === 'shape' && (e.shape === 'line' || e.shape === 'arrow')));
    return { anchors: hasFlow ? [] : CORNERS, keepRatio: true };
  }, [showTr, transformable]);

  useEffect(() => {
    const tr = trRef.current;
    if (!tr) return;
    const nodes = showTr ? transformable.map((e) => nodesRef.current.get(e.id)).filter((n): n is Konva.Group => !!n) : [];
    tr.nodes(nodes);
    tr.getLayer()?.batchDraw();
  }, [showTr, transformable, page.rotation, zoom]);

  /* ------------------------------------------------------------- handlers */
  const dragRef = useRef<{ ids: string[]; start: Map<string, { x: number; y: number }>; union: { x: number; y: number; width: number; height: number }; others: { x: number; y: number; width: number; height: number }[] } | null>(null);

  const handlers = useMemo<NodeHandlers>(() => ({
    register: (id, node) => { if (node) nodesRef.current.set(id, node); else nodesRef.current.delete(id); },
    onDown: (id, e) => {
      // Eraser: a press ON a stroke must reach the stage handler (it starts the erase gesture), not select it.
      if (S.current.tool === 'eraser') return;
      e.cancelBubble = true;
      const ev = e.evt as MouseEvent;
      if (ev.shiftKey || ev.metaKey || ev.ctrlKey) return;
      const { selIds: ids } = S.current;
      if (!ids.includes(id)) useSelectionStore.getState().select([id]);
    },
    onClick: (id, e) => {
      if (S.current.tool === 'eraser') return;
      e.cancelBubble = true;
      const { elements: els, tool: t } = S.current;
      const el = els.find((x) => x.id === id);
      if (!el) return;
      const ev = e.evt as MouseEvent;
      const sel = useSelectionStore.getState();
      const ids = sel.ids; // GLOBAL selection (may include elements of other pages)
      if (ev.shiftKey || ev.metaKey || ev.ctrlKey) {
        const onPage = ids.every((i) => els.some((x) => x.id === i));
        if (!onPage) sel.select([id]); else sel.toggle(id);
        return;
      }
      if (ids.length !== 1 || ids[0] !== id) sel.select([id]);
      if (t === 'text-edit' && el.type === 'text' && !el.locked) useTextEditStore.getState().start(id);
    },
    onDblClick: (id) => {
      const el = S.current.elements.find((x) => x.id === id);
      if (el && el.type === 'text' && !el.locked) { useSelectionStore.getState().select([id]); useTextEditStore.getState().start(id); }
    },
    onDragStart: (id) => {
      const { elements: els, selIds: ids, page: pg } = S.current;
      const sel = els.filter((e) => ids.includes(e.id) && !e.locked && !isRemoved(e));
      const group = sel.some((e) => e.id === id) ? sel : els.filter((e) => e.id === id);
      const gids = group.map((e) => e.id);
      const start = new Map<string, { x: number; y: number }>();
      for (const gid of gids) { const n = nodesRef.current.get(gid); if (n) start.set(gid, n.position()); }
      void pg;
      dragRef.current = {
        ids: gids,
        start,
        union: unionBounds(group.map(boundsOf)),
        others: els.filter((e) => !gids.includes(e.id) && !isRemoved(e)).map(boundsOf),
      };
    },
    onDragMove: (id, e) => {
      const d = dragRef.current;
      const node = e.target as Konva.Group;
      const s0 = d?.start.get(id);
      if (!d || !s0) return;
      let dx = node.x() - s0.x;
      let dy = node.y() - s0.y;
      let g: Guide[] = [];
      if (!(e.evt as MouseEvent).altKey) {
        const { page: pg, zoom: z } = S.current;
        const moving = { x: d.union.x + dx, y: d.union.y + dy, width: d.union.width, height: d.union.height };
        const snap = computeSnap(moving, pg, d.others, 6 / z);
        dx += snap.dx; dy += snap.dy; g = snap.guides;
      }
      node.position({ x: s0.x + dx, y: s0.y + dy });
      for (const oid of d.ids) {
        if (oid === id) continue;
        const o = d.start.get(oid);
        const on = nodesRef.current.get(oid);
        if (o && on) on.position({ x: o.x + dx, y: o.y + dy });
      }
      setGuides((prev) => (JSON.stringify(prev) === JSON.stringify(g) ? prev : g));
    },
    onDragEnd: (id, e) => {
      const d = dragRef.current;
      dragRef.current = null;
      setGuides((p) => (p.length ? [] : p));
      const s0 = d?.start.get(id);
      const node = nodesRef.current.get(id);
      if (!d || !s0 || !node) return;
      if (Math.abs(node.x() - s0.x) < 0.01 && Math.abs(node.y() - s0.y) < 0.01) return;
      // Dropped over a different page? Then move the elements there.
      const evt = e?.evt as unknown as (MouseEvent & TouchEvent) | undefined;
      const pt = evt ? (evt.changedTouches?.[0] ?? evt) : null;
      if (pt) {
        const slots = Array.from(document.querySelectorAll<HTMLElement>('[data-workspace-page]'));
        for (const slot of slots) {
          const idx = Number(slot.dataset.workspacePage);
          const dest = usePagesStore.getState().pages[idx];
          const rect = slot.getBoundingClientRect();
          if (!dest || dest.id === S.current.page.id) continue;
          if (pt.clientX < rect.left || pt.clientX > rect.right || pt.clientY < rect.top || pt.clientY > rect.bottom) continue;
          // put the dragged node back first so the source page redraws cleanly, then move
          for (const oid of d.ids) { const o = d.start.get(oid), on = nodesRef.current.get(oid); if (o && on) on.position(o); }
          moveToPage(d.ids, dest.id, clientToBase(rect, pt.clientX, pt.clientY, S.current.zoom, dest));
          return;
        }
      }
      const r2 = (v: number) => Math.round(v * 100) / 100;
      updateElements(
        d.ids,
        (el) => {
          const n = nodesRef.current.get(el.id);
          return n ? { x: r2(n.x() - el.width / 2), y: r2(n.y() - el.height / 2) } : {};
        },
        { label: 'Move', key: `move:${Date.now()}` },
      );
    },
  }), []);

  const onTransformEnd = () => {
    const tr = trRef.current;
    if (!tr) return;
    const patches = new Map<string, Partial<EditorElement>>();
    for (const node of tr.nodes()) {
      const el = S.current.elements.find((x) => x.id === node.id());
      if (!el) continue;
      const sx = Math.abs(node.scaleX());
      const sy = Math.abs(node.scaleY());
      let nw = Math.max(4, el.width * sx);
      let nh = Math.max(4, el.height * sy);
      const patch: Partial<EditorElement> & Record<string, unknown> = {};
      if (el.type === 'text') {
        nh = el.height;
        if (Math.abs(sx - 1) > 0.001) patch.fixedWidth = true;
      } else if (el.type === 'shape' && (el.shape === 'line' || el.shape === 'arrow')) {
        nh = el.height;
      } else if (el.type === 'shape' && el.shape === 'circle') {
        nw = nh = Math.max(nw, nh);
      } else if (el.type === 'region') {
        nh = nw * (el.srcRect.height / el.srcRect.width);
      } else if (el.type === 'image' && el.keepAspect) {
        nh = nw * (el.naturalHeight / el.naturalWidth);
      }
      const r2 = (v: number) => Math.round(v * 100) / 100;
      patches.set(el.id, { ...patch, x: r2(node.x() - nw / 2), y: r2(node.y() - nh / 2), width: r2(nw), height: r2(nh), rotation: normDeg(node.rotation()) });
      node.scale({ x: 1, y: 1 });
    }
    if (patches.size) updateElements([...patches.keys()], (el) => patches.get(el.id) ?? {}, { label: 'Transform', key: `tf:${Date.now()}` });
  };

  const onActivateBlock = useMemo(() => async (block: TextBlock, edit: boolean) => {
    const { page: pg, tool: t } = S.current;
    const id = await materializeBlock(pg, block);
    useSelectionStore.getState().select([id]);
    if (t === 'text-edit' || edit) useTextEditStore.getState().start(id);
  }, []);

  /**
   * Press on an untouched original text block: make it an element, select it and, as soon as the
   * pointer moves a few px while still down, hand the gesture to Konva's drag (so press-and-drag moves it).
   */
  const pressDrag = useMemo(() => (ev: MouseEvent | TouchEvent, resolveId: () => Promise<string>) => {
    const pt = 'touches' in ev ? ev.touches[0] : ev;
    const x0 = pt.clientX, y0 = pt.clientY;
    let down = true, moved = false;
    const onMove = (m: PointerEvent) => { if (Math.hypot(m.clientX - x0, m.clientY - y0) > 3) moved = true; };
    const onUp = () => { down = false; cleanup(); };
    const cleanup = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    void (async () => {
      const id = await resolveId();
      if (useSelectionStore.getState().ids.join() !== id) useSelectionStore.getState().select([id]);
      // wait until the element node is mounted (and draggable), and the pointer has really moved
      for (let i = 0; i < 120 && down; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        const node = nodesRef.current.get(id);
        if (moved && node && node.draggable()) {
          node.startDrag();
          cleanup();
          return;
        }
      }
      cleanup();
    })();
  }, []);

  const onPressBlock = useMemo(() => (block: TextBlock, ev: MouseEvent | TouchEvent) => pressDrag(ev, () => materializeBlock(S.current.page, block)), [pressDrag]);

  /** Text inside a moved region: pressing drags the region; double-click (or the Edit text tool) edits the text. */
  const onActivateRegionBlock = useMemo(() => async (r: RegionElement, block: TextBlock, edit: boolean) => {
    const { page: pg, tool: t } = S.current;
    if (!edit && t !== 'text-edit') { useSelectionStore.getState().select([r.id]); return; }
    const id = await materializeBlock(pg, block, r);
    useSelectionStore.getState().select([id]);
    useTextEditStore.getState().start(id);
  }, []);
  const onPressRegionBlock = useMemo(() => (r: RegionElement, ev: MouseEvent | TouchEvent) => pressDrag(ev, async () => r.id), [pressDrag]);

  /* ------------------------------------------------------------- gestures */
  useEffect(() => () => { cleanupRef.current?.(); }, []);

  const track = (onMove: (ev: PointerEvent) => void, onUp: (ev: PointerEvent) => void) => {
    cleanupRef.current?.();
    const move = (ev: PointerEvent) => onMove(ev);
    const up = (ev: PointerEvent) => { stop(); onUp(ev); };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      cleanupRef.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    cleanupRef.current = stop;
  };

  const onStageDown = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
    if ('button' in e.evt && (e.evt as MouseEvent).button !== 0) return;
    const { tool: t, zoom: z, page: pg } = S.current;
    const stage = stageRef.current;
    if (!stage) return;
    const onBg = e.target === stage || e.target.name() === 'bg';
    if (t !== 'eraser' && !onBg) return;
    const c0 = clientXY(e.evt);
    const p0 = toBase(c0.x, c0.y);
    const movedPx = (ev: PointerEvent) => Math.hypot(ev.clientX - c0.x, ev.clientY - c0.y);

    if (t === 'select' || t === 'text-edit') {
      const additive = (e.evt as MouseEvent).shiftKey;
      if (!additive) useSelectionStore.getState().clear();
      if (t === 'text-edit') return;
      track(
        (ev) => {
          if (movedPx(ev) < 3) return;
          const p = toBase(ev.clientX, ev.clientY);
          setOverlayRect({ x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), width: Math.abs(p.x - p0.x), height: Math.abs(p.y - p0.y), kind: 'marquee' });
        },
        (ev) => {
          setOverlayRect(null);
          if (movedPx(ev) < 3) return;
          const p = toBase(ev.clientX, ev.clientY);
          const r = { x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), w: Math.abs(p.x - p0.x), h: Math.abs(p.y - p0.y) };
          const hit = S.current.elements.filter((el) => {
            if (isRemoved(el)) return false;
            const b = boundsOf(el);
            return b.x < r.x + r.w && b.x + b.width > r.x && b.y < r.y + r.h && b.y + b.height > r.y;
          }).map((el) => el.id);
          const sel = useSelectionStore.getState();
          sel.select(additive ? [...new Set([...sel.ids, ...hit])] : hit);
        },
      );
      return;
    }

    if (t === 'region') {
      track(
        (ev) => {
          if (movedPx(ev) < 3) return;
          const p = toBase(ev.clientX, ev.clientY);
          setOverlayRect({ x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), width: Math.abs(p.x - p0.x), height: Math.abs(p.y - p0.y), kind: 'region' });
        },
        (ev) => {
          setOverlayRect(null);
          if (movedPx(ev) < 6) return;
          const p = toBase(ev.clientX, ev.clientY);
          // Started on a moved region? Then select a part of THAT region, not of the original page underneath.
          const parent = [...S.current.elements].reverse().find((e): e is RegionElement => {
            if (e.type !== 'region' || !regionActive(e)) return false;
            const u = regionUnmap(e, p0);
            return u.x >= e.srcRect.x && u.x <= e.srcRect.x + e.srcRect.width && u.y >= e.srcRect.y && u.y <= e.srcRect.y + e.srcRect.height;
          });
          void captureRegion(pg, { x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), width: Math.abs(p.x - p0.x), height: Math.abs(p.y - p0.y) }, parent);
        },
      );
      return;
    }

    if (t === 'add-text') {
      const td = useToolbarStore.getState().textDefaults;
      track(
        (ev) => {
          if (movedPx(ev) < 4) return;
          const p = toBase(ev.clientX, ev.clientY);
          setOverlayRect({ x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), width: Math.abs(p.x - p0.x), height: Math.abs(p.y - p0.y), kind: 'text' });
        },
        (ev) => {
          setOverlayRect(null);
          const moved = movedPx(ev) >= 4;
          const p = toBase(ev.clientX, ev.clientY);
          const el = moved
            ? createText(pg.id, Math.min(p0.x, p.x), Math.min(p0.y, p.y), td, { text: '', fixedWidth: true, width: Math.max(20, Math.abs(p.x - p0.x)) })
            : createText(pg.id, p0.x, p0.y - (td.fontSize * td.lineHeight) / 2, td, { text: '' });
          addElement(el, { label: 'Add text' });
          setToolSafe('select');
          useTextEditStore.getState().start(el.id);
        },
      );
      return;
    }

    if (t === 'shape') {
      const tb = useToolbarStore.getState();
      const kind = tb.shapeKind;
      const isLine = kind === 'line' || kind === 'arrow';
      const build = (p: { x: number; y: number }, moved: boolean): ShapeElement => {
        if (isLine) {
          const dx = moved ? p.x - p0.x : 150;
          const dy = moved ? p.y - p0.y : 0;
          const len = Math.max(1, Math.hypot(dx, dy));
          const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
          const s = createShape(pg.id, kind, 0, 0, len, 0, tb.shapeDefaults);
          const cx = p0.x + dx / 2;
          const cy = p0.y + dy / 2;
          return { ...s, x: cx - s.width / 2, y: cy - s.height / 2, rotation: normDeg(ang) };
        }
        if (!moved) return createShape(pg.id, kind, p0.x, p0.y, 120, 80, tb.shapeDefaults);
        let w = Math.abs(p.x - p0.x);
        let h = Math.abs(p.y - p0.y);
        let x = Math.min(p0.x, p.x);
        let y = Math.min(p0.y, p.y);
        if (kind === 'circle') {
          const s = Math.max(w, h);
          x = p.x >= p0.x ? p0.x : p0.x - s;
          y = p.y >= p0.y ? p0.y : p0.y - s;
          w = h = s;
        }
        return createShape(pg.id, kind, x, y, w, h, tb.shapeDefaults);
      };
      track(
        (ev) => { if (movedPx(ev) >= 3) setDraft(build(toBase(ev.clientX, ev.clientY), true)); },
        (ev) => {
          setDraft(null);
          const el = build(toBase(ev.clientX, ev.clientY), movedPx(ev) >= 3);
          addElement(el, { label: 'Add shape' });
          setToolSafe('select');
        },
      );
      return;
    }

    if (t === 'pen') {
      const line = penLineRef.current;
      const pts: number[] = [p0.x, p0.y];
      if (line) { line.points(pts); line.visible(true); line.getLayer()?.batchDraw(); }
      track(
        (ev) => {
          const p = toBase(ev.clientX, ev.clientY);
          const lx = pts[pts.length - 2];
          const ly = pts[pts.length - 1];
          if (Math.hypot(p.x - lx, p.y - ly) < 0.5) return;
          pts.push(p.x, p.y);
          if (line) { line.points(pts.slice()); line.getLayer()?.batchDraw(); }
        },
        () => {
          if (line) { line.visible(false); line.points([]); line.getLayer()?.batchDraw(); }
          const out = pts.length < 4 ? [pts[0], pts[1], pts[0] + 0.1, pts[1]] : pts;
          const tb = useToolbarStore.getState();
          addElement(createDrawing(pg.id, out, tb.penColor, tb.penWidth), { select: false, label: 'Draw' });
        },
      );
      return;
    }

    if (t === 'eraser') {
      const hitIds = new Set<string>();
      const faded: Konva.Node[] = [];
      const probe = (cx: number, cy: number) => {
        const r = stage.container().getBoundingClientRect();
        let n: Konva.Node | null = stage.getIntersection({ x: cx - r.left, y: cy - r.top });
        while (n && n.name() !== 'el') n = n.getParent();
        if (!n) return;
        const id = n.id();
        const el = S.current.elements.find((x) => x.id === id);
        if (!el || el.type !== 'drawing' || el.locked || hitIds.has(id)) return;
        hitIds.add(id);
        n.opacity(0.2);
        faded.push(n);
        n.getLayer()?.batchDraw();
      };
      probe(c0.x, c0.y);
      track(
        (ev) => probe(ev.clientX, ev.clientY),
        () => {
          if (hitIds.size) deleteElements([...hitIds]);
          else for (const n of faded) n.opacity(1);
        },
      );
    }
    void z;
  };

  /* --------------------------------------------------------- image drop */
  const onDragOver = (e: React.DragEvent) => {
    if (Array.from(e.dataTransfer.types).includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  };
  const onDrop = (e: React.DragEvent) => {
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    e.preventDefault();
    const at = toBase(e.clientX, e.clientY);
    void (async () => {
      let i = 0;
      for (const f of files) await insertImageFile(f, { pageId: S.current.page.id, at: { x: at.x + i * 12, y: at.y + i++ * 12 } });
    })();
  };

  /* --------------------------------------------------------------- render */
  const editing = editingId ? elements.find((e): e is TextElement => e.id === editingId && e.type === 'text') : undefined;
  const masks = useMemo(() => elements.filter((e): e is TextElement => e.type === 'text' && !!e.origin && (e.origin.dirty || e.origin.removed) && !e.origin.onTop), [elements]);
  // A region that has not been moved draws nothing, so its hit area goes BELOW the text-block hit areas:
  // the text inside it stays clickable, while blank parts of the region still select/drag it.
  // (Kept below even when selected: re-parenting the Konva node mid-press would abort the drag.)
  const isPristineRegion = (e: EditorElement): e is RegionElement => e.type === 'region' && !e.removed && !regionActive(e);
  const belowRegions = useMemo(() => elements.filter(isPristineRegion), [elements]);
  const belowIds = useMemo(() => new Set(belowRegions.map((e) => e.id)), [belowRegions]);
  const topMasks = useMemo(() => otherRegions.filter((r) => regionNeedsTopMask(r) && regionMaskPage(r) === page.id), [otherRegions, page.id]);

  /* HiDPI + big zoom: never let a Konva layer allocate more than MAX_LAYER_PIXELS (lowers its pixel ratio). */
  const layerRatio = Math.max(0.5, Math.min(dpr, Math.sqrt(MAX_LAYER_PIXELS / Math.max(1, width * height))));
  useLayoutEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    for (const layer of st.getLayers()) {
      const c = layer.getCanvas();
      if (Math.abs(c.getPixelRatio() - layerRatio) > 0.001) { c.setPixelRatio(layerRatio); layer.batchDraw(); }
    }
  }, [layerRatio, width, height]);

  /* Thumbnail snapshot: the sidebar shows this page WITH its edits (debounced, tiny, cheap). */
  const sig = useMemo(() => overlaySignatures([...elements, ...otherRegions]).get(page.id) ?? '', [elements, otherRegions, page.id]);
  const rasterReady = !!raster;
  useEffect(() => {
    if (!sig) { clearPageSnapshot(page.id); return; }
    if (editingId || (pdfIndex >= 0 && !rasterReady)) return;
    let dead = false;
    const t = setTimeout(() => {
      const st = stageRef.current;
      if (!st || dead || st.width() <= 0) return;
      const trLayer = trRef.current?.getLayer();
      let canvas: HTMLCanvasElement | null = null;
      trLayer?.visible(false); // no selection handles in the thumbnail
      try {
        canvas = st.toCanvas({ x: 0, y: 0, width: st.width(), height: st.height(), pixelRatio: SNAPSHOT_W / st.width() });
      } catch { canvas = null; } finally { trLayer?.visible(true); }
      if (!canvas) return;
      const c = canvas;
      c.toBlob((b) => { c.width = 0; c.height = 0; if (b && !dead) setPageSnapshot(page.id, b, page.rotation, sig); }, 'image/jpeg', 0.85);
    }, 500);
    return () => { dead = true; clearTimeout(t); };
  }, [sig, rasterReady, editingId, page.id, page.rotation, pdfIndex]);
  const eraser = tool === 'eraser';
  const canDrag = interactive;
  const cursor = tool === 'select' ? 'default' : tool === 'text-edit' ? 'text' : tool === 'hand' ? 'grab' : 'crosshair';
  const penColor = useToolbarStore((s) => s.penColor);
  const penWidth = useToolbarStore((s) => s.penWidth);

  return (
    <div
      ref={wrapRef}
      className="relative bg-white shadow-page"
      style={{ width, height, cursor, touchAction: tool === 'pen' || tool === 'eraser' ? 'none' : undefined, ...(cssScale !== 1 ? { transform: `scale(${cssScale})`, transformOrigin: '0 0' } : null) }}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      <Stage ref={stageRef} width={width} height={height} onMouseDown={onStageDown} onTouchStart={onStageDown}>
        <Layer scaleX={zoom} scaleY={zoom} listening={false}>
          <Group {...rot}>
            <Rect name="bg" width={page.width} height={page.height} fill="#ffffff" listening={false} perfectDrawEnabled={false} />
            {raster && <KImage image={raster} width={page.width} height={page.height} listening={false} perfectDrawEnabled={false} />}
          </Group>
        </Layer>
        <Layer scaleX={zoom} scaleY={zoom}>
          <Group {...rot}>
            <Group listening={false}>
              {masks.map((m) => <MaskRect key={m.id} el={m} />)}
              {liftedRegions.map((r) => (
                <Rect key={'rm' + r.id} x={r.srcRect.x - 0.5} y={r.srcRect.y - 0.5} width={r.srcRect.width + 1} height={r.srcRect.height + 1} fill={r.maskColor} listening={false} />
              ))}
            </Group>
            {belowRegions.map((el) => (
              <ElementNode key={el.id} el={el} handlers={handlers} interactive={interactive} eraser={eraser} editing={false} canDrag={canDrag} />
            ))}
            {freeBlocks.map((b) => <BlockHit key={b.id} block={b} onActivate={onActivateBlock} onPress={onPressBlock} setCursor={setCursor} />)}
            {elements.map((el) => belowIds.has(el.id) ? null : (
              <Fragment key={el.id}>
                {el.type === 'text' && el.origin?.onTop && (el.origin.dirty || el.origin.removed) && <MaskRect el={el} />}
                {el.type === 'region' && regionNeedsTopMask(el) && regionMaskPage(el) === page.id && (
                  <Rect
                    x={el.maskAt!.x + el.maskAt!.width / 2} y={el.maskAt!.y + el.maskAt!.height / 2}
                    width={el.maskAt!.width + 1} height={el.maskAt!.height + 1}
                    offsetX={el.maskAt!.width / 2 + 0.5} offsetY={el.maskAt!.height / 2 + 0.5}
                    rotation={el.maskAt!.rotation} fill={el.maskColor} listening={false}
                  />
                )}
                <ElementNode
                  el={el}
                  handlers={handlers}
                  interactive={interactive}
                  eraser={eraser}
                  editing={el.id === editingId}
                  canDrag={canDrag}
                />
              </Fragment>
            ))}
            {topMasks.map((r) => (
              <Rect
                key={'tm' + r.id}
                x={r.maskAt!.x + r.maskAt!.width / 2} y={r.maskAt!.y + r.maskAt!.height / 2}
                width={r.maskAt!.width + 1} height={r.maskAt!.height + 1}
                offsetX={r.maskAt!.width / 2 + 0.5} offsetY={r.maskAt!.height / 2 + 0.5}
                rotation={r.maskAt!.rotation} fill={r.maskColor} listening={false}
              />
            ))}
            {regionHits.map(({ r, blocks }) => {
              const k = r.width / r.srcRect.width;
              const c = regionMap(r, { x: r.srcRect.x + r.srcRect.width / 2, y: r.srcRect.y + r.srcRect.height / 2 });
              return (
                <Group key={'rh' + r.id} x={c.x} y={c.y} rotation={r.rotation} scaleX={k} scaleY={k} offsetX={r.srcRect.x + r.srcRect.width / 2} offsetY={r.srcRect.y + r.srcRect.height / 2}>
                  {blocks.map((b) => (
                    <BlockHit key={b.id} block={b} onActivate={(bl, edit) => void onActivateRegionBlock(r, bl, edit)} onPress={(_bl, ev) => onPressRegionBlock(r, ev)} setCursor={setCursor} />
                  ))}
                </Group>
              );
            })}
            {draft && <ElementNode el={draft} handlers={handlers} interactive={false} eraser={false} editing={false} canDrag={false} ghost />}
            {interactive && lockedSelected.map((e) => (
              <Group key={e.id} x={e.x + e.width / 2} y={e.y + e.height / 2} offsetX={e.width / 2} offsetY={e.height / 2} rotation={e.rotation} listening={false}>
                <Rect width={e.width} height={e.height} stroke={PRIMARY} strokeWidth={1} strokeScaleEnabled={false} dash={[4, 3]} />
              </Group>
            ))}
            {guides.map((g, i) => (
              <Line
                key={i}
                points={g.orientation === 'v' ? [g.position, 0, g.position, page.height] : [0, g.position, page.width, g.position]}
                stroke="#ec4899"
                strokeWidth={1}
                strokeScaleEnabled={false}
                dash={[4, 3]}
                listening={false}
              />
            ))}
            {overlayRect && (
              <Rect
                x={overlayRect.x}
                y={overlayRect.y}
                width={overlayRect.width}
                height={overlayRect.height}
                fill={overlayRect.kind === 'text' ? undefined : 'rgba(37,99,235,0.08)'}
                stroke={PRIMARY}
                strokeWidth={1}
                strokeScaleEnabled={false}
                dash={overlayRect.kind === 'text' ? [4, 3] : undefined}
                listening={false}
              />
            )}
            <Line ref={penLineRef} points={[]} stroke={penColor} strokeWidth={penWidth} lineCap="round" lineJoin="round" listening={false} visible={false} />
          </Group>
        </Layer>
        <Layer>
          <Transformer
            ref={trRef}
            enabledAnchors={trConf.anchors}
            keepRatio={trConf.keepRatio}
            rotateEnabled={showTr}
            rotationSnaps={ROTATION_SNAPS}
            rotationSnapTolerance={3}
            flipEnabled={false}
            ignoreStroke
            anchorSize={9}
            anchorCornerRadius={2}
            anchorStroke={PRIMARY}
            anchorFill="#ffffff"
            borderStroke={PRIMARY}
            borderStrokeWidth={1}
            rotateAnchorOffset={22}
            boundBoxFunc={(oldBox, newBox) => (newBox.width < 4 * zoom || newBox.height < 4 * zoom ? oldBox : newBox)}
            onTransformEnd={onTransformEnd}
          />
        </Layer>
      </Stage>
      {editing && <TextEditOverlay key={editing.id} el={editing} page={page} zoom={zoom} />}
    </div>
  );
}

export const PageView = memo(PageViewImpl);
export default PageView;
