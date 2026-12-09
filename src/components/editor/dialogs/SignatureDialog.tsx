'use client';
import * as React from 'react';
import { ImageUp, PenLine, Undo2, Eraser } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Slider } from '@/components/ui/slider';
import { addElement } from '@/editor/actions';
import { createImage } from '@/editor/factory';
import { normalizeImageFile } from '@/editor/images';
import { cn } from '@/lib/utils';
import { usePagesStore } from '@/stores/pages';
import { useToolbarStore } from '@/stores/toolbar';
import { useUiStore } from '@/stores/ui';

const W = 480;
const H = 200;
const SCALE = 2; // backing-store scale for crisp output
const PENS = [
  { id: 'black', css: '#111827', label: 'Black' },
  { id: 'blue', css: '#1d4ed8', label: 'Blue' },
  { id: 'red', css: '#dc2626', label: 'Red' },
] as const;

interface Stroke { color: string; width: number; pts: { x: number; y: number }[] }

function drawStrokes(canvas: HTMLCanvasElement, strokes: Stroke[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    ctx.strokeStyle = s.color;
    ctx.fillStyle = s.color;
    ctx.lineWidth = s.width;
    if (s.pts.length === 1) {
      ctx.beginPath();
      ctx.arc(s.pts[0].x, s.pts[0].y, s.width / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.beginPath();
    ctx.moveTo(s.pts[0].x, s.pts[0].y);
    for (let i = 1; i < s.pts.length - 1; i++) {
      const mx = (s.pts[i].x + s.pts[i + 1].x) / 2;
      const my = (s.pts[i].y + s.pts[i + 1].y) / 2;
      ctx.quadraticCurveTo(s.pts[i].x, s.pts[i].y, mx, my);
    }
    const last = s.pts[s.pts.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }
}

/** Crop a canvas to the bounding box of non-transparent pixels; null if empty. */
function cropToContent(src: HTMLCanvasElement, pad = 2): HTMLCanvasElement | null {
  const ctx = src.getContext('2d');
  if (!ctx) return null;
  const { width, height } = src;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
  const out = document.createElement('canvas');
  out.width = maxX - minX + 1;
  out.height = maxY - minY + 1;
  out.getContext('2d')?.drawImage(src, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

/** Turn near-white pixels transparent (soft threshold). */
function removeWhite(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (lum >= 235) d[i + 3] = 0;
    else if (lum > 175) d[i + 3] = Math.round(d[i + 3] * ((235 - lum) / 60));
  }
  ctx.putImageData(img, 0, 0);
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not load the image.'));
    img.src = src;
  });
}

export function SignatureDialog() {
  const open = useUiStore((s) => s.signatureOpen);
  const [tab, setTab] = React.useState<'draw' | 'upload'>('draw');
  const [pen, setPen] = React.useState<(typeof PENS)[number]['id']>('black');
  const [thickness, setThickness] = React.useState(3);
  const [strokes, setStrokes] = React.useState<Stroke[]>([]);
  const [removeBg, setRemoveBg] = React.useState(true);
  const [uploaded, setUploaded] = React.useState<{ src: string; name: string } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const previewRef = React.useRef<HTMLCanvasElement | null>(null);
  const currentRef = React.useRef<Stroke | null>(null);
  const fileRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (open) { setStrokes([]); setUploaded(null); setError(null); setTab('draw'); setBusy(false); }
  }, [open]);

  // Redraw the pad whenever strokes change (also on (re)mount of the canvas).
  React.useEffect(() => {
    if (open && tab === 'draw' && canvasRef.current) drawStrokes(canvasRef.current, strokes);
  });

  const penCss = PENS.find((p) => p.id === pen)?.css ?? '#111827';

  const pos = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const s: Stroke = { color: penCss, width: thickness, pts: [pos(e)] };
    currentRef.current = s;
    if (canvasRef.current) drawStrokes(canvasRef.current, [...strokes, s]);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const s = currentRef.current;
    if (!s) return;
    s.pts.push(pos(e));
    if (canvasRef.current) drawStrokes(canvasRef.current, [...strokes, s]);
  };
  const onUp = (): void => {
    const s = currentRef.current;
    currentRef.current = null;
    if (s) setStrokes((prev) => [...prev, s]);
  };

  // Upload preview canvas (processed image).
  const processUpload = React.useCallback(async (src: string, strip: boolean): Promise<HTMLCanvasElement> => {
    const img = await loadImage(src);
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d')?.drawImage(img, 0, 0);
    if (strip) removeWhite(c);
    return c;
  }, []);

  React.useEffect(() => {
    if (!open || tab !== 'upload' || !uploaded || !previewRef.current) return;
    let cancelled = false;
    void processUpload(uploaded.src, removeBg).then((c) => {
      const p = previewRef.current;
      if (cancelled || !p) return;
      const k = Math.min(1, 440 / c.width, 180 / c.height);
      p.width = Math.max(1, Math.round(c.width * k));
      p.height = Math.max(1, Math.round(c.height * k));
      const ctx = p.getContext('2d');
      ctx?.clearRect(0, 0, p.width, p.height);
      ctx?.drawImage(c, 0, 0, p.width, p.height);
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [open, tab, uploaded, removeBg, processUpload]);

  const onFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setError(null);
    try {
      const img = await normalizeImageFile(file);
      setUploaded({ src: img.src, name: file.name });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read that image.');
    }
  };

  const canPlace = tab === 'draw' ? strokes.length > 0 : !!uploaded;

  const place = async (): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      let source: HTMLCanvasElement | null = null;
      if (tab === 'draw') {
        const c = document.createElement('canvas');
        c.width = W * SCALE;
        c.height = H * SCALE;
        drawStrokes(c, strokes);
        source = c;
      } else if (uploaded) {
        source = await processUpload(uploaded.src, removeBg);
      }
      const cropped = source ? cropToContent(source) : null;
      if (!cropped) { setError(tab === 'draw' ? 'Draw your signature first.' : 'The image has no visible content.'); return; }
      const { pages, current } = usePagesStore.getState();
      const page = pages[current];
      if (!page) { setError('Open a document first.'); return; }
      const png = cropped.toDataURL('image/png');
      const ww = 160;
      const el = createImage(page.id, png, 'image/png', cropped.width, cropped.height, 0, 0, ww, { isSignature: true });
      // createImage only scales down; force ~160pt wide.
      el.width = ww;
      el.height = (cropped.height / cropped.width) * ww;
      el.x = (page.width - el.width) / 2;
      el.y = (page.height - el.height) / 2;
      addElement(el, { select: true, label: 'Add signature' });
      useToolbarStore.getState().setTool('select');
      useUiStore.getState().set({ signatureOpen: false });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the signature.');
    } finally {
      setBusy(false);
    }
  };

  const tabBtn = (id: 'draw' | 'upload', label: string, icon: React.ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => { setTab(id); setError(null); }}
      className={cn('flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors', tab === id ? 'bg-background shadow-sm' : 'text-muted-foreground hover:text-foreground')}
    >
      {icon}{label}
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={(o) => useUiStore.getState().set({ signatureOpen: o })}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Add signature</DialogTitle>
          <DialogDescription>Draw or upload your signature. It is placed on the current page and never leaves your device.</DialogDescription>
        </DialogHeader>

        <div role="tablist" className="mb-3 flex gap-1 rounded-lg bg-secondary p-1">
          {tabBtn('draw', 'Draw', <PenLine className="size-4" />)}
          {tabBtn('upload', 'Upload', <ImageUp className="size-4" />)}
        </div>

        {tab === 'draw' ? (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-lg border border-border bg-white">
              <canvas
                ref={canvasRef}
                width={W * SCALE}
                height={H * SCALE}
                className="block w-full touch-none cursor-crosshair"
                style={{ aspectRatio: `${W} / ${H}` }}
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
              />
              {strokes.length === 0 && <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-neutral-400">Sign here</span>}
              <div className="pointer-events-none absolute inset-x-6 bottom-10 border-b border-dashed border-neutral-300" />
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Pen colour">
                {PENS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={pen === p.id}
                    aria-label={p.label}
                    title={p.label}
                    onClick={() => setPen(p.id)}
                    className={cn('size-6 rounded-full border-2 transition', pen === p.id ? 'border-foreground scale-110' : 'border-transparent')}
                    style={{ backgroundColor: p.css }}
                  />
                ))}
              </div>
              <label className="flex flex-1 items-center gap-2 text-xs text-muted-foreground">
                Thickness
                <Slider min={1} max={8} step={0.5} value={thickness} onChange={(e) => setThickness(Number(e.target.value))} className="max-w-[10rem]" />
              </label>
              <div className="ml-auto flex gap-1">
                <Button variant="outline" size="sm" disabled={!strokes.length} onClick={() => setStrokes((s) => s.slice(0, -1))}><Undo2 /> Undo</Button>
                <Button variant="outline" size="sm" disabled={!strokes.length} onClick={() => setStrokes([])}><Eraser /> Clear</Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
            <div
              className="flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-[repeating-conic-gradient(#f3f4f6_0%_25%,#fff_0%_50%)] bg-[length:16px_16px] p-3"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); void onFile(e.dataTransfer.files[0]); }}
            >
              {uploaded ? (
                <canvas ref={previewRef} className="max-h-[180px] max-w-full" />
              ) : (
                <>
                  <ImageUp className="size-6 text-muted-foreground" />
                  <p className="rounded bg-background/80 px-2 text-sm text-muted-foreground">Drop a PNG, JPG or WebP image here</p>
                </>
              )}
              <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>{uploaded ? 'Choose another' : 'Choose image'}</Button>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[hsl(var(--primary))]" checked={removeBg} onChange={(e) => setRemoveBg(e.target.checked)} />
              Remove white background
            </label>
          </div>
        )}

        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={() => useUiStore.getState().set({ signatureOpen: false })}>Cancel</Button>
          <Button disabled={!canPlace || busy} onClick={() => void place()}>Place signature</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
