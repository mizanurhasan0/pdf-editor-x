import * as React from 'react';
import { cn } from '@/lib/utils';

/** Thin styled <input type="range">. */
export const Slider = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} type="range" className={cn('h-1.5 w-full cursor-pointer appearance-none rounded-full bg-secondary accent-[hsl(var(--primary))]', className)} {...props} />
));
Slider.displayName = 'Slider';
