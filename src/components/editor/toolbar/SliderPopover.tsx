'use client';
import * as React from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Slider } from '@/components/ui/slider';
import { Tip } from '@/components/ui/tooltip';
import { NumberField } from './NumberField';

interface Props {
  label: string;
  icon: React.ReactNode;
  value: number;
  min: number;
  max: number;
  step: number;
  precision?: number;
  unit?: string;
  disabled?: boolean;
  onChange: (v: number) => void;
}

/** Icon button opening a popover with a slider + numeric field. */
export function SliderPopover({ label, icon, value, min, max, step, precision = 1, unit, disabled, onChange }: Props) {
  return (
    <Popover>
      <Tip label={label}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" disabled={disabled} aria-label={label}>{icon}</Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent className="w-56 space-y-2.5">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        <Slider min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
        <NumberField value={value} min={min} max={max} step={step} precision={precision} unit={unit} onCommit={onChange} aria-label={label} />
      </PopoverContent>
    </Popover>
  );
}
