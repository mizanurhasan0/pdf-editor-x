'use client';
import * as React from 'react';
import * as D from '@radix-ui/react-dropdown-menu';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export const DropdownMenu = D.Root;
export const DropdownMenuTrigger = D.Trigger;
export const DropdownMenuContent = React.forwardRef<React.ElementRef<typeof D.Content>, React.ComponentPropsWithoutRef<typeof D.Content>>(
  ({ className, sideOffset = 6, align = 'start', ...props }, ref) => (
    <D.Portal>
      <D.Content ref={ref} sideOffset={sideOffset} align={align} className={cn('z-[90] min-w-[11rem] overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg', className)} {...props} />
    </D.Portal>
  ),
);
DropdownMenuContent.displayName = 'DropdownMenuContent';
export const DropdownMenuItem = React.forwardRef<React.ElementRef<typeof D.Item>, React.ComponentPropsWithoutRef<typeof D.Item> & { shortcut?: string }>(
  ({ className, shortcut, children, ...props }, ref) => (
    <D.Item ref={ref} className={cn('flex cursor-default select-none items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-accent [&_svg]:size-4', className)} {...props}>
      {children}
      {shortcut && <span className="ml-auto pl-4 text-xs text-muted-foreground">{shortcut}</span>}
    </D.Item>
  ),
);
DropdownMenuItem.displayName = 'DropdownMenuItem';
export const DropdownMenuCheckboxItem = React.forwardRef<React.ElementRef<typeof D.CheckboxItem>, React.ComponentPropsWithoutRef<typeof D.CheckboxItem>>(
  ({ className, children, ...props }, ref) => (
    <D.CheckboxItem ref={ref} className={cn('relative flex cursor-default select-none items-center rounded-md py-1.5 pl-7 pr-2 text-sm outline-none data-[highlighted]:bg-accent', className)} {...props}>
      <span className="absolute left-2 flex size-4 items-center justify-center"><D.ItemIndicator><Check className="size-4" /></D.ItemIndicator></span>
      {children}
    </D.CheckboxItem>
  ),
);
DropdownMenuCheckboxItem.displayName = 'DropdownMenuCheckboxItem';
export const DropdownMenuLabel = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('px-2 py-1 text-xs font-medium text-muted-foreground', className)} {...p} />;
export const DropdownMenuSeparator = ({ className }: { className?: string }) => <D.Separator className={cn('-mx-1 my-1 h-px bg-border', className)} />;
