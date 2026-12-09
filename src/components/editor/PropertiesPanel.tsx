'use client';
import * as React from 'react';
import { Bold, Italic, Lock, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Separator } from '@/components/ui/separator';
import { deleteElements, revertOriginal, setGlobalFont, updateElements } from '@/editor/actions';
import { useUiStore } from '@/stores/ui';
import type { FontFamilyId } from '@/types/editor';
import { applyTextStyle, useSelectionInfo, type SelectionInfo } from '@/editor/formatting';
import { usePagesStore } from '@/stores/pages';
import { cn, debounce } from '@/lib/utils';
import type { DrawingElement, EditorElement, ImageElement, ShapeElement, TextElement } from '@/types/editor';
import { ColorPicker } from './toolbar/ColorPicker';
import { FontFamilyPicker } from './toolbar/FontFamilyPicker';
import { NumberField } from './toolbar/NumberField';
import { ArrangeControls } from './toolbar/ContextControls';

/* ---------------------------------------------------------------- helpers */

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2.5 border-b border-border px-4 py-3.5 last:border-b-0">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1 text-[11px] text-muted-foreground', className)}>
      {label}
      {children}
    </label>
  );
}

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span>{label}</span>
      <button
        type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('relative h-5 w-9 rounded-full border border-border transition-colors disabled:opacity-40', checked ? 'bg-primary' : 'bg-secondary')}
      >
        <span className={cn('absolute top-0.5 size-3.5 rounded-full bg-background shadow transition-all', checked ? 'left-[1.1rem]' : 'left-0.5')} />
      </button>
    </div>
  );
}

const norm360 = (v: number): number => ((v % 360) + 360) % 360;

function useIds(info: SelectionInfo): string[] {
  return React.useMemo(() => info.elements.filter((e) => !e.locked).map((e) => e.id), [info.elements]);
}

function OpacityField({ info, ids }: { info: SelectionInfo; ids: string[] }) {
  const pct = Math.round((info.primary?.opacity ?? 1) * 100);
  const set = (p: number) => updateElements(ids, { opacity: p / 100 }, { label: 'Opacity', key: 'opacity' });
  return (
    <Field label="Opacity">
      <div className="flex items-center gap-2">
        <Slider min={0} max={100} step={1} value={pct} disabled={info.locked} onChange={(e) => set(Number(e.target.value))} />
        <NumberField value={pct} min={0} max={100} step={1} precision={0} unit="%" disabled={info.locked} onCommit={set} className="w-20 shrink-0" aria-label="Opacity" />
      </div>
    </Field>
  );
}

function Geometry({ el, info, ids, keepAspect, isText }: { el: EditorElement; info: SelectionInfo; ids: string[]; keepAspect?: boolean; isText?: boolean }) {
  const d = info.locked;
  const patch = (p: Partial<EditorElement>, key: string) => updateElements(ids, p, { label: 'Transform', key: `geo:${key}` });
  const img = el.type === 'image' ? el : null;
  const num = (label: string, value: number, onCommit: (v: number) => void, opts: { min?: number; max?: number; unit?: string } = {}) => (
    <Field label={label}>
      <NumberField value={value} onCommit={onCommit} unit={opts.unit ?? 'pt'} min={opts.min} max={opts.max} precision={1} disabled={d} aria-label={label} />
    </Field>
  );
  return (
    <div className="grid grid-cols-2 gap-2">
      {num('X', el.x, (x) => patch({ x }, 'x'))}
      {num('Y', el.y, (y) => patch({ y }, 'y'))}
      {num('Width', el.width, (width) => patch(isText ? { width, fixedWidth: true } : { width }, 'w'), { min: 1 })}
      {num('Height', el.height, (height) => patch(img && keepAspect ? { height, width: height * (img.naturalWidth / img.naturalHeight) } : { height }, 'h'), { min: 1 })}
      {num('Rotation', el.rotation, (r) => patch({ rotation: norm360(r) }, 'rot'), { unit: '°' })}
    </div>
  );
}

/* ------------------------------------------------------------------ text */

