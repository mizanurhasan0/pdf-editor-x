'use client';
import * as React from 'react';
import { Copy, FilePlus2, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { addBlankPage, deletePage, duplicatePage, goToPage, movePage, rotatePage } from '@/editor/actions';
import type { RenderEngine } from '@/engine/render/types';
import { cn } from '@/lib/utils';
import type { PageModel } from '@/types/editor';
import { useDocumentStore } from '@/stores/document';
import { useElementsStore } from '@/stores/elements';
import { usePagesStore } from '@/stores/pages';
import { useUiStore } from '@/stores/ui';
import { getPageSnapshot, overlaySignatures, pruneSnapshots, subscribeSnapshots } from '@/engine/render/thumbs';

const THUMB_W = 140;
const THUMB_MAX_H = 200;
const LABEL_H = 22;
const GAP = 12;
const MAX_CACHE = 300;

/* ---------------------------------------------------------------- thumbnail cache */

interface CacheEntry { url: string }
const cache = new Map<string, CacheEntry>(); // insertion order = LRU order

function touch(key: string): string | null {
  const e = cache.get(key);
  if (!e) return null;
  cache.delete(key);
  cache.set(key, e);
  return e.url;
}

function put(key: string, url: string): void {
  cache.set(key, { url });
  while (cache.size > MAX_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    const e = cache.get(oldest);
    cache.delete(oldest);
    if (e) URL.revokeObjectURL(e.url);
  }
}

function clearCacheExcept(docId: string): void {
  for (const [k, v] of cache) {
    if (!k.startsWith(docId + ':')) { URL.revokeObjectURL(v.url); cache.delete(k); }
  }
}

/**
 * Render (or fetch from cache) the ORIGINAL page thumbnail as an object URL. Rendering goes through
 * the engine's low-priority queue (the visible page always wins) and is cancelled via `signal` when
 * the thumbnail scrolls out of range before it started.
 */
/** Render resolution tier for a displayed width, so resizing the sidebar does not re-render on every pixel. */
const tierOf = (w: number): number => (w <= 140 ? 140 : w <= 200 ? 200 : 300);

async function loadThumb(docId: string, engine: RenderEngine, index: number, pageWidth: number, tier: number, signal: AbortSignal): Promise<string> {
  const key = `${docId}:${index}:${tier}`;
  const hit = touch(key);
  if (hit) return hit;
  const dpr = Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1);
  // cache:false -> we own the canvas; it never competes with page rasters in the engine's LRU.
  const canvas = await engine.renderPage(index, (tier * dpr) / pageWidth, signal, { priority: 'low', cache: false });
  try {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', 0.82));
    if (!blob) throw new Error('thumbnail encode failed');
    const again = touch(key); // another instance may have finished meanwhile
    if (again) return again;
    const url = URL.createObjectURL(blob);
    put(key, url);
    return url;
  } finally {
    canvas.width = 0; canvas.height = 0;
  }
}

/* ------------------------------------------------------------------ thumbnail item */

type Observe = (el: Element, cb: (visible: boolean) => void) => () => void;

