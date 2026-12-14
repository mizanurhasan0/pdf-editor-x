# Known limitations

## Text editing

- **Overlay, not true replacement.** Edited original text is exported as an opaque mask plus new text on top. The original text is still in the file underneath and can be extracted by tools that ignore painting order (copy/paste in some viewers, `pdftotext`, search indexes). **Do not use PDF Editor X to redact sensitive information.** See [ENGINES.md](ENGINES.md).
- **The mask is a single solid colour** sampled from just outside the text. Over gradients, photos or patterned backgrounds the patch is visible.
- **Line-level blocks.** Each line (or table cell / column segment) is edited separately; paragraphs are not reflowed across lines. Rotated text is one block per run.
- **Formatting is per element, not per run.** Mixed bold/colour inside one line becomes separate blocks only when the PDF changes font or size; you cannot style part of a block.
- **Colour, size and font are inferred.** Text colour comes from pixel sampling, size from the text matrix, and the font is mapped to the closest bundled family. Embedded fonts are not reused, so edited text may look slightly different from its neighbours.
- **Bangla fidelity.** Shaped conjunct glyphs often have lossy ToUnicode maps in the source PDF, so copying or searching Bangla text from the original can be inaccurate. Text you add or edit is shaped with Noto Sans Bengali on export, but its ToUnicode map is also produced by pdf-lib and may not round-trip perfectly for conjuncts.
- **Custom fonts** you load (.ttf/.otf/.woff/.woff2) are embedded as subsets on export, can be applied to any text, and fall back to Arial (with a notice) if the file cannot be read. They are not kept in the saved session, so reload the font after restoring one.
- **Unsupported characters.** Control characters, zero-width marks and bidi marks are removed on export, tabs become four spaces, and right-to-left text is not shaped or reordered.
- **Font substitutions.** Georgia is exported as Gelasio and Verdana as DejaVu Sans (metric-compatible, open licence). Characters outside WinAnsi fall back to Roboto, and to DejaVu Sans if Roboto's bundled Latin subset lacks them. Scripts outside Latin/Greek/Cyrillic/Bengali (CJK, Arabic, Devanagari, emoji) are not supported.

## Files and pages

- **Encrypted / password-protected PDFs are rejected** (nothing is sent anywhere; remove the password first).
- **Reorder/delete/duplicate/blank pages edit the original document in place**, so form fields, outlines, named destinations, links and metadata survive. What changes: bookmarks, links and fields that pointed at a deleted page lose their target (fields whose widgets were on a deleted page are removed); a duplicated page does not copy its annotations or form widgets; page labels, article threads and the tagged-PDF structure tree (accessibility tags) are dropped as soon as the page order or count changes. Content that only deleted pages used is removed from the file, but anything still referenced from elsewhere (e.g. a shared font or image used by a kept page) stays.
- **No editing of form fields, annotations, links or bookmarks.** Fields do follow the region they are in when it is moved, scaled, rotated, deleted or sent to another page (see "Form fields in moved regions" below).
- **Digital signatures are invalidated** by any export.
- **Browser memory limits.** Files over 40 MB warn and over 100 MB are refused; very long documents or high zoom on big pages can exhaust tab memory. Rendering canvases are capped at about 16 M pixels.

## Form fields in moved regions

Form fields are annotations, not page content. A moved region carries along every field (and link, signature, …) of which **at least half lies inside** the region's source area: its box, its stored look and its text size follow the move, scale or rotation, it changes page with the region, and a deleted area hides its fields. What does not follow:

- **A field that straddles the edge** of the region stays where it is when less than half of it is inside. Draw the box around whole fields.
- **A copy of a region** (duplicate, paste) is a static picture: it shows the fields' look in the editor, but the exported copy has no live fields.
- **A duplicated page** has no fields at all (see above), so regions on it carry nothing.
- **Preview (macOS) draws the text of text fields itself** instead of using the stored look. The field's box and text size follow the region, but in a *rotated* region the text stays upright and wraps inside the turned box. PDF.js (Firefox, this editor), Chrome/Edge and Poppler-based viewers show it turned.
- **Values are not re-laid-out.** A scaled field keeps its text at the scaled size; a longer value typed later is drawn by the viewer at that size.

## OCR and drawing

- **OCR is English only.** It produces editable blocks you can replace. A hidden, searchable text layer is added on export only when the UI passes the OCR blocks (`ExportInput.ocrBlocks`); it is invisible text sized to each block, so selection boxes are approximate and it is not a replacement for a proper OCR'd PDF with per-word boxes.
- **The eraser only erases freehand pen strokes**, not original page content, text or images.
- **Images**: WebP is converted to PNG before export (PDF has no WebP), which can increase size; embedded images are not recompressed.

## Other

- No collaboration, cloud storage or version history beyond the local undo stack and the optional IndexedDB session.
- Preview, Acrobat and Chrome may anti-alias masks differently; hairline seams around a mask are possible at some zoom levels.

## Regions inside regions

- Selecting a part of an already-moved region works when that region's rotation is a multiple of 90°. The spot it leaves is covered where it was at capture time, so moving the parent again afterwards leaves that cover behind: move the parent first, then the part.
- Text inside a moved region is edited by double-clicking it (or with the Edit text tool). Text that straddles the edge of a nested region can no longer be edited.

## Moving content between pages

- A region moved to another page still shows the page it was cut from, so deleting that source page makes export fail with a clear message (delete the moved region or restore the page).
- Text inside a region that lives on a different page than its source cannot be edited in place.
- Original text boxes moved to another page become new text boxes there (the old spot stays covered).
