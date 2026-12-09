'use client';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { Tip } from '@/components/ui/tooltip';
import { COMMON_FONT_SIZES } from '@/lib/constants';
import { cn } from '@/lib/utils';
import { NumberField } from './NumberField';

interface Props {
  value: number;
  onChange: (v: number) => void;
  disabled?: boolean;
  className?: string;
}

export function nextSize(cur: number, dir: 1 | -1): number {
  if (dir === 1) return COMMON_FONT_SIZES.find((s) => s > cur + 0.01) ?? Math.min(400, cur + 8);
  const smaller = [...COMMON_FONT_SIZES].reverse().find((s) => s < cur - 0.01);
  return smaller ?? Math.max(1, cur - 1);
}

export function FontSizeControl({ value, onChange, disabled, className }: Props) {
  return (
    <div className={cn('flex items-center gap-0.5', className)}>
      <Tip label="Decrease font size" shortcut="⌘⇧,">
        <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label="Decrease font size" onClick={() => onChange(nextSize(value, -1))}><Minus /></Button>
      </Tip>
      <NumberField value={value} min={1} max={400} step={1} precision={1} disabled={disabled} onCommit={onChange} aria-label="Font size" className="w-12" inputClassName="h-7 px-1 text-center" />
      <DropdownMenu>
        <Tip label="Font size presets">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label="Font size presets" className="-ml-0.5 w-5"><ChevronDown /></Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent className="max-h-72 min-w-[5rem] overflow-y-auto">
          {COMMON_FONT_SIZES.map((s) => (
            <DropdownMenuItem key={s} onSelect={() => onChange(s)} className={cn(s === value && 'bg-primary/10 text-primary')}>{s}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Tip label="Increase font size" shortcut="⌘⇧.">
        <Button variant="ghost" size="icon-sm" disabled={disabled} aria-label="Increase font size" onClick={() => onChange(nextSize(value, 1))}><Plus /></Button>
      </Tip>
    </div>
  );
}
