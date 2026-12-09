'use client';
import * as React from 'react';
import { MoreHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tip } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { useSelectionInfo } from '@/editor/formatting';
import { useToolbarStore } from '@/stores/toolbar';
import type { Tool } from '@/types/editor';
import { ArrangeControls, DrawingControls, ImageControls, OpacityControl, ShapeControls, ShapeDefaultsControls, TextControls, TextSelectionControls } from './ContextControls';
import { ToolButtons } from './ToolButtons';

const HINTS: Record<Tool, string> = {
  select: 'Click an element to select it, or drag to move it.',
  hand: 'Drag to pan around the document.',
  'text-edit': 'Click existing text on the page to edit it.',
  'add-text': 'Click the page to add text',
  image: 'Click the page to place an image.',
  shape: 'Drag on the page to draw a shape.',
  signature: 'Choose or draw a signature.',
  pen: 'Draw freehand on the page.',
  eraser: 'Drag over drawings to erase them.',
  region: 'Drag a rectangle around any area (text + graphics) to lift it, then move it.',
};

function Hint({ children }: { children: string }) {
  return <span className="whitespace-nowrap px-1 text-xs text-muted-foreground">{children}</span>;
}

const MORE_W = 40;

/**
 * Lays the context controls out in one row. Whatever does not fit is hidden from the row and shown
 * in a "more" popover instead (no horizontal scrollbar). Items are the direct children of `children`'s
 * wrapper; the popover renders the same controls again and hides the ones that are already visible.
 */
function OverflowRow({ children }: { children: React.ReactNode }) {
  const clipRef = React.useRef<HTMLDivElement>(null);
  const innerRef = React.useRef<HTMLDivElement>(null);
  const [first, setFirst] = React.useState<number | null>(null); // index of the first hidden item

  const measure = React.useCallback(() => {
    const clip = clipRef.current, inner = innerRef.current;
    if (!clip || !inner) return;
    const items = Array.from(inner.children) as HTMLElement[];
    items.forEach((el) => el.removeAttribute('data-overflow'));
    const avail = clip.clientWidth;
    const right = (el: HTMLElement) => el.offsetLeft + el.offsetWidth;
    let idx: number | null = null;
    if (items.length && right(items[items.length - 1]) > avail) {
      const limit = avail - MORE_W;
      idx = items.findIndex((el) => right(el) > limit);
      if (idx < 0) idx = null;
    }
    if (idx !== null) items.forEach((el, i) => { if (i >= idx!) el.setAttribute('data-overflow', ''); });
    setFirst((prev) => (prev === idx ? prev : idx));
  }, []);

  React.useLayoutEffect(() => { measure(); });
  React.useEffect(() => {
    const clip = clipRef.current, inner = innerRef.current;
    if (!clip || !inner) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(clip);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [measure]);

  const hideVisible = React.useCallback((node: HTMLDivElement | null) => {
    if (!node || first === null) return;
    Array.from(node.children).forEach((el, i) => { (el as HTMLElement).style.display = i < first ? 'none' : ''; });
  }, [first]);

  return (
    <div ref={clipRef} className="relative min-w-0 flex-1 overflow-clip">
      <div ref={innerRef} className="flex w-max items-center gap-0.5 [&>[data-overflow]]:invisible">{children}</div>
      {first !== null && (
        <div className="absolute inset-y-0 right-0 flex items-center bg-gradient-to-l from-background from-70% to-transparent pl-3">
          <Popover>
            <Tip label="More options">
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="More toolbar options"><MoreHorizontal /></Button>
              </PopoverTrigger>
            </Tip>
            <PopoverContent align="end" className="w-auto max-w-[min(92vw,640px)] p-2">
              <div ref={hideVisible} className="flex flex-wrap items-center gap-1">{children}</div>
            </PopoverContent>
          </Popover>
        </div>
      )}
    </div>
  );
}

export function FormattingToolbar() {
  const info = useSelectionInfo();
  const tool = useToolbarStore((s) => s.tool);
  const defaults = useToolbarStore((s) => s.textDefaults);

  let context: React.ReactNode;
  switch (info.kind) {
    case 'text': context = <TextSelectionControls info={info} />; break;
    case 'image': context = <ImageControls info={info} />; break;
    case 'shape': context = <ShapeControls info={info} />; break;
    case 'drawing': context = <DrawingControls info={info} />; break;
    case 'region': context = <><Hint>Region — drag to move, corners to resize, Cmd/Ctrl+D to copy</Hint><OpacityControl info={info} /></>; break;
    case 'mixed': context = <><Hint>{`${info.elements.length} elements selected`}</Hint><OpacityControl info={info} /></>; break;
    default:
      context = tool === 'add-text' || tool === 'text-edit'
        ? <><Hint>{HINTS[tool]}</Hint><Separator orientation="vertical" className="mx-1" /><TextControls style={defaults} /></>
        : tool === 'shape'
          ? <><Hint>{HINTS[tool]}</Hint><Separator orientation="vertical" className="mx-1" /><ShapeDefaultsControls /></>
          : <Hint>{HINTS[tool]}</Hint>;
  }

  return (
    <div role="toolbar" aria-label="Formatting" className="flex h-12 shrink-0 items-center gap-1 overflow-clip border-b border-border bg-background px-2 py-1">
      <div className="flex shrink-0 items-center gap-1"><ToolButtons /><Separator orientation="vertical" className="mx-1" /></div>
      <OverflowRow>
        {context}
        {info.kind !== 'none' && (
          <div className="flex shrink-0 items-center gap-1 pl-2">
            <Separator orientation="vertical" className="mx-1" />
            <ArrangeControls info={info} />
          </div>
        )}
      </OverflowRow>
    </div>
  );
}
