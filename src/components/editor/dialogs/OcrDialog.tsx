'use client';
import * as React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ScanText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { isAbortError, runOcr, terminateOcrWorker } from '@/engine/ocr/ocr';
import { useOcrStore } from '@/stores/ocr';
import { usePagesStore } from '@/stores/pages';
import { useUiStore } from '@/stores/ui';

type Status = { kind: 'done' } | { kind: 'error'; message: string } | { kind: 'cancelled' };

export function OcrDialog() {
  const open = useUiStore((s) => s.ocrOpen);
  const pages = usePagesStore((s) => s.pages);
  const current = usePagesStore((s) => s.current);
  const running = useOcrStore((s) => s.running);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [status, setStatus] = React.useState<Record<string, Status>>({});
  const [busy, setBusy] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);

  // Initialise selection each time the dialog opens.
  React.useEffect(() => {
    if (!open) return;
    const ps = usePagesStore.getState();
    const sel = new Set<string>();
    ps.pages.forEach((p) => { if (p.scanned && p.source.type === 'pdf') sel.add(p.id); });
    const cur = ps.pages[ps.current];
    if (cur && cur.source.type === 'pdf') sel.add(cur.id);
    setSelected(sel);
    setStatus({});
  }, [open]);

  const close = React.useCallback(() => {
    abortRef.current?.abort();
    useUiStore.getState().set({ ocrOpen: false });
    void terminateOcrWorker();
  }, []);

  const toggle = (id: string): void =>
    setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const run = async (): Promise<void> => {
    const ids = pages.filter((p) => selected.has(p.id) && p.source.type === 'pdf').map((p) => p.id);
    if (!ids.length || busy) return;
    const ac = new AbortController();
    abortRef.current = ac;
    setBusy(true);
    setStatus({});
    for (const id of ids) {
      if (ac.signal.aborted) { setStatus((s) => ({ ...s, [id]: { kind: 'cancelled' } })); continue; }
      try {
        await runOcr(id, { signal: ac.signal });
        setStatus((s) => ({ ...s, [id]: { kind: 'done' } }));
      } catch (e) {
        if (isAbortError(e)) setStatus((s) => ({ ...s, [id]: { kind: 'cancelled' } }));
        else setStatus((s) => ({ ...s, [id]: { kind: 'error', message: e instanceof Error ? e.message : 'OCR failed.' } }));
      }
    }
    abortRef.current = null;
    setBusy(false);
  };

  const cancel = (): void => abortRef.current?.abort();
  const count = pages.filter((p) => selected.has(p.id)).length;
  const selectable = pages.filter((p) => p.source.type === 'pdf');
  const allOn = selectable.length > 0 && selectable.every((p) => selected.has(p.id));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><ScanText className="size-4" /> Recognise text (OCR)</DialogTitle>
          <DialogDescription>Makes text on scanned pages editable. Runs locally in your browser.</DialogDescription>
        </DialogHeader>

        <div className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <span>OCR accuracy depends on scan quality, resolution and language. Recognised text is English only and may contain mistakes, so please review it.</span>
        </div>

        <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
          <span>{count} of {pages.length} pages selected</span>
          <button
            type="button"
            disabled={busy}
            className="rounded px-1 hover:text-foreground disabled:opacity-40"
            onClick={() => setSelected(allOn ? new Set() : new Set(selectable.map((p) => p.id)))}
          >
            {allOn ? 'Select none' : 'Select all'}
          </button>
        </div>

        <ul className="mt-1.5 max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {pages.map((p, i) => {
            const blank = p.source.type !== 'pdf';
            const prog = running[p.id];
            const st = status[p.id];
            return (
              <li key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <input
                  id={`ocr-${p.id}`}
                  type="checkbox"
                  className="size-4 accent-[hsl(var(--primary))]"
                  checked={selected.has(p.id) && !blank}
                  disabled={busy || blank}
                  onChange={() => toggle(p.id)}
                />
                <label htmlFor={`ocr-${p.id}`} className="flex min-w-0 flex-1 items-center gap-2">
                  <span>Page {i + 1}</span>
                  {i === current && <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px]">current</span>}
                  {p.scanned && <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">scanned</span>}
                  {p.ocr && !st && <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px]">recognised</span>}
                  {blank && <span className="text-[10px] text-muted-foreground">blank page</span>}
                </label>
                <span className="flex shrink-0 items-center gap-1.5 text-xs">
                  {prog !== undefined && (
                    <>
                      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-secondary"><span className="block h-full bg-primary transition-all" style={{ width: `${Math.round(prog * 100)}%` }} /></span>
                      <span className="w-8 text-right tabular-nums text-muted-foreground">{Math.round(prog * 100)}%</span>
                    </>
                  )}
                  {prog === undefined && st?.kind === 'done' && <span className="flex items-center gap-1 text-green-600"><CheckCircle2 className="size-3.5" /> Done</span>}
                  {prog === undefined && st?.kind === 'cancelled' && <span className="text-muted-foreground">Cancelled</span>}
                  {prog === undefined && st?.kind === 'error' && <span className="max-w-[10rem] truncate text-destructive" title={st.message}>{st.message}</span>}
                  {prog === undefined && busy && !st && selected.has(p.id) && !blank && <Loader2 className="size-3.5 animate-pulse text-muted-foreground" />}
                </span>
              </li>
            );
          })}
        </ul>

        <DialogFooter>
          {busy ? (
            <Button variant="outline" onClick={cancel}>Cancel</Button>
          ) : (
            <Button variant="outline" onClick={close}>Close</Button>
          )}
          <Button onClick={() => void run()} disabled={busy || count === 0}>
            {busy ? <><Loader2 className="animate-spin" /> Recognising…</> : 'Run OCR'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
