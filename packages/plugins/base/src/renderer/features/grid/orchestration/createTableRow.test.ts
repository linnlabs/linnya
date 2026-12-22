import type { BaseGridOperations, BaseRowEditReceipt, BaseRowWindowSource } from '@plugin/base/shared';
import { effectScope, ref } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { lastNoticeAction, showNotice } from '../../../shared/testkit/workspaceNotifications';
import type { BaseGridColumn, BaseGridTableSource } from '../definitions/gridTypes';
import { defaultGridMessageTranslate } from '../definitions/gridMessages';
import { createTableRow } from './createTableRow';
import { clearTableUndoHistory, useTableUndoHistory } from './useTableUndoHistory';

const columns: readonly BaseGridColumn[] = [
  { id: 'title', label: '标题', type: 'text', width: 180 },
  {
    id: 'status',
    label: '状态',
    type: 'status',
    width: 120,
    options: [
      { id: 'todo', name: '待办', category: 'todo' },
      { id: 'doing', name: '进行中', category: 'doing' },
    ],
  },
];

function createSource(options: { readonly locate?: (rowId: string) => Promise<number | null> } = {}) {
  const rows = new Set<string>();
  const addRow = vi.fn(async (request: Parameters<BaseGridOperations['addRow']>[0]): Promise<BaseRowEditReceipt> => {
    void request;
    rows.add('r_new');
    return { ok: true as const, result: { rowId: 'r_new', version: 1 } };
  });
  const appendRow = vi.fn(async (request: Parameters<NonNullable<BaseGridOperations['appendRow']>>[0]): Promise<BaseRowEditReceipt> => {
    void request;
    rows.add('r_appended');
    return { ok: true, result: { rowId: 'r_appended', version: 1 } };
  });
  const deleteRow = vi.fn(async (request: Parameters<NonNullable<BaseGridOperations['deleteRow']>>[0]) => {
    rows.delete(request.rowId);
    return { ok: true as const, result: { rowId: request.rowId, version: request.expectedVersion + 1 } };
  });
  const locate = vi.fn(async (_query: unknown, rowId: string) =>
    options.locate ? options.locate(rowId) : (rows.has(rowId) ? 0 : null)
  );
  const source: BaseRowWindowSource = {
    operations: {
      addRow,
      appendRow,
      deleteRow,
      moveRow: async request => ({ ok: false, code: 'unsupported', message: request.rowId }),
      writeCells: async () => ({ ok: true, result: [] }),
      saveViewColumns: async () => ({ ok: false, code: 'unsupported', message: 'unused' }),
    },
    readWindow: async () => ({ start: 0, rows: [], nextCursor: null }),
    count: async () => rows.size,
    locate,
    subscribe: () => () => {},
    writeCell: async () => ({ ok: false, code: 'invalid_value', message: 'unused' }),
  };
  return { source, rows, addRow, appendRow, deleteRow, locate };
}

function createTable(
  source: BaseRowWindowSource,
  fields: Pick<BaseGridTableSource, 'containerId'> &
    Partial<Pick<BaseGridTableSource, 'filter' | 'sorts' | 'asOf' | 'groupDateUnit' | 'hiddenColumns'>>
): BaseGridTableSource {
  return { source, columnIds: columns.map(column => column.id), ...fields };
}

