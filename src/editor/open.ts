/** Opening / closing documents: validate → read → check → render engine → populate stores. */
import type { EditorElement, PageModel } from '@/types/editor';
import { useDocumentStore } from '@/stores/document';
import { usePagesStore } from '@/stores/pages';
import { useElementsStore } from '@/stores/elements';
import { useSelectionStore } from '@/stores/selection';
import { useTextEditStore } from '@/stores/textEdit';
import { useOcrStore } from '@/stores/ocr';
import { useViewStore } from '@/stores/view';
import { useToolbarStore } from '@/stores/toolbar';
import { useUiStore } from '@/stores/ui';
import type { PdfJsRenderEngine } from '@/engine/render/pdfjs-engine';
import { PdfLoadError } from '@/engine/render/types';
import { resetHistory } from './actions';
import { validatePdfFile } from './validate';
import { WARN_FILE_BYTES } from '@/lib/constants';
import { formatBytes, uid } from '@/lib/utils';

class OpenError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const PASSWORD_MSG = 'This PDF is password-protected. Remove the password first (for example, open it in your PDF viewer and save/print a copy without a password), then try again.';

function fail(e: unknown): void {
  let code = 'unknown';
  let message = 'Something went wrong while opening this file.';
  if (e instanceof OpenError) { code = e.code; message = e.message; }
  else if (e instanceof PdfLoadError) {
    code = e.code === 'invalid' ? 'corrupt' : e.code;
    message = e.code === 'password' ? PASSWORD_MSG : e.message || message;
  } else if (e instanceof Error && e.message) message = e.message;
  useDocumentStore.getState().set({ status: 'error', error: message, errorCode: code, progress: 0, stage: '' });
}

/** Tear down the current document and reset every editor store. */
let generation = 0;

export function closeDocument(): void {
  generation++;
  const prev = useDocumentStore.getState().engine;
  if (prev) void prev.destroy().catch(() => undefined);
  useDocumentStore.getState().reset();
  usePagesStore.getState().setPages([]);
  usePagesStore.getState().setCurrent(0);
  useElementsStore.getState().setElements([]);
  useSelectionStore.getState().clear();
  useTextEditStore.getState().stop();
  const ocr = useOcrStore.getState();
  for (const id of Object.keys(ocr.blocks)) ocr.setBlocks(id, []);
  for (const id of Object.keys(ocr.running)) ocr.setRunning(id, null);
  useUiStore.getState().set({ dirty: false });
}

async function readFile(file: File): Promise<Uint8Array> {
  const doc = useDocumentStore.getState();
  const out = new Uint8Array(file.size);
  let off = 0;
  const reader = file.stream().getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (off + value.length > out.length) throw new OpenError('corrupt', 'The file changed while it was being read.');
    out.set(value, off);
    off += value.length;
    doc.set({ progress: 0.05 + 0.3 * (off / Math.max(1, file.size)), stage: `Reading file… ${formatBytes(off)} of ${formatBytes(file.size)}` });
  }
  return off === out.length ? out : out.subarray(0, off);
}

async function buildPages(engine: PdfJsRenderEngine): Promise<PageModel[]> {
  const n = engine.pageCount;
  const pages: PageModel[] = new Array<PageModel>(n);
  const CONC = 4;
  let next = 0;
  let done = 0;
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= n) return;
      const info = await engine.getPageInfo(i);
      pages[i] = {
        id: uid('pg_'),
        source: { type: 'pdf', index: i },
        width: info.width,
        height: info.height,
        rotation: 0,
        intrinsicRotation: info.intrinsicRotation,
        view: info.view,
        scanned: info.charCount < 5,
      };
      done++;
      useDocumentStore.getState().set({ progress: 0.7 + 0.28 * (done / n), stage: `Preparing pages… ${done} of ${n}` });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONC, n) }, worker));
  return pages;
}

export async function openBytes(bytes: Uint8Array, name: string, restore?: { pages: PageModel[]; elements: EditorElement[] }): Promise<void> {
  closeDocument();
  const mine = generation;
  const stale = (): boolean => mine !== generation;
  const doc = useDocumentStore.getState();
  doc.set({ status: 'loading', progress: 0.4, stage: 'Checking document…', error: null, errorCode: null });
  try {
    // Heavy libraries are loaded on first open so the home screen stays light.
    const [{ PDFDocument }, { PdfJsRenderEngine }] = await Promise.all([import('pdf-lib'), import('@/engine/render/pdfjs-engine')]);
    try {
      await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/encrypt/i.test(msg)) throw new OpenError('password', PASSWORD_MSG);
      throw new OpenError('corrupt', 'This PDF appears to be damaged or is not a valid PDF, so it could not be opened.');
    }
    doc.set({ progress: 0.5, stage: 'Starting renderer…' });
    if (stale()) return;
    const engine = await PdfJsRenderEngine.open(bytes);
    if (stale()) { void engine.destroy().catch(() => undefined); return; }
    let pages: PageModel[];
    try {
      doc.set({ progress: 0.7, stage: 'Preparing pages…' });
      pages = restore?.pages?.length ? restore.pages : await buildPages(engine);
    } catch (e) {
      void engine.destroy().catch(() => undefined);
      throw e;
    }
    if (stale()) { void engine.destroy().catch(() => undefined); return; }
    useDocumentStore.getState().set({
      meta: { id: uid('doc_'), name, size: bytes.length, pageCount: pages.length, createdAt: Date.now() },
      bytes,
      engine,
      status: 'ready',
      progress: 1,
      stage: '',
      error: null,
      errorCode: null,
    });
    usePagesStore.getState().setCurrent(0);
    usePagesStore.getState().setPages(pages);
    useElementsStore.getState().setElements(restore?.elements ?? []);
    useSelectionStore.getState().clear();
    useTextEditStore.getState().stop();
    resetHistory();
    useViewStore.getState().setFit('width');
    useToolbarStore.getState().setTool('select');
    useUiStore.getState().set({ dirty: false });
  } catch (e) {
    if (!stale()) fail(e);
  }
}

export async function openPdfFile(file: File): Promise<void> {
  closeDocument();
  const doc = useDocumentStore.getState();
  doc.set({ status: 'loading', progress: 0.02, stage: 'Validating file…', error: null, errorCode: null });
  try {
    const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
    const v = validatePdfFile({ name: file.name, type: file.type, size: file.size }, head);
    if (!v.ok) throw new OpenError('invalid', v.message);
    if (file.size > WARN_FILE_BYTES) useUiStore.getState().toast('info', `Large file (${formatBytes(file.size)}). Opening may take a moment.`);
    const bytes = await readFile(file);
    await openBytes(bytes, file.name);
  } catch (e) {
    fail(e);
  }
}

export async function openPdfUrl(url: string, name: string): Promise<void> {
  closeDocument();
  useDocumentStore.getState().set({ status: 'loading', progress: 0.05, stage: 'Loading sample…', error: null, errorCode: null });
  try {
    const res = await fetch(url);
    if (!res.ok) throw new OpenError('network', `Could not load ${name} (HTTP ${res.status}).`);
    const buf = new Uint8Array(await res.arrayBuffer());
    const v = validatePdfFile({ name, type: 'application/pdf', size: buf.length }, buf.subarray(0, 1024));
    if (!v.ok) throw new OpenError('invalid', v.message);
    await openBytes(buf, name);
  } catch (e) {
    fail(e);
  }
}
