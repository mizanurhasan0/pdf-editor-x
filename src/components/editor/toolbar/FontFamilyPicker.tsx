'use client';
import * as React from 'react';
import { ChevronDown, FilePlus2, Info } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { FONT_OPTIONS, fontCss } from '@/lib/constants';
import { useUiStore } from '@/stores/ui';
import { cn } from '@/lib/utils';
import type { FontFamilyId } from '@/types/editor';
import { loadCustomFont, useCustomFonts } from './customFonts';

interface Props {
  value: FontFamilyId;
  onChange: (id: FontFamilyId) => void;
  disabled?: boolean;
  className?: string;
}

export function FontFamilyPicker({ value, onChange, disabled, className }: Props) {
  const custom = useCustomFonts((s) => s.fonts);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const toast = useUiStore((s) => s.toast);

  const groups: { title: string; items: typeof FONT_OPTIONS }[] = [
    { title: 'System', items: FONT_OPTIONS.filter((f) => f.group === 'system') },
    { title: 'Bundled', items: FONT_OPTIONS.filter((f) => f.group === 'bundled') },
  ];

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const f = await loadCustomFont(file);
      toast('info', `Loaded "${f.name}". It is embedded in the exported PDF.`);
    } catch (e) {
      toast('error', (e as Error).message || 'Could not load that font.');
    }
  };

  return (
    <>
      <DropdownMenu>
        <Tip label="Font family">
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" disabled={disabled} aria-label="Font family" className={cn('h-8 w-40 justify-between px-2 font-normal', className)}>
              <span className="truncate" style={{ fontFamily: fontCss(value) }}>{value}</span>
              <ChevronDown className="opacity-60" />
            </Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent className="max-h-[70vh] w-64 overflow-y-auto">
          {groups.map((g) => (
            <React.Fragment key={g.title}>
              <DropdownMenuLabel>{g.title}</DropdownMenuLabel>
              {g.items.map((f) => (
                <DropdownMenuItem key={f.id} onSelect={() => onChange(f.id)} className={cn(f.id === value && 'bg-primary/10 text-primary')}>
                  <span style={{ fontFamily: fontCss(f.id) }} className="text-[15px]">{f.id}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </React.Fragment>
          ))}
          {custom.length > 0 && (
            <>
              <DropdownMenuLabel>Custom</DropdownMenuLabel>
              {custom.map((f) => (
                <DropdownMenuItem key={f.name} onSelect={() => onChange(f.name)}>
                  <span style={{ fontFamily: `"${f.name}", Arial, sans-serif` }} className="text-[15px]">{f.name}</span>
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={() => fileRef.current?.click()}>
            <FilePlus2 /> Custom…
          </DropdownMenuItem>
          <div className="flex items-start gap-1.5 px-2 pb-1.5 pt-0.5 text-[11px] leading-snug text-muted-foreground">
            <Info className="mt-0.5 size-3 shrink-0" />
            Custom fonts (.ttf, .otf, .woff, .woff2) are embedded in the exported PDF.
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      <input ref={fileRef} type="file" accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff" hidden onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
    </>
  );
}
