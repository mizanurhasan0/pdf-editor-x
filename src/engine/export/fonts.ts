/**
 * Font selection + embedding for export.
 *
 *  Arial / Helvetica        → PDF base-14 Helvetica (metric-identical to Arial)
 *  Times New Roman          → PDF base-14 Times (metric-identical)
 *  Courier New              → PDF base-14 Courier (metric-identical)
 *  Georgia → Gelasio, Verdana → DejaVu Sans (open, metric-compatible; embedded)
 *  Roboto / Open Sans / Lato / Montserrat / Noto Sans Bengali → bundled OFL fonts (embedded, subset)
 *
 * Text is split into script runs: Bengali is always set in Noto Sans Bengali; text the
 * base-14 fonts cannot encode (outside WinAnsi) falls back to embedded Roboto.
 */
import { PDFDocument, StandardFonts, type PDFFont } from 'pdf-lib';
// fontkit's Indic shaper (used for Bengali conjuncts) relies on a global regeneratorRuntime.
import 'regenerator-runtime/runtime';
import fontkit from '@pdf-lib/fontkit';
import type { EditorElement, FontFamilyId, TextElement } from '@/types/editor';
import type { MeasureFn } from '@/engine/text/layout';
import { BENGALI_RE } from '@/lib/constants';

export type FontLoader = (url: string) => Promise<ArrayBuffer>;

