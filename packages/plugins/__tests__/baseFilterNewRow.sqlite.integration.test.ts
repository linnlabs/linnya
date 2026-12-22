import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { baseWorkspace } from './fixtures/baseProject';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { editGridRows } from '../base/src/backend/features/gridOperations/rowEdits';
import { gridColumnOf } from '../base/src/renderer/features/grid/functions/gridColumnOf';
import { buildFilterNewRowCells } from '../base/src/renderer/features/grid/functions/filterNewRowCells';
import type { BaseColumnTypeId } from '../base/src/shared/definitions/columnTypes';
import type { BaseCommandReceipt, BaseView } from '../base/src/shared/definitions/view';
import type { BaseRowBatchReceipt, BaseRowEditReceipt } from '../base/src/shared/definitions/rowWindow';

function ok<T>(result: BaseCommandReceipt<T>): T {
  assert(result.ok, JSON.stringify(result));
  return result.result;
}

function singleRow(result: BaseRowEditReceipt | BaseRowBatchReceipt) {
  if (!result.ok) throw new Error(result.message);
  if (!('rowId' in result.result)) throw new Error('expected single row receipt');
  return result.result;
}

it('writes filter-derived cells that satisfy the same filter through the SQLite record query', async ({ onTestFinished }) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const { db, projectId, tableId, otherId } = p;
  const runtime = createBaseRows()(db, projectId);
  const layout = () => readLayout(db, tableId);
  const add = (name: string, type: BaseColumnTypeId, extra: Record<string, unknown> = {}) =>
    ok(
      changeColumn(db, projectId, {
        kind: 'create',
        containerId: tableId,
        viewId: null,
        expectedLayoutRevision: layout().revision,
        name,
        type,
        ...extra,
      })
    ).columnId;
  const status = add('状态', 'status', { options: [{ name: '待办' }, { name: '进行中' }] });
  const amount = add('金额', 'number');
  const day = add('日期', 'date');
  const dueToday = add('今日事项', 'date');
  const tags = add('分类', 'multi_select', { options: [{ name: '甲' }, { name: '乙' }] });
  const link = add('关联', 'relation', { targetTableId: otherId });
  const owner = add('负责人', 'assignee');

  const columns = layout().columns;
  const optionsOf = (id: string) => {
    const options = columns.find(column => column.columnId === id)?.options;
    assert(options && options.length > 0);
    return options;
  };
  const todo = optionsOf(status)[0]!.id;
  const tagA = optionsOf(tags)[0]!.id;

  const targetRowId = singleRow(
    editGridRows(db, runtime, {
      op: 'addRow',
      request: { containerId: otherId, afterRowId: null, cells: {} },
    })
  ).rowId;

  const today = new Date(2026, 11, 10, 12, 0, 0);
  const filter: BaseView['filter'] = {
    kind: 'all',
    terms: [
      { kind: 'equals', fieldId: status, value: todo },
      { kind: 'equals', fieldId: amount, value: 42 },
      { kind: 'equals', fieldId: day, value: '2026-12-10' },
      { kind: 'any_of', fieldId: tags, optionIds: [tagA] },
      { kind: 'references', fieldId: link, target: { kind: 'record', id: targetRowId } },
      { kind: 'actor_is', fieldId: owner, actor: { kind: 'user', id: 'local' } },
    ],
    relativeDates: [{ fieldId: dueToday, period: 'today' }],
  };
  const gridColumns = layout().columns.map(column => gridColumnOf(column, undefined));
  const cells = buildFilterNewRowCells({ filter, columns: gridColumns, today });
  expect(cells).toEqual({
    [status]: todo,
    [amount]: 42,
    [day]: '2026-12-10',
    [dueToday]: '2026-12-10',
    [tags]: [tagA],
    [link]: { kind: 'relation', targets: [{ kind: 'record', id: targetRowId }] },
    [owner]: { kind: 'actor', actor: { kind: 'user', id: 'local' } },
  });

  const created = singleRow(
    editGridRows(db, runtime, {
      op: 'addRow',
      request: { containerId: tableId, afterRowId: null, cells: { ...cells } },
    })
  );
  const query = {
    containerId: tableId,
    sorts: [],
    filter,
    asOf: today.getTime(),
  } as const;
  expect(await runtime.source.count(query)).toBe(1);
  expect(await runtime.source.locate(query, created.rowId)).toBe(0);
});
