import { withPluginRecordActor } from '../orchestration/pluginRecordActor';
import { createSqliteActionLedger, currentActionActor, withActionActor } from 'src/domains/action-ledger';
import { adaptDocumentTypeBackendDatabase } from 'src/app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { defineDocumentRecordTagContract, defineSemanticRecordContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';
import { DatabaseService } from 'src/electron-main/services/database';
import { WorkspaceService } from 'src/electron-main/services/workspace/workspace';
import { createProjectLifecycle } from 'src/domains/projects';
import {
  registerDocumentTypeBackendHook,
  unregisterDocumentTypeBackendHook,
} from 'src/plugin-sdk/backend/documentTypeBackendHook';
import { createSemanticFieldPort } from 'src/plugin-sdk/backend/semanticFields';
import {
  createSemanticRecordPort,
  writeSemanticRecordChunks,
} from 'src/plugin-sdk/backend/semanticRecords';
import { createHostSemanticLayer } from '../../semantic-schema';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
});
function arrange(path = ':memory:') {
  const service = new DatabaseService(path);
  service.initialize();
  cleanup.push(() => service.close());
  const db = service.getDb();
  const project = createProjectLifecycle(db).create({ name: '样品管理' });
  const workspace = new WorkspaceService(db);
  const layer = createHostSemanticLayer(db);
  const tag = layer.defineTag({ name: '样品' }).id;
  const fields = createSemanticFieldPort(db, project, tag);
  const text = fields.create({ name: '品名', valueType: 'text' }).id;
  const number = fields.create({ name: '价格', valueType: 'number' }).id;
  const links = fields.create({ name: '参照', valueType: 'object_refs' }).id;
  const create = (name: string) =>
    workspace.createNode({ type: 'collection', name, projectId: project }).id;
  registerDocumentTypeBackendHook({
    docType: 'collection',
    displayName: '样品册',
    readRecordTagIds: () => [tag],
  });
  cleanup.push(() => unregisterDocumentTypeBackendHook('collection'));
  return {
    port: createSemanticRecordPort(adaptDocumentTypeBackendDatabase(db), project),
    containerId: create('春季'),
    otherContainerId: create('秋季'),
    layer,
    fields,
    workspace,
    tag,
    text,
    number,
    links,
    project,
    db,
    service,
  };
}
defineSemanticRecordContract('磁盘插件宿主的记录端口', arrange);

defineDocumentRecordTagContract('工作区 Host', () => {
  const {db, project, port, workspace, containerId} = arrange();
  registerDocumentTypeBackendHook({docType:'owned-collection', displayName:'检验簿', ownsRecordTag:true});
  cleanup.push(() => unregisterDocumentTypeBackendHook('owned-collection'));
  const create = (name:string) => workspace.createDocument(project, name, null, 'owned-collection');
  return {port, first:create('春'), second:create('夏'), manual:containerId, fields:tag => createSemanticFieldPort(db, project, tag)};
});

it('导入中途冲突时保留已提交的小批，并让其他连接在两批之间保存', async () => {
  const { port, containerId } = arrange();
  const changes = Array.from(
    { length: 126 },
    () =>
      ({ kind: 'create', containerId, positionKey: 'a0', expectedRevision: 0, cells: {} }) as const
  );
  const batches: number[] = [],
    gaps: number[] = [];
  let end = 0;
  const result = await writeSemanticRecordChunks(
    {
      ...port,
      writeBatch(batch) {
        if (end) gaps.push(performance.now() - end);
        batches.push(batch.length);
        const result = port.writeBatch(batch);
        end = performance.now();
        return result;
      },
    },
    [...changes, { kind: 'trash', id: 'missing', expectedRevision: 1 }]
  );
  expect(result).toMatchObject({
    committed: 100,
    rejection: { changeIndex: 26, failure: { kind: 'record_unavailable' } },
  });
  expect(port.count({ containerId }).total).toBe(100);
  expect(batches).toEqual([50, 50, 27]);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(5);
});

