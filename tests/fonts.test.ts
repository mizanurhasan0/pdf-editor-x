import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { guessFont } from '@/engine/text/fontmap';
import { FontBook, hasBengali, sourceFor } from '@/engine/export/fonts';
import { fsFontLoader } from './helpers';

describe('guessFont', () => {
  it('strips subset prefixes and flags them', () => {
    const g = guessFont('ABCDEF+Arial-BoldMT');
    expect(g).toMatchObject({ family: 'Arial', bold: true, italic: false, cleanName: 'Arial-BoldMT', subset: true });
    expect(guessFont('Arial').subset).toBe(false);
    expect(guessFont('abcdef+Arial').subset).toBe(false); // prefix must be 6 capitals
  });

  it.each([
    ['Helvetica-Oblique', 'Helvetica', false, true],
    ['TimesNewRomanPS-BoldItalicMT', 'Times New Roman', true, true],
    ['Courier-Bold', 'Courier New', true, false],
    ['Georgia-Bold', 'Georgia', true, false],
    ['Verdana', 'Verdana', false, false],
    ['DejaVuSans', 'Verdana', false, false],
    ['Roboto-Medium', 'Roboto', false, false],
    ['OpenSans-Italic', 'Open Sans', false, true],
    ['Lato-Black', 'Lato', true, false],
    ['Montserrat-SemiBold', 'Montserrat', true, false],
    ['NotoSansBengali-Regular', 'Noto Sans Bengali', false, false],
    ['Calibri', 'Arial', false, false],
    ['Garamond', 'Times New Roman', false, false],
    ['Consolas', 'Courier New', false, false],
  ])('maps %s → %s', (name, family, bold, italic) => {
    const g = guessFont(name);
    expect(g.family).toBe(family);
    expect(g.bold).toBe(bold);
    expect(g.italic).toBe(italic);
  });

  it('does not treat sans-serif names as serif', () => {
    expect(guessFont('SomeSansSerif-Book').family).toBe('Arial');
  });

  it('uses PDF.js hints and falls back sensibly', () => {
    expect(guessFont('Unknown', { serif: true }).family).toBe('Times New Roman');
    expect(guessFont('Unknown', { mono: true }).family).toBe('Courier New');
    expect(guessFont('Unknown', { bold: true, italic: true })).toMatchObject({ bold: true, italic: true });
    expect(guessFont('Foo-Bold', { bold: false }).bold).toBe(false); // explicit hint wins
    expect(guessFont(undefined).family).toBe('Arial');
    expect(guessFont('').cleanName).toBe('Unknown');
  });
});

describe('sourceFor', () => {
  it('maps families to base-14 or bundled files', () => {
    expect(sourceFor({ fontFamily: 'Arial', bold: true, italic: false })).toEqual({ kind: 'standard', name: 'Helvetica-Bold' });
    expect(sourceFor({ fontFamily: 'Times New Roman', bold: true, italic: true })).toEqual({ kind: 'standard', name: 'Times-BoldItalic' });
    expect(sourceFor({ fontFamily: 'Georgia', bold: false, italic: true }, '/f')).toEqual({ kind: 'file', url: '/f/gelasio-400-italic.woff' });
    expect(sourceFor({ fontFamily: 'Verdana', bold: true, italic: false })).toEqual({ kind: 'file', url: '/fonts/dejavu-sans-700-normal.woff' });
    // the Bengali font has no italic file
    expect(sourceFor({ fontFamily: 'Noto Sans Bengali', bold: false, italic: true })).toEqual({ kind: 'file', url: '/fonts/noto-sans-bengali-400-normal.woff' });
  });
});

describe('FontBook', () => {
  const textEl = (text: string, fontFamily: 'Arial' | 'Roboto' | 'Times New Roman' = 'Arial', bold = false) =>
    ({ id: 'x', type: 'text', text, fontFamily, bold, italic: false }) as never;

  async function book(text: string, family: 'Arial' | 'Roboto' | 'Times New Roman' = 'Arial') {
    const doc = await PDFDocument.create();
    const b = new FontBook(doc, fsFontLoader);
    await b.prefetch([textEl(text, family)]);
    return b;
  }

  it('detects Bengali', () => {
    expect(hasBengali('বাংলা')).toBe(true);
    expect(hasBengali('hello')).toBe(false);
  });

  it('keeps plain Latin text in the main font', async () => {
    const b = await book('Hello world');
    const runs = b.runs('Hello world', { fontFamily: 'Arial', bold: false, italic: false });
    expect(runs.length).toBe(1);
    expect(runs[0].bengali).toBe(false);
    expect(runs[0].font.name).toBe('Helvetica');
  });

  it('splits Bengali from Latin, keeping spaces/punctuation attached', async () => {
    const text = 'Dhaka (ঢাকা) is big';
    const b = await book(text);
    const runs = b.runs(text, { fontFamily: 'Arial', bold: false, italic: false });
    expect(runs.map((r) => r.text).join('')).toBe(text);
    expect(runs.some((r) => r.bengali)).toBe(true);
    expect(runs.some((r) => !r.bengali && r.font.name === 'Helvetica')).toBe(true);
    const bn = runs.filter((r) => r.bengali).map((r) => r.text).join('');
    expect(bn).toContain('ঢাকা');
    expect(bn).not.toMatch(/[A-Za-z]/);
  });

  it('falls back from base-14 fonts to an embedded face for non-WinAnsi characters', async () => {
    const b = await book('Łódź');
    const runs = b.runs('Łódź', { fontFamily: 'Arial', bold: false, italic: false });
    expect(runs.map((r) => r.text).join('')).toBe('Łódź');
    const fb = runs.find((r) => r.text.includes('Ł'))!;
    expect(fb.font.name).not.toBe('Helvetica');
    // the chosen fallback really has the glyph
    expect(fb.font.getCharacterSet()).toContain('Ł'.codePointAt(0));
  });

  it('measures through the runs and returns bigger widths for bigger sizes', async () => {
    const b = await book('Hello');
    const face = { fontFamily: 'Arial' as const, bold: false, italic: false };
    const w10 = b.measure('Hello', face, 10);
    expect(w10).toBeGreaterThan(15);
    expect(b.measure('Hello', face, 20)).toBeCloseTo(w10 * 2, 5);
  });

  it('throws a helpful error when a face was not prefetched', async () => {
    const doc = await PDFDocument.create();
    const b = new FontBook(doc, fsFontLoader);
    expect(() => b.runs('x', { fontFamily: 'Roboto', bold: false, italic: false })).toThrow(/prefetched/);
  });
});
