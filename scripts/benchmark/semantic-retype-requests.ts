// pnpm exec tsx scripts/benchmark/semantic-retype-requests.ts
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { setTimeout as pause } from 'node:timers/promises';
import { z } from 'zod';
import {
  PROJECT_SAVED_FILTERS_CHANNEL,
  SEMANTIC_SCHEMA_MANAGE_CHANNEL,
  SemanticSchemaManageResultSchema,
} from '@app/schemas';
import { createAppServerRpcPeer } from '../../src/app-hosts/linnya/app-server-rpc';
import {
  createBackendRendererRequestRegistry,
  createBackendRendererRequestRpcGateway,
  createBackendRendererRequestRpcHandlers,
} from '../../src/app-hosts/linnya/adapters/backend-renderer-requests';
import { registerProjectOverviewRequests } from '../../src/app-hosts/linnya/adapters/backend-renderer-requests/orchestration/registerProjectOverviewRequests';
import { DatabaseService } from '../../src/electron-main/services/database';
import { createProjectLifecycle } from '../../src/domains/projects';
import {
  createHostSemanticLayer,
  manageSemanticSchema,
} from '../../src/app-hosts/linnya/application/semantic-schema';
import { createSchemaWorker } from '../../src/app-hosts/linnya/adapters/semantic-schema-worker/schemaWorker';
import { resolveQueueWorkerRuntime } from '../../src/infra/task-queue/functions/resolveQueueWorkerRuntime';
import { subscribeToRecordChanges } from '../../src/domains/semantic-layer/infrastructure/sqlite/records/recordSubscriptions';
import { seedSemanticRetypeRecords } from './seedSemanticRetypeRecords';
import { runBenchmarkCli } from './runBenchmarkCli';

const count = 1_000_000;
const cliResult = z.object({ exitCode: z.number(), stdout: z.string(), stderr: z.string() });

async function serve(file: string, project: string) {
  const service = new DatabaseService(file);
  service.initialize();
  const db = service.getDb();
  const worker = process.argv.includes('--sync')
    ? undefined
    : createSchemaWorker(
        db,
        resolveQueueWorkerRuntime(join(process.cwd(), 'dist/main')).semanticSchemaScriptPath
      );
  const registry = createBackendRendererRequestRegistry();
  let definitions = 0;
  const unsubscribe = subscribeToRecordChanges(db, {
    project,
    container: null,
    acceptsRecords: () => true,
    receive(event) {
      if (event.definitionChanged) definitions++;
    },
  });
  registry.handle('probe:fields', () => ({
    active: worker?.hasActiveWork() ?? false,
    definitions,
    peakRssMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
  }));
  registerProjectOverviewRequests(
    db,
    registry,
    worker ?? {
      manage: async request => manageSemanticSchema(db, request),
      write: async run => run(),
    }
  );
  // CLI 复用正式 prepare/execute，探针只用专属 channel 将 argv 送到同一后台主线程。
  registry.handle('probe:cli', args =>
    runBenchmarkCli(db, project, z.array(z.string()).parse(args), worker)
  );
  const output = new Socket({ fd: 4, readable: false, writable: true });
  const input = new Socket({ fd: 5, readable: true, writable: false });
  const peer = createAppServerRpcPeer({
    input,
    output,
    handlers: createBackendRendererRequestRpcHandlers({ registry, mailboxRoot: dirname(file) }),
  });
  process.once('message', msg => {
    if (msg === 'stop') peer.dispose();
  });
  process.send?.('ready');
  try {
    await peer.completed;
  } finally {
    await worker?.stop();
    unsubscribe();
    service.close();
    input.destroy();
    output.end();
    process.disconnect?.();
  }
}

