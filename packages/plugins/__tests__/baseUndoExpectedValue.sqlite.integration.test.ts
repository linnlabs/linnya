import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { JsonValueSchema, type JsonValue } from '@app/schemas';
import type {
  SemanticRecordCellWrite,
  SemanticRecordValue,
} from '@plugin/backend/semanticRecords';
import type {
  BaseColumnCreateSpec,
  BaseColumnMutation,
} from '../base/src/shared/definitions/columnOperations';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import type { BaseGridCellInput } from '../base/src/shared/definitions/rowWindow';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { editGridRows } from '../base/src/backend/features/gridOperations/rowEdits';
import { moveBoardCard } from '../base/src/backend/features/gridOperations/moveBoardCard';
import { pasteCells } from '../base/src/backend/features/gridOperations/paste';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { baseWorkspace } from './fixtures/baseProject';

function ok<T>(receipt: BaseCommandReceipt<T>): T {
  assert(receipt.ok, JSON.stringify(receipt));
  return receipt.result;
}

type ColumnCommand = BaseColumnMutation extends infer T
  ? T extends { readonly expectedLayoutRevision: number }
    ? Omit<T, 'expectedLayoutRevision'>
    : never
  : never;

async function undoWorkspace() {
  const p = await baseWorkspace();
  const runtime = createBaseRows()(p.db, p.projectId);
  const records = runtime.access.records;
  const layout = () => readLayout(p.db, p.tableId);
  const createColumn = (spec: BaseColumnCreateSpec) => {
    const receipt = changeColumn(p.db, p.projectId, {
      kind: 'create',
      containerId: p.tableId,
      expectedLayoutRevision: layout().revision,
      ...spec,
    });
    return ok(receipt).columnId;
  };
  const mutateColumn = (command: ColumnCommand) =>
    ok(
      changeColumn(p.db, p.projectId, {
        ...command,
        expectedLayoutRevision: layout().revision,
      })
    );
  const addRow = (cells: Readonly<Record<string, SemanticRecordValue>>) => {
    const recordCells: Record<string, SemanticRecordCellWrite> = {};
    for (const [id, value] of Object.entries(cells)) recordCells[id] = { value };
    const written = records.write({
      kind: 'create',
      containerId: p.tableId,
      positionKey: crypto.randomUUID(),
      expectedRevision: 0,
      cells: recordCells,
    });
    assert(written.kind === 'written', JSON.stringify(written));
    return { rowId: written.receipt.id, version: written.receipt.revision };
  };
  const write = (cells: readonly BaseGridCellInput[]) =>
    pasteCells(p.db, runtime, p.tableId, cells);
  const value = (rowId: string, columnId: string): JsonValue => {
    const row = records.read(rowId);
    assert(row);
    return JsonValueSchema.parse(row.values[columnId] ?? null);
  };
  const version = (rowId: string): number => {
    const row = records.read(rowId);
    assert(row);
    return row.revision;
  };
  const addView = (visibleColumns: readonly string[]) => {
    const id = 'all';
    editLayout(p.db, p.projectId, p.tableId, layout().revision, {
      kind: 'add',
      view: {
        id,
        name: '全部',
        type: 'grid',
        rowHeight: 36,
        visibleColumns: visibleColumns.map(columnId => ({ columnId })),
        filter: { kind: 'all', terms: [] },
        order: { hasSort: false, sorts: [] },
        group: null,
      },
    });
    return id;
  };
  return {
    ...p,
    runtime,
    records,
    layout,
    createColumn,
    mutateColumn,
    addRow,
    write,
    value,
    version,
    addView,
  };
}

type UndoWorkspace = Awaited<ReturnType<typeof undoWorkspace>>;
interface UndoContext {
  readonly p: UndoWorkspace;
  readonly a: string;
  readonly b: string;
  readonly rowId: string;
}

