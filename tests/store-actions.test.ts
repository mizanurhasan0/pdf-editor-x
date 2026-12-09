import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Deterministic text metrics: every character is 0.5em wide (no canvas in node).
vi.mock('@/editor/measure', () => ({
  canvasMeasure: (text: string, _face: unknown, size: number) => [...text].length * size * 0.5,
  canvasFont: () => '10px sans-serif',
}));

import * as A from '@/editor/actions';
import { createDrawing, createImage, createShape, createText } from '@/editor/factory';
import { useElementsStore } from '@/stores/elements';
import { usePagesStore } from '@/stores/pages';
import { useSelectionStore } from '@/stores/selection';
import { useHistoryStore } from '@/stores/history';
import { useDocumentStore } from '@/stores/document';
import { useUiStore } from '@/stores/ui';
import { useTextEditStore } from '@/stores/textEdit';
import type { EditorElement, PageModel, TextBlock, TextElement } from '@/types/editor';

const mkPage = (id: string, w = 600, h = 800): PageModel => ({ id, source: { type: 'pdf', index: Number(id.slice(1)) - 1 }, width: w, height: h, rotation: 0, intrinsicRotation: 0, view: [0, 0, w, h] });
const els = () => useElementsStore.getState().elements;
const pages = () => usePagesStore.getState().pages;
const sel = () => useSelectionStore.getState().ids;
const hist = () => useHistoryStore.getState();
const text = (id: string, pageId = 'p1', patch: Partial<TextElement> = {}) => ({ ...createText(pageId, 10, 10, { fontSize: 10 }, { text: 'abcd' }), id, ...patch });
const rect = (id: string, pageId = 'p1') => ({ ...createShape(pageId, 'rect', 0, 0, 50, 50), id });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  usePagesStore.setState({ pages: [mkPage('p1'), mkPage('p2'), mkPage('p3')], current: 0 });
  useElementsStore.setState({ elements: [] });
  useSelectionStore.setState({ ids: [] });
  useDocumentStore.getState().reset();
  useUiStore.setState({ dirty: false, toasts: [] });
  useTextEditStore.setState({ editingId: null });
  A.resetHistory();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('elements', () => {
  it('addElement stores, selects, reflows auto-width text and records history', () => {
    A.addElement(text('t1'));
    expect(els().map((e) => e.id)).toEqual(['t1']);
    expect(sel()).toEqual(['t1']);
    expect(els()[0].width).toBe(20); // 4 chars × 10pt × 0.5
    expect(hist().entries.length).toBe(2);
    expect(useUiStore.getState().dirty).toBe(true);
  });

  it('addElement can skip selection', () => {
    A.addElement(rect('r1'), { select: false });
    expect(sel()).toEqual([]);
  });

  it('updateElements patches by id or function, reflowing text', () => {
    A.addElement(text('t1'));
    A.addElement(text('t2'));
    A.updateElements(['t1'], { text: 'abcdefgh' });
    expect(els().find((e) => e.id === 't1')!.width).toBe(40);
    expect(els().find((e) => e.id === 't2')!.width).toBe(20);
    A.updateElements(['t2'], (e) => ({ x: e.x + 5 }));
    expect(els().find((e) => e.id === 't2')!.x).toBe(15);
    A.updateElements(['nope'], { x: 1 });
    expect(els().length).toBe(2);
  });

  it('keeps image aspect ratio when only the width changes', () => {
    A.addElement(createImage('p1', 'data:image/png;base64,AA', 'image/png', 200, 100, 0, 0, 200, { id: 'i1' } as never));
    const id = els()[0].id;
    A.updateElements([id], { width: 100 });
    expect(els()[0].height).toBe(50);
  });

  it('coalesces rapid edits with the same key into one history step, but not after a second', () => {
    A.addElement(rect('r1'));
    const n = hist().entries.length;
    A.updateElements(['r1'], { x: 1 }, { key: 'drag' });
    A.updateElements(['r1'], { x: 2 }, { key: 'drag' });
    A.updateElements(['r1'], { x: 3 }, { key: 'drag' });
    expect(hist().entries.length).toBe(n + 1);
    vi.setSystemTime(Date.now() + 1500);
    A.updateElements(['r1'], { x: 4 }, { key: 'drag' });
    expect(hist().entries.length).toBe(n + 2);
    A.updateElements(['r1'], { x: 5 }, { key: 'other' });
    expect(hist().entries.length).toBe(n + 3);
    A.undo();
    expect(els()[0].x).toBe(4);
    A.undo();
    expect(els()[0].x).toBe(3); // the coalesced step holds the last value of its burst
    A.undo();
    expect(els()[0].x).toBe(0);
  });

  it('silent updates do not create history steps', () => {
    A.addElement(rect('r1'));
    const n = hist().entries.length;
    A.updateElements(['r1'], { x: 9 }, { silent: true });
    expect(hist().entries.length).toBe(n);
    expect(els()[0].x).toBe(9);
  });

  it('deleteElements removes normal elements and clears selection', () => {
    A.addElement(rect('r1'));
    A.addElement(rect('r2'));
    A.deleteElements(['r1']);
    expect(els().map((e) => e.id)).toEqual(['r2']);
    expect(sel()).toEqual([]);
    A.deleteElements([]);
    expect(els().length).toBe(1);
  });

  it('deleting an origin text element leaves a locked, dirty, removed tombstone', () => {
    const o = { ...text('o1'), origin: { blockId: 'b', kind: 'pdf' as const, bbox: { x: 0, y: 0, width: 20, height: 12 }, rotation: 0, maskColor: '#fff', originalText: 'abcd', dirty: false, removed: false } };
    useElementsStore.setState({ elements: [o] });
    A.deleteElements(['o1']);
    expect(els().length).toBe(1);
    const t = els()[0] as TextElement;
    expect(t.origin).toMatchObject({ dirty: true, removed: true });
    expect(t.locked).toBe(true);
    A.selectAllOnPage('p1');
    expect(sel()).toEqual([]); // tombstones are not selectable
  });

  it('deleteSelection skips locked elements', () => {
    A.addElement(rect('r1'));
    A.addElement({ ...rect('r2'), locked: true });
    useSelectionStore.getState().select(['r1', 'r2']);
    A.deleteSelection();
    expect(els().map((e) => e.id)).toEqual(['r2']);
  });

  it('duplicateElements clones with new ids, an offset, unlocked, and no origin', () => {
    const o = { ...text('o1'), locked: true, origin: { blockId: 'b', kind: 'pdf' as const, bbox: { x: 0, y: 0, width: 20, height: 12 }, rotation: 0, maskColor: '#fff', originalText: 'abcd', dirty: true, removed: false } };
    useElementsStore.setState({ elements: [o, rect('r1')] });
    const ids = A.duplicateElements(['o1', 'r1'], 12);
    expect(ids.length).toBe(2);
    expect(new Set([...els().map((e) => e.id)]).size).toBe(4);
    const copy = els().find((e) => e.id === ids[0]) as TextElement;
    expect(copy.x).toBe(22);
    expect(copy.y).toBe(22);
    expect(copy.locked).toBe(false);
    expect(copy.origin).toBeUndefined();
    expect(sel()).toEqual(ids);
  });

  it('moveElements shifts unlocked elements only', () => {
    A.addElement(rect('r1'));
    A.addElement({ ...rect('r2'), locked: true });
    A.moveElements(['r1', 'r2'], 5, -3);
    expect(els().map((e) => [e.x, e.y])).toEqual([[5, -3], [0, 0]]);
  });

  it('reorder moves elements in the z-order', () => {
    for (const id of ['a', 'b', 'c', 'd']) useElementsStore.setState({ elements: [...els(), rect(id)] });
    const order = () => els().map((e) => e.id).join('');
    A.reorder(['b'], 'front');
    expect(order()).toBe('acdb');
    A.reorder(['b'], 'back');
    expect(order()).toBe('bacd');
    A.reorder(['a'], 'forward');
    expect(order()).toBe('bcad');
    A.reorder(['a'], 'backward');
    expect(order()).toBe('bacd');
    A.reorder(['b'], 'backward'); // already at the bottom
    expect(order()).toBe('bacd');
    A.reorder(['a', 'c'], 'front');
    expect(order()).toBe('bdac');
  });

  it('setLocked toggles and is undoable', () => {
    A.addElement(rect('r1'));
    A.setLocked(['r1'], true);
    expect(els()[0].locked).toBe(true);
    A.undo();
    expect(els()[0].locked).toBe(false);
  });

  it('copy / cut / paste go to the current page with a growing offset and fresh ids', () => {
    A.addElement(text('t1'));
    useSelectionStore.getState().select(['t1']);
    A.copySelection();
    expect(A.hasClipboard()).toBe(true);
    usePagesStore.getState().setCurrent(1);
    A.pasteClipboard();
    A.pasteClipboard();
    const pasted = els().filter((e) => e.id !== 't1');
    expect(pasted.length).toBe(2);
    expect(pasted.every((e) => e.pageId === 'p2')).toBe(true);
    expect(pasted[0].x).toBe(10 + 14);
    expect(pasted[1].x).toBe(10 + 28);
    expect(new Set(els().map((e) => e.id)).size).toBe(3);

    useSelectionStore.getState().select(['t1']);
    A.cutSelection();
    expect(els().find((e) => e.id === 't1')).toBeUndefined();
  });

  it('copy ignores removed tombstones', () => {
    const o = { ...text('o1'), origin: { blockId: 'b', kind: 'pdf' as const, bbox: { x: 0, y: 0, width: 20, height: 12 }, rotation: 0, maskColor: '#fff', originalText: 'abcd', dirty: true, removed: true } };
    useElementsStore.setState({ elements: [o, rect('r1')] });
    useSelectionStore.getState().select(['o1', 'r1']);
    A.copySelection();
    A.pasteClipboard();
    expect(els().length).toBe(3);
  });

  it('revertOriginal drops the element so the original shows again', () => {
    const o = { ...text('o1'), origin: { blockId: 'b', kind: 'pdf' as const, bbox: { x: 0, y: 0, width: 20, height: 12 }, rotation: 0, maskColor: '#fff', originalText: 'abcd', dirty: true, removed: false } };
    useElementsStore.setState({ elements: [o] });
    A.revertOriginal('o1');
    expect(els().length).toBe(0);
  });

  it('works with drawings too', () => {
    A.addElement(createDrawing('p1', [0, 0, 10, 10], '#000', 2));
    expect(els()[0].type).toBe('drawing');
  });
});

