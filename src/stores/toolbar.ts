import { create } from 'zustand';
import type { ShapeKind, TextStyle, Tool } from '@/types/editor';
import { DEFAULT_TEXT_STYLE, DEFAULT_SHAPE_STYLE, type ShapeStyle } from '@/editor/factory';

interface ToolbarState {
  tool: Tool;
  shapeKind: ShapeKind;
  /** Defaults applied to NEW text boxes. */
  textDefaults: TextStyle;
  shapeDefaults: ShapeStyle;
  penColor: string;
  penWidth: number;
  recentColors: string[];
  setTool: (t: Tool) => void;
  setShapeKind: (k: ShapeKind) => void;
  setTextDefaults: (p: Partial<TextStyle>) => void;
  setShapeDefaults: (p: Partial<ShapeStyle>) => void;
  setPen: (p: { color?: string; width?: number }) => void;
  pushRecentColor: (hex: string) => void;
}

export const useToolbarStore = create<ToolbarState>((set) => ({
  tool: 'select',
  shapeKind: 'rect',
  textDefaults: DEFAULT_TEXT_STYLE,
  shapeDefaults: DEFAULT_SHAPE_STYLE,
  penColor: '#111827',
  penWidth: 2,
  recentColors: [],
  setTool: (tool) => set({ tool }),
  setShapeKind: (shapeKind) => set({ shapeKind }),
  setTextDefaults: (p) => set((s) => ({ textDefaults: { ...s.textDefaults, ...p } })),
  setShapeDefaults: (p) => set((s) => ({ shapeDefaults: { ...s.shapeDefaults, ...p } })),
  setPen: (p) => set((s) => ({ penColor: p.color ?? s.penColor, penWidth: p.width ?? s.penWidth })),
  pushRecentColor: (hex) => set((s) => ({ recentColors: [hex, ...s.recentColors.filter((c) => c !== hex)].slice(0, 8) })),
}));
