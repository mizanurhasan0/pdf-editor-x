import type { EditorElement, PageModel, TextBlock } from '@/types/editor';
import type { FontLoader } from './fonts';

export interface ExportInput {
  /** Original PDF bytes (null for a document made only of blank pages). */
  sourceBytes: Uint8Array | null;
  /** Pages in output order. */
  pages: PageModel[];
  /** All overlay elements; array order = z-order within each page. */
  elements: EditorElement[];
  fontLoader?: FontLoader;
  /** Base URL where bundled fonts are served (default "/fonts"). */
  fontBase?: string;
  title?: string;
  /**
   * Fonts the user loaded in the editor (.ttf/.otf/.woff/.woff2 bytes), keyed by the exact `fontFamily`
   * string of the text elements that use them. They are embedded (subset) on export. Families that
   * are missing here, or whose file cannot be read, are exported in Arial (see `onWarning`).
   */
  customFonts?: Record<string, Uint8Array>;
  /**
   * OCR results to add as an invisible, searchable text layer, keyed by PAGE MODEL id (`PageModel.id`).
   * Blocks the user edited or deleted (their text element is dirty/removed) are skipped, because the
   * edited text is drawn visibly instead. Nothing visible changes.
   */
  ocrBlocks?: Record<string, TextBlock[]>;
  /** Non-fatal problems (unreadable custom font, skipped invalid element). */
  onWarning?: (message: string) => void;
  onProgress?: (done: number, total: number) => void;
}

/**
 * The EXPORT engine contract. The default implementation writes overlays on top of the
 * original pages with pdf-lib. A future engine (e.g. one that rewrites content streams)
 * can implement the same interface — see docs/ENGINES.md.
 */
export interface ExportEngine {
  readonly id: string;
  readonly name: string;
  /** Honest description of what this engine can and cannot do, shown in the UI. */
  readonly capabilities: { replacesOriginalText: boolean; description: string };
  export(input: ExportInput): Promise<Uint8Array>;
}

export class ExportError extends Error {
  constructor(public code: 'encrypted' | 'parse' | 'font' | 'image' | 'unknown', message: string) {
    super(message);
    this.name = 'ExportError';
  }
}
