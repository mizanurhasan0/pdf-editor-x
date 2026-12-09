import { useId } from 'react';
import { cn } from '@/lib/utils';

/** PDF Editor X logo: a page with a folded corner and a gradient X. */
export function Logo({ className }: { className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label="PDF Editor X" className={cn('size-7 shrink-0 drop-shadow-sm', className)}>
      <defs>
        <linearGradient id={`${id}bg`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4f46e5" /><stop offset="1" stopColor="#9333ea" /></linearGradient>
        <linearGradient id={`${id}x`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fbbf24" /><stop offset="1" stopColor="#f43f5e" /></linearGradient>
      </defs>
      <rect width="64" height="64" rx="15" fill={`url(#${id}bg)`} />
      <path d="M19 11h18l10 10v30a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3V14a3 3 0 0 1 3-3z" fill="#fff" />
      <path d="M37 11l10 10h-7a3 3 0 0 1-3-3z" fill="#c7d2fe" />
      <path d="M24 29l16 16M40 29L24 45" stroke={`url(#${id}x)`} strokeWidth="5.5" strokeLinecap="round" fill="none" />
    </svg>
  );
}