it('新建自动编号列后按期望值撤销改格成功，甲回到原值且编号还在', async ({
  onTestFinished,
}) => {
  const p = await undoWorkspace();
  onTestFinished(p.close);
  const a = p.createColumn({ name: '甲', type: 'text', viewId: null });
  const row = p.addRow({ [a]: '原值' });
  const edited = await p.write([
    { rowId: row.rowId, columnId: a, expectedVersion: row.version, value: '改后' },
  ]);
  expect(edited.ok).toBe(true);
  const afterEdit = p.version(row.rowId);
  expect(afterEdit).toBe(row.version + 1);

  const numberColumn = p.createColumn({ name: '编号', type: 'autonumber', viewId: null });
  expect(p.version(row.rowId)).toBeGreaterThan(afterEdit);
  const number = p.value(row.rowId, numberColumn);
  expect(number).not.toBeNull();

  const undo = await p.write([
    {
      rowId: row.rowId,
      columnId: a,
      expectedVersion: afterEdit,
      value: '原值',
      expectedValue: '改后',
    },
  ]);
  expect(undo.ok).toBe(true);
  expect(p.value(row.rowId, a)).toBe('原值');
  expect(p.value(row.rowId, numberColumn)).toBe(number);
});

const otherWriters = [
  {
    name: '最近修改时间系统列',
    apply: async ({ p, rowId }: UndoContext) => {
      const column = p.createColumn({ name: '修改时间', type: 'modified_time', viewId: null });
      return { column, preserved: p.value(rowId, column), changesOnWrite: true };
    },
  },
  {
    name: '复制列',
    apply: async ({ p, a, b, rowId }: UndoContext) => {
      const viewId = p.addView([a, b]);
      const copied = p.mutateColumn({
        kind: 'duplicate',
        containerId: p.tableId,
        columnId: b,
        viewId,
      });
      return {
        column: copied.columnId,
        preserved: p.value(rowId, copied.columnId),
        changesOnWrite: false,
      };
    },
  },
  {
    name: '改型再撤销改型',
    apply: async ({ p, b, rowId }: UndoContext) => {
      const target = {
        containerId: p.tableId,
        columnId: b,
        type: 'select',
      } as const;
      const preview = previewColumnType(p.db, p.projectId, target);
      assert(preview.ok, JSON.stringify(preview));
      const changed = p.mutateColumn({
        kind: 'confirm',
        ...target,
        confirmation: preview.result,
      });
      assert(changed.changeId);
      p.mutateColumn({
        kind: 'undo',
        containerId: p.tableId,
        changeId: changed.changeId,
      });
      return { column: b, preserved: p.value(rowId, b), changesOnWrite: false };
    },
  },
];

it.each(otherWriters)('$name 改变行版本后仍能按期望值撤销甲', async ({ apply }) => {
  const p = await undoWorkspace();
  try {
    const a = p.createColumn({ name: '甲', type: 'text', viewId: null });
    const b = p.createColumn({ name: '乙', type: 'text', viewId: null });
    const row = p.addRow({ [a]: '原值', [b]: '乙原' });
    const edited = await p.write([
      { rowId: row.rowId, columnId: a, expectedVersion: row.version, value: '改后' },
    ]);
    expect(edited.ok).toBe(true);
    const afterEdit = p.version(row.rowId);
    const result = await apply({ p, a, b, rowId: row.rowId });
    expect(p.version(row.rowId)).toBeGreaterThan(afterEdit);
    expect(result.preserved).not.toBeNull();

    const undo = await p.write([
      {
        rowId: row.rowId,
        columnId: a,
        expectedVersion: afterEdit,
        value: '原值',
        expectedValue: '改后',
      },
    ]);
    expect(undo.ok).toBe(true);
    expect(p.value(row.rowId, a)).toBe('原值');
    if (result.changesOnWrite) expect(p.value(row.rowId, result.column)).not.toBeNull();
    else expect(p.value(row.rowId, result.column)).toBe(result.preserved);
  } finally {
    p.close();
  }
});

