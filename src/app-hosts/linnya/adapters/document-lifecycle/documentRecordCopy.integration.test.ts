import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { defineDocumentRecordCopyContract, defineRecordSystemFieldContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { createSemanticFieldPort } from 'src/plugin-sdk/backend/semanticFields';
import { createSemanticRecordPort } from 'src/plugin-sdk/backend/semanticRecords';
import { adaptDocumentTypeBackendDatabase } from '../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { createWorkspaceDocumentLifecycleProviderResolver } from './createWorkspaceDocumentLifecycleProviderResolver';
import { withPluginRecordActor } from '../../application/semantic-records/orchestration/pluginRecordActor';
import { createHostSemanticLayer, createRecordUniquePort } from '../../application/semantic-schema';
import { createSqliteSavedFilterStore } from '../../adapters/persistence/saved-filters';
import { PROJECT_SAVED_FILTER_DEFINITION_VERSION } from '@app/schemas';

const close: (() => void)[] = [];
afterEach(() => {
  for (const fn of close.splice(0).reverse()) fn();
});
function arrange(file = ':memory:') {
  const service = new DatabaseService(file);
  service.initialize();
  close.push(() => service.close());
  const db = service.getDb();
  const workspace = new WorkspaceService(db);
  const project = createProjectLifecycle(db).create({ name: '样品管理' });
  const type = 'archive-test';
  db.exec(
    'CREATE TABLE specimen_layout(document_id TEXT PRIMARY KEY REFERENCES workspace_nodes(id) ON DELETE CASCADE, fields TEXT NOT NULL)'
  );
  const storeLayout = db.prepare('INSERT INTO specimen_layout VALUES(?,?)');
  const readLayout = db.prepare<[string], { id: string }>(
    `SELECT f.value AS id FROM specimen_layout l,json_each(l.fields) f WHERE l.document_id=? ORDER BY f.key`
  );
  const pluginLayout = {
    get: (id: string) => readLayout.all(id).map(row => row.id),
    set: (id: string, columns: readonly string[]) => storeLayout.run(id, JSON.stringify(columns)),
  };
  const layoutTags: string[] = [];
  const maps = new Map<string, Readonly<Record<string, string>>>();
  registerDocumentTypeBackendHook({
    docType: type,
    displayName: '样本册',
    ownsRecordTag: true,
    readRecordTagIds: () => layoutTags,
    duplicateDocument({ name, parentId, sourceDocumentId, readCopiedFieldIds }) {
      assert(readCopiedFieldIds);
      return db
        .transaction(() => {
          const documentId = workspace.createDocument(project, name, parentId, type);
          const fields = readCopiedFieldIds(documentId);
          maps.set(documentId, fields);
          pluginLayout.set(
            documentId,
            pluginLayout.get(sourceDocumentId).map(id => fields[id])
          );
          return { documentId };
        })
        .immediate();
    },
  });
  close.push(() => unregisterDocumentTypeBackendHook(type));
  const resolveProvider = createWorkspaceDocumentLifecycleProviderResolver({
    db,
    databaseService: service,
    workspaceService: workspace,
  });
  const original = workspace.createDocument(project, '检验记录', null, type);
  const external = workspace.createDocument(project, '参照册', null, type);
  const port = createSemanticRecordPort(adaptDocumentTypeBackendDatabase(db), project);
  return {
    db,
    project,
    workspace,
    original,
    external,
    port,
    pluginLayout,
    layoutTags,
    fields: (tag: string) => createSemanticFieldPort(db, project, tag),
    async duplicate(id: string) {
      const { nodeId } = await duplicateWorkspaceDocument({
        workspace,
        resolveProvider,
        nodeId: id,
      });
      const fieldIds = maps.get(nodeId);
      assert(fieldIds);
      return { documentId: nodeId, fieldIds };
    },
  };
}
defineDocumentRecordCopyContract('工作区 Host', () => {
  const fixture = arrange();
  const sharedTag = createHostSemanticLayer(fixture.db).defineTag({ name: '普通样品' }).id;
  fixture.layoutTags.push(sharedTag);
  return { ...fixture, sharedTag };
});

defineRecordSystemFieldContract('工作区 Host 系统列', () => {
  const fixture = arrange();
  const conversation = fixture.db.prepare('INSERT INTO conversations(conversation_id,project_id,created_at,last_event_at) VALUES(?,?,1,1)');
  const run = fixture.db.prepare("INSERT INTO runs(id,conversation_id,kind,status,start_ts,agent_spec_id) VALUES(?,?,'agent','running',1,?)");
  for (const who of ['agent', 'external']) {
    conversation.run(who, fixture.project);
    run.run(`${who}-run`, who, who === 'agent' ? 'reviewer' : null);
  }
  return {
    ...fixture,
    containerId: fixture.original,
    otherContainerId: fixture.external,
    as(who, operation) {
      const actor = { kind: 'run', runId: `${who}-run`, rootRunId: `${who}-run`, parentRunId: null, conversationId: who, toolCallId: 'call' } as const;
      return withPluginRecordActor(who === 'agent' ? actor : { kind: 'external', run: actor }, operation);
    },
  };
});

it('旧全局字段绑定到专属标签后仍按工作区名称管理，新字段只占本标签的名字', () => {
  const { db, port, original, external, fields } = arrange();
  const layer = createHostSemanticLayer(db);
  const first = port.readOwnedTagId(original), second = port.readOwnedTagId(external);
  assert(first && second);
  const legacy = layer.defineProperty({ name: '状态', valueType: 'text' });
  layer.setTagFields(first, [{ propertyId: legacy.id }]);
  const other = fields(second).create({ name: '状态', valueType: 'text' });
  const reserved = layer.defineProperty({ name: '备注', valueType: 'text' });
  expect(() => fields(first).rename(legacy.id, reserved.name)).toThrow(expect.objectContaining({ code: 'name_conflict' }));
  expect(() => fields(first).create({ name: '状态', valueType: 'text' })).toThrow(expect.objectContaining({ code: 'name_conflict' }));
  expect(() => layer.setTagFields(first, [{ propertyId: legacy.id }, { propertyId: other.id }]))
    .toThrow(expect.objectContaining({ code: 'name_conflict' }));
  layer.renameProperty('状态', '进展');
  expect(fields(first).list()).toMatchObject([{ id: legacy.id, name: '进展' }]);
  expect(fields(second).list()).toMatchObject([{ id: other.id, name: '状态' }]);
});

it('共享列和布局随副本独立；第二次复制仍可按原布局建行，项目筛选仍指向原列', async () => {
  const { db, workspace, project, port, original, layoutTags, fields, pluginLayout, duplicate } =
    arrange();
  const layer = createHostSemanticLayer(db);
  const tag = port.readOwnedTagId(original);
  assert(tag);
  const status = fields(tag).create({
    name: '成色',
    valueType: 'select',
    options: [{ name: '完好', category: 'done', color: 'green' }],
  });
  const extra = layer.defineTag({ name: '共享样品' });
  layer.setTagFields(extra.id, [{ propertyId: status.id }]);
  layoutTags.push(extra.id, tag);
  const detail = fields(extra.id).create({ name: '批号', valueType: 'text' });
  pluginLayout.set(original, [detail.id, status.id]);
  const options = status.options[0].id;
  const filterStore = createSqliteSavedFilterStore(db);
  const filter = filterStore.create({
    projectId: project,
    origin: 'user',
    name: '可用',
    pinned: true,
    conversationId: null,
    definition: {
      version: PROJECT_SAVED_FILTER_DEFINITION_VERSION,
      node_type: null,
      modified: 'any',
      location: null,
      tags: [tag],
      where: [{ field: status.id, op: 'eq', value: options }],
      sort: null,
      layout: { kind: 'board', group_by: status.id },
    },
  });
  const create = { kind: 'create', expectedRevision: 0, positionKey: 'a0' } as const;
  const row = port.write({
    ...create,
    containerId: original,
    cells: { [detail.id]: { value: 'R' }, [status.id]: { value: options } },
  });
  assert.equal(row.kind, 'written');
  const first = await duplicate(original);
  expect(pluginLayout.get(first.documentId)).toEqual([
    first.fieldIds[detail.id],
    first.fieldIds[status.id],
  ]);
  const second = await duplicate(first.documentId);
  const column = second.fieldIds[first.fieldIds[detail.id]];
  const made = port.write({
    ...create,
    containerId: second.documentId,
    cells: { [column]: { value: '检查' } },
  });
  expect(made.kind).toBe('written');
  expect(
    port.write({
      ...create,
      containerId: second.documentId,
      cells: { [detail.id]: { value: '旧列' } },
    }).kind
  ).toBe('invalid_cell');
  const copied = port.readOwnedTagId(first.documentId);
  assert(copied);
  fields(copied).remove(first.fieldIds[status.id]);
  expect(filterStore.listAll()[0].filter.definition).toEqual(filter.definition);
  expect(
    fields(extra.id)
      .list()
      .map(f => f.id)
  ).toContain(status.id);
  expect(port.read(row.receipt.id)).toMatchObject({
    revision: 1,
    values: { [status.id]: options, [detail.id]: 'R' },
  });
  db.exec(
    "CREATE TEMP TRIGGER fail_copy BEFORE INSERT ON specimen_layout BEGIN SELECT RAISE(ABORT,'模拟复制中断'); END"
  );
  const before = [layer.listTags(), layer.listProperties(), workspace.getNode(original)];
  await expect(duplicate(original)).rejects.toThrow('模拟复制中断');
  expect([layer.listTags(), layer.listProperties(), workspace.getNode(original)]).toEqual(before);
});

it('原文档清空后，副本的附件归属、自关联默认值、空格来源和历史仍可用', async () => {
  const { db, project, port, original, fields, duplicate } = arrange();
  const layer = createHostSemanticLayer(db);
  const tag = port.readOwnedTagId(original);
  assert(tag);
  const files = fields(tag).create({ name: '扫描件', valueType: 'asset_refs' }).id;
  const ref = fields(tag).create({
    name: '对照样本',
    valueType: 'object_refs',
    targetTagId: tag,
  }).id;
  const text = fields(tag).create({ name: '说明', valueType: 'text' }).id;
  db.prepare(
    "INSERT INTO assets(id,uri,storage_status,created_at) VALUES('scan','asset:scan','local',1)"
  ).run();
  db.prepare("INSERT INTO document_asset_links(document_node_id,asset_id) VALUES(?,'scan')").run(
    original
  );
  const attachments = { kind: 'assets', selectedAssetId: 'scan', assetIds: ['scan'] } as const;
  const empty = {
    kind: 'generation',
    batchId: 'scan',
    inputRevision: 1,
    settingsRevision: 2,
    modelId: 'ocr',
  } as const;
  const create = { kind: 'create', positionKey: 'a0', expectedRevision: 0 } as const;
  const r = port.write({
    ...create,
    containerId: original,
    cells: { [files]: { value: attachments }, [text]: { value: null, source: empty } },
  });
  assert.equal(r.kind, 'written');
  layer.setTagFields(tag, [
    { propertyId: files, defaultValue: attachments },
    {
      propertyId: ref,
      defaultValue: { kind: 'relation', targets: [{ kind: 'record', id: r.receipt.id }] },
    },
    { propertyId: text },
  ]);
  const { documentId, fieldIds } = await duplicate(original);
  db.prepare('DELETE FROM workspace_nodes WHERE id=?').run(original);
  const query = { containerId: documentId, sort: { kind: 'manual' } } as const;
  const page = port.readWindow({ query, limit: 1, fieldIds: Object.values(fieldIds) });
  assert.equal(page.kind, 'page');
  const id = page.rows[0].id;
  expect(port.readCellSource(id, fieldIds[text])).toMatchObject(empty);
  expect(port.read(id)?.values[fieldIds[files]]).toEqual(attachments);
  const next = port.write({ ...create, containerId: documentId, cells: {} });
  assert.equal(next.kind, 'written');
  expect(port.read(next.receipt.id)?.values).toEqual({
    [fieldIds[ref]]: { kind: 'relation', targets: [{ kind: 'record', id }] },
    [fieldIds[files]]: attachments,
  });
  expect(
    port.write({
      kind: 'set',
      id,
      expectedRevision: 1,
      cells: { [fieldIds[files]]: { value: null } },
    }).kind
  ).toBe('written');
  const reverted = layer.restoreObject(
    { projectId: project, ref: { kind: 'record', id }, expectedRevision: 2 },
    1
  );
  expect(reverted.values).toEqual({ [fieldIds[files]]: attachments });
  expect(db.pragma('foreign_key_check')).toEqual([]);
});

it('恢复旧版本不动创建时间、把修改时间记成现在，建列前的旧快照也一样；系统列不能设默认值或唯一约束', () => {
  const { db, project, port, original, fields } = arrange();
  const tag = port.readOwnedTagId(original);
  assert(tag);
  const text = fields(tag).create({ name: '品名', valueType: 'text' }).id;
  const born = port.write({ kind: 'create', expectedRevision: 0, containerId: original, positionKey: 'a0', cells: { [text]: { value: '甲' } } });
  assert(born.kind === 'written');
  const { id } = born.receipt;
  const created = fields(tag).create({ name: '创建时间', valueType: 'datetime', generated: 'created_time' }).id;
  const modified = fields(tag).create({ name: '修改时间', valueType: 'datetime', generated: 'modified_time' }).id;
  const before = port.read(id);
  assert(before);
  const edited = port.write({ kind: 'set', id, expectedRevision: before.revision, cells: { [text]: { value: '乙' } } });
  assert(edited.kind === 'written');
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 60_000 });
  close.push(() => vi.useRealTimers());
  const layer = createHostSemanticLayer(db);
  layer.restoreObject({ projectId: project, ref: { kind: 'record', id }, expectedRevision: edited.receipt.revision }, born.receipt.revision);
  expect(port.read(id)?.values).toEqual({
    [text]: '甲', [created]: before.values[created], [modified]: new Date().toISOString(),
  });
  expect(() => layer.setTagFields(tag, [{ propertyId: text }, { propertyId: modified, defaultValue: new Date().toISOString() }]))
    .toThrow(expect.objectContaining({ code: 'invalid_definition' }));
  expect(() => createRecordUniquePort(db, project, original).set(tag, modified, { ignoreCase: false })).toThrow();
});

