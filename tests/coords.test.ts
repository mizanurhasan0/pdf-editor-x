import { describe, expect, it } from 'vitest';
import { baseToDisplay, baseViewSize, boxBounds, displayToBase, localToView, pdfToView, viewAngleToPdf, viewToPdf, type PageGeom } from '@/engine/coords';
import type { Rotation } from '@/types/editor';

const geom = (r: Rotation, view: [number, number, number, number] = [10, 20, 610, 820]): PageGeom => ({ view, intrinsicRotation: r });

describe('coordinate conversion', () => {
  it('maps the top-left of an unrotated page to (x0, y1)', () => {
    expect(viewToPdf({ x: 0, y: 0 }, geom(0))).toEqual({ x: 10, y: 820 });
    expect(viewToPdf({ x: 600, y: 800 }, geom(0))).toEqual({ x: 610, y: 20 });
  });

  it.each([0, 90, 180, 270] as Rotation[])('round-trips view<->pdf at rotation %i', (r) => {
    const g = geom(r);
    const { width, height } = baseViewSize(g);
    for (const p of [{ x: 0, y: 0 }, { x: width, y: height }, { x: 123.4, y: 56.7 }]) {
      const back = pdfToView(viewToPdf(p, g), g);
      expect(back.x).toBeCloseTo(p.x, 6);
      expect(back.y).toBeCloseTo(p.y, 6);
    }
  });

  it('rotation 90 sends the view top-left to the PDF bottom-left', () => {
    // Page rotated 90° cw: PDF bottom-left corner shows up at the top-left of the view.
    expect(viewToPdf({ x: 0, y: 0 }, geom(90))).toEqual({ x: 10, y: 20 });
  });

  it('swaps base size for 90/270 pages', () => {
    expect(baseViewSize(geom(90))).toEqual({ width: 800, height: 600 });
    expect(baseViewSize(geom(0))).toEqual({ width: 600, height: 800 });
  });

  it('converts text angles', () => {
    expect(viewAngleToPdf(0, geom(0))).toBe(0);
    expect(viewAngleToPdf(30, geom(0))).toBe(330); // cw on screen = negative in PDF space
    expect(viewAngleToPdf(0, geom(90))).toBe(90);
  });

  it.each([0, 90, 180, 270] as Rotation[])('round-trips base<->display for user rotation %i', (rot) => {
    const base = { width: 600, height: 800 };
    const p = { x: 111, y: 222 };
    const d = baseToDisplay(p, base, rot);
    const b = displayToBase(d, base, rot);
    expect(b.x).toBeCloseTo(p.x);
    expect(b.y).toBeCloseTo(p.y);
  });

  it('computes rotated element geometry', () => {
    const box = { x: 100, y: 100, width: 200, height: 50, rotation: 90 };
    const tl = localToView(box, 0, 0);
    // rotating 90° cw about the centre (200,125): top-left (100,100) -> (225,25)
    expect(tl.x).toBeCloseTo(225);
    expect(tl.y).toBeCloseTo(25);
    const b = boxBounds(box);
    expect(b.width).toBeCloseTo(50);
    expect(b.height).toBeCloseTo(200);
  });
});
