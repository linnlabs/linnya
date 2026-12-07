import assert from 'node:assert/strict';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { ProjectTrashResultSchema, type ProjectTrashRequest } from '@app/schemas';
import { createProjectLifecycle } from 'src/domains/projects';
import { withActionActor } from 'src/domains/action-ledger';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { createHostRecordPort } from '../../semantic-records/orchestration/createHostRecordPort';
import { createHostSemanticLayer } from '../../semantic-schema';
import { manageProjectTrash } from '../orchestration/manageProjectTrash';

let database: DatabaseService;
let project: string;
let workspace: WorkspaceService;
beforeEach(() => {
  database = new DatabaseService(':memory:');
  database.initialize();
  const db = database.getDb();
  workspace = new WorkspaceService(db);
  project = createProjectLifecycle(db).create({ name: '实验' });
  registerDocumentTypeBackendHook({
    docType: 'collection',
    displayName: '目录',
    ownsRecordTag: true,
  });
});
afterEach(() => {
  unregisterDocumentTypeBackendHook('collection');
  database.close();
});
function manage(request: ProjectTrashRequest) {
  return ProjectTrashResultSchema.parse(manageProjectTrash(database.getDb(), request));
}
function restore(id: string, names?: Record<string, string>) {
  return manage({
    action: 'restore',
    projectId: project,
    item: { kind: 'document', id },
    decision: names ? { kind: 'rename', names } : undefined,
  });
}

it('同名冲突撤销整次恢复，改名后只连带恢复必要上级；文件夹只找回当批的后代', () => {
  const root = workspace.createFolder(project, '设计');
  const nested = workspace.createFolder(project, '草稿', root);
  const draft = workspace.createDocument(project, '文稿', nested);
  const earlier = workspace.createDocument(project, '早已移除', nested);
  const sibling = workspace.createDocument(project, '另一本', nested);
  workspace.deleteNode(earlier);
  workspace.deleteNode(root);
  const conflict = workspace.createFolder(project, '设计');
  expect(restore(draft)).toMatchObject({
    kind: 'name_conflict',
    nodeId: root,
    existingId: conflict,
  });
  expect(
    manage({
      action: 'restore',
      projectId: project,
      item: { kind: 'document', id: draft },
      decision: { kind: 'cancel' },
    })
  ).toEqual({ kind: 'cancelled' });
  expect(workspace.getNode(nested)).toBeNull();
  expect(restore(draft, { [root]: '旧设计' })).toEqual({
    kind: 'restored',
    ancestorIds: [root, nested],
    descendantIds: [],
  });
  expect(workspace.getNode(draft)?.parent_id).toBe(nested);
  expect(workspace.getNode(sibling)).toBeNull();
  workspace.deleteNode(nested);
  expect(restore(nested)).toMatchObject({ kind: 'restored', descendantIds: [draft] });
  expect(workspace.getNode(earlier)).toBeNull();
});

it('同一毫秒按项目混排翻页；文档恢复后字段值、活动行和单独删除的行各自保留', () => {
  const db = database.getDb();
  const doc = workspace.createDocument(project, '观察', null, 'collection');
  const port = createHostRecordPort(db, project);
  const row = () => {
    const result = port.write({
      kind: 'create',
      containerId: doc,
      positionKey: 'a0',
      expectedRevision: 0,
      cells: {},
    });
    assert.equal(result.kind, 'written');
    return result.receipt.id;
  };
  const active = row(),
    removed = row();
  const layer = createHostSemanticLayer(db);
  const tag = layer.defineTag({ name: '档案' }).id;
  layer.tagObject({ projectId: project, ref: { kind: 'document', id: doc }, expectedRevision: 0 }, [
    tag,
  ]);
  withActionActor(
    {
      kind: 'run',
      runId: 'r',
      rootRunId: 'r',
      parentRunId: null,
      toolCallId: null,
      conversationId: null,
    },
    () => port.write({ kind: 'trash', id: removed, expectedRevision: 1 })
  );
  withActionActor({ kind: 'user' }, () => workspace.deleteNode(doc));
  db.prepare('UPDATE workspace_nodes SET deleted_at=123 WHERE id=?').run(doc);
  db.prepare('UPDATE semantic_records SET deleted_at=123 WHERE id=?').run(removed);
  const other = createProjectLifecycle(db).create({ name: '其他' });
  workspace.deleteNode(workspace.createDocument(other, '其他文档'));
  const first = manage({ action: 'list', projectId: project, limit: 1 });
  assert.ok(first.kind === 'page' && first.next);
  expect(first.items).toMatchObject([{ id: doc, deletedAt: 123, deletedBy: { kind: 'user' } }]);
  expect(
    manage({ action: 'list', projectId: project, filter: 'record', limit: 1, cursor: first.next })
  ).toEqual({ kind: 'invalid_cursor' });
  expect(
    manage({ action: 'list', projectId: project, limit: 1, cursor: first.next })
  ).toMatchObject({
    kind: 'page',
    next: null,
    items: [{ id: removed, deletedBy: { kind: 'run' } }],
  });
  const restoreRow = () =>
    manage({ action: 'restore', projectId: project, item: { kind: 'record', id: removed } });
  expect(restoreRow()).toEqual({ kind: 'restore_document_first', documentId: doc });
  expect(restore(doc).kind).toBe('restored');
  expect(layer.readObject(project, { kind: 'document', id: doc }).tags.map(t => t.id)).toContain(
    tag
  );
  expect(port.read(active)).toMatchObject({ inTrash: false, revision: 1 });
  expect(port.read(removed)).toMatchObject({ inTrash: true, revision: 2 });
  expect(restoreRow().kind).toBe('restored');
  expect(port.read(removed)).toMatchObject({ inTrash: false, revision: 3 });
});
