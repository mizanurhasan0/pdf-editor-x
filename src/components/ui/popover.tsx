'use client';
import * as React from 'react';
import * as P from '@radix-ui/react-popover';
import { cn } from '@/lib/utils';

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverAnchor = P.Anchor;
export const PopoverContent = React.forwardRef<React.ElementRef<typeof P.Content>, React.ComponentPropsWithoutRef<typeof P.Content>>(
  ({ className, align = 'start', sideOffset = 6, ...props }, ref) => (
    <P.Portal>
      <P.Content ref={ref} align={align} sideOffset={sideOffset} className={cn('z-[90] rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg outline-none', className)} {...props} />
    </P.Portal>
  ),
);
PopoverContent.displayName = 'PopoverContent';
