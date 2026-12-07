import { describe, expect, it } from 'vitest';
import { resolveFloatingEditorAnchor } from './gridFloatingEditorAnchor';

describe('resolveFloatingEditorAnchor', () => {
  const viewportRect = {
    left: 100,
    top: 50,
    right: 900,
    bottom: 650,
    width: 800,
    height: 600,
  };

  it('uses cell DOM anchor when edited cell is visible inside viewport body', () => {
    const res = resolveFloatingEditorAnchor({
      cellRect: { left: 200, top: 140, right: 340, bottom: 176, width: 140, height: 36 },
      viewportRect,
      headerHeight: 32,
      cellRowIndex: 2,
      visibleFirstRow: 0,
      visibleLastRow: 15,
    });
    expect(res).toEqual({ offscreen: false, edge: null, point: null });
  });

  it('pins to top edge when edited row is scrolled above viewport and recycled from DOM', () => {
    const res = resolveFloatingEditorAnchor({
      cellRect: null,
      viewportRect,
      headerHeight: 32,
      cellRowIndex: 3,
      visibleFirstRow: 400,
      visibleLastRow: 420,
    });
    expect(res.offscreen).toBe(true);
    expect(res.edge).toBe('top');
    expect(res.point?.y).toBe(86);
  });

  it('pins to bottom edge when edited row is scrolled below viewport and recycled from DOM', () => {
    const res = resolveFloatingEditorAnchor({
      cellRect: null,
      viewportRect,
      headerHeight: 32,
      cellRowIndex: 900,
      visibleFirstRow: 10,
      visibleLastRow: 30,
    });
    expect(res.offscreen).toBe(true);
    expect(res.edge).toBe('bottom');
    expect(res.point?.y).toBe(646);
  });

  it('pins horizontally when mounted cell scrolls off the right edge of viewport', () => {
    const res = resolveFloatingEditorAnchor({
      cellRect: { left: 950, top: 200, right: 1090, bottom: 236, width: 140, height: 36 },
      viewportRect,
      headerHeight: 32,
      cellRowIndex: 5,
      visibleFirstRow: 0,
      visibleLastRow: 15,
    });
    expect(res.offscreen).toBe(true);
    expect(res.edge).toBe('right');
    expect(res.point?.x).toBe(888);
  });
});
