import { ensureBuiltinBackendPluginsRegistered } from 'src/app-hosts/linnya/plugin-registry/builtin';
import assert from 'node:assert/strict';
import {createSemanticRecordPort} from 'src/plugin-sdk/backend/semanticRecords';
import {registerDocumentTypeBackendHook,unregisterDocumentTypeBackendHook} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import {adaptDocumentTypeBackendDatabase} from '../../../plugin-registry/documentTypeBackendDatabaseAdapter';
import { readProjectOverview } from '../../project-overview/orchestration/readProjectOverview';
import { setPluginRuntimeStateForTests, clearPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { registerDocumentAssetOwnership } from '../../document-assets';
import { createWorkspaceWriteTransaction } from 'src/infra/sqlite/workspaceWriteTransaction';
import { afterEach, expect, it } from 'vitest';
import { defineSemanticFieldContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticFieldContract';
import { createProjectLifecycle } from 'src/domains/projects';
import { createHostSemanticLayer } from '../orchestration/createHostSemanticLayer';
import { createSqliteRecordCollection, runSemanticQuery } from 'src/domains/semantic-layer';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import * as fieldFacade from 'src/plugin-sdk/backend/semanticFields';
import { resolveBackendPluginHostModuleForTest } from 'src/electron-main/plugins/loader/backendHostModuleResolver';
import type { SemanticRecordValue } from '@linnya/plugin-host-contract/backend/semanticRecords';
import { createSqliteSavedFilterStore } from '../../../adapters/persistence/saved-filters';
import { PROJECT_SAVED_FILTER_DEFINITION_VERSION } from '@app/schemas';

const connections: DatabaseService[] = [];
afterEach(clearPluginRuntimeStateForTests);
afterEach(() => connections.splice(0).forEach(database => database.close()));
function arrange() {
  ensureBuiltinBackendPluginsRegistered({ requireComplete: true });
  const database = new DatabaseService(':memory:');
  connections.push(database);
  database.initialize();
  const db = database.getDb();
  const projects = createProjectLifecycle(db);
  const project = projects.create({ name: '样品管理' });
  const workspace = new WorkspaceService(db);
  const book = workspace.createDocument(project, '样品');
  const documents = { read: (id: string) => readWorkspaceDocumentIdentity(db, id) };
  const assetId = 'scan';
  db.prepare("INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,'asset:scan','local',1)").run(assetId);
  db.prepare('INSERT INTO document_asset_links(document_node_id,asset_id) VALUES (?,?)').run(book,assetId);
  const layer = createHostSemanticLayer(db);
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
  return { assetId, collection, book, fields, otherTag: fieldFacade.createSemanticFieldPort(db, project, other), otherTagId: other, add, read, set, db, projects, project, workspace, layer, tag };
}

afterEach(()=>unregisterDocumentTypeBackendHook('field-contract'));
defineSemanticFieldContract('字段管理 · Host SQLite', () => {
  const fixture = arrange();
  const {db, project, tag, workspace} = fixture;
  const containerId = workspace.createNode({projectId:project,type:'field-contract',name:'库存册'}).id;
  registerDocumentTypeBackendHook({docType:'field-contract',displayName:'库存册',readRecordTagIds:()=>[tag]});
  const port = createSemanticRecordPort(adaptDocumentTypeBackendDatabase(db),project);
  const cells = (values:Readonly<Record<string,SemanticRecordValue>>) => Object.fromEntries(Object.entries(values).map(([id,value])=>[id,{value}]));
  function read(id:string) { const row=port.read(id);assert(row);return {revision:row.revision,values:row.values}; }
  return {...fixture,read, add(values) {
    const result = port.write({kind:'create',expectedRevision:0,containerId,positionKey:'a0',cells:cells(values)});
    assert.equal(result.kind,'written');return result.receipt.id;
  },set(id,values) {
    assert.equal(port.write({kind:'set',id,expectedRevision:read(id).revision,cells:cells(values)}).kind,'written');
  }};
});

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

it('改型时选的关系目标也走撤回链：目标标签删除后，撤回离开关系的那次改型报目标不可用，恢复标签后整条链可撤回', () => {
  const { fields, add, read, layer } = arrange();
  const target = layer.defineTag({ name: '任务' }).id;
  const { id } = fields.create({ name: '前置', valueType: 'text' });
  const row = add({ [id]: '写大纲' });
  const toRelation = fields.confirmType(id, 'object_refs', fields.previewType(id, 'object_refs'), undefined, target);
  assert(toRelation.kind === 'changed');
  expect(fields.list()[0]).toMatchObject({ valueType: 'object_refs', targetTagId: target });
  const toText = fields.confirmType(id, 'text', fields.previewType(id, 'text'));
  assert(toText.kind === 'changed');
  expect(fields.list()[0].targetTagId).toBeUndefined();

  const removal = layer.deleteTag(target);
  expect(() => fields.undo(toText.changeId)).toThrow('原关系目标标签已不可用');
  expect(fields.list()[0]).toMatchObject({ valueType: 'text' });
  layer.undoChange(removal.id);
  fields.undo(toText.changeId);
  expect(fields.list()[0]).toMatchObject({ valueType: 'object_refs', targetTagId: target });
  fields.undo(toRelation.changeId);
  expect(fields.list()[0]).toMatchObject({ valueType: 'text' });
  expect(fields.list()[0].targetTagId).toBeUndefined();
  expect(read(row).values[id]).toBe('写大纲');
});

it('限定标签的跨容器引用在历史恢复后仍保留已清空的身份，改来源不改目标版本', () => {
  const { db, workspace, project, projects, tag, book, collection, layer, add, set, read, fields } = arrange();
  const destBook = workspace.createDocument(project,'依据');
  const target = collection.create(destBook);
  const ref = {kind:'record',id:target.id} as const;
  const link = fields.create({name:'前置',valueType:'object_refs',targetTagId:tag});
  const source = add({});
  const from = {kind:'record',id:source} as const;
  const patch = { [link.id]: {kind:'relation',targets:[ref]} } as const;
  const targets = () => layer.readTargets(project,from,link.id);
  const revision = read(source).revision;
  expect(() => set(source,patch)).toThrow();
  expect(read(source).revision).toBe(revision);
  layer.tagObject({projectId:project,ref,expectedRevision:target.revision},[tag]);
  const destRevision = read(target.id).revision;
  set(source,patch);
  expect(read(target.id).revision).toBe(destRevision);
  const snapshot = read(source).revision;
  expect(layer.readBacklinks(project,ref)).toEqual([{...from,fieldId:link.id}]);
  const request = {query:{containerId:book,sort:{kind:'manual'},where:[{kind:'references',fieldId:link.id,target:ref}]},fieldIds:[link.id],limit:10} as const;
  expect(collection.readWindow(request)).toMatchObject({rows:[{id:source,values:patch}]});
  layer.untagObject({projectId:project,ref,expectedRevision:destRevision},[tag]);
  expect(targets()).toEqual([{target:ref,state:'tag_mismatch'}]);
  db.prepare('UPDATE semantic_records SET deleted_at=5 WHERE id=?').run(ref.id);
  expect(targets()[0].state).toBe('in_trash');
  expect(() => set(source,patch)).toThrow();
  db.prepare('UPDATE semantic_records SET deleted_at=NULL WHERE id=?').run(ref.id);
  layer.tagObject({projectId:project,ref,expectedRevision:read(ref.id).revision},[tag]);
  expect(targets()[0].state).toBe('active');
  const other = projects.create({name:'独立项目'});
  db.prepare('UPDATE workspace_nodes SET project_id=? WHERE id=?').run(other,destBook);
  expect(targets()[0].state).toBe('hidden');
  expect(() => set(source,patch)).toThrow();
  expect(read(source).revision).toBe(snapshot);
  db.prepare('DELETE FROM semantic_records WHERE id=?').run(ref.id);
  expect(targets()[0].state).toBe('dangling');
  layer.setValues({projectId:project,ref:from,expectedRevision:snapshot},{[link.id]:null});
  layer.restoreObject({projectId:project,ref:from,expectedRevision:snapshot+1},snapshot);
  expect(targets()).toEqual([{target:ref,state:'dangling'}]);
});

it('无归属的附件、未知执行者与过密周期都整次拒绝，移走字段同时返回失效的角色', () => {
  const { db, assetId, fields, project, layer, read, set, add, tag } = arrange();
  const file = fields.create({name:'原件',valueType:'asset_refs'});
  const assignee = fields.create({name:'执行',valueType:'actor'});
  const repeat = fields.create({name:'重复',valueType:'schedule'});
  const row = add({[file.id]:{kind:'assets',assetIds:[assetId],selectedAssetId:null}});
  expect(layer.assetBacklinks(project,assetId)).toEqual([{kind:'record',id:row,fieldId:file.id}]);
  fields.setBindings('review',{input:file.id,assignee:assignee.id});
  setPluginRuntimeStateForTests({enabledPluginIds:['platform']});
  set(row,{[assignee.id]:{kind:'actor',actor:{kind:'agent',id:'default'}}});
  expect(read(row).values[assignee.id]).toEqual({kind:'actor',actor:{kind:'agent',id:'default'}});
  // 已有指派保留身份，同一端口的下一次写入必须看见最新启停状态。
  setPluginRuntimeStateForTests({ installedPluginIds: ['platform'], enabledPluginIds: [] });
  expect(() => set(add({}), { [assignee.id]: { kind: 'actor', actor: { kind: 'agent', id: 'default' } } }))
    .toThrow(expect.objectContaining({ code: 'invalid_value' }));
  expect(read(row).values[assignee.id]).toEqual({kind:'actor',actor:{kind:'agent',id:'default'}});
  setPluginRuntimeStateForTests({enabledPluginIds:['platform']});
  const before = read(row);
  db.prepare("INSERT INTO assets(id,uri,storage_status,created_at) VALUES ('other','asset:other','local',1)").run();
  for (const patch of [
    {[file.id]:{kind:'assets',assetIds:['other'],selectedAssetId:null}},
    {[file.id]:{kind:'assets',assetIds:[assetId],selectedAssetId:'other'}},
    {[repeat.id]:{kind:'schedule',schedule:{kind:'cron',expression:'*/5 * * * *'},nextAt:null}},
    {[assignee.id]:{kind:'actor',actor:{kind:'agent',id:'unknown-agent'}}},
  ] satisfies Readonly<Record<string,SemanticRecordValue>>[]) {
    expect(() => set(row,patch)).toThrow(expect.objectContaining({code:'invalid_value'}));
    expect(read(row)).toEqual(before);
  }
  const result = layer.setTagFields(tag,[{propertyId:assignee.id}]);
  expect(result.removedBindings).toEqual([{namespace:'review',role:'input',fieldId:file.id}]);
  expect(fields.bindings('review')).toEqual({assignee:assignee.id});
  expect(layer.assetBacklinks(project,assetId)).toEqual([]);
});

it('已准备的图片与附件在同一事务交给项目，提交中断后可以原样重试', () => {
  const { db,project,book,layer,read,set,add,fields } = arrange();
  const attachment = fields.create({name:'成图',valueType:'asset_refs'});
  const row = add({});
  // 字节已由图片入口登记，行写入只消费其受管身份，不能仅凭知道 ID 接管其他项目的资产。
  const image = 'prepared-image';
  db.prepare("INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,'asset:prepared','local',1)").run(image);
  const value = {kind:'assets',assetIds:[image],selectedAssetId:image} as const;
  const adopt = createWorkspaceWriteTransaction(db,() => {
    registerDocumentAssetOwnership({database:db,documentId:book,assetIds:[image],usageHint:'attachment'});
    set(row,{[attachment.id]:value});
  });
  expect(() => set(row,{[attachment.id]:value})).toThrow(expect.objectContaining({code:'invalid_value'}));
  db.exec("CREATE TEMP TRIGGER stop_attachment BEFORE INSERT ON semantic_asset_refs BEGIN SELECT RAISE(ABORT,'拒绝提交'); END");
  expect(adopt).toThrow('拒绝提交');
  expect(read(row).values).toEqual({});
  expect(db.prepare('SELECT 1 FROM document_asset_links WHERE asset_id=?').get(image)).toBeUndefined();
  db.exec('DROP TRIGGER stop_attachment');
  adopt();
  expect(layer.assetBacklinks(project,image)).toEqual([{kind:'record',id:row,fieldId:attachment.id}]);
  const revision = read(row).revision;
  const write = {projectId:project,ref:{kind:'record',id:row},expectedRevision:revision} as const;
  layer.setValues(write,{[attachment.id]:null});
  layer.restoreObject({...write,expectedRevision:revision+1},revision);
  expect(read(row).values[attachment.id]).toEqual(value);
});

it('文档查询与概览和逐对象读取交付相同的关系、附件；移除标签后两处同时隐藏', () => {
  const { db, assetId, tag, layer, project, fields, book, add } = arrange();
  const links = fields.create({name:'凭据',valueType:'object_refs'});
  const files = fields.create({name:'附件',valueType:'asset_refs'});
  const id = add({});
  const ref = {kind:'document',id:book} as const;
  const write = {projectId:project,ref,expectedRevision:0};
  const tagged = layer.tagObject(write,[tag]);
  const doc = layer.setValues({...write,expectedRevision:tagged.revision},{
    [links.id]:{kind:'relation',targets:[{kind:'record',id}]},
    [files.id]:{kind:'assets',assetIds:[assetId],selectedAssetId:null},
  });
  const lookup = () => runSemanticQuery(db,{projectId:project,limit:10,where:[{field:links.id,op:'not_empty'}]},
    {properties:layer.listProperties(),tags:layer.listTags()});
  const overview = () => readProjectOverview(db,{project_id:project,document_ids:[book]}).documents[0].properties.values;
  expect(lookup().rows[0].values).toEqual(doc.values);
  expect(overview()).toEqual(doc.values);
  layer.untagObject({...write,expectedRevision:doc.revision},[tag]);
  expect(lookup().rows).toEqual([]);
  expect(overview()).toEqual({});
});
