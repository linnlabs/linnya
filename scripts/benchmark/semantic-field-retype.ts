// pnpm exec tsx scripts/benchmark/semantic-field-retype.ts
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { DatabaseService } from '../../src/electron-main/services/database';
import { configureSqliteConnection } from '../../src/infra/sqlite/connectionOnly';
import { createProjectLifecycle } from '../../src/domains/projects';
import {
  createHostSemanticLayer,
  manageSemanticSchema,
} from '../../src/app-hosts/linnya/application/semantic-schema';
import { createCoreCli } from '../../src/app-hosts/linnya/application/core-cli/orchestration/createCoreCli';
import { createVisionForegroundMask } from '../../src/app-hosts/linnya/adapters/foreground-mask';

async function cli(db: Database.Database, projectId: string, argv: string[]) {
  const unused = () => {
    throw new Error('此基准只调用标签与字段命令');
  };
  const port = createCoreCli(db, 4000, { readFile: unused }, createVisionForegroundMask(), {
    runs: { readCandidates: unused },
    approvals: { readControlPending: unused },
  });
  const prepared = port.prepare({ argv, invocationId: 'measurement', conversationRoot: tmpdir() });
  if (prepared.status === 'completed') return prepared.result;
  return prepared.plan.execute({
    projectId,
    conversationId: 'probe',
    hostContext: {},
    signal: new AbortController().signal,
  });
}

async function child(path: string, project: string) {
  const db = new Database(path, { fileMustExist: true });
  configureSqliteConnection(db);
  const operation = { op: 'change_property_type', property: '报价', value_type: 'number' } as const;
  process.on('message', async (action: unknown) => {
    try {
      if (action === 'stop') {
        db.close();
        process.disconnect?.();
        return;
      }
      // 父进程收到标记后，用另一连接调用正式 CLI 保存普通文档。
      process.send?.('started');
      const at = Date.now();
      if (action === 'cli') {
        const result = await cli(db, project, [
          'schema',
          'retype-field',
          '报价',
          '--type',
          'number',
          '--yes',
        ]);
        assert.equal(result.exitCode, 1);
        assert.match(result.stderr, /十万/);
      } else {
        assert(action === 'preview' || action === 'apply');
        const result = manageSemanticSchema(db, { action, operation });
        assert(!result.ok && result.message.includes('十万'));
      }
      process.send?.({ at, end: Date.now() });
    } catch (error) {
      console.error(error);
      process.exit(1);
    }
  });
  process.send?.('ready');
}

function reply(worker: ChildProcess) {
  return new Promise<unknown>((resolve, reject) => {
    function clear() {
      worker.off('exit', exited);
      worker.off('message', received);
    }
    function exited(code: number | null) {
      clear();
      reject(new Error('测量进程退出 ' + code));
    }
    function received(value: unknown) {
      clear();
      resolve(value);
    }
    worker.once('message', received).once('exit', exited);
  });
}

async function measure() {
  const dir = mkdtempSync(join(tmpdir(), 'semantic-field-retype-'));
  const path = join(dir, 'workspace.sqlite');
  const service = new DatabaseService(path);
  let worker: ChildProcess | undefined;
  try {
    service.initialize();
    const db = service.getDb();
    const project = createProjectLifecycle(db).create({ name: '验证' });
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
    let revision = 1;
    const seed = db.transaction((first: number, last: number) => {
      db.prepare(
        `WITH RECURSIVE n(i) AS (SELECT ? UNION ALL SELECT i+1 FROM n WHERE i<?)
        INSERT INTO workspace_nodes(id,project_id,type,name,created_at,updated_at)
        SELECT 'r'||i,?,'document','资料'||i,1,1 FROM n`
      ).run(first, last, project);
      const slice =
        "FROM workspace_nodes WHERE id GLOB 'r[0-9]*' AND CAST(substr(id,2) AS INTEGER) >= ?";
      db.prepare(
        `INSERT INTO semantic_object_tags(object_kind,object_id,document_id,tag_id,created_at)
        SELECT 'document',id,id,?,1 ${slice}`
      ).run(tag.id, first);
      db.prepare(
        `INSERT INTO semantic_object_values(object_kind,object_id,document_id,revision,property_values,updated_at)
        SELECT 'document',id,id,1,jsonb_object(?,CASE WHEN substr(id,-1)='0' THEN '面议' ELSE '1200' END),1 ${slice}`
      ).run(field.id, first);
      db.prepare(
        `INSERT INTO semantic_object_versions(object_kind,object_id,document_id,revision,tag_ids_json,property_values,recorded_at)
        SELECT 'document',object_id,document_id,1,json_array(?),property_values,1 FROM semantic_object_values
        WHERE object_id GLOB 'r[0-9]*' AND CAST(substr(object_id,2) AS INTEGER) >= ?`
      ).run(tag.id, first);
    });
    worker = fork(process.argv[1], ['child', path, project], { execArgv: ['--import', 'tsx'] });
    assert.equal(await reply(worker), 'ready');
    for (const [first, count] of [
      [1, 100_000],
      [100_001, 1_000_000],
    ]) {
      seed(first, count);
      for (const action of ['preview', 'apply', 'cli']) {
        const begin = reply(worker);
        worker.send(action);
        assert.equal(await begin, 'started');
        const end = reply(worker);
        const at = Date.now(),
          start = performance.now();
        const result = await cli(db, project, [
          'props',
          'set',
          'workspace:/备注稿',
          '备注=保存' + revision,
          '--rev',
          String(revision),
        ]);
        const saveMs = performance.now() - start;
        assert.equal(result.exitCode, 0, result.stderr);
        revision++;
        const interval = await end;
        assert(
          interval &&
            typeof interval === 'object' &&
            'at' in interval &&
            typeof interval.at === 'number' &&
            'end' in interval &&
            typeof interval.end === 'number'
        );
        console.log(
          JSON.stringify({
            count,
            action,
            retypeMs: interval.end - interval.at,
            saveMs,
            overlap: at <= interval.end && at + saveMs >= interval.at,
          })
        );
      }
      assert.equal(
        layer.readObject(project, { kind: 'document', id: 'writer' }).revision,
        revision
      );
      const mismatch = db
        .prepare<[string], { n: number }>(
          `SELECT count(*) n FROM semantic_object_values WHERE object_id<>'writer'
        AND (revision<>1 OR json_extract(property_values,?) IS NOT CASE WHEN substr(object_id,-1)='0' THEN '面议' ELSE '1200' END)`
        )
        .get('$.' + JSON.stringify(field.id));
      assert.equal(mismatch?.n, 0);
      assert.equal(layer.listProperties().find(p => p.id === field.id)?.valueType, 'text');
    }
  } finally {
    if (worker?.connected) {
      const closed = once(worker, 'exit');
      worker.send('stop');
      await closed;
    }
    service.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

(process.argv[2] === 'child' ? child(process.argv[3], process.argv[4]) : measure()).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