function response(child: ChildProcess) {
  return new Promise<unknown>((resolve, reject) => {
    function clean() {
      child.off('exit', exit);
      child.off('message', message);
      child.off('error', error);
    }
    function message(value: unknown) {
      clean();
      resolve(value);
    }
    function exit(code: number | null) {
      clean();
      reject(new Error(`写入进程退出 ${code}`));
    }
    function error(err: Error) {
      clean();
      reject(err);
    }
    child.once('message', message).once('exit', exit).once('error', error);
  });
}
it('八个独立进程同时按相同版本写一条记录，连续十二轮每轮只有一个成功', async () => {
  const dir = mkdtempSync(join(process.cwd(), '.tmp-record-race-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'workspace.sqlite');
  const { port, containerId, text, project } = arrange(path);
  const created = port.write({
    kind: 'create',
    containerId,
    positionKey: 'a0',
    expectedRevision: 0,
    cells: {},
  });
  assert.equal(created.kind, 'written');
  const workers: ChildProcess[] = [];
  try {
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        const worker = fork(
          join(__dirname, 'recordWriter.process.ts'),
          [path, project, created.receipt.id, text],
          { execArgv: ['--import', 'tsx'] }
        );
        workers.push(worker);
        expect(await response(worker)).toBe('ready');
      })
    );
    for (let revision = 1; revision <= 12; revision++) {
      const results = await Promise.all(
        workers.map(child => {
          const answer = response(child);
          child.send(revision);
          return answer;
        })
      );
      expect(results.filter(r => r === 'written')).toHaveLength(1);
      expect(results.filter(r => r === 'revision_conflict')).toHaveLength(7);
    }
    expect(port.read(created.receipt.id)?.revision).toBe(13);
  } finally {
    await Promise.all(
      workers
        .filter(child => child.exitCode === null && child.signalCode === null)
        .map(
          child =>
            new Promise<void>(done => {
              child.once('exit', () => done());
              child.kill();
            })
        )
    );
  }
}, 60000);

it('记录在容器回收、恢复和清空后保有正确的领取、附件、来源、关系与独立账目', () => {
  const {
    db,
    project,
    workspace,
    port,
    layer,
    fields,
    containerId,
    otherContainerId,
    text,
    links,
  } = arrange();
  const files = fields.create({ name: '原件', valueType: 'asset_refs' }).id;
  const assetId = 'scan';
  db.prepare(
    "INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,'asset:scan','local',1)"
  ).run(assetId);
  db.prepare('INSERT INTO document_asset_links(document_node_id,asset_id) VALUES (?,?)').run(
    containerId,
    assetId
  );
  const source = {
    kind: 'generation',
    batchId: 'generation',
    settingsRevision: 2,
    inputRevision: 1,
    modelId: 'model',
  } as const;
  const attachment = { kind: 'assets', assetIds: [assetId], selectedAssetId: assetId } as const;
  const run = {
    kind: 'run',
    runId: 'job',
    rootRunId: 'job',
    parentRunId: null,
    conversationId: 'dialog',
    toolCallId: null,
  } as const;
  const created = withActionActor(run, () =>
    port.write({
      kind: 'create',
      containerId,
      positionKey: 'a0',
      expectedRevision: 0,
      cells: { [files]: { value: attachment }, [text]: { value: '来源', source } },
    })
  );
  assert.equal(created.kind, 'written');
  const { id } = created.receipt;
  const object = { kind: 'record', id } as const;
  const actionLedger = createSqliteActionLedger(db);
  const history = () => actionLedger.listObjectActions(project, object, 20);
  expect(port.readCellSource(id, files)).toEqual({ kind: 'run', runId: 'job' });
  expect(history()).toMatchObject([{ action: 'create', runId: 'job', afterRef: '1' }]);
  expect(
    actionLedger.listDocumentChanges({ projectId: project, rootRunId: 'job', limit: 10 }).changes
  ).toEqual([]);
  const from = port.write({
    kind: 'create',
    containerId: otherContainerId,
    positionKey: 'a0',
    expectedRevision: 0,
    cells: { [links]: { value: { kind: 'relation', targets: [object] } } },
  });
  assert.equal(from.kind, 'written');
  const targets = () => port.readTargets(from.receipt.id, links);
  withActionActor(run, () =>
    layer.setRecordClaim({ projectId: project, ref: object, expectedRevision: 1 }, true)
  );
  const trash = () => port.write({ kind: 'trash', expectedRevision: 2, id });
  const discarded = port.write({
    kind: 'create',
    containerId,
    positionKey: 'a1',
    expectedRevision: 0,
    cells: {},
  });
  assert.equal(discarded.kind, 'written');
  port.write({ kind: 'trash', id: discarded.receipt.id, expectedRevision: 1 });
  expect(trash()).toMatchObject({ receipt: { revision: 3 } });
  expect(targets()[0].state).toBe('in_trash');
  expect(history()[0]).toMatchObject({
    action: 'trash',
    actorKind: 'user',
    beforeRef: '2',
    afterRef: '3',
  });
  workspace.deleteNode(containerId);
  const restore = () => port.write({ kind: 'restore', expectedRevision: 3, id });
  expect(restore()).toEqual({ kind: 'container_unavailable', containerId });
  expect(port.read(id)).toBeNull();
  db.prepare('UPDATE workspace_nodes SET deleted_at=NULL WHERE id=?').run(containerId);
  expect(port.count({ containerId }).total).toBe(0);
  expect(restore()).toMatchObject({ receipt: { revision: 4 } });
  expect(port.read(id)).toMatchObject({
    positionKey: 'a0',
    claimedByConversationId: 'dialog',
    values: { [files]: attachment },
  });
  expect(port.readCellSource(id, text)).toEqual(source);
  expect(port.read(discarded.receipt.id)?.inTrash).toBe(true);
  expect(targets()[0].state).toBe('active');
  workspace.deleteNode(containerId);
  db.prepare('UPDATE workspace_nodes SET deleted_at=NULL WHERE id=?').run(containerId);
  expect(port.count({ containerId }).total).toBe(1);
  layer.setValues({ projectId: project, ref: object, expectedRevision: 4 }, { [text]: '来源' });
  expect(port.readCellSource(id, text)).toEqual({ kind: 'user' });
  expect(port.read(id)?.revision).toBe(4);
  fields.remove(text);
  expect(port.readCellSource(id, text)).toBeNull();
  expect(history().map(e => e.action)).toEqual(['restore', 'trash', 'set_props', 'create']);
  const before = history();
  expect(actionLedger.listObjectActions(project, object, 1, before[1].entryId)).toEqual([
    before[2],
  ]);
  db.prepare('DELETE FROM workspace_nodes WHERE id=?').run(containerId);
  expect(history()).toEqual([]);
  expect(targets()).toEqual([{ target: object, state: 'dangling' }]);
  expect(port.readCellSource(id, files)).toBeNull();
});

