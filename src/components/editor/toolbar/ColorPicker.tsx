'use client';
import * as React from 'react';
import { Ban } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tip } from '@/components/ui/tooltip';
import { DEFAULT_COLORS } from '@/lib/constants';
import { hexToRgb, isValidHex, normalizeHex, rgbToHex } from '@/lib/colors';
import { useToolbarStore } from '@/stores/toolbar';
import { cn } from '@/lib/utils';

export interface ColorPickerProps {
  /** #rrggbb, or null for none/transparent. */
  value: string | null;
  onChange: (hex: string | null) => void;
  /** Offer a "None" option (background / fill). */
  allowNone?: boolean;
  label: string;
  disabled?: boolean;
  /** Toolbar: icon button with a colour bar. Field: full-width swatch + hex (properties panel). */
  variant?: 'toolbar' | 'field';
  icon?: React.ReactNode;
  tooltip?: boolean;
}

const checker = 'repeating-conic-gradient(#d1d5db 0% 25%, #fff 0% 50%) 50% / 8px 8px';

function Swatch({ color, className }: { color: string | null; className?: string }) {
  return (
    <span
      className={cn('inline-block size-4 rounded border border-border', className)}
      style={color ? { backgroundColor: color } : { background: checker }}
    />
  );
}

export function ColorPicker({ value, onChange, allowNone, label, disabled, variant = 'toolbar', icon, tooltip = true }: ColorPickerProps) {
  const recent = useToolbarStore((s) => s.recentColors);
  const pushRecent = useToolbarStore((s) => s.pushRecentColor);
  const [hex, setHex] = React.useState(value ?? '');
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => setHex(value ?? ''), [value]);
  const rgb = hexToRgb(value ?? '#000000');
  const hexOk = hex === '' || isValidHex(hex);

  const commit = (c: string | null, remember = true) => {
    onChange(c);
    if (c && remember) pushRecent(c);
  };

  const trigger =
    variant === 'toolbar' ? (
      <Button variant="ghost" size="icon" disabled={disabled} aria-label={label} className="relative flex-col gap-0">
        {icon}
        <span className="absolute inset-x-1.5 bottom-1 h-[3px] rounded-full border border-border/60" style={value ? { backgroundColor: value } : { background: checker }} />
      </Button>
    ) : (
      <Button variant="outline" size="sm" disabled={disabled} aria-label={label} className="h-8 w-full justify-start gap-2 px-2 font-normal">
        <Swatch color={value} />
        <span className="font-mono text-xs uppercase">{value ?? 'None'}</span>
      </Button>
    );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      {tooltip && variant === 'toolbar' ? (
        <Tip label={label}><PopoverTrigger asChild>{trigger}</PopoverTrigger></Tip>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <PopoverContent className="w-60 space-y-3">
        <div className="text-xs font-medium text-muted-foreground">{label}</div>
        <div className="grid grid-cols-6 gap-1.5">
          {allowNone && (
            <button type="button" title="None" aria-label="No colour" onClick={() => commit(null)} className={cn('flex size-7 items-center justify-center rounded border border-border text-muted-foreground hover:bg-accent', value === null && 'ring-2 ring-ring')}>
              <Ban className="size-4" />
            </button>
          )}
          {DEFAULT_COLORS.map((c) => (
            <button key={c} type="button" title={c} aria-label={c} onClick={() => commit(c)} className={cn('size-7 rounded border border-border transition-transform hover:scale-110', value?.toLowerCase() === c && 'ring-2 ring-ring ring-offset-1 ring-offset-popover')} style={{ backgroundColor: c }} />
          ))}
        </div>
        {recent.length > 0 && (
          <div>
            <div className="mb-1 text-[11px] text-muted-foreground">Recent</div>
            <div className="flex flex-wrap gap-1.5">
              {recent.map((c) => (
                <button key={c} type="button" title={c} aria-label={c} onClick={() => commit(c)} className="size-6 rounded border border-border hover:scale-110" style={{ backgroundColor: c }} />
              ))}
            </div>
          </div>
        )}
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Pick a custom colour"
            value={value ?? '#000000'}
            onChange={(e) => onChange(e.target.value)}
            onBlur={(e) => pushRecent(e.target.value)}
            className="h-8 w-10 cursor-pointer rounded border border-input bg-background p-0.5"
          />
          <Input
            value={hex}
            placeholder="#000000"
            aria-label="Hex colour"
            aria-invalid={!hexOk}
            onChange={(e) => {
              setHex(e.target.value);
              if (isValidHex(e.target.value)) commit(normalizeHex(e.target.value), false);
            }}
            onBlur={() => { if (isValidHex(hex)) pushRecent(normalizeHex(hex)); else setHex(value ?? ''); }}
            onKeyDown={(e) => e.stopPropagation()}
            className={cn('font-mono uppercase', !hexOk && 'border-destructive focus-visible:ring-destructive')}
          />
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(['r', 'g', 'b'] as const).map((ch) => (
            <label key={ch} className="flex flex-col gap-0.5 text-[11px] uppercase text-muted-foreground">
              {ch}
              <Input
                type="number"
                min={0}
                max={255}
                value={rgb[ch]}
                onKeyDown={(e) => e.stopPropagation()}
                onChange={(e) => {
                  const n = Math.min(255, Math.max(0, Math.round(Number(e.target.value) || 0)));
                  commit(rgbToHex({ ...rgb, [ch]: n }), false);
                }}
                onBlur={() => value && pushRecent(value)}
                className="px-1.5 text-center tabular-nums"
              />
            </label>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
