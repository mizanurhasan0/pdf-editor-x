/**
 * PDF.js implementation of {@link RenderEngine}. Browser only.
 *
 * Memory policy: rendered page canvases are cached in a small LRU; evicted canvases are
 * shrunk to 0×0 so the browser can free their backing store.
 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { Rect, TextBlock } from '@/types/editor';
import { analyzeRegion } from '@/engine/text/sample';
import { buildBlocks, countChars, type FontDetails, type RawTextItem } from '@/engine/text/group';
import { PdfLoadError, type RenderEngine, type RenderOptions, type SourcePageInfo } from './types';

type PdfJs = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((m) => {
      // Worker, CMaps and standard fonts are served from /public (no CDN).
      m.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
      return m;
    });
  }
  return pdfjsPromise;
}

const MAX_CANVAS_PIXELS = 16_000_000;

/** LRU of shared canvases bounded by entry count AND total pixels (evicted canvases are shrunk to 0x0). */
class CanvasLru {
  private map = new Map<string, HTMLCanvasElement>();
  private pixels = 0;
  constructor(private limit: number, private maxPixels: number) {}
  get(key: string): HTMLCanvasElement | undefined {
    const v = this.map.get(key);
    if (v) { this.map.delete(key); this.map.set(key, v); }
    return v;
  }
  set(key: string, c: HTMLCanvasElement): void {
    this.map.set(key, c);
    this.pixels += c.width * c.height;
    while (this.map.size > 1 && (this.map.size > this.limit || this.pixels > this.maxPixels)) {
      const oldest = this.map.keys().next().value as string;
      const old = this.map.get(oldest);
      this.map.delete(oldest);
      if (old) { this.pixels -= old.width * old.height; old.width = 0; old.height = 0; } // release backing store
    }
  }
  clear(): void {
    for (const c of this.map.values()) { c.width = 0; c.height = 0; }
    this.map.clear();
    this.pixels = 0;
  }
}

/** Runs render jobs with bounded concurrency; high priority first, FIFO inside a priority. */
class RenderQueue {
  private active = 0;
  private high: Array<() => void> = [];
  private low: Array<() => void> = [];
  constructor(private concurrency: number) {}
  run<T>(priority: 'high' | 'low', job: () => Promise<T>): { promise: Promise<T>; cancel: () => boolean } {
    let start!: () => void;
    let cancelled = false;
    let started = false;
    let rejectFn!: (e: unknown) => void;
    const promise = new Promise<T>((resolve, reject) => {
      rejectFn = reject;
      start = () => {
        started = true;
        this.active++;
        job().then(resolve, reject).finally(() => { this.active--; this.pump(); });
      };
    });
    (priority === 'high' ? this.high : this.low).push(() => { if (!cancelled) start(); });
    this.pump();
    const cancel = () => {
      if (started) return false;
      cancelled = true;
      rejectFn(new DOMException('Render cancelled', 'AbortError'));
      return true;
    };
    return { promise, cancel };
  }
  private pump(): void {
    while (this.active < this.concurrency) {
      const next = this.high.shift() ?? this.low.shift();
      if (!next) return;
      next();
    }
  }
}

interface Inflight { promise: Promise<HTMLCanvasElement>; waiters: number; abort: () => void }

export class PdfJsRenderEngine implements RenderEngine {
  private pages = new Map<number, Promise<PDFPageProxy>>();
  private infos = new Map<number, Promise<SourcePageInfo>>();
  private blocks = new Map<number, Promise<TextBlock[]>>();
  private cache = new CanvasLru(8, 40_000_000);
  private queue = new RenderQueue(2);
  private inflight = new Map<string, Inflight>();

  private constructor(private doc: PDFDocumentProxy) {}

  get pageCount(): number { return this.doc.numPages; }

  /** @param data PDF bytes. A copy is made because PDF.js transfers the buffer to its worker. */
  static async open(data: Uint8Array, password?: string): Promise<PdfJsRenderEngine> {
    const pdfjs = await loadPdfJs();
    try {
      const task = pdfjs.getDocument({
        data: data.slice(),
        password,
        cMapUrl: '/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdfjs/standard_fonts/',
        isEvalSupported: false, // no eval: safer + CSP friendly
        enableXfa: false,
      });
      const doc = await task.promise;
      return new PdfJsRenderEngine(doc);
    } catch (e) {
      throw mapPdfError(e);
    }
  }

