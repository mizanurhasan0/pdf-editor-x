/**
 * Core editor model.
 *
 * COORDINATE CONVENTIONS (important — see src/engine/coords.ts):
 *  - All overlay geometry is stored in "base view" space: PDF points (1/72"),
 *    origin at the TOP-LEFT of the page as PDF.js shows it with the page's own
 *    intrinsic /Rotate applied, y pointing DOWN, zoom = 1.
 *  - The user's extra page rotation (rotate cw/ccw buttons) is a pure display
 *    transform plus a /Rotate delta at export time, so overlays rotate with the page.
 *  - Elements are described by their UNROTATED box (x, y, width, height) and a
 *    clockwise `rotation` in degrees about the box centre.
 */

export type Rotation = 0 | 90 | 180 | 270;

export type Tool =
  | 'select'
  | 'hand'
  | 'text-edit'
  | 'add-text'
  | 'image'
  | 'shape'
  | 'signature'
  | 'region'
  | 'pen'
  | 'eraser';

export type ShapeKind = 'rect' | 'rounded' | 'ellipse' | 'circle' | 'line' | 'arrow';

export type FontFamilyId =
  | 'Arial'
  | 'Helvetica'
  | 'Times New Roman'
  | 'Georgia'
  | 'Verdana'
  | 'Courier New'
  | 'Roboto'
  | 'Open Sans'
  | 'Lato'
  | 'Montserrat'
  | 'Noto Sans Bengali'
  /** A font file the user loaded (its registered name, e.g. "Brand (custom)"). */
  | (string & {});

export type TextAlign = 'left' | 'center' | 'right' | 'justify';
export type ScriptPos = 'normal' | 'sub' | 'super';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where an edited text element came from (an original PDF/OCR text block). */
export interface TextOrigin {
  blockId: string;
  kind: 'pdf' | 'ocr';
  /** Box of the original text in base-view points; it gets covered by `maskColor` once dirty. */
  bbox: Rect;
  /** Clockwise rotation of the original text (the box above is the unrotated box). */
  rotation: number;
  maskColor: string;
  originalText: string;
  /** Name of the original font as reported by PDF.js (may be an embedded subset). */
  originalFont?: string;
  /** False until the user changes anything: untouched blocks are never masked or re-written. */
  dirty: boolean;
  /** The user deleted the original text: only the mask is drawn/exported. */
  removed: boolean;
  /** Text that sits inside a moved region: `bbox` is where it appears now and the mask is drawn in z-order (over the region). */
  onTop?: boolean;
}

interface ElementBase {
  id: string;
  pageId: string;
  /** Top-left of the UNROTATED box, base-view points. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Clockwise degrees about the box centre. */
  rotation: number;
  opacity: number; // 0..1
  locked: boolean;
  name?: string;
}

export interface TextStyle {
  fontFamily: FontFamilyId;
  fontSize: number; // pt
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  script: ScriptPos;
  color: string; // #rrggbb
  align: TextAlign;
  lineHeight: number; // multiplier
  letterSpacing: number; // pt
  /** Highlight / background colour, null = none */
  background: string | null;
}

export interface TextElement extends ElementBase, TextStyle {
  type: 'text';
  text: string;
  /** When false the box width follows the text; when true text wraps inside `width`. */
  fixedWidth: boolean;
  origin?: TextOrigin;
}

export interface ImageElement extends ElementBase {
  type: 'image';
  /** data: URL (PNG/JPEG/WebP). */
  src: string;
  mime: string;
  naturalWidth: number;
  naturalHeight: number;
  keepAspect: boolean;
  isSignature?: boolean;
}

export interface ShapeElement extends ElementBase {
  type: 'shape';
  shape: ShapeKind;
  fill: string | null;
  stroke: string | null;
  strokeWidth: number;
  /** Corner radius for `rounded` (pt). */
  radius: number;
}

export interface DrawingElement extends ElementBase {
  type: 'drawing';
  /** Flat [x0,y0,x1,y1,…] relative to the element box at creation size (origW × origH). */
  points: number[];
  origW: number;
  origH: number;
  stroke: string;
  strokeWidth: number;
}

/**
 * A captured rectangular area of the original page (text AND graphics) that can be moved, scaled
 * and rotated as one piece. On export the area is re-embedded as VECTOR content from the original
 * page (not rasterised) and the old location is covered with `maskColor`.
 */
export interface RegionElement extends ElementBase {
  type: 'region';
  /** The captured area in base-view points (where it came from). */
  srcRect: Rect;
  /** PNG preview used on the canvas while the region is away from its source position. */
  src: string;
  maskColor: string;
  /** Copy mode: leave the original in place (no mask), i.e. duplicate the area. */
  keepOriginal: boolean;
  /** Deleted area: nothing is redrawn, the source area stays covered with `maskColor`. */
  removed?: boolean;
  /** Region captured from inside another moved region: the spot it came from (composite space) is covered instead of the source area. */
  /** Page the area was captured from (defaults to `pageId`); differs once the region is moved to another page. */
  srcPageId?: string;
  /** Page that `maskAt` refers to (defaults to the page the region was captured on). */
  maskPageId?: string;
  maskAt?: { x: number; y: number; width: number; height: number; rotation: number };
}

export type EditorElement = TextElement | ImageElement | ShapeElement | DrawingElement | RegionElement;
export type ElementType = EditorElement['type'];

/** An original text block extracted by the render engine (not editable until the user touches it). */
export interface TextBlock {
  id: string;
  kind: 'pdf' | 'ocr';
  text: string;
  /** Unrotated box in base-view points (rotate by `rotation` about its centre for the true position). */
  bbox: Rect;
  /** Distance from the top of `bbox` to the text baseline (local frame). */
  baselineOffset: number;
  fontSize: number;
  rotation: number;
  fontName?: string;
  family: FontFamilyId;
  bold: boolean;
  italic: boolean;
  /** True when the PDF reports the font program as embedded. */
  embedded?: boolean;
}

export type PageSource = { type: 'pdf'; index: number } | { type: 'blank' };

export interface PageModel {
  id: string;
  source: PageSource;
  /** Base-view size in points (rotation-free by the user, includes intrinsic /Rotate). */
  width: number;
  height: number;
  /** Extra clockwise rotation applied by the user. */
  rotation: Rotation;
  /** The page's own /Rotate (0/90/180/270). */
  intrinsicRotation: Rotation;
  /** [x0,y0,x1,y1] visible box in PDF user space (unrotated). */
  view: [number, number, number, number];
  /** Heuristic: little/no extractable text, probably a scan. */
  scanned?: boolean;
  ocr?: boolean;
}

export interface DocumentMeta {
  id: string;
  name: string;
  size: number;
  pageCount: number;
  createdAt: number;
}

export interface Guide {
  orientation: 'v' | 'h';
  position: number;
}
