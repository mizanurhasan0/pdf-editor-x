<p align="center"><img src="public/logo.svg" alt="PDF Editor X logo" width="96" height="96"></p>

<h1 align="center">PDF Editor X</h1>

A local-first PDF editor that runs entirely in your browser. Open a PDF, click on its text to change it, add text, images, shapes, drawings and signatures, rearrange pages, and export a new PDF. **Your files never leave your machine**: there is no server-side processing, no upload, no analytics.

> Honest note: edited original text is exported as *mask + redraw* (a coloured patch with new text on top), not as a true rewrite of the PDF's text objects. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md) and [docs/ENGINES.md](docs/ENGINES.md).

## Screenshots

| | |
| --- | --- |
| **1. Start screen.** Drop a PDF, browse for one, or try a sample. ![Start screen](docs/screenshots/01-home.jpg) | **2. Edit text.** Click any line of text, then change the words, font, size and colour. ![Edit text](docs/screenshots/02-edit-text.jpg) |
| **3. Pages.** Thumbnails on the left; drag the edge to make them smaller or bigger, drag a page to reorder it. ![Pages sidebar](docs/screenshots/03-pages-sidebar.jpg) | **4. Move a region.** Press `R`, draw a box around any area (text and graphics), then drag it. ![Move region](docs/screenshots/04-move-region.jpg) |
| **5. Move to another page.** Drag a piece onto a different page, or use the page button in the toolbar. ![Move to page](docs/screenshots/05-move-to-page.jpg) | **6. Narrow window?** Controls that do not fit go behind the **...** button instead of a scrollbar. ![Toolbar overflow menu](docs/screenshots/06-toolbar-more-menu.jpg) |

## How to use it (step by step)

1. **Open a PDF.** Drag it onto the start screen, press **Browse Files**, or pick a sample. Nothing is uploaded; it stays on your computer.
2. **Change existing text.** Click a line of text and type. Use the toolbar above the page for font, size, bold/italic, colour, alignment and more. Press `Esc` when done.
3. **Change the font of everything.** Click an empty spot so nothing is selected. In the right panel, under **Global font**, pick a font and press **This page** or **All pages**.
4. **Move or delete a whole area.** Press `R` (Move region) and drag a box around the area. Drag the box to move it, drag a corner to resize it, or press **Delete** to erase that area. You can draw a second box inside a moved area to move just part of it. Double-click text inside a moved area to edit it.
5. **Move things to another page.** Drag the selected piece over another page, or press the *Move to another page* button in the toolbar and choose a page.
6. **Add things.** Text, images, shapes, a freehand pen and signatures are in the toolbar. The page button **Blank** in the left panel adds an empty page.
7. **Manage pages.** In the left panel, drag a page to reorder it, or use the buttons on a page thumbnail to rotate, duplicate or delete it. Drag the panel edge to resize it.
8. **Undo anything.** `Cmd/Ctrl+Z`. **Revert all edits** is in the **...** menu at the top right.
9. **Save your work.** **Download PDF** creates the edited file. **Save** keeps a session in this browser so you can continue later.
10. **Open another file or go back.** The arrow at the top left returns to the start screen, and **Open** lets you pick another PDF. If you have unsaved changes you get a warning first.

## Features

- Click-to-edit original text (line-level blocks), with font, size, colour, bold/italic/underline/strike, sub/superscript, alignment (incl. justify), line height, letter spacing, highlight colour, opacity and rotation
- **Global font change** for one page or the whole document
- **Region tool:** lift any area (text and graphics) as one piece, then move, resize, rotate, copy, delete, or move it to another page. Part of a moved region can be moved again, and text inside a moved region can be edited
- Add text boxes (auto-width or wrapped), images (PNG/JPEG/WebP, paste or drop), shapes (rectangle, rounded, ellipse, line, arrow), freehand pen, eraser for pen strokes, drawn/uploaded signatures
- Bangla (Bengali) and Latin text, with correct shaping of conjuncts on export (Noto Sans Bengali is embedded)
- Fonts: Arial, Helvetica, Times New Roman, Courier New, Georgia, Verdana, Roboto, Open Sans, Lato, Montserrat, Noto Sans Bengali, plus your own `.ttf`/`.otf`/`.woff`/`.woff2` files, which are embedded in the exported PDF
- Pages: thumbnails that show your edits, resizable sidebar, reorder, rotate, duplicate, delete, insert blank pages. Reordering or deleting pages keeps form fields and bookmarks
- Undo/redo (structured history), copy/paste (also between pages), duplicate, z-order, lock, nudge, zoom and fit
- OCR (English) for scanned pages so their text can be selected and edited; the exported PDF gets an invisible searchable text layer
- Unsaved-changes warnings, back to the start screen, open another file
- Save/restore a session on this device (IndexedDB) and a recent-documents list
- Light and dark theme, slim scrollbars, toolbar that collapses into a menu on narrow windows

