import { useMemo } from 'react';
import type { EditorElement, TextElement, TextStyle } from '@/types/editor';
import { useElementsStore } from '@/stores/elements';
import { useSelectionStore } from '@/stores/selection';
import { useToolbarStore } from '@/stores/toolbar';
import { selectedElements, updateElements } from './actions';

export type SelectionKind = 'none' | 'text' | 'image' | 'shape' | 'drawing' | 'region' | 'mixed';

export interface SelectionInfo {
  elements: EditorElement[];
  primary: EditorElement | undefined;
  kind: SelectionKind;
  /** True when every selected element is locked. */
  locked: boolean;
}

const TEXT_KEYS: (keyof TextStyle)[] = [
  'fontFamily', 'fontSize', 'bold', 'italic', 'underline', 'strike', 'script', 'color', 'align', 'lineHeight', 'letterSpacing', 'background',
];

function selectedText(): TextElement[] {
  return selectedElements().filter((e): e is TextElement => e.type === 'text');
}

/** Style of the first selected text element, else the defaults for new text. Hook-free. */
export function getActiveTextStyle(): TextStyle {
  const first = selectedText()[0];
  const d = useToolbarStore.getState().textDefaults;
  if (!first) return d;
  const out: Partial<TextStyle> = {};
  for (const k of TEXT_KEYS) (out as Record<string, unknown>)[k] = first[k];
  return out as TextStyle;
}

/** Apply a typography change to every selected (unlocked) text element and to the defaults for new boxes. */
export function applyTextStyle(patch: Partial<TextStyle>): void {
  const ids = selectedText().filter((e) => !e.locked).map((e) => e.id);
  if (ids.length) updateElements(ids, patch, { label: 'Format text', key: `fmt:${Object.keys(patch).join()}` });
  useToolbarStore.getState().setTextDefaults(patch);
}

export function toggleTextFlag(flag: 'bold' | 'italic' | 'underline' | 'strike'): void {
  applyTextStyle({ [flag]: !getActiveTextStyle()[flag] });
}

export function setScript(script: 'sub' | 'super'): void {
  applyTextStyle({ script: getActiveTextStyle().script === script ? 'normal' : script });
}

export function useSelectionInfo(): SelectionInfo {
  const ids = useSelectionStore((s) => s.ids);
  const all = useElementsStore((s) => s.elements);
  return useMemo(() => {
    const set = new Set(ids);
    const elements = all.filter((e) => set.has(e.id));
    const types = new Set(elements.map((e) => e.type));
    const kind: SelectionKind = elements.length === 0 ? 'none' : types.size === 1 ? elements[0].type : 'mixed';
    return { elements, primary: elements[0], kind, locked: elements.length > 0 && elements.every((e) => e.locked) };
  }, [ids, all]);
}
