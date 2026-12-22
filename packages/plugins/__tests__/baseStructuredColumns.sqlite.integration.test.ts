import { createBaseCli } from '../base/src/cli';
import { readSmallTable } from '../base/src/backend/features/baseDocument/preview';
import assert from 'node:assert/strict';
import * as push from '@plugin/backend/pluginRendererPush';
import { expect, it, vi } from 'vitest';
import { openBaseRecords } from '../base/src/backend/adapters/baseHost';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { createHostSemanticLayer } from 'src/app-hosts/linnya/application/semantic-schema';
import { baseWorkspace } from './fixtures/baseProject';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { editLayout } from '../base/src/backend/features/baseDocument/editLayout';
import { readLayout, readStoredContent } from '../base/src/backend/features/baseDocument/content';
import {
  changeColumn,
  previewColumnType,
} from '../base/src/backend/features/columnManagement/manageColumns';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { pasteCells } from '../base/src/backend/features/gridOperations/paste';
import type { BaseCommandReceipt } from '../base/src/shared/definitions/view';
import type { BaseColumnTypeId } from '../base/src/shared/definitions/columnTypes';

function ok<T>(result: BaseCommandReceipt<T>) {
  assert(result.ok, JSON.stringify(result));
  return result.result;
}

it('projects project-scoped references, assets, actors and computed recurrence from stored rows', async ({
  onTestFinished,
}) => {
  const notifications = vi
    .spyOn(push, 'broadcastRendererPluginMessage')
    .mockImplementation(() => {});
  onTestFinished(() => notifications.mockRestore());
  const directory = await import('@plugin/backend/projectReadRuntime');
  const agents = vi
    .spyOn(directory, 'listProjectAgents')
    .mockReturnValue([{ id: 'default', displayName: '采购助理', assignable: true }]);
  onTestFinished(() => agents.mockRestore());
  const p = await baseWorkspace();
  const { db, projectId, context } = p;
  try {
    const layer = createHostSemanticLayer(db);
    const table = p.tableId,
      dest = p.otherId;
    const layout = () => readLayout(db, table);
    const add = (name: string, type: BaseColumnTypeId, targetTableId?: string) =>
      ok(
        changeColumn(db, projectId, {
          kind: 'create',
          containerId: table,
          expectedLayoutRevision: layout().revision,
          name,
          type,
          viewId: null,
          targetTableId,
        })
      ).columnId;
    const link = add('供应商', 'relation', dest),
      image = add('凭证', 'image'),
      owner = add('执行人', 'assignee'),
      cycle = add('复核周期', 'recurrence');
    const tag = layout().tableTagId,
      targetTag = readLayout(db, dest).tableTagId;
    assert(tag && targetTag && tag !== targetTag);
    editLayout(db, projectId, table, layout().revision, {
      kind: 'add',
      view: {
        id: 'linked',
        name: '供应商关系',
        type: 'gallery',
        coverColumnId: image,
        visibleColumns: [{ columnId: link, width: 224 }],
        rowHeight: 56,
        filter: { kind: 'all', terms: [{ kind: 'not_empty', fieldId: link }] },
        order: { hasSort: false, sorts: [] },
        group: null,
      },
    });
    expect(() =>
      editLayout(db, projectId, table, layout().revision, {
        kind: 'update',
        id: 'linked',
        patch: { coverColumnId: owner },
      })
    ).toThrow('图片列');
    const originalLayout = layout();
    const copy = await duplicateWorkspaceDocument({
      workspace: context.workspaceService,
      resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({ db, ...context }),
      nodeId: table,
    });
    const copyLayout = readLayout(db, copy.nodeId);
    const copiedLink = copyLayout.columns[0].columnId;
    expect(copyLayout.views).toEqual([
      {
        ...originalLayout.views[0],
        coverColumnId: copyLayout.columns[1].columnId,
        visibleColumns: [{ columnId: copiedLink, width: 224 }],
        filter: { kind: 'all', terms: [{ kind: 'not_empty', fieldId: copiedLink }] },
      },
    ]);
    expect(copyLayout.columns.map(c => c.tagId)).toEqual(Array(4).fill(copyLayout.tableTagId));
    // 标签限定的是目标对象；文档拥有行标签不等于文档自身带有这个标签。
    layer.tagObject({ projectId, ref: { kind: 'document', id: dest }, expectedRevision: 0 }, [
      targetTag,
    ]);
    expect(copyLayout.tableTagId).toBeTruthy();
    expect(copyLayout.tableTagId).not.toBe(tag);
    expect(copyLayout.columns.every(c => ![link, image, owner, cycle].includes(c.columnId))).toBe(
      true
    );
    expect(layout().columns[0].targetTagId).toBe(targetTag);
    const rowsFor = createBaseRows();
    const runtime = rowsFor(db, projectId);
    const seed = (containerId: string) => {
      const result = runtime.access.records.write({
        kind: 'create',
        containerId,
        positionKey: 'a0',
        expectedRevision: 0,
        cells: {},
      });
      assert(result.kind === 'written');
      return result.receipt.id;
    };
    const from = seed(table),
      to = seed(dest);
    const title = ok(
      changeColumn(db, projectId, {
        kind: 'create',
        containerId: dest,
        viewId: null,
        expectedLayoutRevision: readLayout(db, dest).revision,
        name: '商号',
        type: 'text',
      })
    ).columnId;
    expect(
      await runtime.source.writeCell({
        containerId: dest,
        rowId: to,
        columnId: title,
        expectedVersion: 1,
        value: '云帆、印刷',
      })
    ).toMatchObject({ ok: true });
    const ref = { kind: 'record', id: from } as const,
      target = { kind: 'record', id: to } as const;
    const fields = createSemanticFieldPort(db, projectId, tag)
      .list()
      .map(f => f.id);
    const cli = createBaseCli(rowsFor);
    async function run(argv: string[]): Promise<unknown> {
      const command = cli.prepare({
        argv,
        conversationRoot: process.cwd(),
        invocationId: 'structured-columns',
      });
      assert(command.status === 'ready');
      const result = await command.plan.execute({
        hostContext: context,
        projectId,
        signal: new AbortController().signal,
      });
      expect(result.exitCode, result.stdout).toBe(0);
      return JSON.parse(result.stdout);
    }
    const { source } = runtime;
    const write = (columnId: string, value: Parameters<typeof source.writeCell>[0]['value']) =>
      source.writeCell({
        containerId: table,
        rowId: from,
        columnId,
        value,
        expectedVersion: layer.readObject(projectId, ref).revision,
      });
    const read = async () =>
      (
        await source.readWindow({
          containerId: table,
          columnIds: fields,
          sorts: [],
          window: { kind: 'range', start: 0, limit: 1 },
        })
      ).rows[0];
    // 来源行没有目标标签，即使在同一项目也不能充当供应商。
    expect(await write(link, { kind: 'relation', targets: [ref] })).toMatchObject({ ok: false });
    const relation = { kind: 'relation', targets: [target, { kind: 'document', id: dest }] };
    await run([
      'write',
      'set',
      table,
      from,
      String(layer.readObject(projectId, ref).revision),
      link,
      JSON.stringify(relation),
    ]);
    const backlink = {
      id: from,
      fieldId: link,
      fieldLabel: '供应商',
      source: {
        projectId,
        containerId: table,
        rowId: from,
        tableName: '报价.base',
        rowTitle: '未命名记录',
        staleSince: null,
      },
    };
    expect(await run(['read', 'backlinks', dest, to])).toEqual({
      ok: true,
      result: [backlink],
    });
    expect(await run(['read', 'row', table, from])).toMatchObject({
      ok: true,
      result: {
        cells: { [link]: relation },
        presentation: {
          [link]: {
            text: '云帆、印刷、备选.base',
            relationItems: [
              { ...target, title: '云帆、印刷' },
              { kind: 'document', id: dest, title: '备选.base' },
            ],
          },
        },
      },
    });
    expect(await source.readBacklinks(dest, to)).toEqual([backlink]);
    expect(await source.readBacklinks(dest)).toEqual([backlink]);
    const asset = 'purchase-scan';
    db.prepare(
      "INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,'asset:scan','local',1)"
    ).run(asset);
    const attachment = { kind: 'assets', assetIds: [asset], selectedAssetId: asset };
    expect(await write(image, attachment)).toMatchObject({ ok: false });
    db.prepare('INSERT INTO document_asset_links(document_node_id,asset_id) VALUES (?,?)').run(
      table,
      asset
    );
    ok(await write(image, attachment));
    ok(await write(owner, { kind: 'actor', actor: { kind: 'agent', id: 'default' } }));
    const daily = { kind: 'schedule', schedule: { kind: 'daily', time: '09:00' }, nextAt: null };
    const pasted = ok(
      pasteCells(db, runtime, table, [
        {
          rowId: from,
          columnId: cycle,
          expectedVersion: layer.readObject(projectId, ref).revision,
          value: daily,
        },
      ])
    );
    const before = await read();
    expect(pasted[0].value).toEqual(before.cells[cycle]);
    expect(before.cells[cycle]).toMatchObject({ nextAt: expect.any(Number) });
    expect(before.presentation).toMatchObject({
      [image]: { text: `${asset}（选定）`, sortKey: null },
      [owner]: { text: '采购助理', sortKey: 'agent:default' },
      [cycle]: { text: expect.stringContaining('每天 09:00（下次'), sortKey: expect.any(Number) },
    });
    expect(before.cells[image]).toEqual(attachment);
    for (const condition of [
      { fieldId: link, kind: 'references', target },
      { fieldId: owner, kind: 'actor_is', actor: { kind: 'agent', id: 'default' } },
      { fieldId: image, kind: 'not_empty' },
      { fieldId: cycle, kind: 'not_empty' },
    ] as const) {
      const query = {
        containerId: table,
        sorts: [],
        filter: { kind: 'all', terms: [condition] },
      } as const;
      expect(await source.count(query)).toBe(1);
      if (condition.fieldId !== cycle)
        await expect(
          source.count({ ...query, sorts: [{ columnId: condition.fieldId, direction: 'asc' }] })
        ).rejects.toThrow('不支持标量排序');
    }
    const nextAt = before.presentation?.[cycle].sortKey;
    assert(typeof nextAt === 'number');
    const sorted = { containerId: table, sorts: [{ columnId: cycle, direction: 'asc' }] } as const;
    for (const [condition, total] of [
      [{ kind: 'due', asOf: nextAt }, 1],
      [{ kind: 'due', asOf: nextAt - 1 }, 0],
      [{ kind: 'gt', value: nextAt }, 0],
      [{ kind: 'lt', value: nextAt + 1 }, 1],
    ] as const)
      expect(
        await source.count({
          ...sorted,
          filter: { kind: 'all', terms: [{ ...condition, fieldId: cycle }] },
        })
      ).toBe(total);
    expect((await source.groups(sorted, link)).groups).toContainEqual({
      key: target,
      count: 1,
      label: '云帆、印刷',
    });
    expect(
      await write(owner, { kind: 'actor', actor: { kind: 'agent', id: 'missing' } })
    ).toMatchObject({ ok: false });
    expect(
      await write(cycle, { ...daily, schedule: { kind: 'weekly', weekdays: [8], time: '09:00' } })
    ).toMatchObject({ ok: false });
    expect(
      await write(cycle, { ...daily, schedule: { kind: 'cron', expression: '*/5 * * * *' } })
    ).toMatchObject({ ok: false });
    expect(await read()).toEqual(before);
    for (const columnId of fields) {
      const preview = ok(
        previewColumnType(db, projectId, { containerId: table, columnId, type: 'text' })
      );
      expect(preview).toMatchObject({ affected: 1, cleared: 0 });
      expect(JSON.parse(preview.samples[0].to ?? 'null')).toEqual(before.cells[columnId]);
    }
    const small = () => readSmallTable(p.hookDb, table, openBaseRecords);
    const beforeTrash = small();
    context.workspaceService.deleteNode(dest);
    const unavailable = { kind: 'unavailable' } as const;
    expect((await source.groups(sorted, link)).groups).toEqual([{ key: unavailable, count: 1 }]);
    expect(
      (
        await source.readWindow({
          ...sorted,
          group: { columnId: link, key: unavailable },
          columnIds: [link],
          window: { kind: 'range', start: 0, limit: 2 },
        })
      ).rows.map(r => r.rowId)
    ).toEqual([from]);
    expect(small().revisionKey).not.toBe(beforeTrash.revisionKey);
    expect(small().rows[0][0]).toContain('已移入回收站');
    db.prepare('UPDATE workspace_nodes SET deleted_at=NULL WHERE id=?').run(dest);
    expect(readLayout(db, dest).tableTagId).toBe(targetTag);
    context.workspaceService.deleteNode(dest);
    const after = await read();
    expect(after.cells[link]).toEqual(before.cells[link]);
    expect(after.presentation?.[link].relationItems).toMatchObject([
      { ...target, inTrash: true },
      { kind: 'document', id: dest, inTrash: true },
    ]);
    expect(after.presentation?.[link].text).toBe(
      // 整张表进了回收站，里面的记录读不到标题，只剩身份；文档名仍在。
      `记录 ${to}（已移入回收站）、备选.base（已移入回收站）`
    );
    // 永久清除原表时布局随节点级联删除，副本的标签成员与列布局仍可读取。
    context.workspaceService.deleteNode(table);
    db.prepare('UPDATE workspace_nodes SET deleted_at=NULL WHERE id=?').run(table);
    expect(layout()).toEqual(originalLayout);
    context.workspaceService.deleteNode(table);
    db.prepare('DELETE FROM workspace_nodes WHERE id=?').run(table);
    expect(() => readLayout(db, table)).toThrow('正文');
    expect(readLayout(db, copy.nodeId)).toEqual(copyLayout);
    // 副本在正文中保存了关联目标。撤回还要还原原始布局，包含列宽、条件与目标标签。
    const beforeRetype = readStoredContent(p.hookDb, copy.nodeId);
    const typeTarget = { containerId: copy.nodeId, columnId: copiedLink, type: 'text' } as const;
    const confirm = ok(previewColumnType(db, projectId, typeTarget));
    const converted = ok(changeColumn(db, projectId, {
      ...typeTarget, kind: 'confirm', expectedLayoutRevision: copyLayout.revision, confirmation: confirm,
    }));
    expect(readLayout(db, copy.nodeId).columns[0].targetTagId).toBeUndefined();
    assert(converted.changeId);
    ok(changeColumn(db, projectId, {
      kind: 'undo', containerId: copy.nodeId, changeId: converted.changeId, expectedLayoutRevision: converted.revision,
    }));
    expect(readStoredContent(p.hookDb, copy.nodeId)).toEqual({ ...beforeRetype, revision: converted.revision + 1 });
  } finally {
    p.close();
  }
});

