import { tmpdir } from 'node:os';
import { createDocumentRecordTag } from 'src/domains/semantic-layer';
import { withPluginRecordActor } from '../orchestration/pluginRecordActor';
import { createSqliteActionLedger, currentActionActor, withActionActor, readStoredCommandActor } from 'src/domains/action-ledger';
import { adaptDocumentTypeBackendDatabase } from 'src/app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { BackendPluginCliContribution } from '@linnya/plugin-host-contract/backend';
import { activateDesiredBackendPluginClis, clearBackendPluginClisForTests } from '../../../plugin-registry/pluginCliInvocationRuntime';
import { invokePluginCliContribution } from '../../plugin-cli-shell-bridge/orchestration/invokePluginCliContribution';
import { ToolRegistry } from '../../../adapters/tools/toolRegistry';
import * as builtin from '../../../plugin-registry/builtin';
import { setPluginRuntimeStateForTests, clearPluginRuntimeStateForTests } from '../../../plugin-registry/pluginRuntimeState';
import { BaseTool } from 'src/tools/types';
import { RunIdSchema, ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { expect, it, vi } from 'vitest';
import { defineProjectAgentDirectoryContract, defineRecordClaimContract, defineDocumentRecordTagContract, defineSemanticRecordContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';
import * as projectReadRuntime from 'src/plugin-sdk/backend/projectReadRuntime';
import * as databaseRuntime from 'src/electron-main/services/database';
import { resolveBackendPluginHostModuleForTest } from 'src/electron-main/plugins/loader/backendHostModuleResolver';
import { PluginStateService } from 'src/features/plugins/infrastructure/sqlite/plugin-state.service';
import { backendPluginRegistry } from '../../../plugin-registry/registry';
import { setPluginRuntimeDatabase, clearPluginRuntimeDatabaseForTests } from '../../../plugin-registry/pluginRuntimeState';
import { DatabaseService } from 'src/electron-main/services/database';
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
import { arrange, claimFixture, cleanup } from './recordPortFixture';

defineSemanticRecordContract('磁盘插件宿主的记录端口', arrange);

defineProjectAgentDirectoryContract('磁盘插件宿主的项目目录', () => {
  const { db, service, fields, project, port, containerId } = arrange();
  const currentWorkspace = vi.spyOn(databaseRuntime, 'getDatabaseService').mockReturnValue(service);
  cleanup.push(() => currentWorkspace.mockRestore());
  setPluginRuntimeDatabase(db);
  cleanup.push(clearPluginRuntimeDatabaseForTests);
  const meta = { id: 'specimen-directory', name: '检验', description: '登记检验人员',
    version: '1.0.0', developer: 'Linnya', builtin: true };
  backendPluginRegistry.register({
    meta,
    agentDefinitions: [
      { id: 'specimen-reader', promptKey: 'specimen-inspect', defaultMode: 'agent',
        displayName: '检验员', description: '核对样品',
        config: { availableTools: ['read_file'], modelPolicy: { kind: 'inherit_parent' } },
        task: { systemPromptBuilder: () => '测试运行指令' } },
      { id: 'specimen-archive', promptKey: 'specimen-store', defaultMode: 'agent',
        description: '归档', assignable: false },
    ],
  });
  const plugins = new PluginStateService(db);
  plugins.ensureBuiltinInstalled(builtin.listRegisteredBackendPluginMetas());
  expect(resolveBackendPluginHostModuleForTest('@plugin/backend/projectReadRuntime')).toBe(projectReadRuntime);
  const list = projectReadRuntime.listProjectAgents;
  expect(list(project)).toContainEqual({ id: 'default', displayName: 'Linnya Agent', assignable: true });
  expect(list(project)).toContainEqual(expect.objectContaining({ id: 'system_batch_summarizer', assignable: false }));
  const fieldId = fields.create({ name: '执行者', valueType: 'actor' }).id;
  return { port, containerId, fieldId, projectId: project, list, setEnabled: enabled => plugins.setEnabled(meta.id, enabled) };
});

defineRecordClaimContract('Host 记录领取', () => {
  const {port,containerId,text,db} = claimFixture();
  return {port,containerId,text,withCaller(who,toolCallId,operation) {
    const run = readStoredCommandActor(db,`${who}-run`,who,toolCallId);
    assert.ok(run.kind === 'run' || run.kind === 'subrun');
    return withPluginRecordActor(who === 'external' ? {kind:'external',run} : run,operation);
  }};
});

it('另一连接已持写锁时，领取者仍可读窗口、行值、来源和关系', () => {
  const dir = mkdtempSync(join(tmpdir(), 'record-read-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'workspace.sqlite');
  const { db, port, containerId, links } = arrange(path);
  const target = { kind: 'document', id: containerId } as const;
  const created = port.write({ kind: 'create', containerId, positionKey: 'a0', expectedRevision: 0,
    cells: { [links]: { value: { kind: 'relation', targets: [target] } } } });
  assert.equal(created.kind, 'written');
  const { id, revision } = created.receipt;
  const owner = { kind: 'run', runId: 'run', rootRunId: 'run', parentRunId: null, conversationId: 'owner', toolCallId: null } as const;
  withActionActor(owner, () => {
    expect(port.write({ kind: 'claim', id, expectedRevision: revision }).kind).toBe('written');
    const claimed = port.read(id);
    assert.ok(claimed && claimed.lastActivityAt !== null);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(claimed.lastActivityAt + 90 * 60_000);
    cleanup.push(() => clock.mockRestore());
    const writer = new Database(path, { fileMustExist: true });
    cleanup.push(() => writer.close());
    // 读端不能靠等待写锁释放才通过；检查覆盖实际有来源和正反向关系的行。
    db.pragma('busy_timeout = 0');
    writer.transaction(() => {
      expect(port.readWindow({ query: { containerId, sort: { kind: 'manual' } }, fieldIds: [links], limit: 1 }))
        .toMatchObject({ rows: [claimed] });
      expect(port.read(id)).toEqual(claimed);
      expect(port.readCellSource(id, links)).toMatchObject({ kind: 'user' });
      expect(port.readTargets(id, links)).toEqual([{ target, state: 'active' }]);
      expect(port.readBacklinks(target)).toEqual([{ id, fieldId: links }]);
    }).immediate();
  });
});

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
it('八个独立进程争写、争领、争收回与交付，各十二轮每轮只有一个成功', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'record-race-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'workspace.sqlite');
  const { db, layer, port, containerId, otherContainerId, text, project } = arrange(path);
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
    const ownTag = createDocumentRecordTag(db, layer, otherContainerId);
    const definitions = createSemanticFieldPort(db, project, ownTag);
    const sequence = definitions.create({name:'并发编号',valueType:'number',generated:'sequence'});
    const createInOther = (worker: ChildProcess) => {
      const reply = response(worker);
      worker.send({createIn:otherContainerId});
      return reply;
    };
    const ids = await Promise.all(workers.map(createInOther));
    const numbered = ids.map(id => {
      assert(typeof id === 'string');
      return { id, number:port.read(id)?.values[sequence.id] };
    });
    expect(numbered.map(row => row.number).sort()).toEqual([1,2,3,4,5,6,7,8]);
    const highest = numbered.find(row => row.number === 8);
    assert(highest);
    db.prepare('DELETE FROM semantic_records WHERE id=?').run(highest.id);
    const ninth = await createInOther(workers[0]);
    assert(typeof ninth === 'string');
    expect(port.read(ninth)?.values[sequence.id]).toBe(9);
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
    const id = created.receipt.id;
    for (let revision = 13; revision < 37; revision += 2) {
      const results = await Promise.all(workers.map(child => {
        const answer = response(child);
        child.send({kind:'claim',revision});
        return answer;
      }));
      expect(results.filter(kind => kind === 'written')).toHaveLength(1);
      expect(results.filter(kind => kind === 'claimed_by_other')).toHaveLength(7);
      const winner = workers[results.indexOf('written')];
      expect(port.read(id)).toMatchObject({revision:revision+1,claimedByConversationId:`dialog-${winner.pid}`});
      const released = response(winner);
      winner.send({kind:'release',revision:revision+1});
      expect(await released).toBe('written');
    }
    expect(port.read(id)).toMatchObject({revision:37,claimedByConversationId:null});
    const owner = { kind: 'run', conversationId: 'inspector', runId: 'inspect', rootRunId: 'inspect', parentRunId: null, toolCallId: null } as const;
    let revision = 37;
    for (let round = 0; round < 12; round++) {
      const claimed = withActionActor(owner, () => port.write({ kind: 'claim', id, expectedRevision: revision }));
      assert.equal(claimed.kind, 'written');
      const base = claimed.receipt.revision;
      const results = await Promise.all(workers.map((child, index) => {
        const answer = response(child);
        child.send({ kind: (index + round) % 2 === 0 ? 'revoke' : 'deliver', revision: base });
        return answer;
      }));
      expect(results.filter(kind => kind === 'written')).toHaveLength(1);
      const revoked = (results.indexOf('written') + round) % 2 === 0;
      revision = base + (revoked ? 1 : 2);
      expect(results.filter(kind => kind === 'claim_revoked')).toHaveLength(revoked ? 4 : 0);
      expect(results.filter(kind => kind === 'revision_conflict')).toHaveLength(revoked ? 3 : 7);
      expect(port.read(id)).toMatchObject({ revision, claimedByConversationId: null,
        values: { [text]: revoked ? '收回' : `交付-${base}` } });
    }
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
  expect(port.readCellSource(id, files)).toMatchObject({ kind: 'run', runId: 'job' });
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
  expect(port.readCellSource(id, text)).toMatchObject(source);
  expect(port.read(discarded.receipt.id)?.inTrash).toBe(true);
  expect(targets()[0].state).toBe('active');
  const groups = () => port.groups({containerId:otherContainerId},links,text).groups;
  expect(groups()).toEqual([{key:object,count:1,label:'来源'}]);
  const movedTo = createProjectLifecycle(db).create({name:'独立项目'});
  db.prepare('UPDATE workspace_nodes SET project_id=? WHERE id=?').run(movedTo,containerId);
  expect(groups()).toEqual([{key:{kind:'unavailable'},count:1}]);
  db.prepare('UPDATE workspace_nodes SET project_id=? WHERE id=?').run(project,containerId);
  workspace.deleteNode(containerId);
  db.prepare('UPDATE workspace_nodes SET deleted_at=NULL WHERE id=?').run(containerId);
  expect(port.count({ containerId }).total).toBe(1);
  layer.setValues({ projectId: project, ref: object, expectedRevision: 4 }, { [text]: '来源' });
  expect(port.readCellSource(id, text)).toMatchObject({ kind: 'user' });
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
  const dir = mkdtempSync(join(tmpdir(), 'record-reopen-'));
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
  expect(port.readCellSource(agent.receipt.id, text)).toMatchObject({ kind: 'run', runId: 'r' });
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

it('插件在本身的事务内领取、写入说明和业务回执，抛错后可用同一意图重试', async () => {
  const {db,project,port,containerId,text} = claimFixture();
  const plugin = adaptDocumentTypeBackendDatabase(db);
  const records = createSemanticRecordPort(plugin,project);
  const made = port.write({kind:'create',containerId,expectedRevision:0,positionKey:'a0',cells:{}});
  assert.equal(made.kind,'written');
  const {id} = made.receipt;
  plugin.prepare('CREATE TABLE specimen_receipts(record_id TEXT PRIMARY KEY, revision INTEGER)').run();
  const changes: string[] = [];
  const stop = port.subscribe(containerId,() => changes.push(id));
  const save = (abort: boolean) => plugin.transaction(() => {
    const claim = records.write({kind:'claim',id,expectedRevision:1},{idempotencyKey:'reserve'});
    assert.equal(claim.kind,'written');
    const edit = records.write({kind:'set',id,expectedRevision:claim.receipt.revision,cells:{[text]:{value:'已交付'}}});
    assert.equal(edit.kind,'written');
    plugin.prepare('INSERT INTO specimen_receipts VALUES(?,?)').run(id,edit.receipt.revision);
    if (abort) throw Error('撤销本次交付');
  }).immediate();
  const actor = readStoredCommandActor(db,'owner-run','owner','inspect');
  expect(() => withPluginRecordActor(actor,() => save(true))).toThrow('撤销本次交付');
  await Promise.resolve();
  expect(port.read(id)).toMatchObject({revision:1,claimedByConversationId:null,lastActivityAt:null,values:{}});
  expect(port.readCellSource(id,text)).toBeNull();
  expect(changes).toEqual([]);
  expect(plugin.prepare('SELECT * FROM specimen_receipts').all()).toEqual([]);
  expect(db.prepare("SELECT intent FROM semantic_record_receipts WHERE intent='reserve'").all()).toEqual([]);
  expect(createSqliteActionLedger(db).listObjectActions(project,{kind:'record',id},20)).toHaveLength(1);
  withPluginRecordActor(actor,() => save(false));
  await Promise.resolve();
  expect(changes).toEqual([id]);
  expect(port.read(id)).toMatchObject({revision:3,claimedByConversationId:'owner',values:{[text]:'已交付'}});
  expect(plugin.prepare('SELECT * FROM specimen_receipts').all()).toEqual([{record_id:id,revision:3}]);
  expect(port.readCellSource(id,text)).toMatchObject({kind:'run',runId:'owner-run',toolCallId:'inspect'});
  stop();
});

it('只读命令可按当前 Agent 选行，改为申报写入后由实际 Shell 调用领取并登记来源', async () => {
  setPluginRuntimeStateForTests({enabledPluginIds:['platform']});
  cleanup.push(clearPluginRuntimeStateForTests);
  const {db,port,containerId,text,project,fields} = claimFixture('default');
  const assignee = fields.create({name:'指定检验员',valueType:'actor'}).id;
  const created = port.write({kind:'create',containerId,expectedRevision:0,positionKey:'a0',
    cells:{[assignee]:{value:{kind:'actor',actor:{kind:'agent',id:'default'}}}}});
  assert.equal(port.write({kind:'create',containerId,expectedRevision:0,positionKey:'a1',cells:{}}).kind,'written');
  assert.equal(created.kind,'written');
  const {id} = created.receipt;
  const pluginId = 'specimen-registry';
  const cli: BackendPluginCliContribution = {prepare({argv}) {
    const inspect = argv[0] === 'inspect';
    return {status:'ready',plan:{access:{internalDataAccess:inspect ? 'required' : 'write',conversationFiles:'none',
      externalFiles:'denied',network:'denied',guiControl:'denied',localIpcControl:'denied'}, async execute(context) {
      const caller = port.readCaller();
      expect(caller).toEqual({kind:'subrun',agentId:'default',conversationId:'owner',runId:'owner-run'});
      assert.ok(caller.agentId);
      const candidates = port.readWindow({query:{containerId,sort:{kind:'manual'},where:[
        {fieldId:assignee,kind:'actor_is',actor:{kind:'agent',id:caller.agentId}}]},fieldIds:[],limit:10});
      assert.equal(candidates.kind,'page');
      expect(candidates.rows.map(row => row.id)).toEqual([id]);
      expect(port.revokeClaim(context, { id, expectedRevision: 1, cells: {}, summary: { key: 'fixture.revoke', params: {} } })).toEqual({ kind: 'user_interface_required' });
      if (inspect) {
        expect(context.recordDocumentChange).toBeUndefined();
        expect(() => port.write({kind:'claim',id,expectedRevision:1})).toThrow('未获准写入');
      } else {
        expect(port.writeBatch([{kind:'claim',id,expectedRevision:1},{kind:'set',id,expectedRevision:2,cells:{[text]:{value:'留样'}}}])).toMatchObject({kind:'written'});
      }
      return {exitCode:0,stdout:caller.agentId ?? '',stderr:''};
    }}};
  }};
  activateDesiredBackendPluginClis([{pluginId,cli}]);
  try {
    for (const command of ['inspect','accept']) {
      const result = await invokePluginCliContribution({target:{kind:'plugin',pluginId},argv:[command],
        scope:{conversationId:'owner',agentRunId:'owner-run',conversationRoot:'.',originToolCallId:command,invocationIdPrefix:'shell',
          permission:{internalDataAccess:'allowed',effectiveLevel:command === 'inspect' ? 'read_only' : 'standard'},permissionSubject:'test',signals:[],hostInference:{status:'available'}},
        dependencies:{resolveCli:() => ({pluginId,cli}),internalDataContext:{},createInvocationId:() => command,readConversationProjectId:async () => project,
          actionLedger:{actorForRun:(run,conversation,tool) => readStoredCommandActor(db,run,conversation,tool),
            record:() => { throw Error('不应登记文档变更'); }}}});
      expect(result.stdout).toBe('default');
    }
    expect(port.readCellSource(id,text)).toMatchObject({kind:'run',runId:'owner-run',toolCallId:'accept'});
    expect(port.read(id)).toMatchObject({claimedByConversationId:'owner',revision:3});
  } finally { await clearBackendPluginClisForTests(); }
});

it('Agent 直接调用已注册工具时，缓存的记录端口也从 Host 上下文取得身份', async () => {
  const {port,containerId,text} = claimFixture();
  const row = port.write({kind:'create',containerId,expectedRevision:0,cells:{},positionKey:'a0'});
  assert.equal(row.kind,'written');
  const {id} = row.receipt;
  class InspectSpecimen extends BaseTool {
    readonly name = 'inspect_specimen';
    readonly description = '登记检验结果';
    readonly parameters = {type:'object',properties:{}} as const;
    async run() {
      expect(port.readCaller()).toMatchObject({kind:'run',agentId:'reviewer',conversationId:'peer'});
      expect(port.revokeClaim({}, { id, expectedRevision: 1, cells: {}, summary: { key: 'fixture.revoke', params: {} } })).toEqual({ kind: 'user_interface_required' });
      return port.writeBatch([{kind:'claim',id,expectedRevision:1},{kind:'set',id,expectedRevision:2,cells:{[text]:{value:'合格'}}}]).kind;
    }
  }
  const tools = vi.spyOn(builtin,'getRegisteredToolClasses').mockReturnValue([InspectSpecimen]);
  const hidden = vi.spyOn(builtin,'getRegisteredHostOnlyToolNames').mockReturnValue([]);
  const decorators = vi.spyOn(builtin,'getRegisteredToolContextDecorators').mockReturnValue([]);
  try {
    const registry = new ToolRegistry({strictInitialization:true});
    expect(await registry.executeTool('inspect_specimen',{}, {conversationId:'peer',runId:RunIdSchema.parse('peer-run'),parentToolCallId:ToolCallIdSchema.parse('inspect')}))
      .toMatchObject({success:true,result:'written'});
    expect(port.readCellSource(id,text)).toMatchObject({kind:'run',runId:'peer-run',toolCallId:'inspect'});
  } finally { tools.mockRestore(); hidden.mockRestore(); decorators.mockRestore(); }
});

it('旧来源没有写入时间时仍可读取，下一次写入才记录时间', () => {
  const { db, port, containerId, text } = arrange();
  const result = port.write({ kind: 'create', containerId, positionKey: 'a0', expectedRevision: 0, cells: { [text]: { value: '旧值' } } });
  assert.equal(result.kind, 'written');
  const { id, revision } = result.receipt;
  db.prepare("UPDATE semantic_record_cell_sources SET source_json=json_remove(source_json, '$.writtenAt') WHERE record_id=? AND field_id=?").run(id, text);
  expect(port.readCellSource(id, text)).toEqual({ kind: 'user' });
  expect(port.write({ kind: 'set', id, expectedRevision: revision, cells: { [text]: { value: '旧值' } } })).toMatchObject({ receipt: { revision } });
  expect(port.readCellSource(id, text)?.writtenAt).toEqual(expect.any(Number));
});
