import { describe, expect, it } from 'vitest';
import { layoutText, type MeasureFn, type TextLayoutInput } from '@/engine/text/layout';
import { sanitizeText } from '@/engine/text/sanitize';
import { buildBlocks, type RawTextItem } from '@/engine/text/group';
import { guessFont } from '@/engine/text/fontmap';
import { analyzeRegion } from '@/engine/text/sample';
import { isValidHex } from '@/lib/colors';

const fixed: MeasureFn = (t, _f, size) => [...t].length * size * 0.5;
const base: TextLayoutInput = { text: '', fontFamily: 'Arial', fontSize: 10, bold: false, italic: false, align: 'left', lineHeight: 1.2, letterSpacing: 0, script: 'normal', width: 100, fixedWidth: true };

describe('layout fuzz', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const alphabet = ['a', 'bb', 'ccc', ' ', ' ', '  ', 'dddddddddddddddddddddd', '\n', 'é', '😀', 'বাংলা'];
  it('wrapping never loses characters and never overflows (except single oversize glyphs)', () => {
    for (let n = 0; n < 300; n++) {
      let text = '';
      const len = Math.floor(rnd() * 40);
      for (let i = 0; i < len; i++) text += alphabet[Math.floor(rnd() * alphabet.length)];
      const t = { ...base, text, width: 5 + Math.floor(rnd() * 200), letterSpacing: rnd() < 0.3 ? rnd() * 2 : 0, align: (['left', 'center', 'right', 'justify'] as const)[Math.floor(rnd() * 4)] };
      const l = layoutText(t, fixed);
      const strip = (s: string) => s.replace(/\s+/g, '');
      expect(strip(l.lines.map((x) => x.text).join(''))).toBe(strip(text));
      for (const line of l.lines) {
        expect(Number.isFinite(line.x) && Number.isFinite(line.baseline) && Number.isFinite(line.wordSpacing)).toBe(true);
        if ([...line.text].length > 1) expect(line.width, JSON.stringify({ t, line })).toBeLessThanOrEqual(t.width + 1e-6);
      }
    }
  });

  it('degenerate widths and spacing terminate', () => {
    for (const width of [0, -5, 0.1, 1e9]) {
      const l = layoutText({ ...base, text: 'hello wide world', width }, fixed);
      expect(l.lines.length).toBeGreaterThan(0);
    }
    expect(layoutText({ ...base, text: 'a b c', letterSpacing: -50 }, fixed).lines.length).toBeGreaterThan(0);
    expect(layoutText({ ...base, text: '', fixedWidth: false }, fixed).lines).toHaveLength(1);
  });
});

describe('sanitizeText', () => {
  it('keeps normal text unchanged', () => {
    expect(sanitizeText('Hello, বাংলা 😀 é — “q”')).toBe('Hello, বাংলা 😀 é — “q”');
  });
  it('drops controls, zero-width and bidi marks; expands tabs; normalises newlines', () => {
    expect(sanitizeText('a\u0000b\u0007c​d‮e­f')).toBe('abcdef');
    expect(sanitizeText('a\tb')).toBe('a    b');
    expect(sanitizeText('a\r\nb\rc d')).toBe('a\nb\nc\nd');
    expect(sanitizeText('\ud83d x')).toBe(' x'); // lone surrogate
  });
  it('keeps ZWJ/ZWNJ only next to Bengali', () => {
    expect(sanitizeText('ক‍্ষ')).toContain('‍');
    expect(sanitizeText('a‍b')).toBe('ab');
  });
  it('maps exotic spaces to a plain space', () => {
    expect(sanitizeText('a b　c d')).toBe('a b c d');
  });
});

describe('group / fontmap / sampling edge cases', () => {
  const vt = [1, 0, 0, -1, 0, 800];
  const item = (str: string, x: number, y: number, over: Partial<RawTextItem> = {}): RawTextItem => ({ str, transform: [12, 0, 0, 12, x, y], width: str.length * 6, height: 12, fontName: 'f1', ...over });

  it('no items, blank items and degenerate sizes give no blocks', () => {
    expect(buildBlocks([], vt, {}, 'p')).toEqual([]);
    expect(buildBlocks([item('   ', 10, 10), item('', 10, 10), item('x', 10, 10, { transform: [0, 0, 0, 0, 1, 1] })], vt, {}, 'p')).toEqual([]);
    expect(buildBlocks([item('x', NaN, 10)], vt, {}, 'p').every((b) => Number.isFinite(b.bbox.x))).toBe(true);
  });

  it('20k items on 400 lines group quickly into finite blocks', () => {
    const items: RawTextItem[] = [];
    for (let i = 0; i < 20000; i++) items.push(item('w' + i, 10 + (i % 50) * 11, 20 + Math.floor(i / 50) * 2));
    const t0 = Date.now();
    const blocks = buildBlocks(items, vt, {}, 'p');
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(blocks.length).toBeGreaterThan(300);
    expect(blocks.every((b) => Number.isFinite(b.bbox.x) && Number.isFinite(b.bbox.width))).toBe(true);
  });

  it('font names that merely contain "demi" (Academic) are not bold', () => {
    expect(guessFont('Academic-Regular').bold).toBe(false);
    expect(guessFont('ITCFranklinGothic-Demi').bold).toBe(true);
    expect(guessFont('Arial-BoldMT').bold).toBe(true);
    expect(guessFont('ABCDEF+Calibri-SemiBold').bold).toBe(true);
  });

  it('analyzeRegion copes with empty and tiny regions and always returns valid colours', () => {
    for (const [w, h, pad] of [[0, 0, 0], [1, 1, 0], [2, 2, 3], [5, 3, 10]] as const) {
      const r = analyzeRegion(new Uint8ClampedArray(Math.max(0, w * h * 4)).fill(255), w, h, pad);
      expect(isValidHex(r.background)).toBe(true);
      expect(isValidHex(r.text)).toBe(true);
    }
    const dark = new Uint8ClampedArray(10 * 10 * 4);
    for (let i = 0; i < dark.length; i += 4) dark[i + 3] = 255;
    expect(analyzeRegion(dark, 10, 10, 2).text).toBe('#ffffff');
  });
});
