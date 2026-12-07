import { adaptDocumentTypeBackendDatabase } from '../../plugin-registry/documentTypeBackendDatabaseAdapter';
import assert from 'node:assert/strict';
import { expect, it } from 'vitest';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import { createHostSemanticLayer } from '../../application/semantic-schema';
import { createSemanticRecordPort } from 'src/plugin-sdk/backend/semanticRecords';
import { createSemanticFieldPort } from 'src/plugin-sdk/backend/semanticFields';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { createWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/createWorkspaceDocument';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { createWorkspaceDocumentLifecycleProviderResolver } from './createWorkspaceDocumentLifecycleProviderResolver';

it('文档从第一列到副本、回收、恢复和清空都由 Host 管理标签', async () => {
  const databaseService = new DatabaseService(':memory:');
  databaseService.initialize();
  const db = databaseService.getDb();
  const workspace = new WorkspaceService(db);
  const projectId = createProjectLifecycle(db).create({ name: '实验室' });
  const otherProject = createProjectLifecycle(db).create({ name: '档案' });
  const hookDb = adaptDocumentTypeBackendDatabase(db);
  const records = createSemanticRecordPort(hookDb, projectId);
  const type = 'specimen-collection';
  const insert = (name: string, parentId: string | null) =>
    workspace.createNode({ type, name, parentId, projectId }).id;
  registerDocumentTypeBackendHook({
    docType: type,
    displayName: '样品册',
    ownsRecordTag: true,
    createDocument: ({ name, parentId }) => ({ documentId: insert(name, parentId) }),
    async duplicateDocument({ name, parentId }) {
      await Promise.resolve();
      return { documentId: insert(name, parentId) };
    },
  });
  try {
    const resolveProvider = createWorkspaceDocumentLifecycleProviderResolver({
      db,
      databaseService,
      workspaceService: workspace,
    });
    const layer = createHostSemanticLayer(db);
    const { documentId } = await createWorkspaceDocument({
      workspace,
      resolveProvider,
      projectId,
      parentId: null,
      name: '待核对',
      rawType: type,
    });
    const owned = records.readOwnedTagId(documentId);
    assert(owned);
    expect(createSemanticRecordPort(hookDb, otherProject).readOwnedTagId(documentId)).toBeNull();
    const fields = createSemanticFieldPort(db, projectId, owned);
    const field = fields.create({ name: '状态', valueType: 'select', options: [{ name: '待检' }] });
    const option = field.options[0].id;
    layer.setTagFields(owned, [{ propertyId: field.id, defaultValue: option }]);
    fields.setBindings('specimens', { state: field.id });
    expect(() => layer.deleteTag(owned)).toThrow();
    const { nodeId } = await duplicateWorkspaceDocument({
      workspace,
      resolveProvider,
      nodeId: documentId,
    });
    const copied = records.readOwnedTagId(nodeId);
    assert(copied && copied !== owned);
    const copyFields = createSemanticFieldPort(db, projectId, copied);
    const [copiedField] = copyFields.list();
    expect(copiedField.id).not.toBe(field.id);
    expect(copiedField).toMatchObject({...field,id:copiedField.id});
    expect(copyFields.bindings('specimens')).toEqual({ state: copiedField.id });
    copyFields.create({ name: '复核人', valueType: 'text' });
    expect(fields.list()).toHaveLength(1);
    const write = { kind: 'create', positionKey: 'a0', expectedRevision: 0, cells: {} } as const;
    const row = records.write({ ...write, containerId: nodeId });
    assert.equal(row.kind, 'written');
    expect(records.read(row.receipt.id)?.values).toEqual({ [copiedField.id]: option });
    workspace.deleteNode(documentId);
    expect(records.readOwnedTagId(documentId)).toBeNull();
    db.prepare('UPDATE workspace_nodes SET deleted_at=NULL WHERE id=?').run(documentId);
    expect(records.readOwnedTagId(documentId)).toBe(owned);
    expect(() =>
      db.transaction(() => {
        insert('撤销创建', null);
        throw Error('撤销');
      })()
    ).toThrow();
    expect(
      layer
        .listTags()
        .map(t => t.id)
        .sort()
    ).toEqual([owned, copied].sort());
    db.prepare('DELETE FROM workspace_nodes WHERE id=?').run(documentId);
    expect(layer.listTags().map(t => t.id)).toEqual([copied]);
    expect(copyFields.list()[0]).toEqual(copiedField);
    expect(records.read(row.receipt.id)?.values).toEqual({ [copiedField.id]: option });
    const doc = workspace.createDocument(projectId, '核对单');
    layer.tagObject({ projectId, ref: { kind: 'document', id: doc }, expectedRevision: 0 }, [
      copied,
    ]);
    db.prepare('DELETE FROM workspace_nodes WHERE id=?').run(nodeId);
    expect(layer.readObject(projectId, { kind: 'document', id: doc }).values).toEqual({
      [copiedField.id]: option,
    });
    const linkedDocument = insert('参照册', null);
    const linkedTag = records.readOwnedTagId(linkedDocument);
    assert(linkedTag);
    copyFields.create({ name: '参照对象', valueType: 'object_refs', targetTagId: linkedTag });
    db.prepare('DELETE FROM workspace_nodes WHERE id=?').run(linkedDocument);
    expect(layer.listTags().map(tag => tag.id)).toContain(linkedTag);
  } finally {
    unregisterDocumentTypeBackendHook(type);
    databaseService.close();
  }
});