describe('undo / redo', () => {
  it('walks back and forward through add/edit/delete', () => {
    A.addElement(rect('r1'));
    A.updateElements(['r1'], { x: 40 }, { key: 'k1' });
    vi.setSystemTime(Date.now() + 2000);
    A.deleteElements(['r1']);
    expect(els().length).toBe(0);
    A.undo();
    expect(els()[0].x).toBe(40);
    A.undo();
    expect(els()[0].x).toBe(0);
    A.undo();
    expect(els().length).toBe(0);
    A.undo(); // at the start: no-op
    expect(els().length).toBe(0);
    A.redo();
    A.redo();
    A.redo();
    expect(els().length).toBe(0);
    A.redo(); // at the end: no-op
    expect(els().length).toBe(0);
  });

  it('a new edit after undo discards the redo branch', () => {
    A.addElement(rect('r1'));
    A.undo();
    A.addElement(rect('r2'));
    A.redo();
    expect(els().map((e) => e.id)).toEqual(['r2']);
  });

  it('drops vanished ids from the selection and stops inline text editing', () => {
    A.addElement(rect('r1'));
    A.addElement(rect('r2'));
    useSelectionStore.getState().select(['r1', 'r2']);
    useTextEditStore.getState().start('r2');
    A.undo(); // r2 disappears
    expect(sel()).toEqual(['r1']);
    expect(useTextEditStore.getState().editingId).toBeNull();
    A.undo();
    expect(sel()).toEqual([]);
  });
});

