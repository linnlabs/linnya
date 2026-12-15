import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { baseWorkspace } from './fixtures/baseProject';
import { readBaseContent, readLayout } from '../base/src/backend/features/baseDocument/content';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
function ok<T>(result: BaseCommandReceipt<T>) {
  assert(result.ok, JSON.stringify(result));
  return result.result;
}

it('opens filtered and grouped copies immediately and keeps edits, hidden columns and row links local in both directions', async ({
  onTestFinished,
}) => {
  const { db, hookDb, projectId, tableId, context, close } = await baseWorkspace();
  onTestFinished(close);
  const { access, source } = createBaseRows()(db, projectId);
  const layout = (id: string) => readLayout(db, id);
  const add = (name: string, type: 'number' | 'text' | 'relation' | 'select') =>
    ok(
      changeColumn(db, projectId, {
        kind: 'create',
        containerId: tableId,
        viewId: null,
        expectedLayoutRevision: layout(tableId).revision,
        name,
        type,
        targetTableId: type === 'relation' ? tableId : undefined,
        options: type === 'select' ? [{ name: '大宗' }] : undefined,
      })
    ).columnId;
  const qty = add('数量', 'number'),
    status = add('分类', 'select'),
    link = add('关联报价', 'relation'),
    hidden = add('内部备注', 'text');
  const option = layout(tableId).columns[1].options?.[0].id;
  assert(option);
  for (const id of ['报价', '内部'])
    editLayout(db, projectId, tableId, layout(tableId).revision, {
      kind: 'add',
      view: {
        id,
        name: id,
        type: 'grid',
        visibleColumns: (id === '报价' ? [status, qty, link] : [hidden]).map(columnId => ({
          columnId,
          width: 194,
        })),
        rowHeight: 56,
        filter: {
          kind: 'all',
          terms: [
            {
              kind: 'any',
              terms: [
                { kind: 'equals', fieldId: status, value: option },
                { kind: 'empty', fieldId: link },
              ],
            },
          ],
        },
        order: { hasSort: true, sorts: [{ columnId: qty, direction: 'desc' }] },
        group: { columnId: status },
      },
    });
  const row = access.records.write({
    kind: 'create',
    containerId: tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: { [qty]: { value: 12 }, [status]: { value: option }, [hidden]: { value: '保留' } },
  });
  assert(row.kind === 'written');
  const ownLink = (id: string) =>
    ({ kind: 'relation', targets: [{ kind: 'record', id }] }) as const;
  assert(
    access.records.write({
      kind: 'set',
      id: row.receipt.id,
      expectedRevision: row.receipt.revision,
      cells: { [link]: { value: ownLink(row.receipt.id) } },
    }).kind === 'written'
  );
  editLayout(db, projectId, tableId, layout(tableId).revision, {
    kind: 'update',
    id: '内部',
    patch: {
      filter: {
        kind: 'all',
        terms: [
          { kind: 'references', fieldId: link, target: { kind: 'record', id: row.receipt.id } },
        ],
      },
    },
  });
  const { nodeId: copy } = await duplicateWorkspaceDocument({
    workspace: context.workspaceService,
    resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({ db, ...context }),
    nodeId: tableId,
  });
  const copied = layout(copy);
  expect(readBaseContent(hookDb, copy)).toEqual(copied);
  const [cq, cs, cl, ch] = copied.columns.map(c => c.columnId);
  expect(copied.columns[2].targetTagId).toBe(copied.tableTagId);
  for (const view of copied.views) {
    expect(view.invalidReferences).toBeUndefined();
    expect(view.visibleColumns.map(c => c.columnId)).toEqual(
      view.id === '报价' ? [cs, cq, cl] : [ch]
    );
    expect(view.group?.columnId).toBe(cs);
    const query = { containerId: copy, sorts: view.order.sorts, filter: view.filter };
    const groups = await source.groups(query, cs);
    expect(groups.groups[0].count).toBe(1);
    const window = await source.readWindow({
      ...query,
      group: { columnId: cs, key: groups.groups[0].key },
      columnIds: [cq, cl, ch],
      window: { kind: 'range', start: 0, limit: 1 },
    });
    expect(window.rows[0].rowId).not.toBe(row.receipt.id);
    expect(window.rows[0].cells).toEqual({
      [cq]: 12,
      [cl]: ownLink(window.rows[0].rowId),
      [ch]: '保留',
    });
  }
  function snapshot(id: string) {
    const page = access.records.readWindow({
      query: { containerId: id, sort: { kind: 'manual' } },
      fieldIds: layout(id).columns.map(c => c.columnId),
      limit: 10,
    });
    assert(page.kind === 'page');
    return { layout: layout(id), rows: page.rows };
  }
  function change(id: string, name: string, number: string, removed: string) {
    const target = () => ({ containerId: id, expectedLayoutRevision: layout(id).revision });
    ok(
      changeColumn(db, projectId, {
        ...target(),
        kind: 'rename',
        columnId: name,
        name: `${id}-备注`,
      })
    );
    const preview = ok(
      previewColumnType(db, projectId, { containerId: id, columnId: number, type: 'text' })
    );
    expect(preview.affected).toBe(1);
    ok(
      changeColumn(db, projectId, {
        ...target(),
        kind: 'confirm',
        columnId: number,
        type: 'text',
        confirmation: preview,
      })
    );
    ok(changeColumn(db, projectId, { ...target(), kind: 'remove', columnId: removed }));
    expect(snapshot(id).rows[0].values[number]).toBe('12');
  }
  const original = snapshot(tableId);
  change(copy, ch, cq, cl);
  expect(snapshot(tableId)).toEqual(original);
  const after = snapshot(copy);
  change(tableId, hidden, qty, status);
  expect(snapshot(copy)).toEqual(after);
});
