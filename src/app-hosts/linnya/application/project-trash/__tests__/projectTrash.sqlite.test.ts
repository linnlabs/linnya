import { createBackendRendererRequestRegistry } from '../../../adapters/backend-renderer-requests';
import { registerProjectTrashRequests } from '../../../adapters/backend-renderer-requests/orchestration/registerProjectTrashRequests';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createMarkdownDocumentStore } from 'src/app-hosts/linnya/application/markdown-image-assets';
import { createSemanticFieldPort } from 'src/plugin-sdk/backend/semanticFields';
import { createDocumentReferenceOperations } from 'src/domains/document-references';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, expect, it } from 'vitest';
import {
  PROJECT_TRASH_CHANNEL,
  type WorkspaceMutationEvent,
  ProjectTrashResultSchema,
  type ProjectTrashRequest,
} from '@app/schemas';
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

let directory: string;
let database: DatabaseService;
let project: string;
let workspace: WorkspaceService;
beforeEach(() => {
  directory = mkdtempSync(join(process.cwd(), '.tmp-project-trash-'));
  database = new DatabaseService(join(directory, 'workspace.sqlite'));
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
  rmSync(directory, { recursive: true, force: true });
});
async function manage(request: ProjectTrashRequest) {
  return ProjectTrashResultSchema.parse(await manageProjectTrash(database.getDb(), request));
}
function restore(id: string, names?: Record<string, string>) {
  return manage({
    action: 'restore',
    projectId: project,
    item: { kind: 'document', id },
    decision: names ? { kind: 'rename', names } : undefined,
  });
}

it('同名冲突撤销整次恢复，改名后只连带恢复必要上级；文件夹只找回当批的后代', async () => {
  const root = workspace.createFolder(project, '设计');
  const nested = workspace.createFolder(project, '草稿', root);
  const draft = workspace.createDocument(project, '文稿', nested);
  const earlier = workspace.createDocument(project, '早已移除', nested);
  const sibling = workspace.createDocument(project, '另一本', nested);
  workspace.deleteNode(earlier);
  workspace.deleteNode(root);
  const conflict = workspace.createFolder(project, '设计');
  expect(await restore(draft)).toMatchObject({
    kind: 'name_conflict',
    nodeId: root,
    existingId: conflict,
  });
  expect(
    await manage({
      action: 'restore',
      projectId: project,
      item: { kind: 'document', id: draft },
      decision: { kind: 'cancel' },
    })
  ).toEqual({ kind: 'cancelled' });
  expect(workspace.getNode(nested)).toBeNull();
  // 找回时填的新名与侧栏改名同一条规则。
  expect(await restore(draft, { [root]: '旧/设计' })).toEqual({
    kind: 'restored',
    ancestorIds: [root, nested],
    descendantIds: [],
  });
  expect(workspace.getNode(root)?.name).toBe('旧-设计');
  expect(workspace.getNode(draft)?.parent_id).toBe(nested);
  expect(workspace.getNode(sibling)).toBeNull();
  workspace.deleteNode(nested);
  expect(await restore(nested)).toMatchObject({ kind: 'restored', descendantIds: [draft] });
  expect(workspace.getNode(earlier)).toBeNull();
});

it('同一毫秒按项目混排翻页；文档恢复后字段值、活动行和单独删除的行各自保留', async () => {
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
  withActionActor({ kind: 'user' }, () =>
    layer.tagObject(
      { projectId: project, ref: { kind: 'document', id: doc }, expectedRevision: 0 },
      [tag]
    )
  );
  db.prepare(
    "INSERT INTO conversations(conversation_id,title,project_id,created_at,last_event_at) VALUES ('c','回收操作者',?,1,1)"
  ).run(project);
  db.exec(
    "INSERT INTO runs(id,conversation_id,kind,status,start_ts,agent_spec_id) VALUES ('r','c','root','completed',1,'archivist')"
  );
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
  const first = await manage({ action: 'list', projectId: project, limit: 1 });
  assert.ok(first.kind === 'page' && first.next);
  expect(first.items).toMatchObject([{ id: doc, deletedAt: 123, deletedBy: { kind: 'user' } }]);
  expect(
    await manage({
      action: 'list',
      projectId: project,
      filter: 'record',
      limit: 1,
      cursor: first.next,
    })
  ).toEqual({ kind: 'invalid_cursor' });
  expect(
    await manage({ action: 'list', projectId: project, limit: 1, cursor: first.next })
  ).toMatchObject({
    kind: 'page',
    next: null,
    items: [{ id: removed, deletedBy: { kind: 'run', agentId: 'archivist' } }],
  });
  const restoreRow = () =>
    manage({ action: 'restore', projectId: project, item: { kind: 'record', id: removed } });
  expect(await restoreRow()).toEqual({ kind: 'restore_document_first', documentId: doc });
  expect((await restore(doc)).kind).toBe('restored');
  expect(layer.readObject(project, { kind: 'document', id: doc }).tags.map(t => t.id)).toContain(
    tag
  );
  expect(port.read(active)).toMatchObject({ inTrash: false, revision: 1 });
  expect(port.read(removed)).toMatchObject({ inTrash: true, revision: 2 });
  expect((await restoreRow()).kind).toBe('restored');
  expect(port.read(removed)).toMatchObject({ inTrash: false, revision: 3 });
});