async function benchmark() {
  const dir = mkdtempSync(join(tmpdir(), 'field-retype-requests-'));
  const file = join(dir, 'workspace.sqlite');
  const service = new DatabaseService(file);
  let server: ReturnType<typeof fork> | undefined;
  try {
    service.initialize();
    const db = service.getDb();
    const project = createProjectLifecycle(db).create({ name: '复核' });
    const layer = createHostSemanticLayer(db);
    const field = layer.defineProperty({ name: '报价', valueType: 'text' });
    const note = layer.defineProperty({ name: '备注', valueType: 'text' });
    const tag = layer.defineTag({
      name: '资料',
      fields: [{ propertyId: field.id }, { propertyId: note.id }],
    });
    db.prepare(
      "INSERT INTO workspace_nodes (id,project_id,type,name,created_at,updated_at) VALUES ('writer',?,'document','备注稿',1,1)"
    ).run(project);
    layer.tagObject(
      { projectId: project, ref: { kind: 'document', id: 'writer' }, expectedRevision: 0 },
      [tag.id]
    );
    db.exec("INSERT INTO semantic_record_containers(id) VALUES('writer')");
    seedSemanticRetypeRecords(db, 'writer', tag.id, field.id, 1, count);
    server = fork(process.argv[1], ['serve', file, project, ...process.argv.slice(2)], {
      execArgv: ['--import', 'tsx'],
      stdio: ['ignore', 'inherit', 'inherit', 'ipc', 'pipe', 'pipe'],
    });
    const exited = once(server, 'exit');
    const [ready] = await Promise.race([once(server, 'message'), exited]);
    assert.equal(ready, 'ready');
    const [, , , , input, output] = server.stdio;
    assert(input instanceof Readable && output instanceof Writable);
    const peer = createAppServerRpcPeer({ input, output, handlers: new Map() });
    const gateway = createBackendRendererRequestRpcGateway({ rpc: peer, mailboxRoot: dir });
    const rendererSessionId = randomUUID();
    const call = (channel: string, args: unknown[], signal?: AbortSignal) =>
      gateway.invoke(channel, args, { rendererSessionId, signal });
    const list = () =>
      call(PROJECT_SAVED_FILTERS_CHANNEL, [{ action: 'list', project_id: project }]);
    assert.deepEqual(await list(), { filters: [], saved_id: null });
    let change = '',
      rev = 1;
    const write = process.argv.includes('--with-saves');
    const operation = { op: 'change_property_type', property: field.id, value_type: 'number' };
    let definitions = 0;
    const status = async () =>
      z
        .object({ active: z.boolean(), definitions: z.number(), peakRssMiB: z.number() })
        .parse(await call('probe:fields', []));
    for (const entry of ['management', 'cli']) {
      for (const step of ['preview', 'apply', 'undo']) {
        const start = performance.now();
        let finished = false;
        const conversion = (
          entry === 'management'
            ? call(SEMANTIC_SCHEMA_MANAGE_CHANNEL, [
                step === 'undo' ? { action: step, change_id: change } : { action: step, operation },
              ])
            : call('probe:cli', [
                step === 'undo'
                  ? ['schema', 'undo', change, '--yes']
                  : [
                      'schema',
                      'retype-field',
                      '报价',
                      '--type',
                      'number',
                      ...(step === 'apply' ? ['--yes'] : []),
                    ],
              ])
        ).finally(() => {
          finished = true;
        });
        const readMs: number[] = [],
          saveMs: number[] = [];
        let readsBeforeCompletion = 0;
        async function probe() {
          // 从另一进程定时发起，后台事件循环被堵住时，请求等待也会计入往返耗时。
          await pause(25);
          while (!finished) {
            const at = performance.now();
            assert.deepEqual(await list(), { filters: [], saved_id: null });
            readMs.push(performance.now() - at);
            if (!finished) readsBeforeCompletion++;
            await pause(25);
          }
        }
        async function save() {
          if (!write) return;
          await pause(90);
          while (!finished) {
            const at = performance.now();
            const result = cliResult.parse(
              await call('probe:cli', [
                ['props', 'set', 'workspace:/备注稿', '备注=保存' + rev, '--rev', String(rev)],
              ])
            );
            assert.equal(result.exitCode, 0, result.stderr);
            rev++;
            saveMs.push(performance.now() - at);
            await pause(120);
          }
        }
        const [measured] = await Promise.all([
          conversion.then(result => ({ result, ms: performance.now() - start })),
          probe(),
          save(),
        ]);
        if (entry === 'cli') {
          const result = cliResult.parse(measured.result);
          assert.equal(result.exitCode, 0, result.stderr);
          if (step === 'apply') {
            const match = /改动编号 ([^；]+)/.exec(result.stdout);
            assert(match);
            change = match[1];
          }
        } else {
          const result = SemanticSchemaManageResultSchema.parse(measured.result);
          assert(result.ok && result.action === step);
          if (result.action === 'apply') change = result.change.id;
          if (result.action === 'preview')
            assert(
              result.preview.kind === 'type' &&
                result.preview.converted === 900_000 &&
                result.preview.failed === 100_000
            );
        }
        if (step !== 'preview') definitions++;
        const state = await status();
        assert.equal(state.definitions, definitions);
        if (step === 'apply')
          assert.deepEqual(
            db.prepare('SELECT actor_kind FROM semantic_schema_changes WHERE id=?').get(change),
            { actor_kind: entry === 'cli' ? 'external' : 'user' }
          );
        const numeric = step === 'apply';
        const invalid = db
          .prepare(
            "SELECT count(*) n FROM semantic_object_values WHERE object_kind='record' AND property_values ->> ? IS NOT CASE WHEN substr(object_id,-1)='0' THEN ? ELSE ? END"
          )
          .get('$.' + JSON.stringify(field.id), numeric ? null : '面议', numeric ? 1200 : '1200');
        assert.deepEqual(invalid, { n: 0 });
        readMs.sort((a, b) => a - b);
        assert(readMs.length);
        if (!process.argv.includes('--sync'))
          assert(readsBeforeCompletion > 0, '后台线程在操作完成前必须应答真实查询');
        console.log(
          JSON.stringify({
            entry,
            step,
            count,
            elapsedMs: Math.round(measured.ms),
            peakRssMiB: state.peakRssMiB,
            readRequests: readMs.length,
            readsBeforeCompletion,
            p95ReadMs: Math.ceil(readMs[Math.ceil(readMs.length * 0.95) - 1]),
            maxReadMs: Math.ceil(Math.max(...readMs)),
            saves: saveMs.length,
            maxSaveMs: Math.ceil(Math.max(0, ...saveMs)),
          })
        );
      }
    }
    assert.equal(layer.readObject(project, { kind: 'document', id: 'writer' }).revision, rev);
    if (process.argv.includes('--verify-transactions')) {
      const revisions = db.prepare(
        "SELECT revision,count(*) AS n FROM semantic_object_values WHERE object_kind='record' GROUP BY revision"
      );
      const changes = db.prepare('SELECT id FROM semantic_schema_changes ORDER BY id');
      const publications = db.prepare(
        'SELECT token,state FROM semantic_retype_publications ORDER BY token'
      );
      const before = {
        revisions: revisions.all(),
        changes: changes.all(),
        publications: publications.all(),
      };
      const controller = new AbortController();
      const cancelled = assert.rejects(
        call(SEMANTIC_SCHEMA_MANAGE_CHANNEL, [{ action: 'apply', operation }], controller.signal)
      );
      const until = performance.now() + 30_000;
      const draft = db.prepare(
        "SELECT 1 FROM semantic_retype_publications p JOIN semantic_object_versions v ON v.retype_token=p.token WHERE p.state='preparing' LIMIT 1"
      );
      while (!draft.get()) {
        assert(performance.now() < until, '未到达已准备快照的阶段');
        await pause(10);
      }
      controller.abort();
      await cancelled;
      while ((await status()).active) {
        assert(performance.now() < until, '取消后线程未收口');
        await pause(20);
      }
      assert.equal((await status()).definitions, definitions);
      assert.deepEqual(revisions.all(), before.revisions);
      assert.deepEqual(changes.all(), before.changes);
      assert.deepEqual(publications.all(), before.publications);
      console.log('百万条准备期间取消后，字段、修订、订阅和批次均保持原状');
    }
    peer.dispose();
    server.send('stop');
    const [code] = await exited;
    assert.equal(code, 0);
  } finally {
    if (server && server.exitCode === null && server.signalCode === null) {
      const exit = once(server, 'exit');
      server.kill();
      await exit;
    }
    service.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

(process.argv[2] === 'serve' ? serve(process.argv[3], process.argv[4]) : benchmark()).catch(
  error => {
    console.error(error);
    process.exitCode = 1;
  }
);
