import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { relationTables } from '../base/src/backend/features/rowWindow/relationCandidates';
import type { BaseColumnMutation } from '../base/src/shared/definitions/columnOperations';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import { gridColumns } from '../base/src/renderer/features/baseDocument/gridColumns';
import {
  loadedRelationTarget,
  pendingRelationTarget,
} from '../base/src/renderer/features/grid/functions/relationTarget';
import { baseWorkspace } from './fixtures/baseProject';
import { attachProjectCli } from './fixtures/baseCli';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { createProjectLifecycle } from 'src/domains/projects';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';

function ok<T>(receipt: BaseCommandReceipt<T>) {
  assert(receipt.ok, JSON.stringify(receipt));
  return receipt.result;
}

/**
 * 关联列菜单最上面的“关联到”：列上的目标标签经网格投影交给前端，前端再按行窗口通道读目标表。
 * 这里用后端真实的布局、投影和目标表查询走一遍，覆盖指定目标、不限目标、目标表已删除，
 * 以及“别的类型改成关联列”时选目标表。
 */
async function arrange() {
  const p = await baseWorkspace();
  const { db, projectId, tableId: containerId } = p;
  const apply = (mutation: BaseColumnMutation) => changeColumn(db, projectId, mutation);
  const revision = () => readLayout(db, containerId).revision;
  /** 前端打开这一列的菜单时看到的“关联到”状态。 */
  const menuTarget = (columnId: string) => {
    const layout = readLayout(db, containerId);
    const column = gridColumns(layout, layout.columns).columns.find(col => col.id === columnId);
    assert(column);
    const pending = pendingRelationTarget(column);
    return pending?.kind === 'loading'
      ? loadedRelationTarget(relationTables(db, projectId, { containerId, columnId }))
      : pending;
  };
  const column = (columnId: string) =>
    readLayout(db, containerId).columns.find(col => col.columnId === columnId);
  /** 建一列文字，并在本表放一行写好的文字。 */
  function textColumn(name: string, text: string) {
    const { columnId } = ok(
      apply({ kind: 'create', containerId, expectedLayoutRevision: revision(), viewId: null, type: 'text', name })
    );
    return { columnId, rowId: addRow(containerId, { [columnId]: text }) };
  }
  const records = createBaseRows()(db, projectId).access.records;
  function addRow(table: string, cells: Readonly<Record<string, SemanticRecordValue>>) {
    const result = records.write({
      kind: 'create',
      containerId: table,
      positionKey: 'a0',
      expectedRevision: 0,
      cells: Object.fromEntries(Object.entries(cells).map(([id, value]) => [id, { value }])),
    });
    return result.kind === 'written' ? result.receipt.id : result.kind;
  }
  /** 编辑列对话框的做法：先预览，再带着预览和选好的目标确认改成关联。 */
  function toRelation(columnId: string, choice: { targetTableId?: string; anyTarget?: true }) {
    const target = { containerId, columnId, type: 'relation' } as const;
    const confirmation = ok(previewColumnType(db, projectId, target));
    return apply({ ...target, ...choice, kind: 'confirm', expectedLayoutRevision: revision(), confirmation });
  }
  return { ...p, apply, revision, menuTarget, column, textColumn, addRow, records, toRelation };
}

it('names the target table of a relation column, and says so once that table is deleted', async ({ onTestFinished }) => {
  const p = await arrange();
  onTestFinished(p.close);
  const { columnId } = ok(
    p.apply({
      kind: 'create',
      containerId: p.tableId,
      expectedLayoutRevision: p.revision(),
      viewId: null,
      type: 'relation',
      name: '备选方案',
      targetTableId: p.otherId,
    })
  );
  expect(p.menuTarget(columnId)).toEqual({
    kind: 'table',
    table: { id: p.otherId, name: '备选.base' },
  });

  new WorkspaceService(p.db).deleteNode(p.otherId);
  expect(p.menuTarget(columnId)).toEqual({ kind: 'deleted' });
});

it('shows “any table” for relation columns created without a target', async ({ onTestFinished }) => {
  const p = await arrange();
  onTestFinished(p.close);
  const { columnId } = ok(
    p.apply({
      kind: 'create',
      containerId: p.tableId,
      expectedLayoutRevision: p.revision(),
      viewId: null,
      type: 'relation',
      name: '依据',
      anyTarget: true,
    })
  );
  expect(p.menuTarget(columnId)).toEqual({ kind: 'any' });
});

