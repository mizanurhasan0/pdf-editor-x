import { create } from 'zustand';
import { MAX_ZOOM, MIN_ZOOM } from '@/lib/constants';
import { clamp } from '@/lib/utils';

export type FitMode = 'page' | 'width' | 'custom';

interface ViewState {
  zoom: number;
  fit: FitMode;
  /** Workspace viewport size in px, reported by the workspace (used for fit calculations). */
  viewport: { width: number; height: number };
  /** Set by thumbnails / navigation: workspace scrolls this page index into view, then clears it. */
  scrollToPage: number | null;
  setZoom: (z: number, fit?: FitMode) => void;
  setFit: (f: FitMode) => void;
  setViewport: (v: { width: number; height: number }) => void;
  requestScrollTo: (i: number | null) => void;
}

export const useViewStore = create<ViewState>((set) => ({
  zoom: 1,
  fit: 'width',
  viewport: { width: 1000, height: 700 },
  scrollToPage: null,
  // Setters bail out when nothing changes so subscribers (every page) are not re-rendered for no reason.
  setZoom: (z, fit = 'custom') => set((s) => {
    const zoom = clamp(z, MIN_ZOOM, MAX_ZOOM);
    return zoom === s.zoom && fit === s.fit ? s : { zoom, fit };
  }),
  setFit: (fit) => set((s) => (s.fit === fit ? s : { fit })),
  setViewport: (viewport) => set((s) => (s.viewport.width === viewport.width && s.viewport.height === viewport.height ? s : { viewport })),
  requestScrollTo: (scrollToPage) => set((s) => (s.scrollToPage === scrollToPage ? s : { scrollToPage })),
}));