it('工作区重新打开后交还原成功和失败回执；容器能力停用时隐藏记录和正反向关系', () => {
  const dir = mkdtempSync(join(process.cwd(), '.tmp-record-reopen-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'workspace.sqlite');
  const { port, containerId, project, service, links } = arrange(path);
  const options = { idempotencyKey: 'replay' };
  const create = {
    kind: 'create',
    containerId,
    positionKey: 'a0',
    expectedRevision: 0,
    cells: {},
  } as const;
  const first = port.write(create, options);
  assert.equal(first.kind, 'written');
  const target = { kind: 'record', id: first.receipt.id } as const;
  const edit = {
    kind: 'set',
    id: target.id,
    expectedRevision: 1,
    cells: { [links]: { value: { kind: 'relation', targets: [target] } } },
  } as const;
  const failed = {
    assertions: [{ kind: 'query_count', query: { containerId }, expectedCount: 2 }],
    idempotencyKey: 'old-attempt',
  } as const;
  const original = port.write(edit, failed);
  expect(original).toMatchObject({ kind: 'assertion_failed', actual: 1 });
  expect(port.write(create).kind).toBe('written');
  expect(port.write(edit).kind).toBe('written');
  service.close();
  const reopened = new DatabaseService(path);
  reopened.initialize();
  cleanup.push(() => reopened.close());
  const again = createSemanticRecordPort(
    adaptDocumentTypeBackendDatabase(reopened.getDb()),
    project
  );
  expect(again.write(create, options)).toEqual(first);
  expect(again.write(edit, failed)).toEqual(original);
  expect(again.count({ containerId }).total).toBe(2);
  expect(again.readBacklinks(target)).toEqual([{ id: target.id, fieldId: links }]);
  unregisterDocumentTypeBackendHook('collection');
  expect(again.read(target.id)).toBeNull();
  expect(again.readBacklinks(target)).toEqual([]);
  expect(again.readTargets(target.id, links)).toEqual([]);
});

it('插件命令和人可以用相同的意图键，字段创建者和格来源按实际调用的身份保存', () => {
  const { port, fields, containerId, text, number } = arrange();
  const actor = {
    kind: 'run',
    runId: 'r',
    rootRunId: 'r',
    parentRunId: null,
    conversationId: 'dialog',
    toolCallId: null,
  } as const;
  const create = {
    kind: 'create',
    containerId,
    expectedRevision: 0,
    positionKey: 'a0',
    cells: { [text]: { value: '人工核对' } },
  } as const;
  const intent = { idempotencyKey: 'sample' };
  const human = port.write(create, intent);
  assert.equal(human.kind, 'written');
  const agent = withPluginRecordActor(actor, () => {
    const field = fields.create({ name: '等级', valueType: 'select', options: [{ name: '优' }] });
    expect(field.createdBy).toMatchObject({ kind: 'run', conversationId: 'dialog' });
    expect(field.optionCreators?.[field.options[0].id]).toMatchObject({
      kind: 'run',
      conversationId: 'dialog',
    });
    return port.write(create, intent);
  });
  assert.equal(agent.kind, 'written');
  expect(agent.receipt.id).not.toBe(human.receipt.id);
  expect(port.readCellSource(agent.receipt.id, text)).toEqual({ kind: 'run', runId: 'r' });
  const patch = { kind: 'set', id: human.receipt.id, expectedRevision: 1 } as const;
  const edit = { idempotencyKey: 'price' };
  expect(port.write({ ...patch, cells: { [number]: { value: NaN } } }, edit)).toEqual({
    kind: 'invalid_cell',
    fieldId: number,
  });
  expect(port.write({ ...patch, cells: { [number]: { value: null } } }, edit)).toEqual({
    kind: 'idempotency_conflict',
  });
});

it('同连接的工具、活动和容器生命周期在最外层提交后刷新，保存点和外层回滚不发', async () => {
  const { db, project, port, layer, fields, workspace, containerId, otherContainerId, text } = arrange();
  const events: import('@linnya/plugin-host-contract/backend/semanticRecords').SemanticRecordNotification[] = [];
  const counts: number[] = [];
  const observers: (string | undefined)[] = [];
  const otherPort = createSemanticRecordPort(adaptDocumentTypeBackendDatabase(db), project);
  const stop = otherPort.subscribe(null, event => { events.push(event); observers.push(currentActionActor()?.kind); counts.push(port.count({containerId}).total); });
  const create = (container: string) => {
    const result = port.write({kind:'create', expectedRevision:0, positionKey:'a0', containerId:container, cells:{}});
    assert.equal(result.kind,'written');
    return result.receipt.id;
  };
  const id = db.transaction(() => {
    const id = create(containerId);
    expect(() => db.transaction(() => { create(otherContainerId); throw Error('撤销保存点'); })()).toThrow();
    fields.rename(text, '留样');
    expect(events).toEqual([]);
    return id;
  }).immediate();
  expect(() => db.transaction(() => { workspace.deleteNode(containerId); throw Error('撤销'); })()).toThrow();
  await Promise.resolve();
  expect(events.splice(0)).toEqual([{projectId:project, definitionChanged:true, containers:[{containerId,rowIds:[id]}]}]);
  expect(counts).toEqual([1]);
  const ref = {kind:'record',id} as const;
  layer.setValues({projectId:project,ref,expectedRevision:1},{[text]:'检测'});
  const actor = {kind:'run',runId:'run',rootRunId:'run',conversationId:'dialog',parentRunId:null,toolCallId:null} as const;
  withActionActor(actor,() => layer.setRecordClaim({projectId:project,ref,expectedRevision:2},true));
  await Promise.resolve();
  expect(events.splice(0)).toHaveLength(2);
  // 将保存的活动时间移到节流窗外；只观察随后的正式活动入口。
  db.prepare('UPDATE semantic_record_activity SET last_activity=0 WHERE record_id=?').run(id);
  await Promise.resolve();
  events.length = 0;
  withActionActor(actor, () => {
    expect(layer.touchRecordActivity(project,id)).toBe(true);
    expect(layer.touchRecordActivity(project,id)).toBe(false);
  });
  await Promise.resolve();
  expect(events.splice(0)).toEqual([{projectId:project, definitionChanged:false, containers:[{containerId,rowIds:[id]}]}]);
  expect(observers.every(kind => kind === undefined)).toBe(true);
  workspace.deleteNode(containerId);
  db.prepare('UPDATE workspace_nodes SET deleted_at=NULL WHERE id=?').run(containerId);
  db.prepare('DELETE FROM workspace_nodes WHERE id=?').run(containerId);
  await Promise.resolve();
  expect(events.map(event => event.containers)).toEqual(Array.from({length:3}, () => [{containerId,rowIds:null}]));
  stop();
});

it('首次订阅遇回滚仍能看到下一笔提交，跨项目转移分别使原、目标项目失效', async () => {
  const {port, project, db, containerId} = arrange();
  const target = createProjectLifecycle(db).create({name:'另一项目'});
  const next = createSemanticRecordPort(adaptDocumentTypeBackendDatabase(db), target);
  const events: import('@linnya/plugin-host-contract/backend/semanticRecords').SemanticRecordNotification[] = [];
  const create = {kind:'create',containerId,positionKey:'a0',expectedRevision:0,cells:{}} as const;
  expect(() => db.transaction(() => {
    port.subscribe(null,event => events.push(event));
    port.write(create);
    throw Error('撤销');
  })()).toThrow();
  const stop = next.subscribe(null,event => events.push(event));
  const made = port.write(create);
  assert.equal(made.kind,'written');
  db.prepare('UPDATE workspace_nodes SET project_id=? WHERE id=?').run(target,containerId);
  await Promise.resolve();
  expect(events.splice(0)).toEqual([
    {projectId:project,definitionChanged:false,containers:[{containerId,rowIds:[made.receipt.id]}]},
    {projectId:project,definitionChanged:false,containers:[{containerId,rowIds:null}]},
    {projectId:target,definitionChanged:false,containers:[{containerId,rowIds:null}]},
  ]);
  next.write(create);
  stop();
  await Promise.resolve();
  expect(events).toEqual([]);
});