function TextContent({ el, disabled }: { el: TextElement; disabled: boolean }) {
  const [val, setVal] = React.useState(el.text);
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const id = el.id;
  const commit = React.useMemo(
    () => debounce((text: string) => updateElements([id], { text }, { label: 'Edit text', key: `text:${id}` }), 250),
    [id],
  );
  React.useEffect(() => () => commit.flush(), [commit]);
  React.useEffect(() => {
    if (document.activeElement !== ref.current) setVal(el.text);
  }, [el.text, id]);
  return (
    <textarea
      ref={ref}
      value={val}
      disabled={disabled}
      rows={4}
      aria-label="Text content"
      onChange={(e) => { setVal(e.target.value); commit(e.target.value); }}
      onKeyDown={(e) => e.stopPropagation()}
      className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-2 text-sm shadow-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
    />
  );
}

function TextPanel({ info, ids }: { info: SelectionInfo; ids: string[] }) {
  const el = info.primary as TextElement;
  const single = info.elements.length === 1;
  const d = info.locked;
  return (
    <>
      <Section title="Text">
        {single && <TextContent el={el} disabled={d} />}
        {single && el.origin && (
          <div className="space-y-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs leading-snug">
            <div className="font-medium">Original font: {el.origin.originalFont ?? 'unknown'}</div>
            <p className="text-muted-foreground">Overlay edit — the original text is covered, not removed from the PDF.</p>
            <Button variant="outline" size="xs" onClick={() => revertOriginal(el.id)}><Undo2 /> Revert to original</Button>
          </div>
        )}
        <Field label="Font"><FontFamilyPicker value={el.fontFamily} onChange={(fontFamily) => applyTextStyle({ fontFamily })} disabled={d} className="w-full" /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Size">
            <NumberField value={el.fontSize} min={1} max={400} step={1} precision={1} unit="pt" disabled={d} onCommit={(fontSize) => applyTextStyle({ fontSize })} aria-label="Font size" />
          </Field>
          <Field label="Weight">
            <div className="grid grid-cols-2 gap-1">
              <Button variant={!el.bold ? 'active' : 'outline'} size="sm" disabled={d} onClick={() => applyTextStyle({ bold: false })}>Regular</Button>
              <Button variant={el.bold ? 'active' : 'outline'} size="sm" disabled={d} onClick={() => applyTextStyle({ bold: true })}><Bold /></Button>
            </div>
          </Field>
        </div>
        <div className="flex items-center gap-2">
          <Button variant={el.italic ? 'active' : 'outline'} size="sm" disabled={d} onClick={() => applyTextStyle({ italic: !el.italic })}><Italic /> Italic</Button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Colour"><ColorPicker variant="field" label="Text colour" value={el.color} disabled={d} onChange={(c) => c && applyTextStyle({ color: c })} /></Field>
          <Field label="Highlight"><ColorPicker variant="field" label="Highlight colour" allowNone value={el.background} disabled={d} onChange={(background) => applyTextStyle({ background })} /></Field>
        </div>
      </Section>
      {single && <Section title="Position & size"><Geometry el={el} info={info} ids={ids} isText /></Section>}
      <Section title="Appearance"><OpacityField info={info} ids={ids} /></Section>
    </>
  );
}

/* ----------------------------------------------------------------- others */

function ImagePanel({ info, ids }: { info: SelectionInfo; ids: string[] }) {
  const el = info.primary as ImageElement;
  return (
    <>
      <Section title="Image">
        <Switch label="Maintain aspect ratio" checked={el.keepAspect} disabled={info.locked} onChange={(keepAspect) => updateElements(ids, keepAspect ? { keepAspect, height: el.width * (el.naturalHeight / el.naturalWidth) } : { keepAspect }, { label: 'Aspect ratio', key: 'keepAspect' })} />
        <div className="text-xs text-muted-foreground">Original size {el.naturalWidth} × {el.naturalHeight} px</div>
      </Section>
      {info.elements.length === 1 && <Section title="Position & size"><Geometry el={el} info={info} ids={ids} keepAspect={el.keepAspect} /></Section>}
      <Section title="Appearance"><OpacityField info={info} ids={ids} /></Section>
    </>
  );
}