interface ThumbProps {
  page: PageModel;
  index: number;
  current: boolean;
  edited: boolean;
  /** Signature of the overlay content on this page ('' = untouched). */
  sig: string;
  docId: string;
  thumbW: number;
  engine: RenderEngine | null;
  dropMark: 'before' | 'after' | null;
  dragging: boolean;
  observe: Observe;
  onSelect: (i: number) => void;
  onMenu: (i: number, x: number, y: number) => void;
  onDragStart: (i: number, e: React.DragEvent) => void;
  onDragOver: (i: number, e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}

function geometry(page: PageModel, thumbW: number): { boxW: number; boxH: number; imgW: number; imgH: number } {
  const swap = page.rotation === 90 || page.rotation === 270;
  const dw = swap ? page.height : page.width;
  const dh = swap ? page.width : page.height;
  const k = Math.min(thumbW / dw, (thumbW * (THUMB_MAX_H / THUMB_W)) / dh);
  return { boxW: dw * k, boxH: dh * k, imgW: page.width * k, imgH: page.height * k };
}

const Thumb = React.memo(function Thumb(p: ThumbProps) {
  const { page, index } = p;
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = React.useState(false);
  const [url, setUrl] = React.useState<string | null>(null);
  const [failed, setFailed] = React.useState(false);
  const snap = React.useSyncExternalStore(subscribeSnapshots, () => getPageSnapshot(page.id), () => undefined);
  // An edited page shows the snapshot taken by its PageView (original raster + overlays); until one
  // exists, or when the rotation changed since, the original raster is the best we have.
  const snapUrl = p.sig && snap && snap.rotation === page.rotation ? snap.url : null;
  const g = geometry(page, p.thumbW);
  const tier = tierOf(p.thumbW);
  const itemH = g.boxH + LABEL_H;
  const srcIndex = page.source.type === 'pdf' ? page.source.index : -1;

  React.useEffect(() => {
    const el = ref.current;
    return el ? p.observe(el, setVisible) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.observe]);

  React.useEffect(() => {
    if (!visible || srcIndex < 0 || !p.engine) return;
    const ac = new AbortController();
    setFailed(false);
    loadThumb(p.docId, p.engine, srcIndex, page.width, tier, ac.signal)
      .then((u) => { if (!ac.signal.aborted) setUrl(u); })
      .catch(() => { if (!ac.signal.aborted) setFailed(true); });
    return () => ac.abort();
  }, [visible, srcIndex, p.engine, p.docId, page.width, tier]);

  const act = (e: React.MouseEvent, fn: () => void): void => { e.stopPropagation(); fn(); };
  const confirmDelete = (): void => {
    if (window.confirm(`Delete page ${index + 1}? You can undo this afterwards.`)) deletePage(index);
  };

  return (
    <div
      ref={ref}
      data-page-index={index}
      className={cn('group relative flex flex-col items-center', p.dragging && 'opacity-40')}
      style={{ height: itemH, marginBottom: GAP }}
      draggable
      onDragStart={(e) => p.onDragStart(index, e)}
      onDragOver={(e) => p.onDragOver(index, e)}
      onDrop={p.onDrop}
      onDragEnd={p.onDragEnd}
      onContextMenu={(e) => { e.preventDefault(); p.onMenu(index, e.clientX, e.clientY); }}
    >
      {p.dropMark && (
        <div className={cn('pointer-events-none absolute inset-x-0 z-10 h-0.5 rounded bg-primary', p.dropMark === 'before' ? '-top-[7px]' : '-bottom-[7px]')} />
      )}
      <div
        role="button"
        tabIndex={0}
        aria-label={`Go to page ${index + 1}`}
        aria-current={p.current ? 'page' : undefined}
        onClick={() => p.onSelect(index)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); p.onSelect(index); } }}
        className={cn(
          'relative shrink-0 cursor-pointer overflow-hidden rounded-md border bg-white shadow-sm transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-ring',
          p.current ? 'border-primary ring-2 ring-primary/40' : 'border-border hover:shadow-md',
        )}
        style={{ width: g.boxW, height: g.boxH }}
      >
        {visible && snapUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={snapUrl} alt="" draggable={false} className="absolute inset-0 size-full select-none object-fill" />
        )}
        {visible && !snapUrl && (
          <div
            className="absolute left-1/2 top-1/2 bg-white"
            style={{ width: g.imgW, height: g.imgH, transform: `translate(-50%, -50%) rotate(${page.rotation}deg)` }}
          >
            {url && srcIndex >= 0 && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt="" draggable={false} className="size-full select-none object-fill" />
            )}
            {srcIndex >= 0 && !url && !failed && <div className="size-full animate-pulse bg-muted" />}
            {failed && <div className="flex size-full items-center justify-center text-[10px] text-muted-foreground">Preview failed</div>}
          </div>
        )}
        <div className="absolute left-1 top-1 flex gap-1">
          {page.scanned && <span className="rounded bg-foreground/75 px-1 text-[9px] font-medium uppercase tracking-wide text-background">scanned</span>}
        </div>
        {p.edited && <span title="Edited" className="absolute bottom-1 right-1 size-2 rounded-full bg-primary ring-2 ring-white" />}
        <div className="absolute inset-x-0 top-0 hidden justify-end gap-0.5 bg-gradient-to-b from-black/30 to-transparent p-1 group-hover:flex">
          <button type="button" title="Rotate counter-clockwise" aria-label="Rotate counter-clockwise" onClick={(e) => act(e, () => rotatePage(index, -1))} className="rounded bg-background/90 p-1 text-foreground hover:bg-background"><RotateCcw className="size-3" /></button>
          <button type="button" title="Rotate clockwise" aria-label="Rotate clockwise" onClick={(e) => act(e, () => rotatePage(index, 1))} className="rounded bg-background/90 p-1 text-foreground hover:bg-background"><RotateCw className="size-3" /></button>
          <button type="button" title="Duplicate page" aria-label="Duplicate page" onClick={(e) => act(e, () => duplicatePage(index))} className="rounded bg-background/90 p-1 text-foreground hover:bg-background"><Copy className="size-3" /></button>
          <button type="button" title="Delete page" aria-label="Delete page" onClick={(e) => act(e, confirmDelete)} className="rounded bg-background/90 p-1 text-destructive hover:bg-background"><Trash2 className="size-3" /></button>
        </div>
      </div>
      <span className={cn('mt-1 text-xs tabular-nums', p.current ? 'font-semibold text-primary' : 'text-muted-foreground')}>{index + 1}</span>
    </div>
  );
});

