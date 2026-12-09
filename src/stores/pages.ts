import { create } from 'zustand';
import type { PageModel } from '@/types/editor';

interface PagesState {
  /** Pages in output order. */
  pages: PageModel[];
  /** Index (0-based) of the page currently in view. */
  current: number;
  setPages: (pages: PageModel[]) => void;
  setCurrent: (i: number) => void;
}

export const usePagesStore = create<PagesState>((set) => ({
  pages: [],
  current: 0,
  setPages: (pages) => set((s) => ({ pages, current: Math.min(s.current, Math.max(0, pages.length - 1)) })),
  setCurrent: (i) => set({ current: i }),
}));