function RegionPanel({ info, ids }: { info: SelectionInfo; ids: string[] }) {
  const el = info.primary as import('@/types/editor').RegionElement;
  return (
    <>
      <Section title="Region">
        <p className="text-xs leading-snug text-muted-foreground">
          A captured area of the original page. On export it is re-embedded as vector content (text stays text) and the old spot is covered with the sampled page colour.
        </p>
        <Button size="sm" variant="outline" className="w-full text-destructive hover:text-destructive" disabled={info.locked} onClick={() => deleteElements(ids)}>Delete this area</Button>
        <Switch label="Copy (keep original in place)" checked={el.keepOriginal} disabled={info.locked} onChange={(keepOriginal) => updateElements(ids, { keepOriginal }, { label: 'Region copy mode', key: 'keepOriginal' })} />
      </Section>
      {info.elements.length === 1 && <Section title="Position & size"><Geometry el={el} info={info} ids={ids} /></Section>}
      <Section title="Appearance"><OpacityField info={info} ids={ids} /></Section>
    </>
  );
}

function ShapePanel({ info, ids }: { info: SelectionInfo; ids: string[] }) {
  const el = info.primary as ShapeElement;
  const d = info.locked;
  const isLine = el.shape === 'line' || el.shape === 'arrow';
  const patch = (p: Partial<ShapeElement>, key: string) => updateElements(ids, p, { label: 'Format shape', key: `shape:${key}` });
  return (
    <>
      <Section title="Shape">
        <div className="grid grid-cols-2 gap-2">
          {!isLine && <Field label="Fill"><ColorPicker variant="field" label="Fill colour" allowNone value={el.fill} disabled={d} onChange={(fill) => patch({ fill }, 'fill')} /></Field>}
          <Field label="Stroke"><ColorPicker variant="field" label="Stroke colour" value={el.stroke} disabled={d} onChange={(stroke) => stroke && patch({ stroke }, 'stroke')} /></Field>
          <Field label="Stroke width"><NumberField value={el.strokeWidth} min={0} max={100} step={0.5} precision={2} unit="pt" disabled={d} onCommit={(strokeWidth) => patch({ strokeWidth }, 'sw')} aria-label="Stroke width" /></Field>
          {el.shape === 'rounded' && <Field label="Corner radius"><NumberField value={el.radius} min={0} max={500} step={1} precision={1} unit="pt" disabled={d} onCommit={(radius) => patch({ radius }, 'radius')} aria-label="Corner radius" /></Field>}
        </div>
      </Section>
      {info.elements.length === 1 && <Section title="Position & size"><Geometry el={el} info={info} ids={ids} /></Section>}
      <Section title="Appearance"><OpacityField info={info} ids={ids} /></Section>
    </>
  );
}

function DrawingPanel({ info, ids }: { info: SelectionInfo; ids: string[] }) {
  const el = info.primary as DrawingElement;
  const d = info.locked;
  const patch = (p: Partial<DrawingElement>, key: string) => updateElements(ids, p, { label: 'Format drawing', key: `draw:${key}` });
  return (
    <>
      <Section title="Drawing">
        <div className="grid grid-cols-2 gap-2">
          <Field label="Stroke"><ColorPicker variant="field" label="Stroke colour" value={el.stroke} disabled={d} onChange={(stroke) => stroke && patch({ stroke }, 'stroke')} /></Field>
          <Field label="Width"><NumberField value={el.strokeWidth} min={0.25} max={100} step={0.5} precision={2} unit="pt" disabled={d} onCommit={(strokeWidth) => patch({ strokeWidth }, 'sw')} aria-label="Stroke width" /></Field>
        </div>
      </Section>
      {info.elements.length === 1 && <Section title="Position & size"><Geometry el={el} info={info} ids={ids} /></Section>}
      <Section title="Appearance"><OpacityField info={info} ids={ids} /></Section>
    </>
  );
}

function MultiPanel({ info, ids }: { info: SelectionInfo; ids: string[] }) {
  const counts = new Map<string, number>();
  for (const e of info.elements) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  return (
    <>
      <Section title="Selection">
        <p className="text-sm">{info.elements.length} elements selected</p>
        <p className="text-xs text-muted-foreground">{[...counts].map(([t, n]) => `${n} ${t}`).join(', ')}</p>
      </Section>
      <Section title="Appearance"><OpacityField info={info} ids={ids} /></Section>
    </>
  );
}

