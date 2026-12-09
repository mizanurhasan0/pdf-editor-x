'use client';
import * as React from 'react';
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, ArrowDown, ArrowDownUp, ArrowUp, Baseline, Bold, BringToFront, Copy, CopyPlus, Droplets,
  FileInput, Highlighter, Italic, Link2, Lock, MoveHorizontal, RotateCcw, RotateCw, SendToBack, Strikethrough, Subscript, Superscript, Trash2, Underline, Undo2, Unlock,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Tip } from '@/components/ui/tooltip';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { usePagesStore } from '@/stores/pages';
import { useElementsStore } from '@/stores/elements';
import { copySelection, deleteSelection, duplicateElements, moveToPage, reorder, revertOriginal, setLocked, updateElements } from '@/editor/actions';
import { applyTextStyle, setScript, toggleTextFlag, type SelectionInfo } from '@/editor/formatting';
import { useToolbarStore } from '@/stores/toolbar';
import type { DrawingElement, ImageElement, ShapeElement, TextElement, TextStyle } from '@/types/editor';
import { ColorPicker } from './ColorPicker';
import { FontFamilyPicker } from './FontFamilyPicker';
import { FontSizeControl } from './FontSizeControl';
import { NumberField } from './NumberField';
import { SliderPopover } from './SliderPopover';

const unlockedIds = (info: SelectionInfo): string[] => info.elements.filter((e) => !e.locked).map((e) => e.id);

function Toggle({ on, label, shortcut, icon, onClick, disabled }: { on: boolean; label: string; shortcut?: string; icon: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <Tip label={label} shortcut={shortcut}>
      <Button variant={on ? 'active' : 'ghost'} size="icon" disabled={disabled} aria-label={label} aria-pressed={on} onClick={onClick}>{icon}</Button>
    </Tip>
  );
}

export function OpacityControl({ info }: { info: SelectionInfo }) {
  const v = info.primary?.opacity ?? 1;
  return (
    <SliderPopover
      label="Opacity" icon={<Droplets />} unit="%" min={0} max={100} step={1} precision={0}
      value={Math.round(v * 100)} disabled={info.locked}
      onChange={(p) => updateElements(unlockedIds(info), { opacity: p / 100 }, { label: 'Opacity', key: 'opacity' })}
    />
  );
}

/** Typography controls: edits the selected text, or the defaults for new text when `style` comes from the store. */
export function TextControls({ style, disabled }: { style: TextStyle; disabled?: boolean }) {
  const s = style;
  return (
    <>
      <FontFamilyPicker value={s.fontFamily} onChange={(fontFamily) => applyTextStyle({ fontFamily })} disabled={disabled} />
      <FontSizeControl value={s.fontSize} onChange={(fontSize) => applyTextStyle({ fontSize })} disabled={disabled} />
      <Separator orientation="vertical" className="mx-1" />
      <Toggle on={s.bold} label="Bold" shortcut="⌘B" icon={<Bold />} disabled={disabled} onClick={() => toggleTextFlag('bold')} />
      <Toggle on={s.italic} label="Italic" shortcut="⌘I" icon={<Italic />} disabled={disabled} onClick={() => toggleTextFlag('italic')} />
      <Toggle on={s.underline} label="Underline" shortcut="⌘U" icon={<Underline />} disabled={disabled} onClick={() => toggleTextFlag('underline')} />
      <Toggle on={s.strike} label="Strikethrough" icon={<Strikethrough />} disabled={disabled} onClick={() => toggleTextFlag('strike')} />
      <Toggle on={s.script === 'sub'} label="Subscript" icon={<Subscript />} disabled={disabled} onClick={() => setScript('sub')} />
      <Toggle on={s.script === 'super'} label="Superscript" icon={<Superscript />} disabled={disabled} onClick={() => setScript('super')} />
      <Separator orientation="vertical" className="mx-1" />
      <ColorPicker label="Text colour" icon={<Baseline />} value={s.color} disabled={disabled} onChange={(c) => c && applyTextStyle({ color: c })} />
      <ColorPicker label="Highlight colour" icon={<Highlighter />} allowNone value={s.background} disabled={disabled} onChange={(background) => applyTextStyle({ background })} />
      <Separator orientation="vertical" className="mx-1" />
      <Toggle on={s.align === 'left'} label="Align left" icon={<AlignLeft />} disabled={disabled} onClick={() => applyTextStyle({ align: 'left' })} />
      <Toggle on={s.align === 'center'} label="Align centre" icon={<AlignCenter />} disabled={disabled} onClick={() => applyTextStyle({ align: 'center' })} />
      <Toggle on={s.align === 'right'} label="Align right" icon={<AlignRight />} disabled={disabled} onClick={() => applyTextStyle({ align: 'right' })} />
      <Toggle on={s.align === 'justify'} label="Justify" icon={<AlignJustify />} disabled={disabled} onClick={() => applyTextStyle({ align: 'justify' })} />
      <Separator orientation="vertical" className="mx-1" />
      <SliderPopover label="Line height" icon={<ArrowDownUp />} min={0.8} max={3} step={0.05} precision={2} value={s.lineHeight} disabled={disabled} onChange={(lineHeight) => applyTextStyle({ lineHeight })} />
      <SliderPopover label="Letter spacing (pt)" icon={<MoveHorizontal />} min={-2} max={20} step={0.1} precision={1} unit="pt" value={s.letterSpacing} disabled={disabled} onChange={(letterSpacing) => applyTextStyle({ letterSpacing })} />
    </>
  );
}

