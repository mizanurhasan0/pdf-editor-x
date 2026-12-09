import { create } from 'zustand';

interface SelectionState {
  /** Selected element ids (all on the same page). */
  ids: string[];
  select: (ids: string[]) => void;
  toggle: (id: string) => void;
  clear: () => void;
}

export const useSelectionStore = create<SelectionState>((set) => ({
  ids: [],
  select: (ids) => set({ ids }),
  toggle: (id) => set((s) => ({ ids: s.ids.includes(id) ? s.ids.filter((i) => i !== id) : [...s.ids, id] })),
  clear: () => set((s) => (s.ids.length ? { ids: [] } : s)),
}));
