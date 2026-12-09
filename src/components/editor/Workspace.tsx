'use client';
import dynamic from 'next/dynamic';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePagesStore } from '@/stores/pages';
import { useViewStore } from '@/stores/view';
import { useToolbarStore } from '@/stores/toolbar';
import { MAX_ZOOM, MIN_ZOOM, PAGE_GAP } from '@/lib/constants';
import { clamp } from '@/lib/utils';
import type { PageModel } from '@/types/editor';
import { pageDisplaySize } from './canvas/geometry';

// Konva touches `window` at import time: load it only in the browser.
const PageView = dynamic(() => import('./canvas/PageView').then((m) => m.PageView), { ssr: false });

const PAD = PAGE_GAP;

type Observe = (el: Element, cb: (near: boolean) => void) => () => void;

/** Placeholder with the exact page size; mounts the heavy PageView only while near the viewport. */
const PageSlot = memo(function PageSlot({ page, index, zoom, observe, priority }: { page: PageModel; index: number; zoom: number; observe: Observe | null; priority: 'high' | 'low' }) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(index < 2);
  const d = pageDisplaySize(page);
  useEffect(() => {
    const el = ref.current;
    if (!el || !observe) return;
    return observe(el, setNear);
  }, [observe]);
  return (
    <div ref={ref} data-page-index={index} data-workspace-page={index} style={{ width: d.width * zoom, height: d.height * zoom, flex: 'none' }}>
      {near && <PageView page={page} zoom={zoom} priority={priority} />}
    </div>
  );
});

