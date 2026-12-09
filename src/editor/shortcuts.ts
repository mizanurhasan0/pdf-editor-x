'use client';
import { useEffect } from 'react';
import {
  copySelection, cutSelection, deleteSelection, downloadPdf, duplicateElements, fitPage, goToPage, moveElements,
  pasteClipboard, redo, selectAllOnPage, setToolSafe, undo, zoomIn, zoomOut,
} from './actions';
import { toggleTextFlag } from './formatting';
import { insertImageFile } from './images';
import { saveSession } from './session';
import { usePagesStore } from '@/stores/pages';
import { useSelectionStore } from '@/stores/selection';
import { useTextEditStore } from '@/stores/textEdit';
import { useDocumentStore } from '@/stores/document';
import type { Tool } from '@/types/editor';

export const isMac = (): boolean => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

const TOOL_KEYS: Record<string, Tool> = { v: 'select', h: 'hand', t: 'add-text', s: 'shape', p: 'pen', x: 'eraser', r: 'region' };

function isTextTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'range', 'file'].includes(type);
  }
  return el.isContentEditable;
}

export function useEditorShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useDocumentStore.getState().status !== 'ready') return;
      const mod = isMac() ? e.metaKey : e.ctrlKey;
      const key = e.key.toLowerCase();
      const typing = isTextTarget(e.target);

      // Save / export work everywhere.
      if (mod && key === 's') {
        e.preventDefault();
        if (e.shiftKey) void downloadPdf(); else void saveSession();
        return;
      }
      if (mod && key === 'e') { e.preventDefault(); void downloadPdf(); return; }
      if (typing) return;
      // An open dialog/menu owns the keyboard.
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;

      const pages = usePagesStore.getState();
      const sel = useSelectionStore.getState();
      const editing = useTextEditStore.getState().editingId !== null;

      if (mod) {
        switch (key) {
          case 'z': e.preventDefault(); if (e.shiftKey) redo(); else undo(); return;
          case 'y': e.preventDefault(); redo(); return;
          case 'c': if (sel.ids.length) { e.preventDefault(); copySelection(); } return;
          case 'x': if (sel.ids.length) { e.preventDefault(); cutSelection(); } return;
          case 'v': return; // handled by the paste event below
          case 'd': e.preventDefault(); if (sel.ids.length) duplicateElements(sel.ids); return;
          case 'a': {
            e.preventDefault();
            const p = pages.pages[pages.current];
            if (p) selectAllOnPage(p.id);
            return;
          }
          case 'b': e.preventDefault(); toggleTextFlag('bold'); return;
          case 'i': e.preventDefault(); toggleTextFlag('italic'); return;
          case 'u': e.preventDefault(); toggleTextFlag('underline'); return;
          case '=': case '+': e.preventDefault(); zoomIn(); return;
          case '-': case '_': e.preventDefault(); zoomOut(); return;
          case '0': e.preventDefault(); fitPage(); return;
          default: return;
        }
      }

      if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowLeft')) { e.preventDefault(); goToPage(pages.current - 1); return; }
      if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowDown' || e.key === 'ArrowRight')) { e.preventDefault(); goToPage(pages.current + 1); return; }
      if (e.key === 'PageUp') { e.preventDefault(); goToPage(pages.current - 1); return; }
      if (e.key === 'PageDown') { e.preventDefault(); goToPage(pages.current + 1); return; }

      if (e.key === 'Escape') {
        if (editing) useTextEditStore.getState().stop();
        else if (sel.ids.length) sel.clear();
        else setToolSafe('select');
        return;
      }
      if (editing) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (sel.ids.length) { e.preventDefault(); deleteSelection(); }
        return;
      }
      const onRange = (e.target as HTMLInputElement | null)?.type === 'range';
      if (e.key.startsWith('Arrow') && sel.ids.length && !e.altKey && !onRange) {
        e.preventDefault();
        const d = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
        moveElements(sel.ids, dx, dy);
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        if (key === 'i') { e.preventDefault(); document.querySelector<HTMLInputElement>('input[data-image-input]')?.click(); return; }
        const t = TOOL_KEYS[key];
        if (t) { e.preventDefault(); setToolSafe(t); }
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      if (useDocumentStore.getState().status !== 'ready' || isTextTarget(e.target)) return;
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith('image/'));
      e.preventDefault();
      if (files.length) { void insertImageFile(files[0]); return; }
      pasteClipboard();
    };

    window.addEventListener('keydown', onKey);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
    };
  }, []);
}

/** Shared list for the shortcuts dialog. */
export const SHORTCUT_GROUPS: { title: string; items: { keys: string; label: string }[] }[] = [
  { title: 'General', items: [
    { keys: 'Mod+Z', label: 'Undo' }, { keys: 'Mod+Shift+Z / Mod+Y', label: 'Redo' },
    { keys: 'Mod+S', label: 'Save session on this device' }, { keys: 'Mod+Shift+S / Mod+E', label: 'Download PDF' },
    { keys: 'Esc', label: 'Stop editing / deselect / back to Select' },
  ] },
  { title: 'Edit', items: [
    { keys: 'Mod+C / Mod+X / Mod+V', label: 'Copy / cut / paste (also images)' }, { keys: 'Mod+D', label: 'Duplicate' },
    { keys: 'Mod+A', label: 'Select all on page' }, { keys: 'Delete / Backspace', label: 'Delete selection' },
    { keys: 'Arrow keys', label: 'Nudge 1 pt (Shift: 10 pt)' },
    { keys: 'Mod+B / Mod+I / Mod+U', label: 'Bold / italic / underline' },
  ] },
  { title: 'Tools', items: [
    { keys: 'V', label: 'Select' }, { keys: 'H', label: 'Hand (pan)' }, { keys: 'T', label: 'Add text' },
    { keys: 'I', label: 'Image' }, { keys: 'S', label: 'Shape' }, { keys: 'P', label: 'Pen' }, { keys: 'X', label: 'Eraser' }, { keys: 'R', label: 'Region (select an area)' },
  ] },
  { title: 'View', items: [
    { keys: 'Mod+=', label: 'Zoom in' }, { keys: 'Mod+-', label: 'Zoom out' }, { keys: 'Mod+0', label: 'Fit page' },
    { keys: 'PageUp / PageDown', label: 'Previous / next page' }, { keys: 'Alt+Arrows', label: 'Previous / next page' },
  ] },
];
