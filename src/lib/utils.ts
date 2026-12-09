import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function uid(prefix = ''): string {
  const c = globalThis.crypto as Crypto | undefined;
  const raw = c?.randomUUID ? c.randomUUID().replace(/-/g, '').slice(0, 12) : Math.random().toString(36).slice(2, 14);
  return prefix + raw;
}

export const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number): ((...a: A) => void) & { cancel: () => void; flush: () => void } {
  let t: ReturnType<typeof setTimeout> | undefined;
  let pending: A | null = null;
  const d = (...a: A) => {
    pending = a;
    if (t) clearTimeout(t);
    t = setTimeout(() => { t = undefined; const p = pending; pending = null; if (p) fn(...p); }, ms);
  };
  d.cancel = () => { if (t) clearTimeout(t); t = undefined; pending = null; };
  /** Run the pending call now (used when the owner unmounts so the last keystrokes are not lost). */
  d.flush = () => { if (t) clearTimeout(t); t = undefined; const p = pending; pending = null; if (p) fn(...p); };
  return d;
}

export function stripExtension(name: string): string {
  return name.replace(/\.pdf$/i, '');
}
