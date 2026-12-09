# Engines for true text replacement

The default exporter (pdf-lib) cannot change existing text: edited text is drawn over an opaque mask and the original text operators stay in the file. This page lists realistic ways to do **true replacement** (remove/replace the original text objects), with licences. Licence summaries are orientation only; check the current terms before shipping.

| Option | Can replace text? | Licence | Runs in browser? | Notes |
| --- | --- | --- | --- | --- |
| **MuPDF** (mupdf.js / WASM) | Yes: redaction, content-stream access, and "structured text" for locating text | AGPL-3.0 or commercial (Artifex) | Yes (WASM) | Good fit technically. AGPL requires releasing the whole combined app's source to users, or buy a commercial licence |
| **PDFium** (pdfium-wasm builds) | Partly: page-object API lets you find text objects, change their string, remove or add objects, then regenerate content | BSD-3-Clause / Apache-2.0 | Yes (WASM, community builds) | Permissive. Editing of existing text objects is limited to what `FPDFText*`/page-object APIs expose; embedded subset fonts still cannot show new glyphs |
| **pdf.js** | No, read-only (annotations/forms only) | Apache-2.0 | Yes | Used here for rendering and text extraction |
| **qpdf** | No text editing; structural only (decompress/normalise streams, page ops, encryption) | Apache-2.0 | WASM ports exist | Useful as a helper: `--qdf` makes content streams human-editable |
| **pdfcpu** | No text editing; stamps/watermarks, merge/split, optimise | Apache-2.0 | Go (not a browser library) | Server/CLI only |
| **Ghostscript** | Rewrites by re-rendering (`pdfwrite`), e.g. via `-dFILTERTEXTANNOTATIONS`/re-distill; not an editor | AGPL-3.0 or commercial | WASM ports exist | Can rasterise or flatten, not edit text objects |
| **Apryse (PDFTron)** | Yes: content replacer, text reflow-style editing | Commercial | Yes (WebViewer/WASM) | Paid, per-deployment licence |
| **PSPDFKit / Nutrient** | Yes: content editing (text) | Commercial | Yes (Web SDK) | Paid |
| **Foxit PDF SDK** | Yes | Commercial | Web SDK available | Paid |
| **pikepdf / pdfminer.six** | pikepdf (QPDF binding): low-level content-stream rewriting; pdfminer: extraction only | MPL-2.0 / MIT | Python, server-side | Would need a local helper process, which conflicts with the pure-browser goal |
| **Custom content-stream rewriter on pdf-lib's low-level API** | Possible for simple cases | MIT (pdf-lib) | Yes | See below |

## Custom rewriter on pdf-lib

pdf-lib exposes the object graph (`PDFContext`, `PDFRawStream`, `decodePDFRawStream`, `PDFContentStream`), so one can decode a page's content stream, parse operators, find the `Tj`/`TJ` calls whose position falls inside an edited block's box, remove or alter them, and re-encode the stream. The hard parts are:

1. **Parsing**: text state (`Tf`, `Tm`, `Td`, `TD`, `T*`, `Tc`, `Tw`, `Tz`, `TL`, `Ts`), `q`/`Q` and `cm` nesting, form XObjects, inline images, marked content and optional-content layers.
2. **Mapping bytes to Unicode** needs the font's encoding or `ToUnicode`. Simple fonts use 1-byte codes with `Differences`; composite (Type0/CID) fonts use CMaps with 1-4 byte codes and `Identity-H` glyph IDs.
3. **Font subsets**: embedded fonts are usually subsets containing only the glyphs used. New characters have no glyph, so the replacement must be drawn in a different (new) font, which means the new text looks different unless a matching font is available and embedded.
4. **Type3 fonts** are arbitrary content-stream procedures with no reliable Unicode mapping.
5. **Layout**: positions come from several operators plus kerning arrays; changing a string shifts everything after it unless widths are recomputed. Justified lines, `Tw`/`Tc` spacing and `Tz` scaling all interact.
6. **Complex scripts**: shaped Bangla/Arabic text is stored as glyph IDs, often with lossy `ToUnicode` maps.
7. **Redaction correctness**: removing a run must also handle text drawn through clipping paths, patterns, duplicated overprint text and text in reused form XObjects.

A pragmatic hybrid is possible: remove the matched operators when parsing succeeds with high confidence and the font is a simple non-subset or standard font, and fall back to mask + redraw otherwise.

## Adding an engine here

`src/engine/export/engine.ts` defines the contract:

```ts
interface ExportEngine {
  readonly id: string;
  readonly name: string;
  readonly capabilities: { replacesOriginalText: boolean; description: string };
  export(input: ExportInput): Promise<Uint8Array>; // sourceBytes, pages, elements, fontLoader...
}
```

To add one: implement `ExportEngine` (for example in `src/engine/export/mupdf-engine.ts`), reading `input.pages` for order/rotation/blank pages and `input.elements` for overlays; for text elements with `origin.dirty` or `origin.removed`, remove the original text at `origin.bbox` (base-view points, convert with `viewToPdf`) instead of drawing a mask. Set `capabilities.replacesOriginalText = true`, then pass the engine to `exportPdf(input, engine)` (or change `defaultExportEngine`). Share `layoutText` and `FontBook` for fidelity with the on-screen layout. `tests/export.test.ts` is a good template: run the same scenarios against the new engine.

If the engine needs a different render path too, `RenderEngine` in `src/engine/render/types.ts` is the equivalent seam on the reading side.