  private page(index: number): Promise<PDFPageProxy> {
    let p = this.pages.get(index);
    if (!p) { p = this.doc.getPage(index + 1); this.pages.set(index, p); }
    return p;
  }

  getPageInfo(index: number): Promise<SourcePageInfo> {
    let p = this.infos.get(index);
    if (!p) {
      p = (async () => {
        const page = await this.page(index);
        const vp = page.getViewport({ scale: 1 });
        const view = page.view as [number, number, number, number];
        let charCount = 0;
        try {
          const tc = await page.getTextContent();
          charCount = countChars(tc.items.filter((i): i is typeof i & { str: string } => 'str' in i));
        } catch { /* leave 0 */ }
        return {
          width: vp.width,
          height: vp.height,
          view,
          intrinsicRotation: (((page.rotate % 360) + 360) % 360) as SourcePageInfo['intrinsicRotation'],
          charCount,
        };
      })();
      this.infos.set(index, p);
    }
    return p;
  }

  async renderPage(index: number, scale: number, signal?: AbortSignal, opts: RenderOptions = {}): Promise<HTMLCanvasElement> {
    const page = await this.page(index);
    const vp1 = page.getViewport({ scale: 1 });
    // Cap the pixel count so very high zoom on big pages cannot exhaust memory.
    const maxScale = Math.sqrt(MAX_CANVAS_PIXELS / (vp1.width * vp1.height));
    const s = Math.max(0.1, Math.min(scale, maxScale));
    const shared = opts.cache !== false;
    const priority = opts.priority ?? 'high';
    const key = `${index}@${s.toFixed(3)}`;
    if (signal?.aborted) throw new DOMException('Render aborted', 'AbortError');

    if (!shared) {
      const d = this.draw(page, s, signal, priority);
      signal?.addEventListener('abort', () => { d.cancel(); }, { once: true });
      return d.promise;
    }

    const hit = this.cache.get(key);
    if (hit && hit.width > 0) return hit;
    // Share one in-flight render between callers of the same page/scale; cancel it when nobody waits any more.
    let job = this.inflight.get(key);
    if (!job) {
      const ac = new AbortController();
      const drawn = this.draw(page, s, ac.signal, priority);
      const created: Inflight = {
        waiters: 0,
        abort: () => { ac.abort(); drawn.cancel(); },
        promise: drawn.promise.then((c) => { this.cache.set(key, c); return c; }).finally(() => { if (this.inflight.get(key) === created) this.inflight.delete(key); }),
      };
      created.promise.catch(() => undefined);
      this.inflight.set(key, created);
      job = created;
    }
    const mine = job;
    mine.waiters++;
    let left = false;
    const leave = () => { if (!left) { left = true; if (--mine.waiters <= 0) mine.abort(); } };
    return new Promise<HTMLCanvasElement>((resolve, reject) => {
      const onAbort = () => { leave(); reject(new DOMException('Render aborted', 'AbortError')); };
      signal?.addEventListener('abort', onAbort, { once: true });
      mine.promise.then(
        (c) => { signal?.removeEventListener('abort', onAbort); left = true; resolve(c); },
        (e) => { signal?.removeEventListener('abort', onAbort); left = true; reject(e); },
      );
    });
  }