export const browserFontLoader: FontLoader = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load font ${url} (${res.status})`);
  return res.arrayBuffer();
};

interface Face { fontFamily: FontFamilyId; bold: boolean; italic: boolean }
type Source = { kind: 'standard'; name: StandardFonts } | { kind: 'file'; url: string };

const STD: Record<string, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  helv: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  cour: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};
const stdPick = (k: keyof typeof STD, bold: boolean, italic: boolean): Source => ({
  kind: 'standard',
  name: STD[k][bold && italic ? 3 : bold ? 1 : italic ? 2 : 0],
});
const file = (id: string, bold: boolean, italic: boolean, base = '/fonts'): Source => ({
  kind: 'file',
  url: `${base}/${id}-${bold ? 700 : 400}-${italic ? 'italic' : 'normal'}.woff`,
});

export function sourceFor(face: Face, base = '/fonts'): Source {
  const { bold, italic } = face;
  switch (face.fontFamily) {
    case 'Arial':
    case 'Helvetica': return stdPick('helv', bold, italic);
    case 'Times New Roman': return stdPick('times', bold, italic);
    case 'Courier New': return stdPick('cour', bold, italic);
    case 'Georgia': return file('gelasio', bold, italic, base);
    case 'Verdana': return file('dejavu-sans', bold, italic, base);
    case 'Roboto': return file('roboto', bold, italic, base);
    case 'Open Sans': return file('open-sans', bold, italic, base);
    case 'Lato': return file('lato', bold, italic, base);
    case 'Montserrat': return file('montserrat', bold, italic, base);
    case 'Noto Sans Bengali': return file('noto-sans-bengali', bold, false, base);
    // Unknown family (e.g. a user font that was not handed to the exporter): plain Arial.
    default: return stdPick('helv', bold, italic);
  }
}

const faceKey = (f: Face) => `${f.fontFamily}|${f.bold ? 'b' : ''}${f.italic ? 'i' : ''}`;
export const hasBengali = (s: string): boolean => BENGALI_RE.test(s);

export interface TextRun { text: string; font: PDFFont; bengali: boolean }

export interface FontBookOptions {
  /**
   * User-supplied font files (.ttf/.otf/.woff/.woff2 bytes), keyed by the exact `fontFamily` string of
   * the text elements that use them (the CSS family name the UI registered, e.g. "Brand (custom)").
   * One file is used for every weight/style of that family. Characters the font lacks fall back to
   * the bundled fonts.
   */
  customFonts?: Record<string, Uint8Array>;
  onWarning?: (message: string) => void;
}

const isFiniteNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

export class FontBook {
  private fonts = new Map<string, PDFFont>();
  private standard = new Set<PDFFont>();
  private customFonts: Record<string, Uint8Array>;
  private warn: (m: string) => void;
  private failedCustom = new Set<string>();

  constructor(private doc: PDFDocument, private load: FontLoader, private base = '/fonts', opts: FontBookOptions = {}) {
    doc.registerFontkit(fontkit);
    this.customFonts = opts.customFonts ?? {};
    this.warn = opts.onWarning ?? (() => {});
  }

  private isCustom(family: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.customFonts, family) && !this.failedCustom.has(family);
  }

  private async embed(face: Face): Promise<PDFFont> {
    const key = faceKey(face);
    const hit = this.fonts.get(key);
    if (hit) return hit;
    let font: PDFFont;
    if (this.isCustom(face.fontFamily)) {
      try {
        font = await this.doc.embedFont(this.customFonts[face.fontFamily], { subset: true });
        this.fonts.set(key, font);
        return font;
      } catch (e) {
        // Unreadable / unsupported font file: use Arial instead of failing the whole export.
        this.failedCustom.add(face.fontFamily);
        this.warn(`The custom font "${face.fontFamily}" could not be embedded (${(e as Error).message}); Arial was used instead.`);
        return this.embed(face);
      }
    }
    const src = sourceFor(face, this.base);
    if (src.kind === 'standard') {
      font = await this.doc.embedFont(src.name);
      this.standard.add(font);
    } else {
      font = await this.doc.embedFont(await this.load(src.url), { subset: true });
    }
    this.fonts.set(key, font);
    return font;
  }

  /** The font a face resolves to (after prefetch). Failed custom fonts resolve to Arial. */
  private cached(face: Face): PDFFont {
    const f = this.fonts.get(faceKey(face));
    if (!f) throw new Error(`Font ${faceKey(face)} was not prefetched`);
    return f;
  }

  /** Load every face the given elements may need (call before layout/measure). */
  async prefetch(elements: EditorElement[]): Promise<void> {
    const items: { face: Face; text: string }[] = [];
    for (const el of elements) if (el.type === 'text') items.push({ face: { fontFamily: el.fontFamily, bold: el.bold, italic: el.italic }, text: el.text });
    await this.prefetchTexts(items);
  }

  /** Same as {@link prefetch} for plain (face, text) pairs, e.g. the invisible OCR layer. */
  async prefetchTexts(items: { face: Face; text: string }[]): Promise<void> {
    const mains = new Map<string, Face>();
    for (const { face } of items) mains.set(faceKey(face), { fontFamily: face.fontFamily, bold: face.bold, italic: face.italic });
    for (const face of mains.values()) await this.embed(face);
    // Second pass: Bengali runs and characters the main face cannot encode need extra faces.
    const extra = new Map<string, Face>();
    const seen = new Set<string>();
    for (const { face, text } of items) {
      // The same (face, text) pair is common (repeated labels); do the work once.
      const k = `${faceKey(face)}\u0000${text}`;
      if (seen.has(k)) continue;
      seen.add(k);
      for (const r of this.splitScripts(text)) {
        if (r.bengali) {
          const bn: Face = { fontFamily: 'Noto Sans Bengali', bold: face.bold, italic: false };
          extra.set(faceKey(bn), bn);
        } else if (!this.canEncode(this.cached(face), r.text)) {
          const fb: Face = { ...face, fontFamily: 'Roboto' };
          extra.set(faceKey(fb), fb);
          // The bundled Roboto is a Latin-only subset: characters it lacks (e.g. Ł, Cyrillic) need DejaVu Sans.
          const roboto = await this.embed(fb);
          if (!this.canEncode(roboto, r.text)) {
            const wide: Face = { ...face, fontFamily: 'Verdana' };
            extra.set(faceKey(wide), wide);
          }
        }
      }
    }
    for (const face of extra.values()) await this.embed(face);
  }

  private charsets = new WeakMap<PDFFont, Set<number>>();

  /** True when `font` has a real glyph for every character (embedded fonts silently map missing glyphs to .notdef). */
  private canEncode(font: PDFFont, text: string): boolean {
    if (this.standard.has(font)) {
      try { font.encodeText(text); return true; } catch { return false; }
    }
    let set = this.charsets.get(font);
    if (!set) {
      try { set = new Set(font.getCharacterSet()); } catch { set = new Set(); }
      this.charsets.set(font, set);
    }
    if (set.size === 0) {
      try { font.encodeText(text); return true; } catch { return false; }
    }
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      if (cp >= 0x20 && !set.has(cp)) return false;
    }
    return true;
  }

  private splitScripts(text: string): { text: string; bengali: boolean }[] {
    const out: { text: string; bengali: boolean }[] = [];
    for (const ch of text) {
      // spaces/punctuation stick to the surrounding run to avoid fragmenting shaping
      const bn = BENGALI_RE.test(ch);
      const last = out[out.length - 1];
      const neutral = NEUTRAL_RE.test(ch);
      if (last && (last.bengali === bn || neutral)) last.text += ch;
      else out.push({ text: ch, bengali: bn });
    }
    return out;
  }

  private runCache = new Map<string, TextRun[]>();

  /** Break `text` into drawable runs, each with a concrete embedded font. Needs prefetch(). */
  runs(text: string, face: Face): TextRun[] {
    const ck = `${faceKey(face)}\u0000${text}`;
    const hit = this.runCache.get(ck);
    if (hit) return hit;
    const result: TextRun[] = [];
    for (const r of this.splitScripts(text)) {
      if (r.bengali) {
        result.push({ text: r.text, font: this.cached({ fontFamily: 'Noto Sans Bengali', bold: face.bold, italic: false }), bengali: true });
        continue;
      }
      const main = this.cached(face);
      if (this.canEncode(main, r.text)) { result.push({ text: r.text, font: main, bengali: false }); continue; }
      const roboto = this.cached({ ...face, fontFamily: 'Roboto' });
      const wide = this.fonts.get(faceKey({ ...face, fontFamily: 'Verdana' }));
      result.push({ text: r.text, font: !this.canEncode(roboto, r.text) && wide ? wide : roboto, bengali: false });
    }
    if (this.runCache.size > 20000) this.runCache.clear();
    this.runCache.set(ck, result);
    return result;
  }

  private widths = new WeakMap<PDFFont, Map<string, number>>();

  /**
   * Advance width of `text` in `font` at `size`. Results are cached per font and text (as the width of
   * a 1pt font): fontkit shaping is the expensive part of layout, and the same words are measured many times.
   *
   * Base-14 fonts are measured glyph by glyph WITHOUT kerning: pdf-lib's own measure applies kerning
   * pairs, but the text is written as plain strings that viewers advance without kerning, so right/centre
   * alignment would drift by the pair values. Embedded (fontkit) fonts already report plain advance widths.
   */
  widthOf(font: PDFFont, text: string, size: number): number {
    let m = this.widths.get(font);
    if (!m) { m = new Map(); this.widths.set(font, m); }
    let unit = m.get(text);
    if (unit === undefined) {
      if (this.standard.has(font)) {
        unit = 0;
        for (const ch of text) {
          let cw = m.get(ch);
          if (cw === undefined) { cw = font.widthOfTextAtSize(ch, 1000) / 1000; m.set(ch, cw); }
          unit += cw;
        }
      } else unit = font.widthOfTextAtSize(text, 1000) / 1000;
      if (m.size > 50000) m.clear();
      m.set(text, unit);
    }
    return unit * size;
  }

  readonly measure: MeasureFn = (text, face, size) => {
    if (!isFiniteNum(size)) return 0;
    let w = 0;
    for (const r of this.runs(text, face)) w += this.widthOf(r.font, r.text, size);
    return w;
  };
}

const NEUTRAL_RE = /[\s.,;:!?()\-–—'"“”‘’]/;

export type TextFace = Pick<TextElement, 'fontFamily' | 'bold' | 'italic'>;
