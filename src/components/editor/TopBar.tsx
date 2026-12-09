'use client';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Download, FolderOpen, FileText, Keyboard, Loader2, Maximize, Minus, Moon, MoreHorizontal, PanelLeft, PanelRight, Plus, Redo2, RotateCcw, Save,
  ScanText, ScanLine, Sun, Undo2, X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tip } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useDocumentStore } from '@/stores/document';
import { useHistoryStore } from '@/stores/history';
import { useViewStore } from '@/stores/view';
import { useUiStore } from '@/stores/ui';
import { usePagesStore } from '@/stores/pages';
import { useElementsStore } from '@/stores/elements';
import { useSelectionStore } from '@/stores/selection';
import { useTextEditStore } from '@/stores/textEdit';
import { commit, downloadPdf, fitPage, fitWidth, redo, setZoom, undo, zoomIn, zoomOut } from '@/editor/actions';
import { closeDocument, openPdfFile } from '@/editor/open';
import { saveSession } from '@/editor/session';
import { fmtKeys } from './ShortcutsDialog';
import { cn } from '@/lib/utils';

const PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];

export function toggleTheme(): void {
  const dark = !document.documentElement.classList.contains('dark');
  document.documentElement.classList.toggle('dark', dark);
  try { localStorage.setItem('pdfstudio-theme', dark ? 'dark' : 'light'); } catch { /* storage blocked */ }
  useUiStore.getState().set({ dark });
}

function revertAll(): void {
  const first = useHistoryStore.getState().entries[0];
  if (!first) return;
  useTextEditStore.getState().stop();
  usePagesStore.getState().setPages(first.pages);
  useElementsStore.getState().setElements([]);
  useSelectionStore.getState().clear();
  commit('Revert all edits');
}

function FileName() {
  const name = useDocumentStore((s) => s.meta?.name ?? '');
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(name);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (editing) ref.current?.select(); }, [editing]);
  const done = (save: boolean) => {
    if (save && val.trim()) {
      const v = /\.pdf$/i.test(val.trim()) ? val.trim() : `${val.trim()}.pdf`;
      useDocumentStore.getState().rename(v);
    }
    setEditing(false);
  };
  if (editing) {
    return (
      <Input
        ref={ref}
        value={val}
        aria-label="File name"
        className="h-7 w-52"
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => done(true)}
        onKeyDown={(e) => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); }}
        autoFocus
      />
    );
  }
  return (
    <Tip label="Click to rename">
      <button type="button" onClick={() => { setVal(name); setEditing(true); }} className="max-w-[16rem] truncate rounded-md px-2 py-1 text-sm font-medium hover:bg-accent">
        {name}
      </button>
    </Tip>
  );
}

