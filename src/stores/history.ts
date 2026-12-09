import { create } from 'zustand';
import type { EditorElement, PageModel } from '@/types/editor';

export interface Snapshot {
  label: string;
  pages: PageModel[];
  elements: EditorElement[];
}

/**
 * Structured history: each entry is an immutable snapshot of the overlay model
 * (pages + elements). Unchanged elements are shared by reference between snapshots, so
 * entries are cheap — we never serialise a PDF per action.
 */
interface HistoryState {
  entries: Snapshot[];
  index: number;
  lastKey: string | null;
  lastAt: number;
  reset: (initial: Snapshot) => void;
  record: (snap: Snapshot, coalesceKey?: string) => void;
  undo: () => Snapshot | null;
  redo: () => Snapshot | null;
}

const LIMIT = 200;
const COALESCE_MS = 1000;

export const useHistoryStore = create<HistoryState>((set, get) => ({
  entries: [],
  index: -1,
  lastKey: null,
  lastAt: 0,
  reset: (initial) => set({ entries: [initial], index: 0, lastKey: null, lastAt: 0 }),
  record: (snap, key) => {
    const { entries, index, lastKey, lastAt } = get();
    const now = Date.now();
    const base = entries.slice(0, index + 1);
    if (key && key === lastKey && now - lastAt < COALESCE_MS && base.length > 1) {
      base[base.length - 1] = snap; // merge into previous entry (typing, nudging, sliders)
      set({ entries: base, index: base.length - 1, lastAt: now });
      return;
    }
    base.push(snap);
    const trimmed = base.length > LIMIT ? base.slice(base.length - LIMIT) : base;
    set({ entries: trimmed, index: trimmed.length - 1, lastKey: key ?? null, lastAt: now });
  },
  undo: () => {
    const { entries, index } = get();
    if (index <= 0) return null;
    set({ index: index - 1, lastKey: null });
    return entries[index - 1];
  },
  redo: () => {
    const { entries, index } = get();
    if (index >= entries.length - 1) return null;
    set({ index: index + 1, lastKey: null });
    return entries[index + 1];
  },
}));