it('一万行记录经磁盘工作区复制，首尾、来源和新版本可读', async () => {
  const dir = mkdtempSync(join(process.cwd(), '.tmp-record-copy-'));
  close.push(() => rmSync(dir, { recursive: true, force: true }));
  const { db, port, original, fields, duplicate } = arrange(join(dir, 'workspace.sqlite'));
  const tag = port.readOwnedTagId(original);
  assert(tag);
  const text = fields(tag).create({ name: '批次', valueType: 'text' }).id;
  const number = fields(tag).create({ name: '重量', valueType: 'number' }).id;
  const seed = port.write({
    kind: 'create',
    expectedRevision: 0,
    positionKey: '00000',
    containerId: original,
    cells: { [text]: { value: '实验' }, [number]: { value: 0 } },
  });
  assert.equal(seed.kind, 'written');
  // 复用真实首行的存储形状，造数不计入复制耗时。
  db.transaction(() => {
    const insert = db.prepare(
      'INSERT INTO semantic_records(id,container_id,position_key) VALUES(?,?,?)'
    );
    const tagRow = db.prepare(
      "INSERT INTO semantic_object_tags(object_kind,object_id,record_id,tag_id,created_at) VALUES('record',?,?,?,1)"
    );
    const values = db.prepare(
      "INSERT INTO semantic_object_values(object_kind,object_id,record_id,revision,property_values,updated_at) VALUES('record',?,?,1,jsonb_object(?,?,?,?),1)"
    );
    const sources = db.prepare(
      'INSERT INTO semantic_record_cell_sources SELECT ?,field_id,source_json FROM semantic_record_cell_sources WHERE record_id=?'
    );
    for (let i = 1; i < 10000; i++) {
      const key = String(i).padStart(5, '0'),
        id = `specimen-${key}`;
      insert.run(id, original, key);
      tagRow.run(id, id, tag);
      values.run(id, id, text, '实验', number, i);
      sources.run(id, seed.receipt.id);
    }
  }).immediate();
  db.pragma('wal_checkpoint(TRUNCATE)');
  const start = performance.now();
  const { documentId, fieldIds } = await duplicate(original);
  const ms = performance.now() - start;
  expect(port.count({ containerId: documentId }).total).toBe(10000);
  const query = { containerId: documentId, sort: { kind: 'manual' } } as const;
  for (const index of [0, 9999]) {
    const loc = port.locate(query, index);
    assert(loc.kind === 'located' && loc.cursor);
    const page = port.readWindow({
      query,
      limit: 1,
      fieldIds: Object.values(fieldIds),
      start: { kind: 'at', cursor: loc.cursor },
    });
    assert.equal(page.kind, 'page');
    expect(page.rows[0]).toMatchObject({
      revision: 1,
      values: { [fieldIds[number]]: index, [fieldIds[text]]: '实验' },
    });
    expect(port.readCellSource(page.rows[0].id, fieldIds[text])).toMatchObject({ kind: 'user' });
  }
  console.info(`磁盘工作区复制 10000 行、2 列和 20000 格来源，用时 ${ms.toFixed(1)} ms`);
}, 60000);
