/** Local-only session storage in IndexedDB. Nothing leaves the device. */
import type { EditorElement, PageModel } from '@/types/editor';
import { useDocumentStore } from '@/stores/document';
import { usePagesStore } from '@/stores/pages';
import { useElementsStore } from '@/stores/elements';
import { useUiStore, type RecentDoc } from '@/stores/ui';
import { openBytes } from './open';
import { currentEntry, markSaved } from './actions';

const DB = 'pdfstudio';
const STORE = 'sessions';

interface SessionRecord {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  savedAt: number;
  bytes: Uint8Array;
  pages: PageModel[];
  elements: EditorElement[];
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(r.result);
      t.onerror = () => reject(t.error ?? new Error('IndexedDB error'));
      t.onabort = () => reject(t.error ?? new Error('IndexedDB aborted'));
    });
  } finally {
    db.close();
  }
}

const toRecent = (r: SessionRecord): RecentDoc => ({ id: r.id, name: r.name, size: r.size, pageCount: r.pageCount, savedAt: r.savedAt });

export async function loadRecents(): Promise<void> {
  try {
    const all = await tx<SessionRecord[]>('readonly', (s) => s.getAll() as IDBRequest<SessionRecord[]>);
    useUiStore.getState().set({ recents: all.map(toRecent).sort((a, b) => b.savedAt - a.savedAt) });
  } catch {
    useUiStore.getState().set({ recents: [] });
  }
}

export async function saveSession(): Promise<void> {
  const ui = useUiStore.getState();
  const { meta, bytes } = useDocumentStore.getState();
  if (!meta || !bytes) return;
  const entry = currentEntry();
  const rec: SessionRecord = {
    id: meta.id,
    name: meta.name,
    size: meta.size,
    pageCount: usePagesStore.getState().pages.length,
    savedAt: Date.now(),
    bytes,
    pages: usePagesStore.getState().pages,
    elements: useElementsStore.getState().elements,
  };
  try {
    await tx('readwrite', (s) => s.put(rec));
    const others = useUiStore.getState().recents.filter((r) => r.id !== rec.id);
    useUiStore.getState().set({ recents: [toRecent(rec), ...others] });
    markSaved(entry);
    ui.toast('success', 'Session saved on this device');
  } catch (e) {
    ui.toast('error', `Could not save session: ${(e as Error).message || 'storage unavailable'}`);
  }
}

export async function openRecent(id: string): Promise<void> {
  try {
    const rec = await tx<SessionRecord | undefined>('readonly', (s) => s.get(id) as IDBRequest<SessionRecord | undefined>);
    if (!rec) {
      useUiStore.getState().toast('error', 'That saved document no longer exists.');
      await loadRecents();
      return;
    }
    await openBytes(rec.bytes, rec.name, { pages: rec.pages, elements: rec.elements });
    // Keep the saved identity so re-saving overwrites the same entry.
    const m = useDocumentStore.getState().meta;
    if (m) useDocumentStore.getState().set({ meta: { ...m, id: rec.id } });
  } catch (e) {
    useUiStore.getState().toast('error', `Could not open saved document: ${(e as Error).message}`);
  }
}

export async function deleteRecent(id: string): Promise<void> {
  try {
    await tx('readwrite', (s) => s.delete(id));
  } catch { /* ignore */ }
  useUiStore.getState().set({ recents: useUiStore.getState().recents.filter((r) => r.id !== id) });
}
