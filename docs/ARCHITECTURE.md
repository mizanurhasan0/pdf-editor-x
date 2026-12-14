# Architecture

PDF Editor X separates three concerns that are easy to tangle in a PDF editor:

```
 ┌────────────────┐    ┌──────────────────────┐    ┌───────────────────┐
 │ RENDER engine  │    │   EDITING model      │    │  EXPORT engine    │
 │ (read-only)    │    │ (overlay, zustand)   │    │  (writes bytes)   │
 │ PDF.js         │    │ pages + elements     │    │ pdf-lib overlay   │
 │ src/engine/    │    │ src/types/editor.ts  │    │ src/engine/export │
 │   render       │    │ src/stores, editor/  │    │                   │
 └───────┬────────┘    └──────────┬───────────┘    └─────────┬─────────┘
         │ canvases, text blocks  │ snapshots                │ Uint8Array
         ▼                        ▼                          ▼
        Konva canvas  ◄──── React UI (components/) ────►  download
```

- **Render engine** (`RenderEngine` in `src/engine/render/types.ts`): draws original pages to canvases, extracts text blocks, samples pixels. Never modifies anything. Implementation: `pdfjs-engine.ts`.
- **Editing model**: the original PDF bytes are never mutated. The user's work is a list of `PageModel`s (order, user rotation, blank pages) and a flat list of `EditorElement`s (text, image, shape, drawing) tied to pages by `pageId`.
- **Export engine** (`ExportEngine` in `src/engine/export/engine.ts`): takes `{sourceBytes, pages, elements}` and returns a new PDF. The default `PdfLibOverlayEngine` draws overlays on top of the original pages. Another engine can be dropped in without touching the UI (see [ENGINES.md](ENGINES.md)).

## Coordinate spaces (`src/engine/coords.ts`)

```
 PDF user space            Base view (all elements stored here)      Display
 origin bottom-left        origin top-left, y down                   base view + user rotation
 y up, relative to the     = what PDF.js shows at zoom 1 with the    canvas px = display pt × zoom
 unrotated visible box     page's own /Rotate applied
 [x0,y0,x1,y1]

        viewToPdf / pdfToView                baseToDisplay / displayToBase
 PDF ◄────────────────────────► Base view ◄─────────────────────────► Display
      uses intrinsic /Rotate                 uses user rotation (0/90/180/270)
```

- Elements store an UNROTATED box (`x, y, width, height`) plus a clockwise `rotation` about the box centre, all in base-view points.
- The user's page rotation is a display transform plus a delta added to `/Rotate` at export (`/Rotate = intrinsic + user`), so overlays turn with the page.
- Export converts every point with `localToView` (element-local → base view) then `viewToPdf`. Text angles go through `viewAngleToPdf` because pdf-lib rotates counter-clockwise. `tests/export.test.ts` checks this end to end on the `/Rotate 90` sample by rendering the output and testing pixels.

## Stores (`src/stores`, zustand)

| Store | Holds |
| --- | --- |
| `document` | meta, original bytes, the RenderEngine, load status/error |
| `pages` | `PageModel[]` in output order, current page index |
| `elements` | `EditorElement[]` (array order = z-order) |
| `selection` | selected element ids |
| `history` | undo/redo snapshots |
| `textEdit` | id of the element being edited inline |
| `toolbar`, `view`, `ui`, `ocr` | tool + defaults, zoom/fit, dialogs/toasts/dirty flag, OCR progress |

**All mutations go through `src/editor/actions.ts`** (add/update/delete/duplicate/reorder/paste, page operations, export). Components never write to the pages/elements stores directly, which keeps history, selection and the dirty flag consistent.

## History

History entries are immutable snapshots `{label, pages, elements}` of the overlay model only. Because elements are replaced immutably, unchanged elements are shared by reference between snapshots, so an entry costs roughly one array. No PDF bytes are serialised per action. Entries recorded with the same coalescing key within one second (typing, nudging, slider drags) merge into one step; the stack is capped at 200. Undo/redo restore pages and elements together, drop selection ids that no longer exist and stop inline editing.

## Text editing: mask and redraw

PDF.js returns text runs. `engine/text/group.ts` turns them into **line-level blocks**: runs are put in base-view space, clustered by baseline, split at large gaps (table columns), font or size changes and overprint duplicates, then joined. Rotated runs become one block each. Fonts are mapped to the nearest bundled family by `fontmap.ts`.

Clicking a block calls `materializeBlock`, which creates a `TextElement` with an `origin` (`dirty: false`). Nothing is masked or exported until the user changes something; the first `updateElements` flips `dirty` to true. Colours are sampled from the rendered page (`engine/text/sample.ts`):

