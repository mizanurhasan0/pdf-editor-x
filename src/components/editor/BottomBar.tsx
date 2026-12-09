'use client';
import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize, ScanLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Tip } from '@/components/ui/tooltip';
import { usePagesStore } from '@/stores/pages';
import { useViewStore } from '@/stores/view';
import { fitPage, fitWidth, goToPage, setZoom } from '@/editor/actions';
import { MAX_ZOOM, MIN_ZOOM } from '@/lib/constants';

export function BottomBar() {
  const current = usePagesStore((s) => s.current);
  const total = usePagesStore((s) => s.pages.length);
  const zoom = useViewStore((s) => s.zoom);
  const [val, setVal] = useState(String(current + 1));
  useEffect(() => setVal(String(current + 1)), [current]);

  const commitPage = () => {
    const n = parseInt(val, 10);
    if (Number.isFinite(n)) goToPage(n - 1);
    else setVal(String(current + 1));
  };

  return (
    <footer className="flex h-10 shrink-0 items-center gap-2 border-t border-border bg-panel px-3 text-sm">
      <Tip label="Previous page" side="top"><Button variant="ghost" size="icon-sm" aria-label="Previous page" disabled={current <= 0} onClick={() => goToPage(current - 1)}><ChevronLeft /></Button></Tip>
      <div className="flex items-center gap-1.5 tabular-nums">
        <input
          aria-label="Page number"
          value={val}
          inputMode="numeric"
          onChange={(e) => setVal(e.target.value.replace(/[^0-9]/g, ''))}
          onBlur={commitPage}
          onKeyDown={(e) => { if (e.key === 'Enter') { commitPage(); (e.target as HTMLInputElement).blur(); } }}
          className="h-6 w-10 rounded-md border border-input bg-background text-center text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <span className="text-muted-foreground">/ {total}</span>
      </div>
      <Tip label="Next page" side="top"><Button variant="ghost" size="icon-sm" aria-label="Next page" disabled={current >= total - 1} onClick={() => goToPage(current + 1)}><ChevronRight /></Button></Tip>

      <div className="ml-auto flex items-center gap-2">
        <Slider
          aria-label="Zoom"
          className="w-28 sm:w-40"
          min={Math.round(MIN_ZOOM * 100)}
          max={Math.round(MAX_ZOOM * 100)}
          step={5}
          value={Math.round(zoom * 100)}
          onChange={(e) => setZoom(Number(e.target.value) / 100)}
        />
        <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>
        <Tip label="Fit page" side="top"><Button variant="ghost" size="icon-sm" aria-label="Fit page" onClick={fitPage}><Maximize /></Button></Tip>
        <Tip label="Fit width" side="top"><Button variant="ghost" size="icon-sm" aria-label="Fit width" onClick={fitWidth}><ScanLine /></Button></Tip>
      </div>
    </footer>
  );
}
