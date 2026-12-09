import type { PageModel, TextBlock, Rect } from '@/types/editor';

export interface RenderOptions {
  priority?: 'high' | 'low';
  /** Default true. */
  cache?: boolean;
}

/** Static facts about a source page, expressed in the editor's coordinate conventions. */
export type SourcePageInfo = Pick<PageModel, 'width' | 'height' | 'view' | 'intrinsicRotation'> & {
  /** Number of visible characters PDF.js could extract (0 → likely a scan). */
  charCount: number;
};

/**
 * The RENDERING engine contract. The editor only talks to this interface so a different
 * renderer (PDFium, MuPDF…) can replace PDF.js later without touching editing code.
 */
export interface RenderEngine {
  readonly pageCount: number;
  getPageInfo(index: number): Promise<SourcePageInfo>;
  /**
   * Render page `index` (0-based) with the intrinsic rotation at `scale` canvas px per point.
   * With `cache: false` the caller OWNS the returned canvas (the engine keeps no reference to it);
   * otherwise the canvas is shared and may be shrunk to 0x0 by the engine's LRU at any time.
   * `priority: 'low'` (thumbnails, prefetch) yields to `'high'` (the visible page).
   */
  renderPage(index: number, scale: number, signal?: AbortSignal, opts?: RenderOptions): Promise<HTMLCanvasElement>;
  /** Extract line-level text blocks (cached). */
  getTextBlocks(index: number): Promise<TextBlock[]>;
  /** Sample background + text colour for the region of `bbox` (base-view points). */
  sampleRegion(index: number, bbox: Rect): Promise<{ background: string; text: string }>;
  destroy(): Promise<void>;
}

export class PdfLoadError extends Error {
  constructor(
    public code: 'password' | 'invalid' | 'corrupt' | 'unsupported' | 'memory' | 'unknown',
    message: string,
  ) {
    super(message);
    this.name = 'PdfLoadError';
  }
}