it('同一行另一列被 Agent 改过后撤销甲成功保留乙，Agent 改了甲则撤销被拒绝', async ({
  onTestFinished,
}) => {
  const p = await undoWorkspace();
  onTestFinished(p.close);
  const a = p.createColumn({ name: '甲', type: 'text', viewId: null });
  const b = p.createColumn({ name: '乙', type: 'text', viewId: null });
  const row = p.addRow({ [a]: '甲原', [b]: '乙原' });
  const edited = await p.write([
    { rowId: row.rowId, columnId: a, expectedVersion: row.version, value: '甲改' },
  ]);
  expect(edited.ok).toBe(true);
  const afterEdit = p.version(row.rowId);

  const agentOnB = p.records.write({
    kind: 'set',
    id: row.rowId,
    expectedRevision: afterEdit,
    cells: { [b]: { value: '乙由 Agent 写入' } },
  });
  assert(agentOnB.kind === 'written');
  const undoA = await p.write([
    {
      rowId: row.rowId,
      columnId: a,
      expectedVersion: afterEdit,
      value: '甲原',
      expectedValue: '甲改',
    },
  ]);
  expect(undoA.ok).toBe(true);
  expect(p.value(row.rowId, a)).toBe('甲原');
  expect(p.value(row.rowId, b)).toBe('乙由 Agent 写入');

  const second = p.addRow({ [a]: '二原', [b]: '乙原' });
  const secondEdited = await p.write([
    { rowId: second.rowId, columnId: a, expectedVersion: second.version, value: '二改' },
  ]);
  expect(secondEdited.ok).toBe(true);
  const secondAfterEdit = p.version(second.rowId);
  const agentOnA = p.records.write({
    kind: 'set',
    id: second.rowId,
    expectedRevision: secondAfterEdit,
    cells: { [a]: { value: '甲由 Agent 写入' } },
  });
  assert(agentOnA.kind === 'written');
  const refused = await p.write([
    {
      rowId: second.rowId,
      columnId: a,
      expectedVersion: secondAfterEdit,
      value: '二原',
      expectedValue: '二改',
    },
  ]);
  expect(refused).toMatchObject({ ok: false, code: 'revision_conflict' });
  expect(p.value(second.rowId, a)).toBe('甲由 Agent 写入');
});

it('一行提交两格且其中一格被改过时整行不写', async ({ onTestFinished }) => {
  const p = await undoWorkspace();
  onTestFinished(p.close);
  const a = p.createColumn({ name: '甲', type: 'text', viewId: null });
  const b = p.createColumn({ name: '乙', type: 'text', viewId: null });
  const row = p.addRow({ [a]: '甲原', [b]: '乙原' });
  const edited = await p.write([
    { rowId: row.rowId, columnId: a, expectedVersion: row.version, value: '甲改' },
    { rowId: row.rowId, columnId: b, expectedVersion: row.version, value: '乙改' },
  ]);
  expect(edited.ok).toBe(true);
  const afterEdit = p.version(row.rowId);
  const agentOnB = p.records.write({
    kind: 'set',
    id: row.rowId,
    expectedRevision: afterEdit,
    cells: { [b]: { value: '乙由 Agent 写入' } },
  });
  assert(agentOnB.kind === 'written');

  const undo = await p.write([
    {
      rowId: row.rowId,
      columnId: a,
      expectedVersion: afterEdit,
      value: '甲原',
      expectedValue: '甲改',
    },
    {
      rowId: row.rowId,
      columnId: b,
      expectedVersion: afterEdit,
      value: '乙原',
      expectedValue: '乙改',
    },
  ]);
  expect(undo).toMatchObject({ ok: false, code: 'revision_conflict' });
  expect(p.value(row.rowId, a)).toBe('甲改');
  expect(p.value(row.rowId, b)).toBe('乙由 Agent 写入');
});