  /** Paint `page` at scale `s` into a fresh canvas (queued, cancellable while queued or running). */
  private draw(page: PDFPageProxy, s: number, signal: AbortSignal | undefined, priority: 'high' | 'low'): { promise: Promise<HTMLCanvasElement>; cancel: () => boolean } {
    return this.queue.run(priority, async () => {
      if (signal?.aborted) throw new DOMException('Render aborted', 'AbortError');
      const viewport = page.getViewport({ scale: s });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
      if (!ctx) throw new PdfLoadError('memory', 'Could not allocate a canvas (browser out of memory?)');
      const task = page.render({ canvasContext: ctx, viewport });
      const onAbort = () => task.cancel();
      signal?.addEventListener('abort', onAbort);
      try {
        await task.promise;
      } catch (e) {
        canvas.width = 0;
        canvas.height = 0;
        throw e;
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
      return canvas;
    });
  }

  getTextBlocks(index: number): Promise<TextBlock[]> {
    let p = this.blocks.get(index);
    if (!p) {
      p = (async () => {
        const page = await this.page(index);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const items = tc.items.filter((i): i is typeof i & { str: string } => 'str' in i) as unknown as RawTextItem[];
        // Make sure PDF.js has loaded the fonts so commonObjs can tell us their real names.
        try { await page.getOperatorList(); } catch { /* font info is best effort */ }
        const fonts: Record<string, FontDetails> = {};
        for (const name of new Set(items.map((i) => i.fontName))) {
          const style = (tc.styles as Record<string, { ascent?: number; descent?: number; fontFamily?: string }>)[name] ?? {};
          const details: FontDetails = { ascent: style.ascent, descent: style.descent };
          try {
            if (page.commonObjs.has(name)) {
              const f = page.commonObjs.get(name) as {
                name?: string; bold?: boolean; italic?: boolean; isSerifFont?: boolean; isMonospace?: boolean; missingFile?: boolean;
              };
              details.name = f.name;
              details.bold = f.bold || undefined;
              details.italic = f.italic || undefined;
              details.serif = f.isSerifFont;
              details.mono = f.isMonospace;
              details.embedded = f.missingFile === undefined ? undefined : !f.missingFile;
            }
          } catch { /* ignore */ }
          if (!details.serif && style.fontFamily) details.serif = /serif/i.test(style.fontFamily) && !/sans/i.test(style.fontFamily);
          if (!details.mono && style.fontFamily) details.mono = /monospace/i.test(style.fontFamily);
          fonts[name] = details;
        }
        return buildBlocks(items, vp.transform, fonts, `p${index}`);
      })().catch((e) => { this.blocks.delete(index); throw e; });
      this.blocks.set(index, p);
    }
    return p;
  }

  async sampleRegion(index: number, bbox: Rect): Promise<{ background: string; text: string }> {
    const SCALE = 2;
    const canvas = await this.renderPage(index, SCALE);
    const info = await this.getPageInfo(index);
    const k = canvas.width / info.width;
    const pad = 3;
    const x = Math.max(0, Math.floor(bbox.x * k) - pad);
    const y = Math.max(0, Math.floor(bbox.y * k) - pad);
    const w = Math.min(canvas.width - x, Math.ceil(bbox.width * k) + pad * 2);
    const h = Math.min(canvas.height - y, Math.ceil(bbox.height * k) + pad * 2);
    if (w <= pad * 2 || h <= pad * 2) return { background: '#ffffff', text: '#000000' };
    const ctx = canvas.getContext('2d');
    if (!ctx) return { background: '#ffffff', text: '#000000' };
    return analyzeRegion(ctx.getImageData(x, y, w, h).data, w, h, pad);
  }

  async destroy(): Promise<void> {
    this.cache.clear();
    for (const j of this.inflight.values()) j.abort();
    this.inflight.clear();
    this.pages.clear();
    this.infos.clear();
    this.blocks.clear();
    await this.doc.destroy();
  }
}

function mapPdfError(e: unknown): PdfLoadError {
  const err = e as { name?: string; message?: string };
  switch (err?.name) {
    case 'PasswordException':
      return new PdfLoadError('password', 'This PDF is password protected.');
    case 'InvalidPDFException':
      return new PdfLoadError('invalid', 'This file is not a valid PDF document.');
    case 'MissingPDFException':
      return new PdfLoadError('invalid', 'The PDF could not be found.');
    case 'FormatError':
    case 'UnexpectedResponseException':
      return new PdfLoadError('corrupt', 'The PDF appears to be corrupted.');
    default:
      if (/memory|allocation/i.test(err?.message ?? '')) return new PdfLoadError('memory', 'The browser ran out of memory opening this PDF.');
      return new PdfLoadError('unknown', err?.message ? `Could not open PDF: ${err.message}` : 'Could not open this PDF.');
  }
}
