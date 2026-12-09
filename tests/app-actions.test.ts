import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/editor/measure', () => ({
  canvasMeasure: (text: string, _face: unknown, size: number) => [...text].length * size * 0.5,
  canvasFont: () => '10px sans-serif',
}));

import * as A from '@/editor/actions';
import { createShape, createText } from '@/editor/factory';
import { debounce } from '@/lib/utils';
import { useElementsStore } from '@/stores/elements';
import { usePagesStore } from '@/stores/pages';
import { useSelectionStore } from '@/stores/selection';
import { useDocumentStore } from '@/stores/document';
import { useUiStore } from '@/stores/ui';
import { useTextEditStore } from '@/stores/textEdit';
import type { PageModel, TextBlock } from '@/types/editor';

const mkPage = (id: string): PageModel => ({ id, source: { type: 'pdf', index: Number(id.slice(1)) - 1 }, width: 600, height: 800, rotation: 0, intrinsicRotation: 0, view: [0, 0, 600, 800] });
const els = () => useElementsStore.getState().elements;
const rect = (id: string) => ({ ...createShape('p1', 'rect', 0, 0, 50, 50), id });

beforeEach(() => {
  usePagesStore.setState({ pages: [mkPage('p1'), mkPage('p2')], current: 0 });
  useElementsStore.setState({ elements: [] });
  useSelectionStore.setState({ ids: [] });
  useDocumentStore.getState().reset();
  useUiStore.setState({ dirty: false, toasts: [] });
  useTextEditStore.setState({ editingId: null });
  A.resetHistory();
});
afterEach(() => vi.useRealTimers());

describe('input sanitising', () => {
  it('drops NaN/Infinity and clamps huge geometry', () => {
    A.addElement(rect('r1'));
    A.updateElements(['r1'], { width: Number.NaN, x: Infinity, y: 1e12, height: 1e9 });
    const r = els()[0];
    expect(r.width).toBe(50);
    expect(r.x).toBe(0);
    expect(r.y).toBe(50000);
    expect(r.height).toBe(50000);
  });
});

describe('dirty flag', () => {
  it('goes clean again when undo returns to the saved state, and after markSaved', () => {
    A.addElement(rect('r1'));
    expect(useUiStore.getState().dirty).toBe(true);
    A.undo();
    expect(useUiStore.getState().dirty).toBe(false);
    A.redo();
    expect(useUiStore.getState().dirty).toBe(true);
    A.markSaved();
    expect(useUiStore.getState().dirty).toBe(false);
    A.undo();
    expect(useUiStore.getState().dirty).toBe(true);
  });
});

describe('undo and pages', () => {
  it('clamps the current page when undo removes pages', () => {
    A.addBlankPage(1); // 3 pages, current = 2
    expect(usePagesStore.getState().current).toBe(2);
    A.undo();
    expect(usePagesStore.getState().pages.length).toBe(2);
    expect(usePagesStore.getState().current).toBe(1);
  });

  it('ignores out-of-range page operations', () => {
    expect(A.deletePage(9)).toBe(false);
    A.rotatePage(9, 1);
    A.duplicatePage(9);
    expect(usePagesStore.getState().pages.length).toBe(2);
  });
});

describe('materializeBlock', () => {
  const block: TextBlock = { id: 'b1', kind: 'pdf', text: 'Hi', bbox: { x: 10, y: 10, width: 40, height: 12 }, baselineOffset: 10, fontSize: 10, rotation: 0, family: 'Arial', bold: false, italic: false } as TextBlock;

  it('concurrent calls for the same block create one element', async () => {
    const page = usePagesStore.getState().pages[0];
    const [a, b] = await Promise.all([A.materializeBlock(page, block), A.materializeBlock(page, block)]);
    expect(a).toBe(b);
    expect(els().filter((e) => e.type === 'text').length).toBe(1);
  });
});

describe('debounce', () => {
  it('flush runs the pending call once; cancel drops it', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const d = debounce(fn, 100);
    d('a'); d('b');
    d.flush();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('b');
    d('c'); d.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
    d.flush();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('paste offset', () => {
  it('cycles instead of walking off the page', () => {
    A.addElement({ ...createText('p1', 10, 10, { fontSize: 10 }, { text: 'abcd' }), id: 't1' });
    A.copySelection();
    for (let i = 0; i < 25; i++) A.pasteClipboard();
    const xs = els().map((e) => e.x);
    expect(Math.max(...xs)).toBeLessThanOrEqual(10 + 14 * 10);
  });
});
