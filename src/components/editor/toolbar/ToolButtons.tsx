'use client';
import * as React from 'react';
import { BoxSelect, ArrowUpRight, Circle, ChevronDown, Eraser, Hand, Image as ImageIcon, MousePointer2, Minus, PenLine, PenTool, Shapes, Square, TextCursorInput, Type } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Slider } from '@/components/ui/slider';
import { Tip } from '@/components/ui/tooltip';
import { setToolSafe } from '@/editor/actions';
import { insertImageFile } from '@/editor/images';
import { useToolbarStore } from '@/stores/toolbar';
import { useUiStore } from '@/stores/ui';
import { MAX_IMAGE_BYTES } from '@/lib/constants';
import { cn } from '@/lib/utils';
import type { ShapeKind, Tool } from '@/types/editor';
import { ColorPicker } from './ColorPicker';
import { NumberField } from './NumberField';

/** Applied to a tool button so it grows to fit its name when the toolbar has room (`data-labels`). */
const WITH_NAME = 'group-data-[labels]/tb:w-auto group-data-[labels]/tb:gap-1.5 group-data-[labels]/tb:px-2';

function Name({ children }: { children: string }) {
  return <span className="hidden whitespace-nowrap text-xs font-medium group-data-[labels]/tb:inline">{children}</span>;
}

function ToolBtn({ tool, label, name, shortcut, icon }: { tool: Tool; label: string; name: string; shortcut?: string; icon: React.ReactNode }) {
  const active = useToolbarStore((s) => s.tool === tool);
  return (
    <Tip label={label} shortcut={shortcut}>
      <Button variant={active ? 'active' : 'ghost'} size="icon" className={WITH_NAME} aria-label={label} aria-pressed={active} onClick={() => setToolSafe(tool)}>{icon}<Name>{name}</Name></Button>
    </Tip>
  );
}

const SHAPES: { kind: ShapeKind; label: string; icon: React.ReactNode }[] = [
  { kind: 'rect', label: 'Rectangle', icon: <Square /> },
  { kind: 'rounded', label: 'Rounded rectangle', icon: <Square className="rounded-[5px]" /> },
  { kind: 'circle', label: 'Circle', icon: <Circle /> },
  { kind: 'ellipse', label: 'Ellipse', icon: <Circle className="scale-x-125" /> },
  { kind: 'line', label: 'Line', icon: <Minus className="-rotate-45" /> },
  { kind: 'arrow', label: 'Arrow', icon: <ArrowUpRight /> },
];

function ShapeMenu() {
  const active = useToolbarStore((s) => s.tool === 'shape');
  const kind = useToolbarStore((s) => s.shapeKind);
  const current = SHAPES.find((s) => s.kind === kind) ?? SHAPES[0];
  return (
    <div className="flex items-center">
      <Tip label={`Shape: ${current.label}`} shortcut="S">
        <Button variant={active ? 'active' : 'ghost'} size="icon" className={cn('rounded-r-none', WITH_NAME)} aria-label="Draw shape" aria-pressed={active} onClick={() => setToolSafe('shape')}>
          {active ? current.icon : <Shapes />}
          <Name>Shape</Name>
        </Button>
      </Tip>
      <DropdownMenu>
        <Tip label="Choose shape">
          <DropdownMenuTrigger asChild>
            <Button variant={active ? 'active' : 'ghost'} size="icon-sm" className="-ml-px h-8 w-4 rounded-l-none px-0" aria-label="Choose shape"><ChevronDown className="!size-3" /></Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent>
          {SHAPES.map((s) => (
            <DropdownMenuItem key={s.kind} onSelect={() => { useToolbarStore.getState().setShapeKind(s.kind); setToolSafe('shape'); }} className={cn(s.kind === kind && 'bg-primary/10 text-primary')}>
              {s.icon} {s.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function PenControl() {
  const active = useToolbarStore((s) => s.tool === 'pen');
  const color = useToolbarStore((s) => s.penColor);
  const width = useToolbarStore((s) => s.penWidth);
  const setPen = useToolbarStore((s) => s.setPen);
  return (
    <div className="flex items-center">
      <Tip label="Pen (freehand)" shortcut="P">
        <Button variant={active ? 'active' : 'ghost'} size="icon" className={cn('relative rounded-r-none', WITH_NAME)} aria-label="Pen" aria-pressed={active} onClick={() => setToolSafe('pen')}>
          <PenLine />
          <Name>Pen</Name>
          <span className="absolute inset-x-2 bottom-0.5 rounded-full" style={{ backgroundColor: color, height: Math.min(4, Math.max(1, width / 2)) }} />
        </Button>
      </Tip>
      <Popover>
        <Tip label="Pen colour and width">
          <PopoverTrigger asChild>
            <Button variant={active ? 'active' : 'ghost'} size="icon-sm" className="-ml-px h-8 w-4 rounded-l-none px-0" aria-label="Pen options"><ChevronDown className="!size-3" /></Button>
          </PopoverTrigger>
        </Tip>
        <PopoverContent className="w-60 space-y-3">
          <div className="text-xs font-medium text-muted-foreground">Pen</div>
          <ColorPicker variant="field" label="Pen colour" value={color} onChange={(c) => c && setPen({ color: c })} />
          <div className="space-y-1.5">
            <div className="text-[11px] text-muted-foreground">Width (pt)</div>
            <Slider min={0.5} max={24} step={0.5} value={width} onChange={(e) => setPen({ width: Number(e.target.value) })} />
            <NumberField value={width} min={0.25} max={72} step={0.5} precision={2} unit="pt" onCommit={(v) => setPen({ width: v })} aria-label="Pen width" />
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function ToolButtons() {
  const fileRef = React.useRef<HTMLInputElement>(null);
  const toast = useUiStore((s) => s.toast);

  const onImage = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) { toast('error', 'That image is larger than 15 MB.'); return; }
    try { await insertImageFile(file); } catch (e) { toast('error', (e as Error).message || 'Could not insert the image.'); }
  };

  return (
    <div className="flex items-center gap-0.5">
      <ToolBtn tool="select" label="Select" name="Select" shortcut="V" icon={<MousePointer2 />} />
      <ToolBtn tool="hand" label="Hand (pan)" name="Hand" shortcut="H" icon={<Hand />} />
      <ToolBtn tool="text-edit" label="Edit existing text" name="Edit text" icon={<TextCursorInput />} />
      <ToolBtn tool="add-text" label="Add text" name="Add text" shortcut="T" icon={<Type />} />
      <Tip label="Insert image" shortcut="I">
        <Button variant="ghost" size="icon" className={WITH_NAME} aria-label="Insert image" onClick={() => fileRef.current?.click()}><ImageIcon /><Name>Image</Name></Button>
      </Tip>
      <input ref={fileRef} data-image-input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { void onImage(e.target.files?.[0]); e.target.value = ''; }} />
      <ShapeMenu />
      <Tip label="Signature">
        <Button variant="ghost" size="icon" className={WITH_NAME} aria-label="Signature" onClick={() => useUiStore.getState().set({ signatureOpen: true })}><PenTool /><Name>Sign</Name></Button>
      </Tip>
      <PenControl />
      <ToolBtn tool="region" label="Move region (text + graphics)" name="Move area" shortcut="R" icon={<BoxSelect />} />
      <ToolBtn tool="eraser" label="Eraser" name="Eraser" shortcut="X" icon={<Eraser />} />
    </div>
  );
}
