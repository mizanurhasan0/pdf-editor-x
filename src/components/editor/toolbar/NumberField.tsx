'use client';
import * as React from 'react';
import { cn } from '@/lib/utils';

interface NumberFieldProps {
  value: number;
  onCommit: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Decimal places shown/kept. */
  precision?: number;
  unit?: string;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
  'aria-label'?: string;
  title?: string;
  /** Blank / mixed value placeholder. */
  mixed?: boolean;
}

const fmt = (v: number, p: number): string => (Number.isFinite(v) ? String(Number(v.toFixed(p))) : '');

/** Numeric input: commits on blur/Enter, Arrow keys step (Shift = x10), Escape reverts. */
export function NumberField({ value, onCommit, min = -Infinity, max = Infinity, step = 1, precision = 1, unit, disabled, className, inputClassName, mixed, title, ...rest }: NumberFieldProps) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const shown = draft ?? (mixed ? '' : fmt(value, precision));

  const commit = (raw: string) => {
    setDraft(null);
    const n = parseFloat(raw.replace(',', '.'));
    if (!Number.isFinite(n)) return;
    const c = Math.min(max, Math.max(min, Number(n.toFixed(precision))));
    if (mixed || c !== Number(value.toFixed(precision))) onCommit(c);
  };

  const bump = (dir: 1 | -1, big: boolean) => {
    const base = draft !== null && Number.isFinite(parseFloat(draft)) ? parseFloat(draft) : value;
    const c = Math.min(max, Math.max(min, Number((base + dir * step * (big ? 10 : 1)).toFixed(precision))));
    setDraft(null);
    onCommit(c);
  };

  return (
    <div className={cn('relative flex items-center', className)}>
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        title={title}
        aria-label={rest['aria-label']}
        placeholder={mixed ? '—' : undefined}
        value={shown}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => draft !== null && commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commit(e.currentTarget.value); e.currentTarget.blur(); }
          else if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); bump(1, e.shiftKey); }
          else if (e.key === 'ArrowDown') { e.preventDefault(); bump(-1, e.shiftKey); }
          e.stopPropagation();
        }}
        className={cn(
          'h-8 w-full rounded-md border border-input bg-background px-2 text-sm tabular-nums shadow-panel transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
          unit && 'pr-7',
          inputClassName,
        )}
      />
      {unit && <span className="pointer-events-none absolute right-2 text-[11px] text-muted-foreground">{unit}</span>}
    </div>
  );
}
