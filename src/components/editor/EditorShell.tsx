'use client';
import dynamic from 'next/dynamic';
import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { TopBar } from './TopBar';
import { BottomBar } from './BottomBar';
import { Toasts } from './Toasts';
import { ShortcutsDialog } from './ShortcutsDialog';
import { FormattingToolbar } from '@/components/editor/toolbar/FormattingToolbar';
import { ThumbnailSidebar } from '@/components/editor/ThumbnailSidebar';
import { Workspace } from '@/components/editor/Workspace';
import { PropertiesPanel } from '@/components/editor/PropertiesPanel';
import { useEditorShortcuts } from '@/editor/shortcuts';
import { useUiStore } from '@/stores/ui';

// Heavy, rarely used dialogs are fetched on first open and stay mounted afterwards.
const SignatureDialog = dynamic(() => import('@/components/editor/dialogs/SignatureDialog').then((m) => m.SignatureDialog), { ssr: false });
const OcrDialog = dynamic(() => import('@/components/editor/dialogs/OcrDialog').then((m) => m.OcrDialog), { ssr: false });

function useEverOpen(open: boolean): boolean {
  const [ever, setEver] = useState(open);
  useEffect(() => { if (open) setEver(true); }, [open]);
  return ever || open;
}

const MIN_SIDEBAR = 130;
const MAX_SIDEBAR = 380;

/** Drag the sidebar's right edge to make the page thumbnails smaller or bigger (double-click resets). */
function SidebarResizer() {
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = useUiStore.getState().leftWidth;
    const move = (ev: PointerEvent) => {
      const w = Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, Math.round(startW + ev.clientX - startX)));
      useUiStore.getState().set({ leftWidth: w });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize page thumbnails"
      title="Drag to resize (double-click to reset)"
      onPointerDown={onDown}
      onDoubleClick={() => useUiStore.getState().set({ leftWidth: 192 })}
      className="group absolute -right-1 top-0 z-20 h-full w-2 cursor-col-resize touch-none"
    >
      <div className="mx-auto h-full w-px bg-transparent transition-colors group-hover:bg-primary/60 group-active:bg-primary" />
    </div>
  );
}

export function EditorShell() {
  useEditorShortcuts();
  const leftOpen = useUiStore((s) => s.leftOpen);
  const leftWidth = useUiStore((s) => s.leftWidth);
  const rightOpen = useUiStore((s) => s.rightOpen);
  const sigMounted = useEverOpen(useUiStore((s) => s.signatureOpen));
  const ocrMounted = useEverOpen(useUiStore((s) => s.ocrOpen));

  // Responsive: collapse side panels on narrow windows (only when the window crosses a breakpoint).
  useEffect(() => {
    const apply = () => {
      const w = window.innerWidth;
      const patch: { leftOpen?: boolean; rightOpen?: boolean } = {};
      if (w < 1100) patch.rightOpen = false;
      if (w < 800) patch.leftOpen = false;
      if (Object.keys(patch).length) useUiStore.getState().set(patch);
    };
    apply();
    const m1 = window.matchMedia('(max-width: 1099px)');
    const m2 = window.matchMedia('(max-width: 799px)');
    m1.addEventListener('change', apply);
    m2.addEventListener('change', apply);
    return () => { m1.removeEventListener('change', apply); m2.removeEventListener('change', apply); };
  }, []);

  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => {
      if (useUiStore.getState().dirty) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      <TopBar />
      <FormattingToolbar />
      <div className="flex min-h-0 flex-1">
        {leftOpen && (
          <aside className="relative shrink-0 border-r border-border bg-panel" style={{ width: leftWidth }}>
            <div className="h-full overflow-hidden"><ThumbnailSidebar /></div>
            <SidebarResizer />
          </aside>
        )}
        <main className="relative min-w-0 flex-1 overflow-hidden bg-workspace"><Workspace /></main>
        {rightOpen && <aside className="w-72 shrink-0 overflow-hidden border-l border-border bg-panel"><PropertiesPanel /></aside>}
      </div>
      <BottomBar />
      <Toasts />
      <ShortcutsDialog />
      {sigMounted && <SignatureDialog />}
      {ocrMounted && <OcrDialog />}
    </div>
  );
}
