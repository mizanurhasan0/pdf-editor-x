import { create } from 'zustand';
import type { EditorElement } from '@/types/editor';

interface ElementsState {
  /** Array order = z-order (later = on top) within a page. */
  elements: EditorElement[];
  setElements: (e: EditorElement[]) => void;
}

export const useElementsStore = create<ElementsState>((set) => ({
  elements: [],
  setElements: (elements) => set({ elements }),
}));