it('moves a board card with its lane in one version-checked transaction', async ({
  onTestFinished,
}) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const { tableId: containerId, db, projectId } = p;
  const { columnId } = ok(
    changeColumn(db, projectId, {
      kind: 'create',
      containerId,
      viewId: null,
      expectedLayoutRevision: 0,
      type: 'select',
      name: '状态',
      options: [{ name: '待办' }, { name: '完成' }],
    })
  );
  const options = readLayout(db, containerId).columns[0].options;
  assert(options);
  const runtime = createBaseRows()(db, projectId),
    records = runtime.access.records;
  const result = records.writeBatch(
    ['a', 'b', 'c'].map(positionKey => ({
      kind: 'create',
      containerId,
      expectedRevision: 0,
      positionKey,
      cells: { [columnId]: { value: options[0].id } },
    }))
  );
  assert(result.kind === 'written');
  const [a, b, c] = result.receipts;
  const req = {
    containerId,
    rowId: a.id,
    columnId,
    value: options[1].id,
    expectedVersion: a.revision,
    afterRowId: b.id,
  };
  const { moveBoardCard } = await import(
    '../base/src/backend/features/gridOperations/moveBoardCard'
  );
  expect(moveBoardCard(db, runtime, { ...req, afterRowId: 'missing' })).toMatchObject({
    ok: false,
  });
  expect(records.read(a.id)?.values[columnId]).toBe(options[0].id);
  // 在真实 SQLite 写完分列值之后让落位被拒，验证外层事务连同第一笔状态变更一起回滚。
  const write = records.write.bind(records);
  const rejectPlacement = vi
    .spyOn(records, 'write')
    .mockImplementation((change, options) =>
      change.kind === 'move' ? { kind: 'invalid_position' } : write(change, options)
    );
  expect(moveBoardCard(db, runtime, req)).toMatchObject({ ok: false, code: 'invalid_position' });
  rejectPlacement.mockRestore();
  expect(records.read(a.id)).toMatchObject({
    revision: a.revision,
    values: { [columnId]: options[0].id },
  });
  expect(moveBoardCard(db, runtime, req).ok).toBe(true);
  expect(records.read(a.id)?.values[columnId]).toBe(options[1].id);
  expect(
    (
      await runtime.source.readWindow({
        containerId,
        sorts: [],
        columnIds: [],
        window: { kind: 'range', start: 0, limit: 3 },
      })
    ).rows.map(row => row.rowId)
  ).toEqual([b.id, a.id, c.id]);
  expect(moveBoardCard(db, runtime, req)).toMatchObject({ ok: false, code: 'revision_conflict' });
});