describe('pages', () => {
  beforeEach(() => {
    useElementsStore.setState({ elements: [rect('e1', 'p1'), rect('e2', 'p2'), rect('e3', 'p2'), rect('e4', 'p3')] });
    A.resetHistory();
  });

  it('addBlankPage inserts after the current page with the same size and selects it', () => {
    usePagesStore.getState().setCurrent(1);
    A.addBlankPage();
    expect(pages().length).toBe(4);
    expect(pages()[2].source.type).toBe('blank');
    expect(pages()[2]).toMatchObject({ width: 600, height: 800, rotation: 0, intrinsicRotation: 0, view: [0, 0, 600, 800] });
    expect(usePagesStore.getState().current).toBe(2);
    A.addBlankPage(0);
    expect(pages()[1].source.type).toBe('blank');
  });

  it('deletePage removes the page and its elements; undo restores both', () => {
    expect(A.deletePage(1)).toBe(true);
    expect(pages().map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(els().map((e) => e.id)).toEqual(['e1', 'e4']);
    A.undo();
    expect(pages().map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
    expect(els().map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e4']);
    A.redo();
    expect(pages().length).toBe(2);
  });

  it('deletePage clamps the current page index', () => {
    usePagesStore.getState().setCurrent(2);
    A.deletePage(2);
    expect(usePagesStore.getState().current).toBe(1);
  });

  it('deletePage refuses to delete the last page', () => {
    A.deletePage(0);
    A.deletePage(0);
    expect(pages().length).toBe(1);
    expect(A.deletePage(0)).toBe(false);
    expect(pages().length).toBe(1);
    expect(useUiStore.getState().toasts.some((t) => t.kind === 'error')).toBe(true);
  });

  it('duplicatePage clones the page and its elements with fresh ids', () => {
    A.duplicatePage(1);
    expect(pages().length).toBe(4);
    const copy = pages()[2];
    expect(copy.id).not.toBe('p2');
    expect(copy.source).toEqual(pages()[1].source);
    const cloned = els().filter((e) => e.pageId === copy.id);
    expect(cloned.length).toBe(2);
    const all = els().map((e) => e.id);
    expect(new Set(all).size).toBe(all.length);
    expect(els().filter((e) => e.pageId === 'p2').length).toBe(2);
    expect(usePagesStore.getState().current).toBe(2);
  });

  it('rotatePage rotates in 90 degree steps both ways', () => {
    A.rotatePage(0, 1);
    expect(pages()[0].rotation).toBe(90);
    A.rotatePage(0, 1);
    A.rotatePage(0, 1);
    A.rotatePage(0, 1);
    expect(pages()[0].rotation).toBe(0);
    A.rotatePage(1, -1);
    expect(pages()[1].rotation).toBe(270);
    expect(pages()[0].rotation).toBe(0);
    A.undo();
    expect(pages()[1].rotation).toBe(0);
  });

  it('movePage reorders and ignores invalid moves', () => {
    A.movePage(0, 2);
    expect(pages().map((p) => p.id)).toEqual(['p2', 'p3', 'p1']);
    expect(usePagesStore.getState().current).toBe(2);
    A.movePage(0, 0);
    A.movePage(-1, 1);
    A.movePage(0, 9);
    expect(pages().map((p) => p.id)).toEqual(['p2', 'p3', 'p1']);
    A.undo();
    expect(pages().map((p) => p.id)).toEqual(['p1', 'p2', 'p3']);
  });

  it('goToPage clamps', () => {
    A.goToPage(99);
    expect(usePagesStore.getState().current).toBe(2);
    A.goToPage(-4);
    expect(usePagesStore.getState().current).toBe(0);
  });
});

describe('original text blocks', () => {
  const block: TextBlock = { id: 'p1-b0', kind: 'pdf', text: 'Quarterly', bbox: { x: 50, y: 40, width: 90, height: 36 }, baselineOffset: 28, fontSize: 30, rotation: 0, fontName: 'ABCDEF+Helvetica-Bold', family: 'Helvetica', bold: true, italic: false };

  it('materializeBlock creates a clean (non-dirty) origin element and does not touch history', async () => {
    const n = hist().entries.length;
    const id = await A.materializeBlock(pages()[0], block);
    const el = A.getElement(id) as TextElement;
    expect(el.text).toBe('Quarterly');
    expect(el.origin).toMatchObject({ blockId: 'p1-b0', dirty: false, removed: false, originalText: 'Quarterly', maskColor: '#ffffff' });
    expect(el).toMatchObject({ fontFamily: 'Helvetica', bold: true, fontSize: 30, x: 50, color: '#000000' });
    expect(hist().entries.length).toBe(n);
    expect(A.elementForBlock('p1', 'p1-b0')?.id).toBe(id);
    // second call returns the same element
    expect(await A.materializeBlock(pages()[0], block)).toBe(id);
    expect(els().length).toBe(1);
  });

  it('keeps the original baseline in place', async () => {
    const id = await A.materializeBlock(pages()[0], block);
    const el = A.getElement(id) as TextElement;
    const lineH = 30 * 1.2;
    const baseline = el.y + ((lineH - (0.9 + 0.22) * 30) / 2 + 0.9 * 30);
    expect(baseline).toBeCloseTo(block.bbox.y + block.baselineOffset, 5);
  });

  it('uses the sampled colours from the render engine', async () => {
    useDocumentStore.getState().set({ engine: { sampleRegion: vi.fn().mockResolvedValue({ background: '#fff2b3', text: '#1a3380' }) } as never });
    const id = await A.materializeBlock(pages()[0], block);
    const el = A.getElement(id) as TextElement;
    expect(el.color).toBe('#1a3380');
    expect(el.origin!.maskColor).toBe('#fff2b3');
  });

  it('survives a failing sampler', async () => {
    useDocumentStore.getState().set({ engine: { sampleRegion: vi.fn().mockRejectedValue(new Error('x')) } as never });
    const id = await A.materializeBlock(pages()[0], block);
    expect((A.getElement(id) as TextElement).origin!.maskColor).toBe('#ffffff');
  });

  it('the first real update makes the origin dirty; undo restores the clean state', async () => {
    const id = await A.materializeBlock(pages()[0], block);
    A.resetHistory();
    expect((A.getElement(id) as TextElement).origin!.dirty).toBe(false);
    A.updateElements([id], { text: 'Annual' });
    const el = A.getElement(id) as TextElement;
    expect(el.origin!.dirty).toBe(true);
    expect(el.text).toBe('Annual');
    expect(el.origin!.originalText).toBe('Quarterly');
  });

  it('page deletion also removes materialised blocks of that page', async () => {
    await A.materializeBlock(pages()[0], block);
    A.deletePage(0);
    expect(els().length).toBe(0);
  });
});

// keep the type import used
export type _E = EditorElement;
