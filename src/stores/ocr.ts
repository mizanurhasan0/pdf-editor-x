import { create } from 'zustand';
import type { TextBlock } from '@/types/editor';

interface OcrState {
  /** OCR-recognised text blocks per page id (base-view points). Rendered like extracted blocks. */
  blocks: Record<string, TextBlock[]>;
  /** page id → progress 0..1 while running */
  running: Record<string, number>;
  setBlocks: (pageId: string, blocks: TextBlock[]) => void;
  setRunning: (pageId: string, p: number | null) => void;
}

export const useOcrStore = create<OcrState>((set) => ({
  blocks: {},
  running: {},
  setBlocks: (pageId, blocks) => set((s) => ({ blocks: { ...s.blocks, [pageId]: blocks } })),
  setRunning: (pageId, p) =>
    set((s) => {
      const running = { ...s.running };
      if (p === null) delete running[pageId]; else running[pageId] = p;
      return { running };
    }),
}));