describe('createTableRow', () => {
  it('merges hidden-column filter values with caller cells, records one undo step and locates only when filtered', async () => {
    const fixture = createSource();
    const containerId = 'tbl_central_1';
    clearTableUndoHistory(containerId);
    const scope = effectScope();
    const history = scope.run(() =>
      useTableUndoHistory({ containerId: ref(containerId), source: ref(fixture.source) })
    )!;
    const filter = {
      kind: 'all' as const,
      terms: [
        { kind: 'equals' as const, fieldId: 'status', value: 'todo' },
      ],
    };
    try {
      const receipt = await createTableRow({
        table: createTable(fixture.source, {
          containerId,
          filter,
          sorts: [{ columnId: 'title', direction: 'asc' }],
          hiddenColumns: [columns[1]],
        }),
        columns: [columns[0]],
        place: { afterRowId: 'r0' },
        cells: { title: '调用方标题' },
        translate: defaultGridMessageTranslate,
        today: new Date(2026, 11, 10),
      });
      expect(receipt).toEqual({ ok: true, result: { rowId: 'r_new', version: 1 } });
      expect(fixture.addRow).toHaveBeenCalledWith({
        containerId,
        afterRowId: 'r0',
        cells: { status: 'todo', title: '调用方标题' },
      });
      expect(fixture.locate).toHaveBeenCalledWith(
        expect.objectContaining({
          containerId,
          filter,
          sorts: [{ columnId: 'title', direction: 'asc' }],
        }),
        'r_new'
      );
      expect(history.toolbarState.value.canUndo).toBe(true);
      expect(showNotice).not.toHaveBeenCalled();

      await history.undo();
      expect(fixture.deleteRow).toHaveBeenCalledWith({
        containerId,
        rowId: 'r_new',
        expectedVersion: 1,
      });
      expect(fixture.rows.has('r_new')).toBe(false);
    } finally {
      scope.stop();
      clearTableUndoHistory(containerId);
    }
  });

  it('lets caller cells override filter-derived values and skips locate when there is no filter', async () => {
    const fixture = createSource();
    const containerId = 'tbl_central_2';
    clearTableUndoHistory(containerId);
    try {
      await createTableRow({
        table: createTable(fixture.source, { containerId }),
        columns,
        place: { afterRowId: null },
        cells: { status: 'doing' },
        translate: defaultGridMessageTranslate,
      });
      expect(fixture.addRow).toHaveBeenLastCalledWith({
        containerId,
        afterRowId: null,
        cells: { status: 'doing' },
      });
      expect(fixture.locate).not.toHaveBeenCalled();

      await createTableRow({
        table: createTable(fixture.source, {
          containerId,
          filter: { kind: 'all', terms: [{ kind: 'equals', fieldId: 'status', value: 'todo' }] },
        }),
        columns,
        place: { afterRowId: null },
        cells: { status: 'doing' },
        translate: defaultGridMessageTranslate,
      });
      expect(fixture.addRow).toHaveBeenLastCalledWith({
        containerId,
        afterRowId: null,
        cells: { status: 'doing' },
      });
    } finally {
      clearTableUndoHistory(containerId);
    }
  });

  it('notifies when the created record is filtered out and opens it from the action', async () => {
    const fixture = createSource({ locate: async () => null });
    const containerId = 'tbl_central_3';
    clearTableUndoHistory(containerId);
    const openRowDetail = vi.fn();
    try {
      await createTableRow({
        table: createTable(fixture.source, {
          containerId,
          filter: { kind: 'all', terms: [{ kind: 'contains', fieldId: 'title', value: '任务A' }] },
        }),
        columns,
        place: { afterRowId: null },
        cells: { title: '任务B' },
        translate: defaultGridMessageTranslate,
        openRowDetail,
      });
      expect(showNotice).toHaveBeenCalledWith(
        '新记录不符合当前筛选，未在此视图显示。',
        'info',
        expect.any(Object)
      );
      const action = lastNoticeAction();
      expect(action.label).toBe('查看记录');
      await action.onClick();
      expect(openRowDetail).toHaveBeenCalledWith('r_new');
    } finally {
      clearTableUndoHistory(containerId);
    }
  });

  it('appends toolbar rows at the end of the table while still carrying filter values', async () => {
    const fixture = createSource();
    const containerId = 'tbl_central_append';
    clearTableUndoHistory(containerId);
    try {
      const receipt = await createTableRow({
        table: createTable(fixture.source, {
          containerId,
          filter: { kind: 'all', terms: [{ kind: 'equals', fieldId: 'status', value: 'todo' }] },
        }),
        columns,
        place: 'end',
        translate: defaultGridMessageTranslate,
      });
      expect(receipt).toEqual({ ok: true, result: { rowId: 'r_appended', version: 1 } });
      expect(fixture.appendRow).toHaveBeenCalledWith({
        containerId,
        cells: { status: 'todo' },
      });
      expect(fixture.addRow).not.toHaveBeenCalled();
      expect(fixture.locate).toHaveBeenCalled();
    } finally {
      clearTableUndoHistory(containerId);
    }
  });

  it('keeps addRow failures without recording undo or locating', async () => {
    const fixture = createSource();
    fixture.addRow.mockResolvedValueOnce({ ok: false, code: 'unique_conflict', message: '重复' });
    const containerId = 'tbl_central_4';
    clearTableUndoHistory(containerId);
    const scope = effectScope();
    const history = scope.run(() =>
      useTableUndoHistory({ containerId: ref(containerId), source: ref(fixture.source) })
    )!;
    try {
      const receipt = await createTableRow({
        table: createTable(fixture.source, {
          containerId,
          filter: { kind: 'all', terms: [{ kind: 'contains', fieldId: 'title', value: 'A' }] },
        }),
        columns,
        place: { afterRowId: null },
        translate: defaultGridMessageTranslate,
      });
      expect(receipt).toMatchObject({ ok: false, code: 'unique_conflict' });
      expect(fixture.locate).not.toHaveBeenCalled();
      expect(showNotice).not.toHaveBeenCalled();
      expect(history.toolbarState.value.canUndo).toBe(false);
    } finally {
      scope.stop();
      clearTableUndoHistory(containerId);
    }
  });
});