- **Mask colour**: the dominant (quantised) colour in a thin ring just outside the text box.
- **Text colour**: the mean of the interior pixels farthest from that background (the strongest ~12 %), black or white by default.

On export a dirty origin produces (1) a solid rectangle in `maskColor` over the original box (rotated with it, 0.75 pt padding), drawn before any other overlay of the page, then (2) the new text drawn with the shared layout code. Deleting an original block leaves a locked "removed" tombstone so that only its mask is exported.

`engine/text/layout.ts` (wrapping, alignment, justify, spacing, scripts) is shared by the canvas and the exporter; only the `measure` function differs (browser canvas vs. PDF font metrics) so what you see is close to what is exported.

## Export

`PdfLibOverlayEngine` always edits the source document in place (`export/pages.ts`): page reorder, delete, duplicate and blank pages happen inside the same `PDFDocument`, so outlines, forms and metadata survive; references to deleted pages are cleaned out and objects only they used are dropped. Optional input: `customFonts` (embedded subsets of user fonts) and `ocrBlocks` (invisible searchable text). Fonts come from `FontBook`: base-14 for Arial/Helvetica/Times/Courier, embedded subsets of bundled OFL fonts otherwise; Bengali runs always use Noto Sans Bengali, characters a face cannot encode fall back to Roboto, then DejaVu Sans. Vector shapes are built as paths in PDF space (y negated for pdf-lib's `drawSvgPath`).

### Annotations (`export/annotations.ts`)

Form fields are page annotations (`/Annots`), not content, so `embedPage` does not carry them and viewers would paint them above the mask. After the overlays are drawn, `applyRegionsToAnnotations` applies every moved, scaled, rotated or deleted region to the annotations of which at least half lies inside the region's source area (a part cut from a moved region takes its fields along; copies and unmoved regions change nothing):

- `/Rect` follows the region through the same `regionMap` + `viewToPdf` maths as the content, so pages with `/Rotate` and other pages work; the annotation moves between `/Annots` arrays and `/P` is updated.
- The stored look (`/AP`, every state of checkboxes and radio buttons) is rebuilt for scale/rotation: a new stream wraps the old content in a `cm` and `/BBox` becomes the transformed box. A stream pdf-lib cannot decode keeps its bytes and carries the transform in `/Matrix`.
- `/DA` font size and `/BS` width are scaled and `/MK /R` gets the turn, for viewers that redraw a field themselves (Preview does for text fields).
- A deleted area sets the hidden flags. Looks that several fields share are copied, never edited in place, and the objects the pass replaces are dropped.

It never calls `doc.getForm()` (that would make `save()` regenerate every appearance) and writes plain decimal numbers only (exponent notation is invalid PDF and makes Preview and Poppler drop the field).

## Lazy rendering and memory

- Pages and thumbnails are rendered on demand (thumbnails when scrolled into view); rendered canvases live in a small LRU, evicted canvases are shrunk to 0x0 so the browser frees them.
- Canvas size is capped (about 16 M pixels) by lowering the render scale.
- Text blocks are extracted per page on demand and cached.
- Thumbnails use low scales.
- The OCR worker is created on first use and terminated after 30 s of idleness.
- Original bytes are kept once; history never copies them.

## Build and delivery

- `next.config.mjs`: `reactStrictMode`, `compress`, no `X-Powered-By`, `optimizePackageImports` for lucide-react, and `canvas`/`encoding` aliased to `false` (PDF.js/Konva optional Node deps). `distDir` honours `NEXT_DIST_DIR` (default `.next`) so a production build can run next to `next dev`.
- `scripts/copy-assets.mjs` runs on `postinstall`, `predev` and `prebuild`. It is idempotent (overwrites in place, about 0.1 s when re-run) and copies the PDF.js worker/CMaps, fonts and Tesseract worker/core/data into the git-ignored `public/`.
- Caching headers: `/fonts`, `/pdfjs`, `/tesseract/lang` are `immutable` for one year; the PDF.js worker and the Tesseract worker/core (version-coupled, stable URLs) get 7 days plus stale-while-revalidate.
- Measured (Next 15.5.29): route `/` 551 kB / 654 kB first-load JS; shared 103 kB. The two largest eager chunks are fontkit (~329 kB gz) and pdf-lib (~202 kB gz), imported statically from `engine/export/fonts.ts` and `editor/open.ts`. Loading them with dynamic `import()` at export/open time would cut first load to roughly 120 kB. PDF.js, Konva and Tesseract are already lazy.
- Public assets total about 41 MB (Tesseract ~36 MB, PDF.js ~3.7 MB, fonts 1.9 MB) and are fetched only on demand.
