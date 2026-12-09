'use client';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useUiStore } from '@/stores/ui';
import { cn } from '@/lib/utils';

const ICON = { info: Info, error: AlertCircle, success: CheckCircle2 } as const;
const TONE = { info: 'text-primary', error: 'text-destructive', success: 'text-emerald-600 dark:text-emerald-400' } as const;

export function Toasts() {
  const toasts = useUiStore((s) => s.toasts);
  const dismiss = useUiStore((s) => s.dismissToast);
  return (
    <div className="pointer-events-none fixed bottom-14 left-1/2 z-[120] flex w-[92vw] max-w-sm -translate-x-1/2 flex-col gap-2" aria-live="polite">
      {toasts.map((t) => {
        const Icon = ICON[t.kind];
        return (
          <div key={t.id} role={t.kind === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex items-start gap-2.5 rounded-lg border border-border bg-popover px-3 py-2.5 text-sm text-popover-foreground shadow-lg">
            <Icon className={cn('mt-0.5 size-4 shrink-0', TONE[t.kind])} />
            <span className="min-w-0 flex-1 break-words">{t.text}</span>
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="rounded p-0.5 text-muted-foreground hover:bg-accent"><X className="size-3.5" /></button>
          </div>
        );
      })}
    </div>
  );
}
