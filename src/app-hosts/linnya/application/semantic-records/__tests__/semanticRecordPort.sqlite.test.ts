import {adaptDocumentTypeBackendDatabase} from 'src/app-hosts/linnya/plugin-registry/documentTypeBackendDatabaseAdapter';
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { defineSemanticRecordContract } from '@linnya/plugin-host-contract/backend/__tests__/semanticRecordContract';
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
    text,
    number,
    links,
    project,
    db,
  };
}
defineSemanticRecordContract('磁盘插件宿主的记录端口', arrange);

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
