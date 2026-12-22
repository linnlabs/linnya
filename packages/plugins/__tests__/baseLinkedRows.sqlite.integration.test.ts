import assert from 'node:assert/strict';
import { z } from 'zod';
import { attachProjectCli } from './fixtures/baseCli';
import { expect, it } from 'vitest';
import { baseWorkspace } from './fixtures/baseProject';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { createLinkedRow } from '../base/src/backend/features/rowWindow/createLinkedRow';
import { relationCandidates } from '../base/src/backend/features/rowWindow/relationCandidates';

it('appends linked targets atomically and keeps same-project document choices distinct from table rows', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await baseWorkspace());
  onTestFinished(p.close);
  const runtime = createBaseRows()(p.db, p.projectId),
    records = runtime.access.records;
  function field(
    table: string,
    name: string,
    spec: { type: 'relation' | 'text'; targetTableId?: string; anyTarget?: true }
  ) {
    const r = changeColumn(p.db, p.projectId, {
      kind: 'create',
      containerId: table,
      name,
      ...spec,
      viewId: null,
      expectedLayoutRevision: runtime.layoutFor(table).revision,
    });
    assert(r.ok);
    return r.result.columnId;
  }
  const title = field(p.otherId, '资料标题', { type: 'text' });
  const link = field(p.tableId, '关联资料', { type: 'relation', targetTableId: p.otherId });
  const docs = field(p.tableId, '项目文档', { type: 'relation', anyTarget: true });
  const source = records.write({
    kind: 'create',
    containerId: p.tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: {},
  });
  assert(source.kind === 'written');
  const req = {
    containerId: p.tableId,
    rowId: source.receipt.id,
    expectedVersion: source.receipt.revision,
    columnId: link,
    targetTableId: p.otherId,
    title: '初稿',
  };
  const a = createLinkedRow(runtime, req);
  assert(a.ok);
  expect(createLinkedRow(runtime, req)).toMatchObject({ ok: false, code: 'revision_conflict' });
  expect(records.count({ containerId: p.otherId }).total).toBe(1);
  const linkCommand = [
    'write',
    'link-new',
    'workspace:/报价.base',
    req.rowId,
    String(a.result.version),
    link,
    'workspace:/备选.base',
    '复核',
  ];
  const b = z
    .object({ targetRowId: z.string(), version: z.number() })
    .parse(await p.command(linkCommand));
  expect(records.read(b.targetRowId)?.values[title]).toBe('复核');
  expect(records.read(req.rowId)?.values[link]).toEqual({
    kind: 'relation',
    targets: [a.result.targetRowId, b.targetRowId].map(id => ({ kind: 'record', id })),
  });
  expect(await p.command(linkCommand, undefined, 1)).toMatchObject({ code: 'revision_conflict' });
  expect(records.count({ containerId: p.otherId }).total).toBe(2);
  const targets = ['document', 'canvas', 'presentation'].map(type =>
    p.context.workspaceService.createNode({ type, name: `出版-${type}`, projectId: p.projectId })
  );
  const choices = relationCandidates(p.db, p.projectId, records, {
    containerId: p.tableId,
    columnId: docs,
    query: '出版',
  });
  expect(choices.map(c => [c.kind, c.id])).toEqual(targets.map(d => ['document', d.id]));
  // 不限目标的列同时列本项目各表的记录：任务的依据可以一半是文档、一半是人物卡。
  expect(
    relationCandidates(p.db, p.projectId, records, {
      containerId: p.tableId,
      columnId: docs,
      query: '复核',
    })
  ).toEqual([{ kind: 'record', id: b.targetRowId, title: '复核', subtitle: expect.any(String) }]);
  expect(
    records.write({
      kind: 'set',
      id: req.rowId,
      expectedRevision: b.version,
      cells: {
        [docs]: {
          value: { kind: 'relation', targets: choices.map(({ kind, id }) => ({ kind, id })) },
        },
      },
    }).kind
  ).toBe('written');
  expect(records.readTargets(req.rowId, docs).map(t => t.state)).toEqual([
    'active',
    'active',
    'active',
  ]);
});

