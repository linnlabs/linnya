import { describe, expect, it } from 'vitest';
import type { BaseWindowRow } from '@plugin/base/shared';
import type { BaseGridColumn } from '../definitions/gridTypes';
import { DEFAULT_GRID_CELL_EDITOR_REGISTRY, resolveCellEditorRegistration } from './cellEditors';
import { formatCellForClipboard, serializeClipboardMatrix } from './gridClipboard';
import {
  buildFillTargetMatrix,
  computeFillPreviewBounds,
  expandPasteMatrixToTarget,
  parseClipboardGrid,
  parseHtmlTableToMatrix,
  parseTsvToMatrix,
  planBatchCellChanges,
  planClearSelectionChanges,
} from './gridPasteAndFill';

describe('gridPasteAndFill', () => {
  const columns: readonly BaseGridColumn[] = [
    { id: 'c0', label: '标题', type: 'text', width: 160 },
    { id: 'c1', label: '金额', type: 'number', width: 120 },
    { id: 'c2', label: '备注', type: 'text', width: 180 },
    { id: 'c3', label: '系统列', type: 'text', width: 120, readonly: true },
  ];

  const textReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'text');
  const numReg = resolveCellEditorRegistration(DEFAULT_GRID_CELL_EDITOR_REGISTRY, 'number');

  it('parses TSV and HTML tables preserving quotes, newlines, empty cells, leading zeros, and lossless internal formulas', () => {
    const tsv = '00123\t"含""引号""\n第二行"\t\t\n=SUM(A1)\t-42.5\t"A\tB"\t尾值\n';
    expect(parseTsvToMatrix(tsv)).toEqual([
      ['00123', '含"引号"\n第二行', '', ''],
      ['=SUM(A1)', '-42.5', 'A\tB', '尾值'],
    ]);

    // 内部复制生成的 HTML 在对外正文防注入的同时，表内回贴经 data-base-raw 无损恢复 "=SUM(A1)"。
    const internalPayload = serializeClipboardMatrix([
      [
        formatCellForClipboard('=SUM(A1:A3)', textReg),
        formatCellForClipboard(-88.5, numReg),
        formatCellForClipboard('00123', textReg),
      ],
      [
        formatCellForClipboard('第一行\n第二行', textReg),
        formatCellForClipboard(null, numReg),
        formatCellForClipboard('含"引号"', textReg),
      ],
    ]);
    expect(parseClipboardGrid({ html: internalPayload.html, text: internalPayload.text })).toEqual([
      ['=SUM(A1:A3)', '-88.5', '00123'],
      ['第一行\n第二行', '', '含"引号"'],
    ]);

    // 外部电子表格 HTML（无 data-base-grid）同样正确解析 <br>、实体和空格子。
    const externalHtml =
      '<table><tbody><tr><td>00456</td><td>A<br>B</td><td></td></tr><tr><td>=1+1</td><td>99</td><td>ok</td></tr></tbody></table>';
    expect(parseHtmlTableToMatrix(externalHtml)).toEqual([
      ['00456', 'A\nB', ''],
      ['=1+1', '99', 'ok'],
    ]);
  });

  it('expands single-cell clipboard across multi-cell selection and expands matrix from active origin', () => {
    const singleExpanded = expandPasteMatrixToTarget({
      matrix: [['待核实']],
      selectionBounds: { startRow: 1, endRow: 3, startCol: 0, endCol: 1 },
      activeCell: { rowIndex: 1, columnIndex: 0 },
    });
    expect(singleExpanded?.targetBounds).toEqual({
      startRow: 1,
      endRow: 3,
      startCol: 0,
      endCol: 1,
    });
    expect(singleExpanded?.expandedMatrix).toEqual([
      ['待核实', '待核实'],
      ['待核实', '待核实'],
      ['待核实', '待核实'],
    ]);

    const multiExpanded = expandPasteMatrixToTarget({
      matrix: [
        ['甲', '10'],
        ['乙', '20'],
      ],
      selectionBounds: { startRow: 2, endRow: 2, startCol: 0, endCol: 0 },
      activeCell: { rowIndex: 2, columnIndex: 0 },
    });
    expect(multiExpanded?.targetBounds).toEqual({
      startRow: 2,
      endRow: 3,
      startCol: 0,
      endCol: 1,
    });
  });

  it('rejects the entire batch and reports every failing cell on readonly, invalid number, or out-of-bounds', () => {
    // 模拟筛选后的可见行顺序（中间被筛掉的 r1 不在可见行里，不参与粘贴映射）。
    const visibleRows: readonly BaseWindowRow[] = [
      { rowId: 'r0', version: 2, cells: { c0: '海岳', c1: 100, c2: '', c3: 'sys' } },
      { rowId: 'r2', version: 5, cells: { c0: '明川', c1: 200, c2: '', c3: 'sys' } },
    ];

    const failed = planBatchCellChanges({
      targetBounds: { startRow: 0, endRow: 2, startCol: 0, endCol: 3 },
      matrix: [
        ['新海岳', '面议', '备注1', '试图改只读'],
        ['新明川', '250', '备注2', '试图改只读2'],
        ['越界行', '300', '备注3', '越界'],
      ],
      visibleRowCount: visibleRows.length,
      visibleColumns: columns,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      getRow: index => visibleRows[index],
    });

    expect(failed.ok).toBe(false);
    if (failed.ok) throw new Error('expected batch failure');
    expect(failed.issues.map(issue => `${issue.rowIndex}:${issue.columnId}:${issue.code}`)).toEqual(
      [
        '0:c1:invalid_value',
        '0:c3:readonly',
        '1:c3:readonly',
        '2:c0:out_of_bounds',
        '2:c1:out_of_bounds',
        '2:c2:out_of_bounds',
        '2:c3:out_of_bounds',
      ]
    );

    // 全部合格时按筛选后可见行的稳定 rowId 与当前 version 产出批次，跳过隐藏列不偏移。
    const succeeded = planBatchCellChanges({
      targetBounds: { startRow: 0, endRow: 1, startCol: 0, endCol: 1 },
      matrix: [
        ['新海岳', '110.5'],
        ['新明川', '220'],
      ],
      visibleRowCount: visibleRows.length,
      visibleColumns: columns.slice(0, 3),
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      getRow: index => visibleRows[index],
    });
    expect(succeeded.ok).toBe(true);
    if (!succeeded.ok) throw new Error('expected batch success');
    expect(succeeded.changes).toEqual([
      { rowIndex: 0, rowId: 'r0', columnId: 'c0', expectedVersion: 2, value: '新海岳' },
      { rowIndex: 0, rowId: 'r0', columnId: 'c1', expectedVersion: 2, value: 110.5 },
      { rowIndex: 1, rowId: 'r2', columnId: 'c0', expectedVersion: 5, value: '新明川' },
      { rowIndex: 1, rowId: 'r2', columnId: 'c1', expectedVersion: 5, value: 220 },
    ]);
  });

  it('computes downward and rightward fill preview and repeats source values without sequence inference', () => {
    const sourceBounds = { startRow: 0, endRow: 1, startCol: 0, endCol: 1 };
    expect(computeFillPreviewBounds(sourceBounds, 0, 1)).toBeNull();

    const downPreview = computeFillPreviewBounds(sourceBounds, 4, 2);
    expect(downPreview?.direction).toBe('down');
    expect(downPreview?.targetBounds).toEqual({ startRow: 2, endRow: 4, startCol: 0, endCol: 1 });

    const rightPreview = computeFillPreviewBounds(sourceBounds, 1, 3);
    expect(rightPreview?.direction).toBe('right');
    expect(rightPreview?.targetBounds).toEqual({ startRow: 0, endRow: 1, startCol: 2, endCol: 3 });

    const rows: readonly BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { c0: '甲', c1: 1 } },
      { rowId: 'r1', version: 1, cells: { c0: '乙', c1: 2 } },
    ];
    if (!downPreview) throw new Error('expected down preview');
    // 1、2 向下填充循环照抄为 1、2、1，不推断 3、4、5。
    expect(
      buildFillTargetMatrix({
        sourceBounds,
        targetBounds: downPreview.targetBounds,
        visibleColumns: columns,
        registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
        getRow: i => rows[i],
      })
    ).toEqual([
      ['甲', '1'],
      ['乙', '2'],
      ['甲', '1'],
    ]);
  });

  it('plans clear-selection changes as null writes and rejects readonly columns or >maxRows atomically', () => {
    const visibleRows: readonly BaseWindowRow[] = [
      { rowId: 'r0', version: 2, cells: { c0: '海岳', c1: 100, c2: '备注', c3: 'sys' } },
      { rowId: 'r2', version: 5, cells: { c0: '明川', c1: 200, c2: '备注2', c3: 'sys' } },
    ];

    const ok = planClearSelectionChanges({
      targetBounds: { startRow: 0, endRow: 1, startCol: 0, endCol: 1 },
      visibleRowCount: visibleRows.length,
      visibleColumns: columns,
      getRow: idx => visibleRows[idx],
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) throw new Error('expected clear plan success');
    expect(ok.changes).toEqual([
      { rowIndex: 0, rowId: 'r0', columnId: 'c0', expectedVersion: 2, value: null },
      { rowIndex: 0, rowId: 'r0', columnId: 'c1', expectedVersion: 2, value: null },
      { rowIndex: 1, rowId: 'r2', columnId: 'c0', expectedVersion: 5, value: null },
      { rowIndex: 1, rowId: 'r2', columnId: 'c1', expectedVersion: 5, value: null },
    ]);

    const readonlyFail = planClearSelectionChanges({
      targetBounds: { startRow: 0, endRow: 1, startCol: 2, endCol: 3 },
      visibleRowCount: visibleRows.length,
      visibleColumns: columns,
      getRow: idx => visibleRows[idx],
    });
    expect(readonlyFail.ok).toBe(false);
    if (readonlyFail.ok) throw new Error('expected readonly clear rejection');
    expect(readonlyFail.issues.map(i => `${i.rowIndex}:${i.columnId}:${i.code}`)).toEqual([
      '0:c3:readonly',
      '1:c3:readonly',
    ]);

    const overLimit = planClearSelectionChanges({
      targetBounds: { startRow: 0, endRow: 500, startCol: 0, endCol: 0 },
      visibleRowCount: 600,
      visibleColumns: columns,
      getRow: () => undefined,
    });
    expect(overLimit.ok).toBe(false);
  });
});
