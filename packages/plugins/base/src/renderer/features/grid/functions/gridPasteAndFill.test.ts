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
  planBatchPasteWithAppend,
  planClearSelectionChanges,
  planFillCellChanges,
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

  it('preserves out-of-range, surrogate, and zero HTML numeric references instead of throwing', () => {
    const html =
      '<table><tbody><tr><td>&#99999999;|&#xFFFFFFFF;|&#55296;|&#xD800;|&#xDFFF;|&#0;|&#x0;|&#65;|&#x4e2d;|&amp;</td></tr></tbody></table>';
    expect(parseHtmlTableToMatrix(html)).toEqual([
      ['&#99999999;|&#xFFFFFFFF;|&#55296;|&#xD800;|&#xDFFF;|&#0;|&#x0;|A|中|&'],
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

  it('skips system columns inside a pasted, filled or cleared range and refuses a range made only of them', () => {
    const withSystem: readonly BaseGridColumn[] = [
      { id: 'title', label: '标题', type: 'text', width: 160 },
      { id: 'changed', label: '修改时间', type: 'modified_time', width: 160 },
      { id: 'editor', label: '修改人', type: 'modified_by', width: 140 },
      { id: 'note', label: '备注', type: 'text', width: 160 },
    ];
    const rows: readonly BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { title: '甲', changed: '2026-12-01T00:00:00Z', note: '一' } },
      { rowId: 'r1', version: 4, cells: { title: '乙', changed: '2026-12-02T00:00:00Z', note: '二' } },
    ];
    const target = { startRow: 1, endRow: 1, startCol: 0, endCol: 3 };
    const common = {
      visibleRowCount: rows.length,
      visibleColumns: withSystem,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      getRow: (index: number) => rows[index],
    };
    const matrix = [['甲', '2026-12-01 08:00', '本机用户', '一']];
    const written = [
      { rowIndex: 1, rowId: 'r1', columnId: 'title', expectedVersion: 4, value: '甲' },
      { rowIndex: 1, rowId: 'r1', columnId: 'note', expectedVersion: 4, value: '一' },
    ];
    // 整行复制到另一行：两个系统列仍占位，备注不会错位。
    expect(planBatchCellChanges({ ...common, targetBounds: target, matrix })).toMatchObject({ ok: true, changes: written });
    expect(planFillCellChanges({
      ...common,
      sourceBounds: { ...target, startRow: 0, endRow: 0 },
      targetBounds: target,
      getSourceRow: common.getRow,
      getTargetRow: common.getRow,
    })).toMatchObject({ ok: true, changes: written });
    expect(planClearSelectionChanges({ ...common, targetBounds: target })).toMatchObject({
      ok: true, changes: written.map(change => ({ ...change, value: null })),
    });
    expect(planBatchPasteWithAppend({
      ...common, targetBounds: { ...target, startRow: 2, endRow: 2 }, matrix,
    })).toMatchObject({
      ok: true, appendRows: [{ cells: [{ columnId: 'title', value: '甲' }, { columnId: 'note', value: '一' }] }],
    });

    const only = { startRow: 0, endRow: 0, startCol: 1, endCol: 2 };
    for (const plan of [
      planClearSelectionChanges({ ...common, targetBounds: only }),
      planBatchCellChanges({ ...common, targetBounds: only, matrix: [['x', 'y']] }),
    ])
      expect(plan).toMatchObject({ ok: false, issues: [{ code: 'readonly' }, { code: 'readonly' }] });
  });

  it('parses pasted text across all non-text column types via shared semantic parsers and rejects invalid cells atomically', () => {
    const typedColumns: readonly BaseGridColumn[] = [
      { id: 'c_num', label: '金额', type: 'number', width: 100 },
      { id: 'c_date', label: '日期', type: 'date', width: 120 },
      { id: 'c_dt', label: '时刻', type: 'datetime', width: 150 },
      { id: 'c_chk', label: '已审核', type: 'checkbox', width: 80 },
      { id: 'c_url', label: '链接', type: 'url', width: 160 },
      {
        id: 'c_sel',
        label: '优先级',
        type: 'select',
        width: 100,
        options: [
          { id: 'pr_high', name: '高优', color: 'red' },
          { id: 'pr_low', name: '低优', color: 'slate' },
        ],
      },
      {
        id: 'c_multi',
        label: '标签',
        type: 'multi_select',
        width: 140,
        options: [
          { id: 'tg_novel', name: '长篇', color: 'purple' },
          { id: 'tg_review', name: '审校', color: 'yellow' },
        ],
      },
      {
        id: 'c_status',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        ],
      },
      { id: 'c_rel', label: '关联', type: 'relation', width: 160, targetTableId: 'targets' },
    ];
    const rows: readonly BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: {} },
      { rowId: 'r1', version: 2, cells: {} },
    ];

    // 全部合法值（含千分位数字、斜杠日期、本地日期时间、中文勾选词、选项名、分隔多选与结构化列空串清空）
    const validPlan = planBatchCellChanges({
      targetBounds: { startRow: 0, endRow: 1, startCol: 0, endCol: typedColumns.length - 1 },
      matrix: [
        [
          '1,234.5',
          '2026/12/10',
          '2026-12-10 09:30',
          '是',
          'https://linnya.dev/a',
          '高优',
          '长篇、审校',
          '进行中',
          '',
        ],
        [
          '',
          '2026年12月15日',
          '2026-12-15T10:00:00+08:00',
          'false',
          '',
          '',
          '',
          '待办',
          '',
        ],
      ],
      visibleRowCount: rows.length,
      visibleColumns: typedColumns,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      getRow: idx => rows[idx],
    });
    expect(validPlan.ok).toBe(true);
    if (!validPlan.ok) throw new Error('expected valid typed paste plan');
    const byKey = new Map(validPlan.changes.map(c => [`${c.rowId}:${c.columnId}`, c.value]));
    expect(byKey.get('r0:c_num')).toBe(1234.5);
    expect(byKey.get('r0:c_date')).toBe('2026-12-10');
    expect(String(byKey.get('r0:c_dt'))).toMatch(/^2026-12-10T09:30:00[+-]\d{2}:\d{2}$/);
    expect(byKey.get('r0:c_chk')).toBe(true);
    expect(byKey.get('r0:c_url')).toBe('https://linnya.dev/a');
    expect(byKey.get('r0:c_sel')).toBe('pr_high');
    expect(byKey.get('r0:c_multi')).toEqual(['tg_novel', 'tg_review']);
    expect(byKey.get('r0:c_status')).toBe('st_doing');
    expect(byKey.get('r0:c_rel')).toBeNull();
    expect(byKey.get('r1:c_num')).toBeNull();
    expect(byKey.get('r1:c_date')).toBe('2026-12-15');
    expect(byKey.get('r1:c_dt')).toBe('2026-12-15T10:00:00+08:00');
    expect(byKey.get('r1:c_chk')).toBe(false);
    expect(byKey.get('r1:c_sel')).toBeNull();
    expect(byKey.get('r1:c_status')).toBe('st_todo');

    // 多个非文本列同时不合法时，整批拒绝且逐格标出每个失败单元格（含结构化列纯文本拒绝）。
    const invalidPlan = planBatchCellChanges({
      targetBounds: { startRow: 0, endRow: 0, startCol: 0, endCol: typedColumns.length - 1 },
      matrix: [
        [
          '非数字',
          '2026-02-30',
          'bad-dt',
          'maybe',
          'no-scheme',
          '未知优先级',
          '长篇, 不存在标签',
          '未知状态',
          '顾清川',
        ],
      ],
      visibleRowCount: rows.length,
      visibleColumns: typedColumns,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      getRow: idx => rows[idx],
    });
    expect(invalidPlan.ok).toBe(false);
    if (invalidPlan.ok) throw new Error('expected invalid typed paste rejection');
    expect(invalidPlan.issues.map(i => `${i.rowIndex}:${i.columnId}:${i.code}`)).toEqual(
      typedColumns.map(col => `0:${col.id}:invalid_value`)
    );
  });

  it('fills downward preserving structured and option values and validates cross-type rightward fill', () => {
    const mixedColumns: readonly BaseGridColumn[] = [
      { id: 'c_text', label: '来源文本', type: 'text', width: 140 },
      {
        id: 'c_status',
        label: '状态',
        type: 'status',
        width: 120,
        options: [
          { id: 'st_todo', name: '待办', category: 'todo', color: 'gray' },
          { id: 'st_doing', name: '进行中', category: 'doing', color: 'blue' },
        ],
      },
      { id: 'c_assignee', label: '交给谁', type: 'assignee', width: 140 },
      { id: 'c_date', label: '日期', type: 'date', width: 120 },
    ];
    const rows: readonly BaseWindowRow[] = [
      {
        rowId: 'r0',
        version: 1,
        cells: {
          c_text: '进行中',
          c_status: 'st_doing',
          c_assignee: { kind: 'actor', actor: { kind: 'agent', id: 'writer' } },
          c_date: '2026-12-10',
        },
        presentation: {
          c_assignee: { text: '写作 Agent', sortKey: 'agent:writer' },
        },
      },
      {
        rowId: 'r1',
        version: 2,
        cells: { c_text: '不存在状态', c_status: 'st_todo', c_assignee: null, c_date: null },
      },
    ];

    // 同列向下填充（含状态与结构化交给谁列）：直接保留准确结构化原值，不因转文本失败。
    const downFill = planFillCellChanges({
      sourceBounds: { startRow: 0, endRow: 0, startCol: 1, endCol: 3 },
      targetBounds: { startRow: 1, endRow: 1, startCol: 1, endCol: 3 },
      visibleRowCount: rows.length,
      visibleColumns: mixedColumns,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      getSourceRow: idx => rows[idx],
      getTargetRow: idx => rows[idx],
    });
    expect(downFill.ok).toBe(true);
    if (!downFill.ok) throw new Error('expected downward fill success');
    expect(downFill.changes).toEqual([
      { rowIndex: 1, rowId: 'r1', columnId: 'c_status', expectedVersion: 2, value: 'st_doing' },
      {
        rowIndex: 1,
        rowId: 'r1',
        columnId: 'c_assignee',
        expectedVersion: 2,
        value: { kind: 'actor', actor: { kind: 'agent', id: 'writer' } },
      },
      { rowIndex: 1, rowId: 'r1', columnId: 'c_date', expectedVersion: 2, value: '2026-12-10' },
    ]);

    // 跨列向右填充：r0 的文本「进行中」合法映射到状态 ID；r1 的「不存在状态」触发整批拒绝并标错。
    const rightFillOk = planFillCellChanges({
      sourceBounds: { startRow: 0, endRow: 0, startCol: 0, endCol: 0 },
      targetBounds: { startRow: 0, endRow: 0, startCol: 1, endCol: 1 },
      visibleRowCount: rows.length,
      visibleColumns: mixedColumns,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      getSourceRow: idx => rows[idx],
      getTargetRow: idx => rows[idx],
    });
    expect(rightFillOk.ok).toBe(true);
    if (rightFillOk.ok) {
      expect(rightFillOk.changes[0].value).toBe('st_doing');
    }

    const rightFillBad = planFillCellChanges({
      sourceBounds: { startRow: 0, endRow: 1, startCol: 0, endCol: 0 },
      targetBounds: { startRow: 0, endRow: 1, startCol: 1, endCol: 1 },
      visibleRowCount: rows.length,
      visibleColumns: mixedColumns,
      registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
      getSourceRow: idx => rows[idx],
      getTargetRow: idx => rows[idx],
    });
    expect(rightFillBad.ok).toBe(false);
    if (!rightFillBad.ok) {
      expect(rightFillBad.issues.map(i => `${i.rowIndex}:${i.columnId}:${i.code}`)).toEqual([
        '1:c_status:invalid_value',
      ]);
    }
  });
  it('keeps the stored number when the fill handle moves values between number-storage columns of different display types', () => {
    const numberColumns: readonly BaseGridColumn[] = [
      { id: 'p1', label: '占比', type: 'percent', width: 120 },
      { id: 'p2', label: '目标占比', type: 'percent', width: 120 },
      { id: 'n', label: '数字', type: 'number', width: 120 },
      { id: 'cur', label: '金额', type: 'currency', width: 120 },
      { id: 'score', label: '评分', type: 'rating', width: 120 },
    ];
    const rows: readonly BaseWindowRow[] = [
      { rowId: 'r0', version: 1, cells: { p1: 0.25, p2: null, n: 4, cur: 1234.5, score: null } },
    ];
    const fill = (from: number, to: number) =>
      planFillCellChanges({
        sourceBounds: { startRow: 0, endRow: 0, startCol: from, endCol: from },
        targetBounds: { startRow: 0, endRow: 0, startCol: to, endCol: to },
        visibleRowCount: rows.length,
        visibleColumns: numberColumns,
        registry: DEFAULT_GRID_CELL_EDITOR_REGISTRY,
        getSourceRow: idx => rows[idx],
        getTargetRow: idx => rows[idx],
      });
    const value = (from: number, to: number) => {
      const result = fill(from, to);
      if (!result.ok) throw new Error(`fill ${from}->${to} rejected`);
      return result.changes[0]?.value;
    };
    // 百分比之间、百分比与数字和货币之间照抄存储的小数，不经草稿写法放大一百倍。
    expect(value(0, 1)).toBe(0.25);
    expect(value(0, 2)).toBe(0.25);
    expect(value(2, 0)).toBe(4);
    expect(value(3, 0)).toBe(1234.5);
    expect(value(0, 3)).toBe(0.25);
    // 评分仍按自己的规则校验：整数 4 可以填，0.25 和 1234.5 不是评分。
    expect(value(2, 4)).toBe(4);
    expect(fill(0, 4).ok).toBe(false);
    expect(fill(3, 4).ok).toBe(false);
  });
});