/* --------------------------------------------------------------------- sidebar */

interface MenuState { index: number; x: number; y: number }

export function ThumbnailSidebar() {
  const pages = usePagesStore((s) => s.pages);
  const current = usePagesStore((s) => s.current);
  const elements = useElementsStore((s) => s.elements);
  const engine = useDocumentStore((s) => s.engine);
  const docId = useDocumentStore((s) => s.meta?.id ?? 'none');
  const thumbW = Math.max(80, useUiStore((s) => s.leftWidth) - 34);

  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const [menu, setMenu] = React.useState<MenuState | null>(null);
  const [dragFrom, setDragFrom] = React.useState<number | null>(null);
  const [insert, setInsert] = React.useState<number | null>(null); // 0..n insertion slot
  const insertRef = React.useRef<number | null>(null);
  const dragFromRef = React.useRef<number | null>(null);

  React.useEffect(() => { clearCacheExcept(docId); }, [docId]);

  const sigs = React.useMemo(() => overlaySignatures(elements), [elements]);
  React.useEffect(() => { pruneSnapshots(new Set(pages.map((p) => p.id))); }, [pages]);

  /* shared IntersectionObserver (mounts thumbnail content only near the viewport) */
  const observerRef = React.useRef<IntersectionObserver | null>(null);
  const callbacks = React.useRef(new Map<Element, (v: boolean) => void>());
  const pendingObserve = React.useRef<Element[]>([]);
  const ensureObserver = React.useCallback((): IntersectionObserver | null => {
    if (observerRef.current) return observerRef.current;
    if (typeof IntersectionObserver === 'undefined' || !scrollRef.current) return null;
    observerRef.current = new IntersectionObserver(
      (entries) => { for (const en of entries) callbacks.current.get(en.target)?.(en.isIntersecting); },
      { root: scrollRef.current, rootMargin: '500px 0px' },
    );
    return observerRef.current;
  }, []);
  const observe = React.useCallback<Observe>((el, cb) => {
    callbacks.current.set(el, cb);
    const io = ensureObserver();
    if (io) io.observe(el); else { pendingObserve.current.push(el); cb(true); }
    return () => { callbacks.current.delete(el); observerRef.current?.unobserve(el); };
  }, [ensureObserver]);
  React.useEffect(() => () => { observerRef.current?.disconnect(); observerRef.current = null; }, []);

  /* keep the current page in view */
  React.useEffect(() => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-page-index="${current}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [current, pages.length]);

  /* close context menu */
  React.useEffect(() => {
    if (!menu) return;
    const close = (): void => setMenu(null);
    const key = (e: KeyboardEvent): void => { if (e.key === 'Escape') setMenu(null); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', key);
    scrollRef.current?.addEventListener('scroll', close);
    const sc = scrollRef.current;
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', key);
      sc?.removeEventListener('scroll', close);
    };
  }, [menu]);

  const onSelect = React.useCallback((i: number) => goToPage(i), []);
  const onMenu = React.useCallback((i: number, x: number, y: number) => setMenu({ index: i, x, y }), []);

  const endDrag = React.useCallback(() => {
    dragFromRef.current = null; insertRef.current = null;
    setDragFrom(null); setInsert(null);
  }, []);

  const onDragStart = React.useCallback((i: number, e: React.DragEvent) => {
    dragFromRef.current = i;
    setDragFrom(i);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(i));
  }, []);

  const onDragOver = React.useCallback((i: number, e: React.DragEvent) => {
    if (dragFromRef.current === null) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const r = e.currentTarget.getBoundingClientRect();
    const slotIdx = e.clientY < r.top + r.height / 2 ? i : i + 1;
    if (insertRef.current !== slotIdx) { insertRef.current = slotIdx; setInsert(slotIdx); }
    // auto-scroll near the edges
    const sc = scrollRef.current;
    if (sc) {
      const sr = sc.getBoundingClientRect();
      if (e.clientY < sr.top + 40) sc.scrollTop -= 14;
      else if (e.clientY > sr.bottom - 40) sc.scrollTop += 14;
    }
  }, []);

  const onDrop = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    const from = dragFromRef.current;
    const slotIdx = insertRef.current;
    endDrag();
    if (from === null || slotIdx === null) return;
    const to = slotIdx > from ? slotIdx - 1 : slotIdx;
    if (to !== from) movePage(from, to);
  }, [endDrag]);

  const menuItem = (label: string, icon: React.ReactNode, fn: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => { setMenu(null); fn(); }}
      className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent [&_svg]:size-4', danger && 'text-destructive')}
    >
      {icon}{label}
    </button>
  );

  return (
    <aside className="flex h-full min-h-0 w-full flex-col bg-muted/30" aria-label="Page thumbnails">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-2">
        <div className="text-xs font-medium text-muted-foreground">
          Pages <span className="ml-1 rounded bg-secondary px-1.5 py-0.5 tabular-nums text-foreground">{pages.length}</span>
        </div>
        <Button variant="outline" size="xs" onClick={() => addBlankPage(usePagesStore.getState().current)} title="Add blank page after the current page" aria-label="Add blank page after the current page">
          <FilePlus2 /> Blank
        </Button>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-4 pt-3"
        onDragOver={(e) => { if (dragFromRef.current !== null) e.preventDefault(); }}
        onDrop={onDrop}
      >
        {pages.length === 0 && <p className="px-2 py-8 text-center text-xs text-muted-foreground">No pages</p>}
        {pages.map((page, i) => (
          <Thumb
            key={page.id}
            page={page}
            index={i}
            current={i === current}
            edited={sigs.has(page.id)}
            sig={sigs.get(page.id) ?? ''}
            docId={docId}
            thumbW={thumbW}
            engine={engine}
            dropMark={insert === i ? 'before' : insert === pages.length && i === pages.length - 1 ? 'after' : null}
            dragging={dragFrom === i}
            observe={observe}
            onSelect={onSelect}
            onMenu={onMenu}
            onDragStart={onDragStart}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onDragEnd={endDrag}
          />
        ))}
      </div>

      {menu && pages[menu.index] && (
        <div
          role="menu"
          className="fixed z-[95] min-w-[12rem] rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
          style={{ left: Math.min(menu.x, window.innerWidth - 210), top: Math.min(menu.y, window.innerHeight - 220) }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {menuItem('Rotate counter-clockwise', <RotateCcw />, () => rotatePage(menu.index, -1))}
          {menuItem('Rotate clockwise', <RotateCw />, () => rotatePage(menu.index, 1))}
          {menuItem('Duplicate page', <Copy />, () => duplicatePage(menu.index))}
          {menuItem('Add blank page after', <FilePlus2 />, () => addBlankPage(menu.index))}
          <div className="-mx-1 my-1 h-px bg-border" />
          {menuItem('Delete page', <Trash2 />, () => {
            if (pages.length <= 1) { useUiStore.getState().toast('error', 'A document needs at least one page.'); return; }
            if (window.confirm(`Delete page ${menu.index + 1}? You can undo this afterwards.`)) deletePage(menu.index);
          }, true)}
        </div>
      )}
    </aside>
  );
}
