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
    spec: { type: 'relation' | 'text'; targetTableId?: string; targetDocuments?: true }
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
  const docs = field(p.tableId, '项目文档', { type: 'relation', targetDocuments: true });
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