it('清空确认绑定实际删除世代；即使同一节点再次回收到相同数量也拒绝旧预览', async () => {
  const id = workspace.createDocument(project, '稿件');
  workspace.deleteNode(id);
  const before = await manage({ action: 'preview_clear', projectId: project });
  assert.equal(before.kind, 'preview');
  await restore(id);
  workspace.deleteNode(id);
  expect(
    await manage({ action: 'confirm_clear', projectId: project, version: before.version })
  ).toEqual({ kind: 'stale_preview' });
  expect(await manage({ action: 'list', projectId: project, limit: 10 })).toMatchObject({
    items: [{ id }],
  });
});

it('清空第二批失败后可用原确认继续，已经开始清理的容器不能恢复，新回收项保留', async () => {
  const db = database.getDb();
  const id = workspace.createDocument(project, '批次', null, 'collection');
  const port = createHostRecordPort(db, project);
  const changes = Array.from(
    { length: 116 },
    () =>
      ({
        kind: 'create',
        containerId: id,
        positionKey: 'a0',
        expectedRevision: 0,
        cells: {},
      }) as const
  );
  port.writeBatch(changes);
  workspace.deleteNode(id);
  const before = await manage({ action: 'preview_clear', projectId: project });
  assert.equal(before.kind, 'preview');
  expect(before.counts).toEqual({ documents: 1, records: 116 });
  db.exec(`CREATE TEMP TRIGGER interrupt_purge BEFORE DELETE ON semantic_records WHEN (SELECT count(*) FROM semantic_records)=62
    BEGIN SELECT RAISE(ABORT,'模拟空间不足'); END`);
  const confirm = () =>
    manage({ action: 'confirm_clear', projectId: project, version: before.version });
  await expect(confirm()).rejects.toThrow('模拟空间不足');
  expect(db.prepare('SELECT count(*) AS n FROM semantic_records').get()).toEqual({ n: 66 });
  expect(await restore(id)).toEqual({ kind: 'purge_blocked' });
  expect(await manage({ action: 'preview_clear', projectId: project })).toEqual({
    ...before,
    kind: 'purge_pending',
  });
  const late = workspace.createDocument(project, '后来放入');
  workspace.deleteNode(late);
  database.close();
  database = new DatabaseService(join(directory, 'workspace.sqlite'));
  database.initialize();
  expect(await confirm()).toEqual({ kind: 'purged', counts: before.counts });
  expect(await manage({ action: 'list', projectId: project, limit: 10 })).toMatchObject({
    items: [{ id: late }],
  });
  for (const table of [
    'workspace_purge_nodes',
    'workspace_purge_locations',
    'semantic_purge_records',
    'project_trash_jobs',
    'semantic_purge_history_objects',
  ])
    expect(database.getDb().prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
});

it('单项彻底删除只级联该身份的正文、归属、值、历史和引用；共享资产与外部文档仍可用', async () => {
  const db = database.getDb();
  const doc = workspace.createDocument(project, '记录册', null, 'collection');
  const store = createMarkdownDocumentStore(db);
  store.createDocument(doc, {
    type: 'doc',
    content: [
      {
        type: 'rootBlock',
        attrs: { id: 'root-body' },
        content: [
          {
            type: 'baseBlock',
            attrs: { id: 'block-body', blockType: 'base' },
            content: [{ type: 'text', text: '原文' }],
          },
        ],
      },
    ],
  });
  const body = store.getDocument(doc);
  const other = workspace.createDocument(project, '保留的文档');
  const port = createHostRecordPort(db, project);
  const tag = port.readOwnedTagId(doc);
  assert.ok(tag);
  const fields = createSemanticFieldPort(db, project, tag);
  const text = fields.create({ name: '标题', valueType: 'text' }).id;
  const links = fields.create({ name: '关联', valueType: 'object_refs' }).id;
  const files = fields.create({ name: '附件', valueType: 'asset_refs' }).id;
  db.exec(
    "INSERT INTO assets(id,uri,storage_status,created_at) VALUES ('scan','asset:scan','local',1)"
  );
  for (const id of [doc, other])
    db.prepare("INSERT INTO document_asset_links(document_node_id,asset_id) VALUES (?,'scan')").run(
      id
    );
  const created = port.write({
    kind: 'create',
    containerId: doc,
    positionKey: 'a0',
    expectedRevision: 0,
    cells: {
      [text]: { value: '记录正文' },
      [files]: { value: { kind: 'assets', assetIds: ['scan'], selectedAssetId: 'scan' } },
      [links]: { value: { kind: 'relation', targets: [{ kind: 'document', id: other }] } },
    },
  });
  assert.equal(created.kind, 'written');
  const row = created.receipt.id;
  const layer = createHostSemanticLayer(db);
  withActionActor({ kind: 'user' }, () =>
    layer.tagObject(
      { projectId: project, ref: { kind: 'document', id: doc }, expectedRevision: 0 },
      [tag]
    )
  );
  layer.touchRecordActivity(project, row);
  withActionActor(
    {
      kind: 'run',
      runId: 'run',
      rootRunId: 'run',
      parentRunId: null,
      conversationId: 'dialog',
      toolCallId: null,
    },
    () =>
      layer.setRecordClaim(
        { projectId: project, ref: { kind: 'record', id: row }, expectedRevision: 1 },
        true
      )
  );
  const references = createDocumentReferenceOperations(db, {
    read: id => readWorkspaceDocumentIdentity(db, id),
  });
  db.transaction(() =>
    references.replace({
      sourceDocumentId: doc,
      references: [{ kind: 'inline', referenceId: 'link', targetDocumentId: other }],
    })
  )();
  const file = db
    .prepare(
      `INSERT INTO workspace_vfs_search_index_files(project_id,inode,path,node_updated_at,index_version,max_file_chars,truncated)
    VALUES (?,?,?,1,1,200,0)`
    )
    .run(project, `workspace:${doc}`, 'workspace:/记录册').lastInsertRowid;
  db.prepare(
    "INSERT INTO workspace_vfs_search_index_lines(file_id,line_no,text) VALUES (?,1,'检索原文')"
  ).run(file);
  db.prepare(
    "INSERT INTO workspace_node_text_snapshots(node_id,content_type,text,updated_at) VALUES (?,'text/plain','原文',1)"
  ).run(doc);
  workspace.deleteNode(doc);
  await restore(doc);
  expect(store.getDocument(doc)).toEqual(body);
  expect(port.read(row)?.values[text]).toBe('记录正文');
  const recordTables = [
    'semantic_records:id',
    'semantic_object_values:record_id',
    'semantic_object_tags:record_id',
    'semantic_object_versions:record_id',
    'semantic_record_cell_sources:record_id',
    'semantic_asset_refs:record_id',
    'semantic_relations:record_id',
    'action_ledger_record_entries:record_id',
    'semantic_record_activity:record_id',
    'semantic_record_claim_versions:record_id',
  ];
  const documentTables = [
    'workspace_nodes:id',
    'semantic_record_containers:id',
    'semantic_record_container_tags:container_id',
    'document_versions:node_id',
    'document_asset_links:document_node_id',
    'semantic_object_tags:document_id',
    'semantic_object_values:document_id',
    'semantic_object_versions:document_id',
    'action_ledger_entries:document_id',
    'document_references:source_document_id',
    'workspace_node_trash:node_id',
    'workspace_node_text_snapshots:node_id',
  ];
  const counts = (tables: string[], id: string) =>
    tables.map(key => {
      const [table, column] = key.split(':');
      return (
        db
          .prepare<[string], { n: number }>(`SELECT count(*) AS n FROM ${table} WHERE ${column}=?`)
          .get(id)?.n ?? 0
      );
    });
  workspace.deleteNode(doc);
  for (const [tables, id] of [
    [recordTables, row],
    [documentTables, doc],
  ] as const)
    counts(tables, id).forEach((count, index) => expect(count, tables[index]).toBeGreaterThan(0));
  const purge = () =>
    manage({ action: 'purge', projectId: project, item: { kind: 'document', id: doc } });
  expect(await purge()).toEqual({ kind: 'purged', counts: { documents: 1, records: 1 } });
  expect(counts(recordTables, row)).toEqual(recordTables.map(() => 0));
  expect(counts(documentTables, doc)).toEqual(documentTables.map(() => 0));
  expect(db.prepare('SELECT deleted_at FROM semantic_tags WHERE id=?').get(tag)).toMatchObject({
    deleted_at: expect.any(Number),
  });
  expect(db.prepare('SELECT id FROM semantic_relation_targets').all()).toEqual([]);
  expect(counts(['document_asset_links:document_node_id'], other)).toEqual([1]);
  expect(workspace.getNode(other)?.id).toBe(other);
  expect(await purge()).toEqual({ kind: 'purged', counts: { documents: 0, records: 0 } });
  expect(
    db.prepare('SELECT id FROM workspace_vfs_search_index_files WHERE id=?').get(file)
  ).toBeUndefined();
  expect(
    db.prepare('SELECT text FROM workspace_vfs_search_index_lines WHERE file_id=?').get(file)
  ).toBeUndefined();
  expect(db.pragma('foreign_key_check')).toEqual([]);
});

it('单删只处理项目中显式回收的行，所属文档和其他项目的行不受影响', async () => {
  const db = database.getDb();
  const doc = workspace.createDocument(project, '集合', null, 'collection');
  const other = createProjectLifecycle(db).create({ name: '隔离' });
  const port = createHostRecordPort(db, project);
  const write = port.write({
    kind: 'create',
    containerId: doc,
    expectedRevision: 0,
    positionKey: 'a0',
    cells: {},
  });
  assert.equal(write.kind, 'written');
  const id = write.receipt.id;
  const remove = (projectId: string) =>
    manage({ action: 'purge', projectId, item: { kind: 'record', id } });
  expect(await remove(project)).toMatchObject({ counts: { records: 0 } });
  port.write({ kind: 'trash', id, expectedRevision: 1 });
  expect(await remove(other)).toMatchObject({ counts: { records: 0 } });
  expect(port.read(id)?.inTrash).toBe(true);
  expect(await remove(project)).toEqual({ kind: 'purged', counts: { records: 1, documents: 0 } });
  expect(port.read(id)).toBeNull();
  expect(workspace.getNode(doc)?.id).toBe(doc);
});

it('Renderer 请求走正式注册表，旧节点显示未知；恢复原文档时发布重新可见事件', async () => {
  const registry = createBackendRendererRequestRegistry();
  const events: WorkspaceMutationEvent[] = [];
  registerProjectTrashRequests(registry, database, { publish: event => events.push(event) });
  const request = async (value: ProjectTrashRequest) =>
    ProjectTrashResultSchema.parse(await registry.invoke(PROJECT_TRASH_CHANNEL, [value]));
  const id = workspace.createDocument(project, '旧文稿');
  database.getDb().prepare('UPDATE workspace_nodes SET deleted_at=1 WHERE id=?').run(id);
  expect(await request({ action: 'list', projectId: project, limit: 10 })).toMatchObject({
    items: [{ id, deletedAt: 1, deletedBy: { kind: 'unknown' } }],
  });
  await expect(
    registry.invoke(PROJECT_TRASH_CHANNEL, [{ action: 'confirm_clear', projectId: project }])
  ).rejects.toThrow();
  expect(
    await request({ action: 'restore', projectId: project, item: { kind: 'document', id } })
  ).toMatchObject({ kind: 'restored' });
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  expect(events).toHaveLength(1);
  expect(workspace.getNode(id)?.name).toBe('旧文稿');
});

it('清掉记录在整列改型历史中的旧格值，同一批次中的其他记录仍能撤回', async () => {
  const db = database.getDb();
  const doc = workspace.createDocument(project, '温度表', null, 'collection');
  const port = createHostRecordPort(db, project);
  const tag = port.readOwnedTagId(doc);
  assert.ok(tag);
  const fields = createSemanticFieldPort(db, project, tag);
  const field = fields.create({ name: '读数', valueType: 'text' }).id;
  function write(value: string) {
    const result = port.write({
      kind: 'create',
      containerId: doc,
      positionKey: 'a0',
      expectedRevision: 0,
      cells: { [field]: { value } },
    });
    assert.equal(result.kind, 'written');
    return result.receipt.id;
  }
  const discarded = write('将被移除的旧值'),
    retained = write('应当能撤回的旧值');
  const layer = createHostSemanticLayer(db);
  const change = layer.changePropertyType(field, 'number');
  const revision = port.read(discarded)?.revision;
  assert.ok(revision);
  port.write({ kind: 'trash', id: discarded, expectedRevision: revision });
  const delta = () =>
    db
      .prepare<
        [string],
        { data: string }
      >(`SELECT json_group_array(json_object('id',e.id,'before',e.before_json)) data FROM semantic_schema_changes c
        JOIN semantic_retype_cells e ON e.token=c.undo_json->>'historyToken' WHERE c.id=?`)
      .get(change.id)?.data;
  expect(delta()).toContain('将被移除的旧值');
  expect(
    await manage({ action: 'purge', projectId: project, item: { kind: 'record', id: discarded } })
  ).toEqual({ kind: 'purged', counts: { documents: 0, records: 1 } });
  expect(delta()).not.toContain(discarded);
  expect(delta()).not.toContain('将被移除的旧值');
  layer.undoChange(change.id);
  expect(port.read(retained)?.values[field]).toBe('应当能撤回的旧值');
  expect(port.read(discarded)).toBeNull();
});
