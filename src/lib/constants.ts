import type { FontFamilyId } from '@/types/editor';

export const MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MB
export const WARN_FILE_BYTES = 40 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4;
export const PAGE_GAP = 24; // px between pages in the workspace
export const COMMON_FONT_SIZES = [6, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72, 96];
export const DEFAULT_PAGE = { width: 595.28, height: 841.89 }; // A4

export interface FontOption {
  id: FontFamilyId;
  /** CSS font-family stack used to draw in the editor. */
  css: string;
  group: 'system' | 'bundled';
}

/** Order = order shown in the font menu. */
export const FONT_OPTIONS: FontOption[] = [
  { id: 'Arial', css: 'Arial, "Helvetica Neue", Helvetica, sans-serif', group: 'system' },
  { id: 'Helvetica', css: '"Helvetica Neue", Helvetica, Arial, sans-serif', group: 'system' },
  { id: 'Times New Roman', css: '"Times New Roman", Times, serif', group: 'system' },
  { id: 'Georgia', css: 'Georgia, Gelasio, "Times New Roman", serif', group: 'system' },
  { id: 'Verdana', css: 'Verdana, "DejaVu Sans", Geneva, sans-serif', group: 'system' },
  { id: 'Courier New', css: '"Courier New", Courier, monospace', group: 'system' },
  { id: 'Roboto', css: 'Roboto, Arial, sans-serif', group: 'bundled' },
  { id: 'Open Sans', css: '"Open Sans", Arial, sans-serif', group: 'bundled' },
  { id: 'Lato', css: 'Lato, Arial, sans-serif', group: 'bundled' },
  { id: 'Montserrat', css: 'Montserrat, Arial, sans-serif', group: 'bundled' },
  { id: 'Noto Sans Bengali', css: '"Noto Sans Bengali", "Bangla Sangam MN", sans-serif', group: 'bundled' },
];

/** CSS stack for a family, always ending with the bundled Bengali font so Bangla text renders everywhere. */
export const fontCss = (id: FontFamilyId): string => {
  const known = FONT_OPTIONS.find((f) => f.id === id);
  return `${known ? known.css : `"${id.replace(/"/g, '')}", Arial, sans-serif`}, "Noto Sans Bengali"`;
};

/** Bengali block + joiners; such runs are always drawn with Noto Sans Bengali. */
export const BENGALI_RE = /[ঀ-৿‌‍]/;

export const DEFAULT_COLORS = ['#000000', '#374151', '#dc2626', '#ea580c', '#ca8a04', '#16a34a', '#0891b2', '#2563eb', '#7c3aed', '#db2777', '#ffffff'];
