'use client';
import * as React from 'react';
import * as Dlg from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export const Dialog = Dlg.Root;
export const DialogTrigger = Dlg.Trigger;
export const DialogClose = Dlg.Close;
export const DialogContent = React.forwardRef<React.ElementRef<typeof Dlg.Content>, React.ComponentPropsWithoutRef<typeof Dlg.Content>>(
  ({ className, children, ...props }, ref) => (
    <Dlg.Portal>
      <Dlg.Overlay className="fixed inset-0 z-[80] bg-black/40" />
      <Dlg.Content ref={ref} className={cn('fixed left-1/2 top-1/2 z-[81] w-[92vw] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-background p-5 shadow-xl outline-none', className)} {...props}>
        {children}
        <Dlg.Close className="absolute right-3 top-3 rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close"><X className="size-4" /></Dlg.Close>
      </Dlg.Content>
    </Dlg.Portal>
  ),
);
DialogContent.displayName = 'DialogContent';
export const DialogHeader = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('mb-4 space-y-1', className)} {...p} />;
export const DialogFooter = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn('mt-5 flex justify-end gap-2', className)} {...p} />;
export const DialogTitle = React.forwardRef<React.ElementRef<typeof Dlg.Title>, React.ComponentPropsWithoutRef<typeof Dlg.Title>>(({ className, ...p }, ref) => <Dlg.Title ref={ref} className={cn('text-base font-semibold', className)} {...p} />);
DialogTitle.displayName = 'DialogTitle';
export const DialogDescription = React.forwardRef<React.ElementRef<typeof Dlg.Description>, React.ComponentPropsWithoutRef<typeof Dlg.Description>>(({ className, ...p }, ref) => <Dlg.Description ref={ref} className={cn('text-sm text-muted-foreground', className)} {...p} />);
DialogDescription.displayName = 'DialogDescription';
