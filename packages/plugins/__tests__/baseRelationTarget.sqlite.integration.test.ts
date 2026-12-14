import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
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

function ok<T>(receipt: BaseCommandReceipt<T>) {
  assert(receipt.ok, JSON.stringify(receipt));
  return receipt.result;
}

/**
 * 关联列菜单最上面的“关联到”：列上的目标标签经网格投影交给前端，前端再按行窗口通道读目标表。
 * 这里用后端真实的布局、投影和目标表查询走一遍，覆盖指定目标、不限目标、目标表已删除，
 * 以及“别的类型改成关联列”之后的现状。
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
  return { ...p, apply, revision, menuTarget };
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

it('turns another column type into a relation column without a target table, which then links anywhere', async ({ onTestFinished }) => {
  const p = await arrange();
  onTestFinished(p.close);
  const { columnId } = ok(
    p.apply({
      kind: 'create',
      containerId: p.tableId,
      expectedLayoutRevision: p.revision(),
      viewId: null,
      type: 'text',
      name: '参考',
    })
  );
  const target = { containerId: p.tableId, columnId, type: 'relation' } as const;
  const confirmation = ok(previewColumnType(p.db, p.projectId, target));
  ok(p.apply({ ...target, kind: 'confirm', expectedLayoutRevision: p.revision(), confirmation }));

  // 改型通道没有地方带目标表：得到的关联列没有目标标签，行为与“不限目标”的列相同。
  const column = readLayout(p.db, p.tableId).columns.find(col => col.columnId === columnId);
  expect(column).toMatchObject({ type: 'relation' });
  expect(column?.targetTagId).toBeUndefined();
  expect(p.menuTarget(columnId)).toEqual({ kind: 'any' });
});