function ZoomControl() {
  const zoom = useViewStore((s) => s.zoom);
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center">
      <Tip label="Zoom out" shortcut={fmtKeys('Mod+-')}><Button variant="ghost" size="icon" aria-label="Zoom out" onClick={zoomOut}><Minus /></Button></Tip>
      <Popover open={open} onOpenChange={setOpen}>
        <Tip label="Zoom level">
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" className="w-14 px-1 tabular-nums" aria-label="Zoom presets">{Math.round(zoom * 100)}%</Button>
          </PopoverTrigger>
        </Tip>
        <PopoverContent align="center" className="w-32 p-1">
          {PRESETS.map((p) => (
            <button key={p} type="button" onClick={() => { setZoom(p); setOpen(false); }} className={cn('flex w-full rounded-md px-2 py-1.5 text-sm hover:bg-accent', Math.abs(zoom - p) < 0.005 && 'bg-accent font-medium')}>
              {Math.round(p * 100)}%
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <Tip label="Zoom in" shortcut={fmtKeys('Mod+=')}><Button variant="ghost" size="icon" aria-label="Zoom in" onClick={zoomIn}><Plus /></Button></Tip>
      <Tip label="Fit page" shortcut={fmtKeys('Mod+0')}><Button variant="ghost" size="icon" aria-label="Fit page" onClick={fitPage}><Maximize /></Button></Tip>
      <Tip label="Fit width"><Button variant="ghost" size="icon" aria-label="Fit width" onClick={fitWidth}><ScanLine /></Button></Tip>
    </div>
  );
}

type Confirm = null | 'revert' | 'close' | 'open';

export function TopBar() {
  const index = useHistoryStore((s) => s.index);
  const total = useHistoryStore((s) => s.entries.length);
  const leftOpen = useUiStore((s) => s.leftOpen);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const exporting = useUiStore((s) => s.exporting);
  const dirty = useUiStore((s) => s.dirty);
  const dark = useUiStore((s) => s.dark);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Leave the current document (back to the start screen), asking first when there are unsaved edits. */
  const goBack = () => (useUiStore.getState().dirty ? setConfirm('close') : closeDocument());
  const openAnother = () => (useUiStore.getState().dirty ? setConfirm('open') : fileRef.current?.click());
  const canUndo = index > 0;
  const canRedo = index < total - 1;
  const ui = useUiStore.getState;

  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-border bg-panel px-2">
      <div className="flex min-w-0 items-center gap-1.5">
        <Tip label="Back to start"><Button variant="ghost" size="icon" aria-label="Back to start" onClick={goBack}><ArrowLeft /></Button></Tip>
        <Tip label={leftOpen ? 'Hide pages' : 'Show pages'}>
          <Button variant={leftOpen ? 'active' : 'ghost'} size="icon" aria-label="Toggle page thumbnails" onClick={() => ui().set({ leftOpen: !leftOpen })}><PanelLeft /></Button>
        </Tip>
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"><FileText className="size-4" /></span>
        <FileName />
        {dirty && <span className="size-1.5 shrink-0 rounded-full bg-amber-500" title="Unsaved changes" />}
      </div>

      <Separator orientation="vertical" className="mx-1" />
      <Tip label="Undo" shortcut={fmtKeys('Mod+Z')}><Button variant="ghost" size="icon" aria-label="Undo" disabled={!canUndo} onClick={undo}><Undo2 /></Button></Tip>
      <Tip label="Redo" shortcut={fmtKeys('Mod+Shift+Z')}><Button variant="ghost" size="icon" aria-label="Redo" disabled={!canRedo} onClick={redo}><Redo2 /></Button></Tip>

      <div className="mx-auto hidden md:block"><ZoomControl /></div>
      <div className="ml-auto flex items-center gap-1 md:ml-0">
        <Tip label="Open another PDF">
          <Button variant="ghost" size="sm" aria-label="Open another PDF" onClick={openAnother}><FolderOpen /><span className="hidden lg:inline">Open</span></Button>
        </Tip>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          className="hidden"
          aria-label="Choose a PDF to open"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void openPdfFile(f); }}
        />
        <Tip label="Save session on this device" shortcut={fmtKeys('Mod+S')}>
          <Button variant="ghost" size="sm" onClick={() => void saveSession()}><Save /><span className="hidden lg:inline">Save</span></Button>
        </Tip>
        <Button size="sm" disabled={exporting} onClick={() => void downloadPdf()}>
          {exporting ? <Loader2 className="animate-spin" /> : <Download />}
          Download PDF
        </Button>
        <DropdownMenu>
          <Tip label="More"><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" aria-label="More actions"><MoreHorizontal /></Button></DropdownMenuTrigger></Tip>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuItem shortcut={fmtKeys('Mod+Shift+S')} onSelect={() => void downloadPdf()}><Download /> Export / Download PDF</DropdownMenuItem>
            <DropdownMenuItem shortcut={fmtKeys('Mod+S')} onSelect={() => void saveSession()}><Save /> Save session</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => ui().set({ ocrOpen: true })}><ScanText /> Run OCR on current page</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => ui().set({ shortcutsOpen: true })}><Keyboard /> Keyboard shortcuts</DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleTheme}>{dark ? <Sun /> : <Moon />} {dark ? 'Light mode' : 'Dark mode'}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={!canUndo} onSelect={() => setConfirm('revert')}><RotateCcw /> Revert all edits</DropdownMenuItem>
            <DropdownMenuItem onSelect={openAnother}><FolderOpen /> Open another PDF…</DropdownMenuItem>
            <DropdownMenuItem onSelect={goBack}><X /> Close document</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tip label={rightOpen ? 'Hide properties' : 'Show properties'}>
          <Button variant={rightOpen ? 'active' : 'ghost'} size="icon" aria-label="Toggle properties panel" onClick={() => ui().set({ rightOpen: !rightOpen })}><PanelRight /></Button>
        </Tip>
      </div>

      <Dialog open={confirm !== null} onOpenChange={(v) => !v && setConfirm(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{confirm === 'revert' ? 'Revert all edits?' : confirm === 'open' ? 'Open another PDF?' : 'Leave this document?'}</DialogTitle>
            <DialogDescription>
              {confirm === 'revert'
                ? 'This removes every edit and restores the original pages. You can still undo this step.'
                : confirm === 'open'
                  ? 'You have unsaved changes. Opening another PDF will discard them. Download the PDF or save the session first to keep them.'
                  : 'You have unsaved changes. Going back to the start screen will discard them. Download the PDF or save the session first to keep them.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)}>Cancel</Button>
            {confirm !== 'revert' && (
              <Button variant="outline" onClick={() => { setConfirm(null); void saveSession(); }}>Save session</Button>
            )}
            <Button variant="destructive" onClick={() => { const c = confirm; setConfirm(null); if (c === 'revert') revertAll(); else if (c === 'open') fileRef.current?.click(); else closeDocument(); }}>
              {confirm === 'revert' ? 'Revert' : confirm === 'open' ? 'Discard and choose file' : 'Discard and leave'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </header>
  );
}
