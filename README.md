<p align="center"><img src="public/logo.svg" alt="PDF Editor X logo" width="96" height="96"></p>

<h1 align="center">PDF Editor X</h1>

A local-first PDF editor that runs entirely in your browser. Open a PDF, click on its text to change it, add text, images, shapes, drawings and signatures, rearrange pages, and export a new PDF. **Your files never leave your machine**: there is no server-side processing, no upload, no analytics.

> Honest note: edited original text is exported as *mask + redraw* (a coloured patch with new text on top), not as a true rewrite of the PDF's text objects. See [docs/LIMITATIONS.md](docs/LIMITATIONS.md) and [docs/ENGINES.md](docs/ENGINES.md).

## Tutorial

**1. Open a PDF** — drop a file, browse, or try a sample.

![Open](docs/screenshots/01-open.jpg)

**2. Edit text** — click a line, then change words, font, size, colour.

![Edit text](docs/screenshots/02-edit-text.jpg)

**3. Change the font of everything** — click empty space, use *Global font* → *This page* / *All pages*.

![Global font](docs/screenshots/03-global-font.jpg)

**4. Move or delete an area** — pick the region tool (`R`), draw a box, drag it. *Delete this area* removes it.

![Move region](docs/screenshots/04-move-region.jpg)

**5. Send it to another page** — use the *Move to another page* button (or drag it onto a page).

![Move to page](docs/screenshots/05-move-to-page.jpg)

![Moved](docs/screenshots/06-moved.jpg)

**6. Leaving with unsaved changes** — you get a warning. Save, discard or cancel.

![Warning](docs/screenshots/07-unsaved-warning.jpg)

**7. Narrow window?** Extra tools wait behind the **⋯** button.

![More menu](docs/screenshots/08-more-menu.jpg)

**8. Finish** — **Download PDF**, or **Save** to continue later.

## Features

Edit text · global font · move/delete/copy regions (the form fields inside move with them) · move content between pages · add text, images, shapes, pen, signatures · page reorder/rotate/duplicate/delete/blank · undo/redo · Bangla support · custom fonts · OCR · light/dark theme.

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
    export/            ExportEngine interface + pdf-lib overlay engine + font embedding + annotations that follow regions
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
