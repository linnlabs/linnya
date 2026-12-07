import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';
import { createBackendPluginRendererEvent } from 'src/plugin-sdk/backend/pluginIpcRuntime';
import { baseWorkspace } from './fixtures/baseProject';
import { createBaseRows } from '../base/src/backend/features/rowWindow/runtime';
import { handleTaskRequest } from '../base/src/backend/adapters/taskIpc';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { setRoles } from '../base/src/backend/features/columnManagement/roles';
import type { BaseColumnMutation } from '../base/src/shared/definitions/columnOperations';

async function tasks() {
  const p = await baseWorkspace(),
    { tableId: table, db, projectId } = p,
    rowsFor = createBaseRows();
  const { records } = rowsFor(db, projectId).access;
  const layout = () => readLayout(db, table);
  function add(
    spec: Pick<
      Extract<BaseColumnMutation, { kind: 'create' }>,
      'name' | 'type' | 'options' | 'targetTableId'
    >
  ) {
    const res = changeColumn(db, projectId, {
      kind: 'create',
      containerId: table,
      expectedLayoutRevision: layout().revision,
      viewId: null,
      ...spec,
    });
    assert(res.ok, JSON.stringify(res));
    return res.result.columnId;
  }
  const status = add({
    name: '交付环节',
    type: 'status',
    options: [
      { name: '排队', category: 'todo' },
      { name: '写作中', category: 'doing' },
      { name: '校稿', category: 'review' },
      { name: '定稿', category: 'done' },
    ],
  });
  const instructions = add({ name: '提纲', type: 'text' }),
    assignee = add({ name: '执笔', type: 'assignee' }),
    due = add({ name: '交期', type: 'date' }),
    priority = add({ name: '级别', type: 'select', options: [{ name: '紧急' }, { name: '常规' }] }),
    prerequisites = add({ name: '依赖章节', type: 'relation', targetTableId: table }),
    outputs = add({ name: '稿件', type: 'relation', targetTableId: p.otherId });
  const roles = { status, instructions, assignee, due, priority, prerequisites, outputs };
  const enabled = setRoles(db, projectId, {
    containerId: table,
    expectedLayoutRevision: layout().revision,
    roles,
  });
  assert(enabled.ok);
  const [todo, doing, review, done] =
    layout()
      .columns.find(c => c.columnId === status)
      ?.options?.map(o => o.id) ?? [];
  function seed(values: Record<string, SemanticRecordValue>) {
    const result = records.write({
      kind: 'create',
      containerId: table,
      expectedRevision: 0,
      positionKey: 'a',
      cells: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }])),
    });
    assert(result.kind === 'written', JSON.stringify(result));
    return result.receipt.id;
  }
  const event = createBackendPluginRendererEvent({
    rendererSessionId: 'reviewer',
    signal: new AbortController().signal,
  });
  const ui = (request: unknown) => handleTaskRequest(db, rowsFor, event, request);
  return { ...p, table, records, roles, seed, ui, todo, doing, review, done, layout };
}

it('requires an authenticated reviewer and rejects an invalid role change without disabling pending work', async ({
  onTestFinished,
}) => {
  const p = await tasks();
  onTestFinished(p.close);
  const rowId = p.seed({ [p.roles.status]: p.review });
  const request = { action: 'approve', table: p.table, rowId, revision: 1, key: 'audit' };
  expect(
    handleTaskRequest(p.db, createBaseRows(), { rendererSessionId: 'reviewer' }, request)
  ).toMatchObject({ ok: false, code: 'human_review_required' });
  const before = p.layout().revision;
  expect(
    setRoles(p.db, p.projectId, {
      containerId: p.table,
      expectedLayoutRevision: before,
      roles: { assignee: p.roles.instructions },
    })
  ).toMatchObject({ ok: false, code: 'invalid_task_roles' });
  expect(p.layout().revision).toBe(before);
  expect(p.ui({ action: 'waiting', projectId: p.projectId })).toMatchObject({
    result: [{ rowId }],
  });
  expect(p.ui({ ...request, revision: 0 })).toMatchObject({ ok: false, code: 'revision_conflict' });
  expect(p.ui(request)).toMatchObject({ ok: true, result: { version: 2 } });
});