function GlobalFont() {
  const [family, setFamily] = React.useState<FontFamilyId>('Arial');
  const [busy, setBusy] = React.useState(false);
  const toast = useUiStore((s) => s.toast);
  const run = async (scope: 'page' | 'all') => {
    setBusy(true);
    try {
      const n = await setGlobalFont(family, scope);
      toast(n ? 'success' : 'info', n ? `Changed ${n} text block${n > 1 ? 's' : ''} to ${family}. Undo with Cmd+Z.` : 'No text needed changing.');
    } catch (e) {
      toast('error', (e as Error).message || 'Could not change the font.');
    } finally { setBusy(false); }
  };
  return (
    <Section title="Global font">
      <FontFamilyPicker value={family} onChange={setFamily} disabled={busy} className="w-full" />
      <div className="flex gap-2">
        <Button size="sm" variant="outline" className="flex-1" disabled={busy} onClick={() => run('page')}>This page</Button>
        <Button size="sm" className="flex-1" disabled={busy} onClick={() => run('all')}>{busy ? 'Working…' : 'All pages'}</Button>
      </div>
      <p className="text-xs leading-snug text-muted-foreground">Changes the font family of all text. Original text is covered and redrawn in the new font; size, colour and position are kept.</p>
    </Section>
  );
}

function PageInfo() {
  const page = usePagesStore((s) => s.pages[s.current]);
  const index = usePagesStore((s) => s.current);
  const total = usePagesStore((s) => s.pages.length);
  return (
    <>
      <Section title={`Page ${index + 1} of ${total}`}>
        {page ? (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-muted-foreground">Size</dt>
            <dd className="tabular-nums">{page.width.toFixed(1)} × {page.height.toFixed(1)} pt<br /><span className="text-xs text-muted-foreground">{(page.width * 25.4 / 72).toFixed(1)} × {(page.height * 25.4 / 72).toFixed(1)} mm</span></dd>
            <dt className="text-muted-foreground">Rotation</dt>
            <dd>{page.rotation}°{page.intrinsicRotation ? ` (+${page.intrinsicRotation}° built in)` : ''}</dd>
            <dt className="text-muted-foreground">Type</dt>
            <dd>{page.source.type === 'blank' ? 'Blank page' : 'PDF page'}</dd>
          </dl>
        ) : <p className="text-sm text-muted-foreground">No page loaded.</p>}
        {page?.scanned && (
          <p className="rounded-md bg-amber-500/10 p-2 text-xs leading-snug text-amber-800 dark:text-amber-200">
            This page looks scanned (little or no selectable text). Run OCR to make its text editable.
          </p>
        )}
      </Section>
      <GlobalFont />
      <Section title="Tips">
        <ul className="list-disc space-y-1.5 pl-4 text-xs leading-snug text-muted-foreground">
          <li>Select an element to edit its properties here.</li>
          <li>Use the Edit text tool to change existing text. Edits are drawn over a mask that covers the original.</li>
          <li>Hold Shift to select several elements. Arrow keys nudge by 1 pt (Shift: 10 pt).</li>
          <li>Position values are the top-left of the unrotated box, in points.</li>
        </ul>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------------ panel */

export function PropertiesPanel() {
  const info = useSelectionInfo();
  const ids = useIds(info);

  let body: React.ReactNode;
  switch (info.kind) {
    case 'text': body = <TextPanel info={info} ids={ids} />; break;
    case 'image': body = <ImagePanel info={info} ids={ids} />; break;
    case 'shape': body = <ShapePanel info={info} ids={ids} />; break;
    case 'drawing': body = <DrawingPanel info={info} ids={ids} />; break;
    case 'region': body = <RegionPanel info={info} ids={ids} />; break;
    case 'mixed': body = <MultiPanel info={info} ids={ids} />; break;
    default: body = <PageInfo />;
  }
  const label = info.kind === 'none' ? 'Document' : info.kind === 'mixed' ? 'Multiple selection' : info.kind[0].toUpperCase() + info.kind.slice(1);

  return (
    <aside aria-label="Properties" className="flex h-full w-[280px] shrink-0 flex-col border-l border-border bg-background">
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-border px-4">
        <h2 className="text-sm font-semibold">{label}</h2>
        {info.locked && <span className="flex items-center gap-1 text-xs text-muted-foreground"><Lock className="size-3" /> Locked</span>}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{body}</div>
      {info.kind !== 'none' && (
        <>
          <Separator />
          <div className="shrink-0 overflow-x-auto p-2"><ArrangeControls info={info} /></div>
        </>
      )}
    </aside>
  );
}