it('rejects creating a linked row when the target table has no text column and never shows select option ids as a name', async ({
  onTestFinished,
}) => {
  const p = await attachProjectCli(await baseWorkspace());
  onTestFinished(p.close);
  const runtime = createBaseRows()(p.db, p.projectId);
  const { records } = runtime.access;
  const createColumn = (
    containerId: string,
    spec:
      | { readonly type: 'select'; readonly name: string; readonly options: readonly { readonly name: string }[] }
      | {
          readonly type: 'relation';
          readonly name: string;
          readonly targetTableId: string;
        }
  ) => {
    const result = changeColumn(p.db, p.projectId, {
      kind: 'create',
      containerId,
      ...spec,
      viewId: null,
      expectedLayoutRevision: runtime.layoutFor(containerId).revision,
    });
    assert(result.ok);
    return result.result.columnId;
  };

  const stageId = createColumn(p.otherId, {
    type: 'select',
    name: '阶段',
    options: [{ name: '初稿' }],
  });
  const stage = runtime.layoutFor(p.otherId).columns.find(c => c.columnId === stageId);
  assert(stage?.type === 'select');
  const optionId = stage.options?.[0]?.id;
  assert(optionId);
  const target = records.write({
    kind: 'create',
    containerId: p.otherId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: { [stageId]: { value: optionId } },
  });
  assert(target.kind === 'written');

  const linkId = createColumn(p.tableId, {
    type: 'relation',
    name: '关联资料',
    targetTableId: p.otherId,
  });
  const source = records.write({
    kind: 'create',
    containerId: p.tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: {},
  });
  assert(source.kind === 'written');

  expect(
    createLinkedRow(runtime, {
      containerId: p.tableId,
      rowId: source.receipt.id,
      expectedVersion: source.receipt.revision,
      columnId: linkId,
      targetTableId: p.otherId,
      title: '新记录',
    })
  ).toEqual({ ok: false, code: 'invalid_definition', message: '目标表中无可写的标题列。' });
  expect(records.count({ containerId: p.otherId }).total).toBe(1);
  expect(records.count({ containerId: p.tableId }).total).toBe(1);
  expect(records.read(source.receipt.id)?.values[linkId]).toBeUndefined();

  const linked = records.write({
    kind: 'set',
    id: source.receipt.id,
    expectedRevision: source.receipt.revision,
    cells: {
      [linkId]: {
        value: { kind: 'relation', targets: [{ kind: 'record', id: target.receipt.id }] },
      },
    },
  });
  assert(linked.kind === 'written');
  const page = await runtime.source.readWindow({
    containerId: p.tableId,
    filter: { kind: 'all', terms: [] },
    sorts: [],
    columnIds: [linkId],
    window: { kind: 'range', start: 0, limit: 1 },
  });
  const relation = page.rows[0]?.presentation?.[linkId];
  expect(relation?.text).toBe('未命名记录');
  expect(relation?.relationItems?.[0]?.title).toBe('未命名记录');
  expect(relation?.text).not.toContain(optionId);

  const candidates = relationCandidates(p.db, p.projectId, records, {
    containerId: p.tableId,
    columnId: linkId,
    query: '',
  });
  expect(candidates).toEqual([
    {
      kind: 'record',
      id: target.receipt.id,
      title: '未命名记录',
      subtitle: '备选.base',
    },
  ]);
  expect(candidates[0]?.title).not.toBe(optionId);
});

it('calls an untitled record by the same name in the cell, the picker and the change history, and keeps the title of a trashed one', async ({
  onTestFinished,
}) => {
  const p = await baseWorkspace();
  onTestFinished(p.close);
  const runtime = createBaseRows()(p.db, p.projectId);
  const { records } = runtime.access;
  const createColumn = (
    containerId: string,
    spec: { type: 'text'; name: string } | { type: 'relation'; name: string; targetTableId: string }
  ) => {
    const result = changeColumn(p.db, p.projectId, {
      kind: 'create',
      containerId,
      ...spec,
      viewId: null,
      expectedLayoutRevision: runtime.layoutFor(containerId).revision,
    });
    assert(result.ok);
    return result.result.columnId;
  };
  const titleId = createColumn(p.otherId, { type: 'text', name: '资料标题' });
  const linkId = createColumn(p.tableId, {
    type: 'relation',
    name: '关联资料',
    targetTableId: p.otherId,
  });
  const create = (containerId: string, positionKey: string, title?: string) => {
    const result = records.write({
      kind: 'create',
      containerId,
      expectedRevision: 0,
      positionKey,
      cells: title === undefined ? {} : { [titleId]: { value: title } },
    });
    assert(result.kind === 'written');
    return result.receipt;
  };
  const untitled = create(p.otherId, 'a');
  const named = create(p.otherId, 'b', '访谈提纲');
  const source = create(p.tableId, 'a');
  const linked = records.write({
    kind: 'set',
    id: source.id,
    expectedRevision: source.revision,
    cells: {
      [linkId]: {
        value: {
          kind: 'relation',
          targets: [untitled, named].map(({ id }) => ({ kind: 'record', id })),
        },
      },
    },
  });
  assert(linked.kind === 'written');
  const cellText = async () => {
    const page = await runtime.source.readWindow({
      containerId: p.tableId,
      sorts: [],
      columnIds: [linkId],
      window: { kind: 'range', start: 0, limit: 1 },
    });
    return page.rows[0]?.presentation?.[linkId]?.text;
  };
  const historyText = async () => {
    const history = await runtime.source.readHistory?.(p.tableId, source.id);
    return history?.entries[0]?.changes?.[0]?.afterText;
  };
  const pickerTitles = () =>
    relationCandidates(p.db, p.projectId, records, {
      containerId: p.tableId,
      columnId: linkId,
      query: '',
    }).map(item => item.title);

  expect(await cellText()).toBe('未命名记录、访谈提纲');
  expect(await historyText()).toBe('未命名记录、访谈提纲');
  expect(pickerTitles()).toEqual(['未命名记录', '访谈提纲']);

  const trashed = records.write({ kind: 'trash', id: named.id, expectedRevision: named.revision });
  assert(trashed.kind === 'written');
  expect(await cellText()).toBe('未命名记录、访谈提纲（已移入回收站）');
  expect(await historyText()).toBe('未命名记录、访谈提纲');
  expect(pickerTitles()).toEqual(['未命名记录']);
});
