'use client';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { PageModel, TextElement } from '@/types/editor';
import { baseToDisplay } from '@/engine/coords';
import { fontCss } from '@/lib/constants';
import { effectiveFontSize } from '@/engine/text/layout';
import { deleteElements, updateElements } from '@/editor/actions';
import { useTextEditStore } from '@/stores/textEdit';

interface Props {
  el: TextElement;
  page: PageModel;
  zoom: number;
}

/**
 * Inline editor: a transparent <textarea> laid exactly over the Konva text. It is uncontrolled
 * (IME / Bangla composition is never interrupted); every change flows to the store, which re-flows the box.
 */
export function TextEditOverlay({ el, page, zoom }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef(false);
  const elRef = useRef(el);
  elRef.current = el;

  useLayoutEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.focus({ preventScroll: true });
    const n = ta.value.length;
    ta.setSelectionRange(n, n);
  }, []);

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    const cur = elRef.current;
    const value = ref.current?.value ?? cur.text;
    useTextEditStore.getState().stop();
    if (value.trim() === '') deleteElements([cur.id]);
  };

  // (re-armed on mount: React StrictMode runs mount -> cleanup -> mount in dev, which used to leave the editor unable to finish)
  useEffect(() => { doneRef.current = false; return () => { doneRef.current = true; }; }, []);

  const base = { width: page.width, height: page.height };
  const c = baseToDisplay({ x: el.x + el.width / 2, y: el.y + el.height / 2 }, base, page.rotation);
  const slack = el.fixedWidth ? 0 : Math.max(6, el.fontSize * 0.6) * zoom;
  const w = el.width * zoom;
  const h = el.height * zoom;
  const fs = effectiveFontSize(el) * zoom;
  const pristine = !!el.origin && !el.origin.dirty;

  return (
    <textarea
      ref={ref}
      defaultValue={el.text}
      spellCheck={false}
      wrap={el.fixedWidth ? 'soft' : 'off'}
      onChange={(e) => updateElements([el.id], { text: e.target.value }, { label: 'Edit text', key: 'text:' + el.id })}
      onBlur={finish}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); finish(); }
      }}
      onKeyUp={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: 'absolute',
        left: c.x * zoom - w / 2,
        top: c.y * zoom - h / 2,
        width: w + slack,
        height: Math.max(h, fs),
        transform: `rotate(${el.rotation + page.rotation}deg)`,
        transformOrigin: `${w / 2}px ${h / 2}px`,
        margin: 0,
        padding: 0,
        border: 'none',
        outline: `${Math.max(1, zoom)}px solid rgba(37,99,235,0.9)`,
        outlineOffset: 2,
        resize: 'none',
        overflow: 'hidden',
        background: pristine ? el.origin!.maskColor : 'transparent',
        color: el.color,
        caretColor: el.color,
        fontFamily: fontCss(el.fontFamily),
        fontSize: fs,
        fontWeight: el.bold ? 700 : 400,
        fontStyle: el.italic ? 'italic' : 'normal',
        lineHeight: `${el.fontSize * el.lineHeight * zoom}px`,
        letterSpacing: el.letterSpacing * zoom,
        textAlign: el.align === 'justify' ? 'left' : el.align,
        whiteSpace: el.fixedWidth ? 'pre-wrap' : 'pre',
        overflowWrap: el.fixedWidth ? 'anywhere' : 'normal',
        textDecoration: [el.underline ? 'underline' : '', el.strike ? 'line-through' : ''].filter(Boolean).join(' ') || 'none',
        opacity: el.opacity,
        zIndex: 30,
        pointerEvents: 'auto',
      }}
    />
  );
}
