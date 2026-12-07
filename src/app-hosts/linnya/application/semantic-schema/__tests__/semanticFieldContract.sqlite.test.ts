import { afterEach, expect, it } from 'vitest';
import { defineSemanticFieldContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticFieldContract';
import { createProjectLifecycle } from 'src/domains/projects';
import { createSqliteRecordCollection, createSqliteSemanticLayer } from 'src/domains/semantic-layer';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import * as fieldFacade from 'src/plugin-sdk/backend/semanticFields';
import { resolveBackendPluginHostModuleForTest } from 'src/electron-main/plugins/loader/backendHostModuleResolver';
import type { SemanticRecordValue } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { createSqliteSavedFilterStore } from '../../../adapters/persistence/saved-filters';
import { PROJECT_SAVED_FILTER_DEFINITION_VERSION } from '@app/schemas';

const connections: DatabaseService[] = [];
afterEach(() => connections.splice(0).forEach(database => database.close()));
function arrange() {
  const database = new DatabaseService(':memory:');
  connections.push(database);
  database.initialize();
  const db = database.getDb();
  const projects = createProjectLifecycle(db);
  const project = projects.create({ name: '样品管理' });
  const workspace = new WorkspaceService(db);
  const book = workspace.createDocument(project, '样品');
  const documents = { read: (id: string) => readWorkspaceDocumentIdentity(db, id) };
  const layer = createSqliteSemanticLayer(db, documents);
  const tag = layer.defineTag({ name: '样品' }).id;
  const other = layer.defineTag({ name: '供应商' }).id;
  const fields = fieldFacade.createSemanticFieldPort(db, project, tag);
  const collection = createSqliteRecordCollection(db, project, { documents, acceptsRecords: () => true });
  const ref = (id: string) => ({ kind: 'record' as const, id });
  function read(id: string) {
    const { revision, values } = layer.readObject(project, ref(id));
    return { revision, values };
  }
  function set(id: string, values: Readonly<Record<string, SemanticRecordValue>>) {
    layer.setValues({ projectId: project, ref: ref(id), expectedRevision: read(id).revision }, values);
  }
  function add(values: Readonly<Record<string, SemanticRecordValue>>) {
    const row = collection.create(book);
    layer.tagObject({ projectId: project, ref: ref(row.id), expectedRevision: row.revision }, [tag]);
    set(row.id, values);
    return row.id;
  }
  return { fields, otherTag: fieldFacade.createSemanticFieldPort(db, project, other), add, read, set, db, projects, project, workspace, layer, tag };
}

defineSemanticFieldContract('字段管理 · Host SQLite', arrange);

it('共享字段统计其他项目但只展示本项目样例；中途失败整批回滚，随后提交与撤回连同保存筛选一起生效', () => {
  expect(resolveBackendPluginHostModuleForTest('@plugin/backend/semanticFields')).toBe(fieldFacade);
  const { db, fields, project, projects, workspace, layer, tag, add, read } = arrange();
  const { id } = fields.create({ name: '报价', valueType: 'text' });
  const sample = add({ [id]: '24' });
  const library = projects.create({ name: '另一项目' });
  const document = workspace.createDocument(library, '私有报价');
  const write = { ref: { kind: 'document' as const, id: document }, projectId: library, expectedRevision: 0 };
  const tagged = layer.tagObject(write, [tag]);
  layer.setValues({ ...write, expectedRevision: tagged.revision }, { [id]: '尚未公开' });
  const filters = createSqliteSavedFilterStore(db);
  const filter = filters.create({ projectId: project, origin: 'user', name: '按报价筛选', pinned: true, conversationId: null,
    definition: { version: PROJECT_SAVED_FILTER_DEFINITION_VERSION, node_type: null, modified: 'any', location: null,
      tags: [tag], where: [{ field: id, op: 'eq', value: '24' }], sort: null, layout: { kind: 'table', group_by: null } } });
  const preview = fields.previewType(id, 'number');
  expect(preview).toMatchObject({ affected: 2, cleared: 1, samples: [{ object: { kind: 'record', id: sample }, from: '24', to: '24' }] });
  const current = () => [fields.list(), read(sample), layer.readObject(library, write.ref), filters.listAll(), layer.listChanges()];
  const before = current();
  db.exec("CREATE TEMP TRIGGER reject_change BEFORE INSERT ON semantic_schema_changes BEGIN SELECT RAISE(ABORT, '模拟写入失败'); END");
  expect(() => fields.confirmType(id, 'number', preview)).toThrow('模拟写入失败');
  expect(current()).toEqual(before);
  db.exec('DROP TRIGGER reject_change');
  const change = fields.confirmType(id, 'number', preview);
  if (change.kind !== 'changed') throw new Error('重新提交应当成功');
  expect(filters.listAll()[0].filter.definition.where).toEqual([]);
  expect(layer.readObject(library, write.ref).values).toEqual({});
  fields.undo(change.changeId);
  expect(filters.listAll()[0].filter.definition).toEqual(filter.definition);
  expect(layer.readObject(library, write.ref).values[id]).toBe('尚未公开');
});
