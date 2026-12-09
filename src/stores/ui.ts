import { create } from 'zustand';

export interface Toast { id: number; kind: 'info' | 'error' | 'success'; text: string }

export interface RecentDoc { id: string; name: string; size: number; pageCount: number; savedAt: number }

interface UiState {
  dark: boolean;
  leftOpen: boolean;
  /** Width of the page-thumbnail sidebar in px (drag its edge to resize). */
  leftWidth: number;
  rightOpen: boolean;
  signatureOpen: boolean;
  ocrOpen: boolean;
  shortcutsOpen: boolean;
  exporting: boolean;
  dirty: boolean;
  toasts: Toast[];
  recents: RecentDoc[];
  set: (p: Partial<UiState>) => void;
  toast: (kind: Toast['kind'], text: string) => void;
  dismissToast: (id: number) => void;
}

let n = 0;
export const useUiStore = create<UiState>((set, get) => ({
  dark: false, leftOpen: true, leftWidth: 192, rightOpen: true, signatureOpen: false, ocrOpen: false, shortcutsOpen: false,
  exporting: false, dirty: false, toasts: [], recents: [],
  set: (p) => set(p),
  toast: (kind, text) => {
    const id = ++n;
    set({ toasts: [...get().toasts, { id, kind, text }] });
    setTimeout(() => get().dismissToast(id), kind === 'error' ? 8000 : 3500);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