export function Workspace() {
  const pages = usePagesStore((s) => s.pages);
  const current = usePagesStore((s) => s.current);
  const zoom = useViewStore((s) => s.zoom);
  const fit = useViewStore((s) => s.fit);
  const viewport = useViewStore((s) => s.viewport);
  const scrollToPage = useViewStore((s) => s.scrollToPage);
  const tool = useToolbarStore((s) => s.tool);

  const scrollRef = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const setScrollEl = useCallback((el: HTMLDivElement | null) => { scrollRef.current = el; setRoot(el); }, []);
  const programmaticUntil = useRef(0);
  const anchor = useRef<{ i: number; frac: number } | null>(null);
  const prevZoom = useRef(zoom);
  const wheelAt = useRef<{ x: number; y: number } | null>(null);

  /** Content-y of every page top at zoom `z` (cached per pages array + zoom). */
  const layoutCache = useRef<{ pages: PageModel[]; z: number; tops: number[]; heights: number[] } | null>(null);
  const layoutFor = useCallback((z: number) => {
    const ps = usePagesStore.getState().pages;
    const c = layoutCache.current;
    if (c && c.pages === ps && c.z === z) return c;
    const tops: number[] = [];
    const heights: number[] = [];
    let y = PAD;
    for (const p of ps) {
      const h = pageDisplaySize(p).height * z;
      tops.push(y);
      heights.push(h);
      y += h + PAGE_GAP;
    }
    const next = { pages: ps, z, tops, heights };
    layoutCache.current = next;
    return next;
  }, []);

  /** Page index covering content-y `y` (binary search). */
  const pageAt = useCallback((y: number, z: number): { i: number; frac: number } => {
    const { tops: t, heights } = layoutFor(z);
    if (!t.length) return { i: 0, frac: 0 };
    let lo = 0, hi = t.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (t[mid] <= y + PAGE_GAP / 2) lo = mid; else hi = mid - 1;
    }
    const h = heights[lo];
    return { i: lo, frac: h > 0 ? (y - t[lo]) / h : 0 };
  }, [layoutFor]);

  /* one shared IntersectionObserver for all page slots */
  const observe = useMemo<Observe | null>(() => {
    if (!root || typeof IntersectionObserver === 'undefined') return null;
    const cbs = new Map<Element, (near: boolean) => void>();
    const io = new IntersectionObserver(
      (entries) => { for (const e of entries) cbs.get(e.target)?.(e.isIntersecting); },
      { root, rootMargin: '150% 0px 150% 0px' },
    );
    const fn: Observe = (el, cb) => {
      cbs.set(el, cb);
      io.observe(el);
      return () => { cbs.delete(el); io.unobserve(el); };
    };
    return fn;
  }, [root]);

  /* viewport reporting */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const report = () => useViewStore.getState().setViewport({ width: el.clientWidth, height: el.clientHeight });
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [root]);

  /* fit modes (from the CURRENT page's display size) */
  const curPage = pages[Math.min(current, pages.length - 1)];
  const curW = curPage ? pageDisplaySize(curPage).width : 0;
  const curH = curPage ? pageDisplaySize(curPage).height : 0;
  useEffect(() => {
    if (fit === 'custom' || !curW || !curH) return;
    const availW = Math.max(50, viewport.width - PAD * 2);
    const availH = Math.max(50, viewport.height - PAD * 2);
    const z = fit === 'width' ? availW / curW : Math.min(availW / curW, availH / curH);
    const next = Math.round(clamp(z, MIN_ZOOM, MAX_ZOOM) * 1000) / 1000;
    if (Math.abs(next - useViewStore.getState().zoom) > 0.0005) useViewStore.getState().setZoom(next, fit);
  }, [fit, viewport.width, viewport.height, curW, curH]);

  /* keep the viewport anchored when the zoom changes */
  useLayoutEffect(() => {
    const el = scrollRef.current;
    const old = prevZoom.current;
    prevZoom.current = zoom;
    if (!el || old === zoom) return;
    const ratio = zoom / old;
    const a = anchor.current;
    const w = wheelAt.current;
    wheelAt.current = null;
    const cy = w ? w.y : el.clientHeight / 2;
    const cx = w ? w.x : el.clientWidth / 2;
    if (a) {
      const L = layoutFor(zoom);
      el.scrollTop = (L.tops[a.i] ?? 0) + a.frac * (L.heights[a.i] ?? 0) - cy;
    }
    el.scrollLeft = (el.scrollLeft + cx) * ratio - cx;
  }, [zoom, layoutFor]);

  /* current page from scroll + anchor tracking */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const z = useViewStore.getState().zoom;
      const a = pageAt(el.scrollTop + el.clientHeight / 2, z);
      anchor.current = a;
      if (performance.now() < programmaticUntil.current) return;
      if (a.i !== usePagesStore.getState().current) usePagesStore.getState().setCurrent(a.i);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => { el.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [root, pageAt, pages]);

  /* navigation requests */
  useEffect(() => {
    if (scrollToPage === null) return;
    const el = scrollRef.current;
    const slot = el?.querySelector<HTMLElement>(`[data-page-index="${scrollToPage}"]`);
    if (el && slot) {
      programmaticUntil.current = performance.now() + 700;
      el.scrollTo({ top: Math.max(0, slot.offsetTop - PAD / 2) });
      anchor.current = pageAt(el.scrollTop + el.clientHeight / 2, zoom);
      useViewStore.getState().requestScrollTo(null);
    } else if (!pages[scrollToPage]) {
      useViewStore.getState().requestScrollTo(null);
    }
  }, [scrollToPage, pages, zoom, pageAt]);

  /* ctrl/cmd + wheel zoom (events are coalesced to one zoom change per ~frame) */
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let target = 0;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const z0 = useViewStore.getState().zoom;
      const base = timer ? target : z0;
      const z = Math.round(clamp(base * Math.exp(-dy * 0.01), MIN_ZOOM, MAX_ZOOM) * 1000) / 1000;
      if (z === base) return;
      const r = el.getBoundingClientRect();
      if (!timer) {
        // anchor on the first event of the batch (the zoom has not changed yet)
        wheelAt.current = { x: e.clientX - r.left, y: e.clientY - r.top };
        anchor.current = pageAt(el.scrollTop + (e.clientY - r.top), z0);
      }
      target = z;
      if (!timer) timer = setTimeout(() => { timer = null; useViewStore.getState().setZoom(target, 'custom'); }, 16);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => { el.removeEventListener('wheel', onWheel); if (timer) clearTimeout(timer); };
  }, [root, pageAt]);

  /* hand tool: drag to pan */
  const [panning, setPanning] = useState(false);
  const onPointerDown = (e: React.PointerEvent) => {
    if (tool !== 'hand' || e.button !== 0) return;
    const el = scrollRef.current;
    if (!el) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, sl = el.scrollLeft, st = el.scrollTop;
    setPanning(true);
    const move = (ev: PointerEvent) => { el.scrollLeft = sl - (ev.clientX - sx); el.scrollTop = st - (ev.clientY - sy); };
    const up = () => {
      setPanning(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return (
    <div
      ref={setScrollEl}
      className="h-full w-full overflow-auto bg-workspace"
      style={{ scrollbarGutter: 'stable', cursor: tool === 'hand' ? (panning ? 'grabbing' : 'grab') : undefined }}
      onPointerDown={onPointerDown}
    >
      <div className="relative flex min-w-full w-max flex-col items-center" style={{ padding: PAD, gap: PAGE_GAP }}>
        {pages.map((p, i) => (
          <PageSlot key={p.id} page={p} index={i} zoom={zoom} observe={observe} priority={i === current ? 'high' : 'low'} />
        ))}
      </div>
    </div>
  );
}

export default Workspace;
