'use client';
import { memo, useEffect, useMemo, useSyncExternalStore } from 'react';
import { Shape } from 'react-konva';
import type Konva from 'konva';
import type { TextElement } from '@/types/editor';
import { layoutText } from '@/engine/text/layout';
import { canvasFont, canvasMeasure } from '@/editor/measure';
import { BENGALI_RE } from '@/lib/constants';

/* ---- re-layout when web fonts finish loading ---- */
let fontsVersion = 0;
const fontSubs = new Set<() => void>();
let fontsHooked = false;
function hookFonts(): void {
  if (fontsHooked || typeof document === 'undefined' || !document.fonts) return;
  fontsHooked = true;
  document.fonts.addEventListener('loadingdone', () => {
    fontsVersion++;
    fontSubs.forEach((f) => f());
  });
}
const subscribeFonts = (cb: () => void) => { hookFonts(); fontSubs.add(cb); return () => { fontSubs.delete(cb); }; };
const getFontsVersion = () => fontsVersion;
export const useFontsVersion = (): number => useSyncExternalStore(subscribeFonts, getFontsVersion, () => 0);

const requested = new Set<string>();
function ensureFont(el: TextElement): void {
  if (typeof document === 'undefined' || !document.fonts) return;
  const font = canvasFont(el, 16);
  const key = font + '|' + (BENGALI_RE.test(el.text) ? 'b' : '');
  if (requested.has(key)) return;
  requested.add(key);
  void document.fonts.load(font, el.text || 'A').catch(() => undefined);
}

type Props = { el: TextElement; visible: boolean };

/** Draws a text element with the SAME layout code as the exporter (layoutText + canvas metrics). */
function TextShapeImpl({ el, visible }: Props) {
  const fv = useFontsVersion();
  useEffect(() => { ensureFont(el); }, [el.fontFamily, el.bold, el.italic, el.text]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = useMemo(
    () => layoutText(el, canvasMeasure),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [el.text, el.fontFamily, el.fontSize, el.bold, el.italic, el.align, el.lineHeight, el.letterSpacing, el.script, el.width, el.fixedWidth, fv],
  );

  const sceneFunc = (konvaCtx: Konva.Context) => {
    const c = (konvaCtx as unknown as { _context: CanvasRenderingContext2D })._context;
    const face = { fontFamily: el.fontFamily, bold: el.bold, italic: el.italic };
    const size = layout.drawSize;
    c.save();
    c.font = canvasFont(face, size);
    c.textBaseline = 'alphabetic';
    c.textAlign = 'left';
    c.fillStyle = el.color;
    layout.lines.forEach((line, li) => {
      if (el.background && line.text.length) {
        const pad = el.fontSize * 0.05;
        c.fillStyle = el.background;
        c.fillRect(line.x - pad, li * layout.lineHeightPt, line.width + pad * 2, layout.lineHeightPt);
        c.fillStyle = el.color;
      }
      if (!line.text) return;
      let end = line.x + line.width;
      const bengali = BENGALI_RE.test(line.text);
      if (line.wordSpacing === 0 && (el.letterSpacing === 0 || bengali)) {
        c.fillText(line.text, line.x, line.baseline);
      } else {
        const words = line.wordSpacing > 0 ? line.text.split(' ') : [line.text];
        let cursor = line.x;
        words.forEach((word, wi) => {
          const chunks = el.letterSpacing !== 0 && !BENGALI_RE.test(word) ? [...word] : [word];
          for (const chunk of chunks) {
            if (chunk === '') continue;
            c.fillText(chunk, cursor, line.baseline);
            cursor += canvasMeasure(chunk, face, size) + el.letterSpacing * [...chunk].length;
          }
          if (wi < words.length - 1) cursor += canvasMeasure(' ', face, size) + el.letterSpacing + line.wordSpacing;
        });
        end = cursor;
      }
      const t = Math.max(0.5, size / 16);
      if (el.underline) c.fillRect(line.x, line.baseline + size * 0.12 - t / 2, end - line.x, t);
      if (el.strike) c.fillRect(line.x, line.baseline - size * 0.28 - t / 2, end - line.x, t);
    });
    c.restore();
  };

  return <Shape sceneFunc={sceneFunc} width={el.width} height={Math.max(el.height, layout.height)} listening={false} visible={visible} perfectDrawEnabled={false} />;
}

export const TextShape = memo(TextShapeImpl);
