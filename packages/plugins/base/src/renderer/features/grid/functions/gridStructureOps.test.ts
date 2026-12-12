import { describe, expect, it } from 'vitest';
import {
  BASE_GRID_AUTOFIT_MAX_COLUMN_WIDTH,
  BASE_GRID_MIN_COLUMN_WIDTH,
  checkManualRowReorderAllowed,
  clampColumnWidth,
  estimateAutoFitColumnWidth,
  planColumnHide,
  planColumnReorder,
  planRowDragReorder,
} from './gridStructureOps';

describe('gridStructureOps', () => {
  it('clamps column width to at least 64px and auto-fits using loaded values only', () => {
    expect(clampColumnWidth(20)).toBe(BASE_GRID_MIN_COLUMN_WIDTH);
    expect(clampColumnWidth(185.6)).toBe(186);
    expect(clampColumnWidth(Number.NaN)).toBe(BASE_GRID_MIN_COLUMN_WIDTH);

    const compact = estimateAutoFitColumnWidth('ID', ['1', '2']);
    expect(compact).toBeGreaterThanOrEqual(BASE_GRID_MIN_COLUMN_WIDTH);
    expect(compact).toBeLessThan(120);

    const wider = estimateAutoFitColumnWidth('备注', ['第一行非常长的中文说明内容用于测量列宽']);
    expect(wider).toBeGreaterThan(compact);
    expect(wider).toBeLessThanOrEqual(BASE_GRID_AUTOFIT_MAX_COLUMN_WIDTH);

    const capped = estimateAutoFitColumnWidth('超长', ['长'.repeat(200)]);
    expect(capped).toBe(BASE_GRID_AUTOFIT_MAX_COLUMN_WIDTH);
  });

  it('reorders scrollable columns while pinning title column at index 0 and protecting it from hiding', () => {
    const cols = ['c0', 'c1', 'c2', 'c3'];

    expect(
      planColumnReorder({
        columnIds: cols,
        draggedColumnId: 'c0',
        targetColumnId: 'c2',
        placement: 'after',
      }).ok
    ).toBe(false);

    expect(
      planColumnReorder({
        columnIds: cols,
        draggedColumnId: 'c2',
        targetColumnId: 'c0',
        placement: 'before',
      }).ok
    ).toBe(false);

    const moveAfterTitle = planColumnReorder({
      columnIds: cols,
      draggedColumnId: 'c3',
      targetColumnId: 'c0',
      placement: 'after',
    });
    expect(moveAfterTitle).toEqual({
      ok: true,
      changed: true,
      orderedColumnIds: ['c0', 'c3', 'c1', 'c2'],
    });

    const moveBetween = planColumnReorder({
      columnIds: cols,
      draggedColumnId: 'c1',
      targetColumnId: 'c3',
      placement: 'before',
    });
    expect(moveBetween).toEqual({
      ok: true,
      changed: true,
      orderedColumnIds: ['c0', 'c2', 'c1', 'c3'],
    });

    expect(planColumnHide(cols, 'c0').ok).toBe(false);
    expect(planColumnHide(cols, 'c2')).toEqual({
      ok: true,
      remainingColumnIds: ['c0', 'c1', 'c3'],
    });
  });

  it('forbids manual row drag reorder with a clear reason when sorts are active', () => {
    expect(checkManualRowReorderAllowed([])).toEqual({ allowed: true, reason: null });
    const sorted = checkManualRowReorderAllowed([{ columnId: 'c1', direction: 'desc' }]);
    expect(sorted.allowed).toBe(false);
    expect(sorted.reason).toContain('排序');
  });

  it('plans single-row and multi-row drag reordering with exact neighbor anchors', () => {
    // 单行拖动：把第 0 行拖到第 2 行后面 -> after=2, before=3
    const down = planRowDragReorder({
      draggedRowIndex: 0,
      targetRowIndex: 2,
      placement: 'after',
      selectionRowRange: null,
      totalRows: 5,
    });
    expect(down).toEqual({
      ok: true,
      changed: true,
      movingRowIndices: [0],
      afterRowIndex: 2,
      beforeRowIndex: 3,
    });

    // 多行一起拖动：选中 1..2 行拖到第 0 行之前 -> after=null, before=0
    const multiUp = planRowDragReorder({
      draggedRowIndex: 2,
      targetRowIndex: 0,
      placement: 'before',
      selectionRowRange: { startRow: 1, endRow: 2 },
      totalRows: 5,
    });
    expect(multiUp).toEqual({
      ok: true,
      changed: true,
      movingRowIndices: [1, 2],
      afterRowIndex: null,
      beforeRowIndex: 0,
    });

    // 落回原位不触发变更
    const noOp = planRowDragReorder({
      draggedRowIndex: 1,
      targetRowIndex: 2,
      placement: 'before',
      selectionRowRange: null,
      totalRows: 5,
    });
    expect(noOp).toEqual({
      ok: true,
      changed: false,
      movingRowIndices: [],
      afterRowIndex: null,
      beforeRowIndex: null,
    });
  });
});