export function TextSelectionControls({ info }: { info: SelectionInfo }) {
  const first = info.primary as TextElement;
  const origin = info.elements.length === 1 ? first.origin : undefined;
  return (
    <>
      <TextControls style={first} disabled={info.locked} />
      <OpacityControl info={info} />
      {origin && (
        <>
          <Separator orientation="vertical" className="mx-1" />
          {origin.dirty && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300" title="The original text is covered by a mask; it is not removed from the PDF.">Overlay edit</span>}
          <Button variant="ghost" size="xs" disabled={!origin.dirty && !origin.removed} onClick={() => revertOriginal(first.id)}><Undo2 /> Revert to original</Button>
        </>
      )}
    </>
  );
}

export function ImageControls({ info }: { info: SelectionInfo }) {
  const ids = unlockedIds(info);
  const keep = (info.primary as ImageElement).keepAspect;
  const rotate = (d: number) => updateElements(ids, (e) => ({ rotation: (((e.rotation + d) % 360) + 360) % 360 }), { label: 'Rotate', key: 'rotate90' });
  return (
    <>
      <OpacityControl info={info} />
      <Toggle on={keep} label="Lock aspect ratio" icon={<Link2 />} disabled={info.locked} onClick={() => updateElements(ids, { keepAspect: !keep }, { label: 'Lock aspect ratio', key: 'keepAspect' })} />
      <Separator orientation="vertical" className="mx-1" />
      <Tip label="Rotate 90° counter-clockwise"><Button variant="ghost" size="icon" disabled={info.locked} aria-label="Rotate counter-clockwise" onClick={() => rotate(-90)}><RotateCcw /></Button></Tip>
      <Tip label="Rotate 90° clockwise"><Button variant="ghost" size="icon" disabled={info.locked} aria-label="Rotate clockwise" onClick={() => rotate(90)}><RotateCw /></Button></Tip>
    </>
  );
}

function StrokeWidth({ value, onChange, disabled }: { value: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <Tip label="Stroke width (pt)">
      <div><NumberField value={value} min={0} max={100} step={0.5} precision={2} unit="pt" disabled={disabled} onCommit={onChange} className="w-[4.5rem]" aria-label="Stroke width" /></div>
    </Tip>
  );
}

export function ShapeControls({ info }: { info: SelectionInfo }) {
  const ids = unlockedIds(info);
  const sh = info.primary as ShapeElement;
  const isLine = sh.shape === 'line' || sh.shape === 'arrow';
  const patch = (p: Partial<ShapeElement>, key: string) => updateElements(ids, p, { label: 'Format shape', key: `shape:${key}` });
  return (
    <>
      {!isLine && <ColorPicker label="Fill colour" icon={<PaintBucketIcon />} allowNone value={sh.fill} disabled={info.locked} onChange={(fill) => patch({ fill }, 'fill')} />}
      <ColorPicker label="Stroke colour" icon={<StrokeIcon />} value={sh.stroke} disabled={info.locked} onChange={(stroke) => stroke && patch({ stroke }, 'stroke')} />
      <StrokeWidth value={sh.strokeWidth} disabled={info.locked} onChange={(strokeWidth) => patch({ strokeWidth }, 'sw')} />
      {info.elements.every((e) => e.type === 'shape' && e.shape === 'rounded') && (
        <Tip label="Corner radius (pt)">
          <div><NumberField value={sh.radius} min={0} max={500} step={1} precision={1} unit="pt" disabled={info.locked} onCommit={(radius) => patch({ radius }, 'radius')} className="w-[4.5rem]" aria-label="Corner radius" /></div>
        </Tip>
      )}
      <OpacityControl info={info} />
    </>
  );
}

export function DrawingControls({ info }: { info: SelectionInfo }) {
  const ids = unlockedIds(info);
  const d = info.primary as DrawingElement;
  const patch = (p: Partial<DrawingElement>, key: string) => updateElements(ids, p, { label: 'Format drawing', key: `draw:${key}` });
  return (
    <>
      <ColorPicker label="Stroke colour" icon={<StrokeIcon />} value={d.stroke} disabled={info.locked} onChange={(stroke) => stroke && patch({ stroke }, 'stroke')} />
      <StrokeWidth value={d.strokeWidth} disabled={info.locked} onChange={(strokeWidth) => patch({ strokeWidth }, 'sw')} />
      <OpacityControl info={info} />
    </>
  );
}

/** Defaults for the next shape when the shape tool is active and nothing is selected. */
export function ShapeDefaultsControls() {
  const d = useToolbarStore((s) => s.shapeDefaults);
  const set = useToolbarStore((s) => s.setShapeDefaults);
  return (
    <>
      <ColorPicker label="Fill colour" icon={<PaintBucketIcon />} allowNone value={d.fill} onChange={(fill) => set({ fill })} />
      <ColorPicker label="Stroke colour" icon={<StrokeIcon />} allowNone value={d.stroke} onChange={(stroke) => set({ stroke })} />
      <StrokeWidth value={d.strokeWidth} onChange={(strokeWidth) => set({ strokeWidth })} />
    </>
  );
}

function PaintBucketIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4"><path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z" /><path d="m5 2 5 5" /><path d="M2 13h15" /><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z" /></svg>;
}
function StrokeIcon() {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="size-4"><rect x="4" y="4" width="16" height="16" rx="3" /></svg>;
}

