import { describe, expect, it } from 'vitest';
import { autoSize, baselineInLine, effectiveFontSize, layoutText, SCRIPT_SCALE, scriptShift, type MeasureFn, type TextLayoutInput } from '@/engine/text/layout';

/** Every character is exactly half an em wide. */
const measure: MeasureFn = (text, _face, size) => [...text].length * size * 0.5;

const base: TextLayoutInput = {
  text: '',
  fontFamily: 'Arial',
  fontSize: 10, // → 5pt per char
  bold: false,
  italic: false,
  align: 'left',
  lineHeight: 1.2,
  letterSpacing: 0,
  script: 'normal',
  width: 100,
  fixedWidth: true,
};
const L = (patch: Partial<TextLayoutInput>) => layoutText({ ...base, ...patch }, measure);

describe('layoutText', () => {
  it('keeps short text on one line', () => {
    const l = L({ text: 'hello' });
    expect(l.lines.map((x) => x.text)).toEqual(['hello']);
    expect(l.lines[0].width).toBe(25);
    expect(l.height).toBeCloseTo(12);
  });

  it('wraps at word boundaries and drops trailing spaces', () => {
    const l = L({ text: 'aaaa bbbb cccc dddd eeee', width: 50 }); // 10 chars per line
    expect(l.lines.map((x) => x.text)).toEqual(['aaaa bbbb', 'cccc dddd', 'eeee']);
    expect(l.height).toBeCloseTo(36);
  });

  it('honours explicit newlines and empty lines', () => {
    const l = L({ text: 'a\n\nb' });
    expect(l.lines.map((x) => x.text)).toEqual(['a', '', 'b']);
  });

  it('breaks words wider than the box by characters', () => {
    const l = L({ text: 'abcdefghijklmnop', width: 20 }); // 4 chars per line
    expect(l.lines.map((x) => x.text)).toEqual(['abcd', 'efgh', 'ijkl', 'mnop']);
  });

  it('does not wrap when the box is auto-width', () => {
    const l = L({ text: 'aaaa bbbb cccc dddd eeee', fixedWidth: false, width: 10 });
    expect(l.lines.length).toBe(1);
    expect(l.width).toBe(l.contentWidth);
    expect(l.contentWidth).toBe(24 * 5);
  });

  it('aligns lines: left, center, right', () => {
    expect(L({ text: 'abcd', align: 'left' }).lines[0].x).toBe(0);
    expect(L({ text: 'abcd', align: 'center' }).lines[0].x).toBe(40);
    expect(L({ text: 'abcd', align: 'right' }).lines[0].x).toBe(80);
  });

  it('justifies every line except the last of each paragraph', () => {
    const l = L({ text: 'aaaa bbbb cccc dddd eeee', width: 50, align: 'justify' });
    const [a, b, c] = l.lines;
    // 'aaaa bbbb' = 45pt, box 50pt, 1 space → +5
    expect(a.wordSpacing).toBeCloseTo(5);
    expect(b.wordSpacing).toBeCloseTo(5);
    expect(c.wordSpacing).toBe(0);
    expect(L({ text: 'one two', align: 'justify', width: 200 }).lines[0].wordSpacing).toBe(0);
  });

  it('adds letter spacing to the measured width', () => {
    const l = L({ text: 'abcd', letterSpacing: 2 });
    expect(l.lines[0].width).toBe(20 + 8);
    // and it influences wrapping
    expect(L({ text: 'abcd efgh', width: 50, letterSpacing: 2 }).lines.length).toBe(2);
  });

  it('scales and shifts sub/superscript', () => {
    expect(effectiveFontSize({ fontSize: 20, script: 'normal' })).toBe(20);
    expect(effectiveFontSize({ fontSize: 20, script: 'super' })).toBeCloseTo(20 * SCRIPT_SCALE);
    expect(scriptShift({ fontSize: 20, script: 'super' })).toBeLessThan(0);
    expect(scriptShift({ fontSize: 20, script: 'sub' })).toBeGreaterThan(0);
    expect(scriptShift({ fontSize: 20, script: 'normal' })).toBe(0);
    const n = L({ text: 'x' });
    const s = L({ text: 'x', script: 'super' });
    const b = L({ text: 'x', script: 'sub' });
    expect(s.drawSize).toBeCloseTo(6.5);
    expect(s.lines[0].width).toBeCloseTo(3.25);
    expect(s.lines[0].baseline).toBeLessThan(n.lines[0].baseline);
    expect(b.lines[0].baseline).toBeGreaterThan(n.lines[0].baseline);
  });

  it('places baselines one line height apart', () => {
    const l = L({ text: 'a\nb\nc', lineHeight: 1.5 });
    expect(l.lineHeightPt).toBe(15);
    expect(l.lines[1].baseline - l.lines[0].baseline).toBeCloseTo(15);
    expect(l.lines[0].baseline).toBeCloseTo(baselineInLine(10, 15));
    expect(l.height).toBeCloseTo(45);
  });
});

describe('autoSize', () => {
  it('shrinks/grows auto-width boxes to the widest line', () => {
    const r = autoSize({ ...base, text: 'abcd\nab', fixedWidth: false, width: 500 }, measure);
    expect(r.width).toBe(20);
    expect(r.height).toBeCloseTo(24);
  });
  it('keeps the width of fixed boxes and grows their height', () => {
    const r = autoSize({ ...base, text: 'aaaa bbbb cccc dddd eeee', width: 50 }, measure);
    expect(r.width).toBe(50);
    expect(r.height).toBeCloseTo(36);
  });
  it('never returns a zero-width box for empty text', () => {
    expect(autoSize({ ...base, text: '', fixedWidth: false }, measure).width).toBe(4);
  });
});
