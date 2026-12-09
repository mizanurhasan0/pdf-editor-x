import { create } from 'zustand';

interface TextEditState {
  /** Id of the text element being edited inline (textarea overlay), or null. */
  editingId: string | null;
  start: (id: string) => void;
  stop: () => void;
}

export const useTextEditStore = create<TextEditState>((set) => ({
  editingId: null,
  start: (editingId) => set({ editingId }),
  stop: () => set({ editingId: null }),
}));