it('turns a text column into a relation to the chosen table; cells then link that table only, and undo restores type, text and target', async ({ onTestFinished }) => {
  const p = await arrange();
  onTestFinished(p.close);
  const { columnId, rowId } = p.textColumn('前置任务', '先写大纲');
  const { changeId } = ok(p.toRelation(columnId, { targetTableId: p.otherId }));
  assert(changeId);

  const taskTag = readLayout(p.db, p.otherId).tableTagId;
  assert(taskTag);
  expect(p.column(columnId)).toMatchObject({ type: 'relation', targetTagId: taskTag });
  expect(p.menuTarget(columnId)).toEqual({ kind: 'table', table: { id: p.otherId, name: '备选.base' } });
  // 原有文字不会自动匹配成目标表的记录，按改型规则清空。
  expect(p.records.read(rowId)?.values[columnId]).toBeUndefined();
  const task = p.addRow(p.otherId, {});
  const sameTable = p.addRow(p.tableId, {});
  const link = (id: string) => ({ [columnId]: { kind: 'relation', targets: [{ kind: 'record', id }] } }) as const;
  expect(typeof p.addRow(p.tableId, link(task))).toBe('string');
  expect(p.addRow(p.tableId, link(sameTable))).toBe('target_unavailable');

  ok(p.apply({ kind: 'undo', containerId: p.tableId, changeId, expectedLayoutRevision: p.revision() }));
  expect(p.column(columnId)).toMatchObject({ type: 'text' });
  expect(p.column(columnId)?.targetTagId).toBeUndefined();
  expect(p.records.read(rowId)?.values[columnId]).toBe('先写大纲');
});

it('turns a text column into an unrestricted relation when “any target” is chosen', async ({ onTestFinished }) => {
  const p = await arrange();
  onTestFinished(p.close);
  const { columnId } = p.textColumn('参考', '第三章');
  ok(p.toRelation(columnId, { anyTarget: true }));
  expect(p.column(columnId)).toMatchObject({ type: 'relation' });
  expect(p.column(columnId)?.targetTagId).toBeUndefined();
  expect(p.menuTarget(columnId)).toEqual({ kind: 'any' });
});

it('refuses a relation retype without exactly one target choice, with another project’s table, or a target on any other type, leaving the column unchanged', async ({ onTestFinished }) => {
  const p = await arrange();
  onTestFinished(p.close);
  const { columnId, rowId } = p.textColumn('参考', '第三章');
  const elsewhere = createProjectLifecycle(p.db).create({ name: '别的项目' });
  const foreign = p.context.workspaceService.createNode({ type: 'base', projectId: elsewhere, name: '外部.base', parentId: null }).id;
  const before = { layout: readLayout(p.db, p.tableId), row: p.records.read(rowId) };
  expect(p.toRelation(columnId, {})).toMatchObject({ ok: false, code: 'invalid_definition' });
  expect(p.toRelation(columnId, { targetTableId: p.otherId, anyTarget: true })).toMatchObject({
    ok: false,
    code: 'invalid_definition',
  });
  expect(p.toRelation(columnId, { targetTableId: foreign })).toMatchObject({ ok: false, code: 'table_unavailable' });
  for (const type of ['number', 'email'] as const) {
    const target = { containerId: p.tableId, columnId, type };
    const confirmation = ok(previewColumnType(p.db, p.projectId, target));
    expect(
      p.apply({ ...target, kind: 'confirm', targetTableId: p.otherId, expectedLayoutRevision: p.revision(), confirmation })
    ).toMatchObject({ ok: false, code: 'invalid_definition' });
  }
  expect(readLayout(p.db, p.tableId)).toEqual(before.layout);
  expect(p.records.read(rowId)).toEqual(before.row);
});

it('lets the CLI pick the target table when confirming a retype to relation', async () => {
  const p = await attachProjectCli(await baseWorkspace());
  try {
    const { columnId } = z.object({ columnId: z.string() }).parse(
      await p.command(['structure', 'column-add', p.tableId, '0', '--file', p.locator], { name: '前置', type: 'text' })
    );
    const preview = z
      .object({ expectedLayoutRevision: z.number() })
      .passthrough()
      .parse(await p.command(['read', 'column-preview', p.tableId, columnId, 'relation']));
    const confirm = ['structure', 'column-confirm', p.tableId, columnId, String(preview.expectedLayoutRevision), 'relation', '--file', p.locator];
    expect(await p.command(confirm, preview, 1)).toMatchObject({ code: 'invalid_definition' });
    await p.command([...confirm, '--target-table', p.otherId], preview);
    const taskTag = readLayout(p.db, p.otherId).tableTagId;
    assert(taskTag);
    expect(readLayout(p.db, p.tableId).columns.find(col => col.columnId === columnId)).toMatchObject({
      type: 'relation',
      targetTagId: taskTag,
    });
  } finally {
    await p.close();
  }
});