function MoveToPage({ ids, disabled }: { ids: string[]; disabled: boolean }) {
  const pages = usePagesStore((s) => s.pages);
  const cur = info0(ids);
  return (
    <DropdownMenu>
      <Tip label="Move to another page">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" disabled={disabled || pages.length < 2} aria-label="Move to another page"><FileInput /></Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent className="max-h-72 overflow-y-auto">
        <DropdownMenuLabel>Move to page</DropdownMenuLabel>
        {pages.map((p, i) => (
          <DropdownMenuItem key={p.id} disabled={p.id === cur} onSelect={() => moveToPage(ids, p.id)}>Page {i + 1}{p.id === cur ? ' (current)' : ''}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
/** Page of the first selected element. */
const info0 = (ids: string[]): string | undefined => {
  const e = useElementsStore.getState().elements.find((x) => x.id === ids[0]);
  return e?.pageId;
};

export function ArrangeControls({ info }: { info: SelectionInfo }) {
  const ids = info.elements.map((e) => e.id);
  const free = info.locked;
  return (
    <div className="flex items-center gap-0.5">
      <Tip label="Bring to front"><Button variant="ghost" size="icon" disabled={free} aria-label="Bring to front" onClick={() => reorder(ids, 'front')}><BringToFront /></Button></Tip>
      <Tip label="Bring forward"><Button variant="ghost" size="icon" disabled={free} aria-label="Bring forward" onClick={() => reorder(ids, 'forward')}><ArrowUp /></Button></Tip>
      <Tip label="Send backward"><Button variant="ghost" size="icon" disabled={free} aria-label="Send backward" onClick={() => reorder(ids, 'backward')}><ArrowDown /></Button></Tip>
      <Tip label="Send to back"><Button variant="ghost" size="icon" disabled={free} aria-label="Send to back" onClick={() => reorder(ids, 'back')}><SendToBack /></Button></Tip>
      <Separator orientation="vertical" className="mx-1" />
      <Tip label="Copy" shortcut="⌘C"><Button variant="ghost" size="icon" disabled={free} aria-label="Copy" onClick={copySelection}><Copy /></Button></Tip>
      <Tip label="Duplicate" shortcut="⌘D"><Button variant="ghost" size="icon" disabled={free} aria-label="Duplicate" onClick={() => duplicateElements(ids)}><CopyPlus /></Button></Tip>
      <MoveToPage ids={ids} disabled={free} />
      <Tip label={info.locked ? 'Unlock' : 'Lock'}>
        <Button variant={info.locked ? 'active' : 'ghost'} size="icon" aria-label={info.locked ? 'Unlock' : 'Lock'} aria-pressed={info.locked} onClick={() => setLocked(ids, !info.locked)}>{info.locked ? <Lock /> : <Unlock />}</Button>
      </Tip>
      <Tip label="Delete" shortcut="⌫"><Button variant="ghost" size="icon" disabled={free} aria-label="Delete" className="hover:text-destructive" onClick={deleteSelection}><Trash2 /></Button></Tip>
    </div>
  );
}
