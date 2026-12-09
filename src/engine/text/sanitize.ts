/**
 * Normalises user text before it is laid out and written to a PDF.
 *
 * Fonts have no glyphs for control characters, so left alone they come out as .notdef boxes or as raw
 * NUL bytes in the extracted text. This keeps real content (letters, marks, emoji, Bangla joiners)
 * and rewrites or drops everything that has no visual meaning in a PDF.
 *
 * (Code points are compared numerically on purpose: literal U+2028 & co. inside source regexes are
 * line terminators and break tooling.)
 */
const isBengali = (cp: number | undefined): boolean => cp !== undefined && cp >= 0x0980 && cp <= 0x09ff;

/** Fast check: does the string contain anything but plain printable characters, newline, tab or CR? */
function needsWork(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x0a) continue;
    if (c < 0x20 || (c >= 0x7f && c <= 0xa0 && c !== 0xa0) || c === 0xad || (c >= 0x2000 && c <= 0x206f) || c === 0x3000 || c === 0xfeff || (c >= 0xd800 && c <= 0xdfff) || (c >= 0xfff9 && c <= 0xfffc)) return true;
  }
  return false;
}

export function sanitizeText(input: string): string {
  if (!input) return '';
  if (!needsWork(input)) return input;
  const chars = [...input];
  const cps = chars.map((c) => c.codePointAt(0)!);
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    const cp = cps[i];
    if (cp === 0x0d) { if (cps[i + 1] !== 0x0a) out += '\n'; continue; } // CRLF / CR -> LF
    if (cp === 0x0a || cp === 0x2028 || cp === 0x2029 || cp === 0x85) { out += '\n'; continue; }
    if (cp === 0x09) { out += '    '; continue; }
    if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f)) continue; // C0 / C1 controls
    if (cp >= 0xd800 && cp <= 0xdfff) continue; // lone surrogate (pairs were joined by the spread above)
    if (cp === 0xad || cp === 0xfeff || (cp >= 0xfff9 && cp <= 0xfffc)) continue; // soft hyphen, BOM, interlinear/object marks
    if (cp === 0x200c || cp === 0x200d) {
      // Joiners only matter next to Bengali (conjunct control); elsewhere they would become boxes.
      if (isBengali(cps[i - 1]) || isBengali(cps[i + 1])) out += chars[i];
      continue;
    }
    if (cp === 0x200b || cp === 0x200e || cp === 0x200f || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x206f)) continue; // zero-width, bidi marks
    if ((cp >= 0x2000 && cp <= 0x200a) || cp === 0x202f || cp === 0x205f || cp === 0x3000) { out += ' '; continue; }
    out += chars[i];
  }
  return out;
}