## Install (macOS)

Requirements: **Node.js 20 or newer** and npm (`brew install node` or https://nodejs.org).

```bash
cd pdf-editor-x
npm install        # also copies PDF.js, fonts and OCR data from node_modules into public/
npm run dev        # http://localhost:3000
```

Production build:

```bash
npm run build
npm start          # http://localhost:3000
```

To build/serve without disturbing a running `npm run dev` (which owns `.next`), use a separate output directory:

```bash
NEXT_DIST_DIR=.next-build npm run build
NEXT_DIST_DIR=.next-build PORT=3100 npm start    # http://localhost:3100
rm -rf .next-build                               # or: npm run clean
```

Production build (Next 15.5), measured before the on-demand loading described below: the single route `/` was `551 kB` page JS / **654 kB first-load JS** (about 103 kB shared framework plus the landing page), prerendered as static content; text assets are gzip-compressed by `next start`. The two heaviest libraries, **fontkit** and **pdf-lib**, are loaded on demand (when a PDF is opened or exported) rather than on the start screen; PDF.js, Konva/react-konva and Tesseract are lazy too. Static assets in `public/` (fonts, PDF.js CMaps, Tesseract data) are served with long-lived `Cache-Control` headers (see `next.config.mjs`).

Other scripts:

| Command | What it does |
| --- | --- |
| `npm test` | Runs the vitest suite (unit + export/render integration tests) |
| `npm run clean` | Removes `.next` and `.next-build` |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run samples` | Regenerates the PDFs in `public/samples` (see [docs/SAMPLES.md](docs/SAMPLES.md)) |

## Keyboard shortcuts

`Mod` is Command on macOS and Ctrl elsewhere. Single-key shortcuts work when no text field is focused.

| Shortcut | Action |
| --- | --- |
| Mod+Z / Mod+Shift+Z, Mod+Y | Undo / redo |
| Mod+S | Save session on this device |
| Mod+Shift+S, Mod+E | Download PDF |
| Esc | Stop editing, then deselect, then back to Select |
| Mod+C / X / V | Copy / cut / paste (images paste too) |
| Mod+D | Duplicate |
| Mod+A | Select all on the page |
| Delete, Backspace | Delete selection |
| Arrow keys (Shift = 10 pt) | Nudge 1 pt |
| Mod+B / I / U | Bold / italic / underline |
| V, H, T, I, S, P, X, R | Select, Hand, Text, Image, Shape, Pen, Eraser, Move region |
| Mod+= / Mod+- / Mod+0 | Zoom in / out / fit page |
| PageUp, PageDown, Alt+Arrows | Previous / next page |

## Privacy

Everything runs client-side. PDF.js, pdf-lib, fonts and Tesseract OCR (worker, WASM core, English data) are bundled and served from this app's own origin; no CDN is contacted. Documents are held in memory and, only if you press Save, in your browser's IndexedDB on this device. Clear them via the recents list or your browser's site data. There is no telemetry.

## Project structure

```
src/
  app/                 Next.js app router shell
  components/          React UI (editor shell, toolbars, canvas, dialogs, home)
  editor/              actions.ts (all mutations), factory.ts, shortcuts, open/session/images
  engine/
    coords.ts          coordinate spaces (PDF user space / base view / display)
    render/            RenderEngine interface + PDF.js implementation
    text/              block grouping, font mapping, colour sampling, text layout
    export/            ExportEngine interface + pdf-lib overlay engine + font embedding
    ocr/               Tesseract.js wrapper
  stores/              zustand stores (document, pages, elements, selection, history, ...)
  types/editor.ts      the editing model
tests/                 vitest suites
scripts/               copy-assets.mjs (postinstall), generate-samples.mjs
public/samples/        sample PDFs
docs/                  ARCHITECTURE, ENGINES, LIMITATIONS, SAMPLES
```

## Troubleshooting

- **Blank pages / "worker" errors**: run `npm install` again (or `node scripts/copy-assets.mjs`) so `public/pdf.worker.min.mjs`, `public/pdfjs`, `public/fonts` and `public/tesseract` exist. They are generated and git-ignored.
- **Export says a font could not be loaded**: same cause as above, `public/fonts` is missing.
- **"This PDF is encrypted"**: password-protected PDFs are rejected. Remove the password first (e.g. open in Preview and export without a password).
- **Large files are slow or the tab crashes**: files over 40 MB trigger a warning, over 100 MB are refused. Close other tabs; very large page counts at high zoom use a lot of RAM.
- **Port 3000 busy**: `npm run dev -- -p 3001`.
- **Node version errors**: check `node -v` is 20 or newer.
- **OCR is slow the first time**: the WASM core and language data are loaded on first use.
