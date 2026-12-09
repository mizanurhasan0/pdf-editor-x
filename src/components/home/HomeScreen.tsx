'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileText, Loader2, Lock, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDocumentStore } from '@/stores/document';
import { useUiStore } from '@/stores/ui';
import { openPdfFile, openPdfUrl } from '@/editor/open';
import { deleteRecent, loadRecents, openRecent } from '@/editor/session';
import { MAX_FILE_BYTES } from '@/lib/constants';
import { cn, formatBytes } from '@/lib/utils';

const SAMPLES = [
  { file: 'sample-text.pdf', label: 'Text document' },
  { file: 'sample-images.pdf', label: 'With images' },
  { file: 'sample-multipage.pdf', label: 'Multi-page' },
  { file: 'sample-bangla-english.pdf', label: 'Bangla + English' },
  { file: 'sample-scanned.pdf', label: 'Scanned (OCR)' },
  { file: 'sample-rotated.pdf', label: 'Rotated pages' },
];

function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-panel', className)}>
      <FileText className="size-5" />
    </span>
  );
}

export function HomeScreen() {
  const status = useDocumentStore((s) => s.status);
  const progress = useDocumentStore((s) => s.progress);
  const stage = useDocumentStore((s) => s.stage);
  const error = useDocumentStore((s) => s.error);
  const errorCode = useDocumentStore((s) => s.errorCode);
  const recents = useUiStore((s) => s.recents);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const loading = status === 'loading';

  useEffect(() => { void loadRecents(); }, []);

  const pick = useCallback((files: FileList | null | undefined) => {
    const f = files?.[0];
    if (f) void openPdfFile(f);
  }, []);

  return (
    <div
      className="relative flex min-h-screen flex-col bg-workspace"
      onDragEnter={(e) => { e.preventDefault(); depth.current++; setOver(true); }}
      onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setOver(false); }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); depth.current = 0; setOver(false); if (!loading) pick(e.dataTransfer.files); }}
    >
      <header className="flex items-center gap-2.5 px-6 py-4">
        <Logo />
        <span className="text-base font-semibold tracking-tight">PDF Studio</span>
      </header>

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center px-6 pb-10 pt-6">
        <h1 className="text-center text-4xl font-semibold tracking-tight sm:text-5xl">Edit Your PDF with Precision</h1>
        <p className="mt-3 max-w-xl text-center text-muted-foreground">
          Edit text, add images, shapes and signatures, reorder pages and run OCR. All in your browser.
        </p>

        <div
          className={cn(
            'mt-8 flex w-full flex-col items-center rounded-2xl border-2 border-dashed bg-background px-6 py-12 text-center shadow-panel transition-colors',
            over ? 'border-primary bg-primary/5' : 'border-input',
          )}
        >
          {loading ? (
            <div className="w-full max-w-sm" role="status" aria-live="polite">
              <Loader2 className="mx-auto size-8 animate-spin text-primary" />
              <p className="mt-4 text-sm font-medium">{stage || 'Opening…'}</p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-secondary">
                <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${Math.round(Math.min(1, Math.max(0.03, progress)) * 100)}%` }} />
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">{Math.round(progress * 100)}%</p>
            </div>
          ) : (
            <>
              <span className="flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary"><Upload className="size-6" /></span>
              <p className="mt-4 text-lg font-medium">{over ? 'Drop your PDF here' : 'Drag and drop your PDF here'}</p>
              <p className="mt-1 text-sm text-muted-foreground">or</p>
              <Button className="mt-3" size="default" onClick={() => input.current?.click()}>Browse Files</Button>
              <input
                ref={input}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                onChange={(e) => { pick(e.target.files); e.target.value = ''; }}
              />
              <p className="mt-4 text-xs text-muted-foreground">PDF files only, up to {Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB</p>
            </>
          )}
        </div>

        {status === 'error' && error && (
          <div role="alert" className="mt-4 w-full rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
            <div className="flex items-start gap-3">
              {errorCode === 'password' ? <Lock className="mt-0.5 size-4 shrink-0 text-destructive" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />}
              <div className="min-w-0 flex-1">
                <p className="font-medium text-destructive">{errorCode === 'password' ? 'This PDF is password-protected' : 'Could not open this file'}</p>
                <p className="mt-1 text-muted-foreground">{error}</p>
                {errorCode === 'password' && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-5 text-muted-foreground">
                    <li>Open the file in your PDF viewer and enter the password.</li>
                    <li>Save or print a copy as a new PDF without a password.</li>
                    <li>Upload the unprotected copy here.</li>
                  </ul>
                )}
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Dismiss error" onClick={() => useDocumentStore.getState().reset()}><X /></Button>
            </div>
          </div>
        )}

        <section className="mt-8 w-full">
          <h2 className="text-center text-xs font-medium uppercase tracking-wide text-muted-foreground">Or try a sample</h2>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {SAMPLES.map((s) => (
              <Button key={s.file} variant="outline" size="sm" disabled={loading} onClick={() => void openPdfUrl(`/samples/${s.file}`, s.file)}>
                <FileText /> {s.label}
              </Button>
            ))}
          </div>
        </section>

        {recents.length > 0 && (
          <section className="mt-10 w-full">
            <h2 className="mb-2 text-sm font-medium">Recent documents</h2>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-background shadow-panel">
              {recents.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3 py-2.5">
                  <FileText className="size-4 shrink-0 text-muted-foreground" />
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void openRecent(r.id)}
                    className="min-w-0 flex-1 text-left outline-none focus-visible:underline disabled:opacity-50"
                  >
                    <span className="block truncate text-sm font-medium">{r.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {r.pageCount} page{r.pageCount === 1 ? '' : 's'} · {formatBytes(r.size)} · saved {new Date(r.savedAt).toLocaleString()}
                    </span>
                  </button>
                  <Button variant="ghost" size="sm" disabled={loading} onClick={() => void openRecent(r.id)}>Open</Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`Delete ${r.name}`} onClick={() => void deleteRecent(r.id)}><Trash2 /></Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>

      <footer className="flex items-center justify-center gap-1.5 px-6 pb-6 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5" /> Your files never leave your device. Everything is processed locally in your browser.
      </footer>
    </div>
  );
}