it('reads the current project directory on each assignment without changing stored IDs', async ({
  onTestFinished,
}) => {
  const directory = await import('@plugin/backend/projectReadRuntime');
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const list = vi.spyOn(directory, 'listProjectAgents').mockReturnValue([
    { id: 'default', displayName: '作者', assignable: true },
    { id: 'internal', displayName: '内部', assignable: false },
  ]);
  onTestFinished(() => list.mockRestore());
  const handlers = new Map<
    string,
    import('@plugin/backend/pluginIpcRuntime').BackendPluginIpcHandler
  >();
  p.plugin.ipc?.register({ getServices: () => p.context }, (_, channel, fn) =>
    handlers.set(channel, fn)
  );
  const handler = handlers.get('base:rows');
  assert(handler);
  const candidates = () =>
    handler({}, { op: 'assigneeAgents', request: { containerId: p.tableId } });
  expect(await candidates()).toEqual({
    success: true,
    data: [{ id: 'default', displayName: '作者' }],
  });
  const field = ok(
    changeColumn(p.db, p.projectId, {
      kind: 'create',
      type: 'assignee',
      name: '经办人',
      viewId: null,
      containerId: p.tableId,
      expectedLayoutRevision: 0,
    })
  ).columnId;
  const { records } = openBaseRecords({ db: p.hookDb, projectId: p.projectId });
  const value = { kind: 'actor', actor: { kind: 'agent', id: 'default' } } as const;
  const row = records.write({
    kind: 'create',
    containerId: p.tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: { [field]: { value } },
  });
  assert(row.kind === 'written');
  // 格子只存 ID：表格、命令行和文档预览显示当前名字，改名后下次读取就换，预览缓存也要跟着失效。
  const shown = async () => {
    const page = await createBaseRows()(p.db, p.projectId).source.readWindow({
      containerId: p.tableId,
      sorts: [],
      columnIds: [field],
      window: { kind: 'range', start: 0, limit: 1 },
    });
    const small = readSmallTable(p.hookDb, p.tableId, openBaseRecords);
    expect(small.rows).toEqual([[page.rows[0].presentation?.[field]?.text]]);
    return { text: small.rows[0][0], revisionKey: small.revisionKey };
  };
  const named = await shown();
  expect(named.text).toBe('作者');
  list.mockReturnValue([{ id: 'default', displayName: '责任编辑', assignable: true }]);
  const renamed = await shown();
  expect(renamed.text).toBe('责任编辑');
  expect(renamed.revisionKey).not.toBe(named.revisionKey);
  // 目录在名称和说明都空着时拿 ID 顶替；它和已移除的 Agent 一样没有名字，不能把 ID 当名字给人看。
  list.mockReturnValue([{ id: 'default', displayName: 'default', assignable: true }]);
  expect((await shown()).text).toBe('未知 Agent');
  list.mockReturnValue([]);
  expect((await shown()).text).toBe('未知 Agent');
  expect(await candidates()).toEqual({ success: true, data: [] });
  expect(list).toHaveBeenLastCalledWith(p.projectId);
  expect(records.read(row.receipt.id)?.values[field]).toEqual(value);
});