it('删除行后新建自动编号列仍能恢复，两个恢复入口共用同一规则', async ({
  onTestFinished,
}) => {
  const p = await undoWorkspace();
  onTestFinished(p.close);
  const a = p.createColumn({ name: '甲', type: 'text', viewId: null });
  const first = p.addRow({ [a]: '第一条' });
  const second = p.addRow({ [a]: '第二条' });
  const deletedFirst = editGridRows(p.db, p.runtime, {
    op: 'deleteRow',
    request: { containerId: p.tableId, rowId: first.rowId, expectedVersion: first.version },
  });
  expect(deletedFirst.ok).toBe(true);
  const deletedSecond = editGridRows(p.db, p.runtime, {
    op: 'deleteRows',
    request: {
      containerId: p.tableId,
      rows: [{ rowId: second.rowId, expectedVersion: second.version }],
    },
  });
  expect(deletedSecond.ok).toBe(true);

  const numberColumn = p.createColumn({ name: '编号', type: 'autonumber', viewId: null });
  expect(p.records.read(first.rowId)?.inTrash).toBe(true);
  expect(p.version(first.rowId)).toBeGreaterThan(first.version + 1);
  expect(p.records.read(second.rowId)?.inTrash).toBe(true);
  const firstNumber = p.value(first.rowId, numberColumn);
  const secondNumber = p.value(second.rowId, numberColumn);
  expect(firstNumber).not.toBeNull();
  expect(secondNumber).not.toBeNull();

  const restoredFirst = editGridRows(p.db, p.runtime, {
    op: 'restoreRow',
    request: { containerId: p.tableId, rowId: first.rowId, expectedVersion: first.version + 1 },
  });
  expect(restoredFirst.ok).toBe(true);
  expect(p.records.read(first.rowId)).toMatchObject({
    inTrash: false,
    values: { [a]: '第一条', [numberColumn]: firstNumber },
  });

  const restoredSecond = editGridRows(p.db, p.runtime, {
    op: 'restoreRows',
    request: {
      containerId: p.tableId,
      rows: [{ rowId: second.rowId, expectedVersion: second.version + 1 }],
    },
  });
  expect(restoredSecond.ok).toBe(true);
  expect(p.records.read(second.rowId)).toMatchObject({
    inTrash: false,
    values: { [a]: '第二条', [numberColumn]: secondNumber },
  });

  const again = editGridRows(p.db, p.runtime, {
    op: 'restoreRow',
    request: { containerId: p.tableId, rowId: first.rowId, expectedVersion: 1 },
  });
  expect(again).toMatchObject({ ok: false, code: 'record_unavailable' });
});

it('看板拖动后新建自动编号列仍能按期望值撤销拖动', async ({ onTestFinished }) => {
  const p = await undoWorkspace();
  onTestFinished(p.close);
  const status = p.createColumn({
    name: '状态',
    type: 'status',
    viewId: null,
    options: [{ name: '待办' }, { name: '完成' }],
  });
  const options = p.layout().columns.find(column => column.columnId === status)?.options;
  assert(options?.[0] && options[1]);
  const row = p.addRow({ [status]: options[0].id ?? null });
  const dragged = moveBoardCard(p.db, p.runtime, {
    containerId: p.tableId,
    rowId: row.rowId,
    columnId: status,
    expectedVersion: row.version,
    value: options[1].id,
    afterRowId: null,
  });
  expect(dragged.ok).toBe(true);
  if (!dragged.ok) throw new Error(dragged.message);
  const afterDrag = dragged.result.version;

  const numberColumn = p.createColumn({ name: '编号', type: 'autonumber', viewId: null });
  expect(p.version(row.rowId)).toBeGreaterThan(afterDrag);
  const number = p.value(row.rowId, numberColumn);
  expect(number).not.toBeNull();

  const undo = moveBoardCard(p.db, p.runtime, {
    containerId: p.tableId,
    rowId: row.rowId,
    columnId: status,
    expectedVersion: afterDrag,
    value: options[0].id ?? null,
    expectedValue: options[1].id ?? null,
    afterRowId: null,
  });
  expect(undo.ok).toBe(true);
  expect(p.value(row.rowId, status)).toBe(options[0].id ?? null);
  expect(p.value(row.rowId, numberColumn)).toBe(number);
});

it('普通粘贴不带期望值时行版本不同仍然冲突', async ({ onTestFinished }) => {
  const p = await undoWorkspace();
  onTestFinished(p.close);
  const a = p.createColumn({ name: '甲', type: 'text', viewId: null });
  const row = p.addRow({ [a]: '原值' });
  p.createColumn({ name: '编号', type: 'autonumber', viewId: null });
  expect(p.version(row.rowId)).toBeGreaterThan(row.version);
  const paste = await p.write([
    { rowId: row.rowId, columnId: a, expectedVersion: row.version, value: '粘贴值' },
  ]);
  expect(paste).toMatchObject({ ok: false, code: 'revision_conflict' });
  expect(p.value(row.rowId, a)).toBe('原值');
});
