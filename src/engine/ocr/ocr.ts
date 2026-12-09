import type { Worker as TessWorker } from 'tesseract.js';
import type { PageModel, TextBlock } from '@/types/editor';
import { useDocumentStore } from '@/stores/document';
import { useOcrStore } from '@/stores/ocr';
import { usePagesStore } from '@/stores/pages';

const RENDER_SCALE = 2;
const MIN_CONF = 30;
const IDLE_MS = 30_000;

let workerPromise: Promise<TessWorker> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let activeJobs = 0;
let progressCb: ((p: number) => void) | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function getWorker(): Promise<TessWorker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker('eng', 1, {
        workerPath: '/tesseract/worker.min.js',
        corePath: '/tesseract/core',
        langPath: '/tesseract/lang',
        gzip: true,
        logger: (m: { status: string; progress: number }) => {
          if (m.status === 'recognizing text') progressCb?.(m.progress);
        },
      });
    })();
    workerPromise.catch(() => { workerPromise = null; });
  }
  return workerPromise;
}

/** Terminate the shared OCR worker (call when the OCR dialog closes). */
export async function terminateOcrWorker(): Promise<void> {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  const p = workerPromise;
  workerPromise = null;
  if (!p) return;
  try { await (await p).terminate(); } catch { /* ignore */ }
}

function scheduleIdle(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { if (activeJobs === 0) void terminateOcrWorker(); }, IDLE_MS);
}

function abortError(): Error {
  const e = new Error('OCR cancelled');
  e.name = 'AbortError';
  return e;
}

export function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === 'AbortError';
}

export function runOcr(pageId: string, opts: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<TextBlock[]> {
  // Serialize jobs: one shared worker handles one page at a time.
  const job = queue.then(() => runOne(pageId, opts));
  queue = job.catch(() => undefined);
  return job;
}

async function runOne(pageId: string, opts: { signal?: AbortSignal; onProgress?: (p: number) => void }): Promise<TextBlock[]> {
  const { signal, onProgress } = opts;
  if (signal?.aborted) throw abortError();
  const page = usePagesStore.getState().pages.find((p) => p.id === pageId);
  if (!page) throw new Error('That page no longer exists.');
  if (page.source.type !== 'pdf') throw new Error('Blank pages have no scanned content to recognise.');
  const engine = useDocumentStore.getState().engine;
  if (!engine) throw new Error('No document is loaded.');

  const ocr = useOcrStore.getState();
  activeJobs++;
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  ocr.setRunning(pageId, 0);
  const report = (p: number): void => { ocr.setRunning(pageId, p); onProgress?.(p); };
  let aborted = false;
  const onAbort = (): void => { aborted = true; void terminateOcrWorker(); };
  signal?.addEventListener('abort', onAbort);
  try {
    const canvas = await engine.renderPage(page.source.index, RENDER_SCALE, signal);
    if (signal?.aborted) throw abortError();
    report(0.05);
    const worker = await getWorker();
    if (signal?.aborted) throw abortError();
    progressCb = (p) => report(0.05 + p * 0.95);
    let data;
    try {
      ({ data } = await worker.recognize(canvas));
    } catch (e) {
      if (aborted || signal?.aborted) throw abortError();
      throw e;
    }
    if (aborted || signal?.aborted) throw abortError();

    const blocks: TextBlock[] = [];
    let n = 0;
    const lines = data.lines ?? [];
    for (const line of lines) {
      const text = (line.text ?? '').replace(/\s+/g, ' ').trim();
      if (!text || line.confidence < MIN_CONF) continue;
      const { x0, y0, x1, y1 } = line.bbox;
      const x = x0 / RENDER_SCALE;
      const y = y0 / RENDER_SCALE;
      const width = Math.max(1, (x1 - x0) / RENDER_SCALE);
      const height = Math.max(1, (y1 - y0) / RENDER_SCALE);
      blocks.push({
        id: `ocr-${pageId}-${n++}`,
        kind: 'ocr',
        text,
        bbox: { x, y, width, height },
        baselineOffset: height * 0.8,
        fontSize: Math.min(72, Math.max(5, height * 0.8)),
        rotation: 0,
        family: 'Arial',
        bold: false,
        italic: false,
      });
    }
    useOcrStore.getState().setBlocks(pageId, blocks);
    const ps = usePagesStore.getState();
    ps.setPages(ps.pages.map((p: PageModel) => (p.id === pageId ? { ...p, ocr: true } : p)));
    onProgress?.(1);
    return blocks;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    progressCb = null;
    activeJobs--;
    useOcrStore.getState().setRunning(pageId, null);
    if (activeJobs === 0) scheduleIdle();
  }
}
