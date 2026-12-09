'use client';
import * as React from 'react';
import * as T from '@radix-ui/react-tooltip';

/** Wrap any trigger element: <Tip label="Undo" shortcut="⌘Z"><Button/></Tip> */
export function Tip({ label, shortcut, children, side = 'bottom' }: { label: string; shortcut?: string; children: React.ReactElement; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <T.Provider delayDuration={350}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content side={side} sideOffset={6} className="z-[100] rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md">
            {label}
            {shortcut && <span className="ml-2 opacity-60">{shortcut}</span>}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
