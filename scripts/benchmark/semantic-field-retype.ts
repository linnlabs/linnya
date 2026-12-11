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
  const initialRssMiB = Math.round(process.memoryUsage.rss() / 1048576);
  let changeId = '';
  process.on('message', async (action: unknown) => {
    try {
      if (action === 'stop') {
        db.close();
        process.disconnect?.();
        return;
      }
      assert(typeof action === 'string');
      const at = performance.now();
      // 区分独立连接等待写锁与同一个 Host 线程最早能调度下一项工作的时刻。
      const nextTurn = new Promise<number>(resolve =>
        setImmediate(() => resolve(Math.round(performance.now() - at)))
      );
      process.send?.('started');
      const [entry, step, countText] = action.split('/');
      const count = Number(countText);
      if (entry === 'cli') {
        const args =
          step === 'undo'
            ? ['schema', 'undo', changeId, '--yes']
            : [
                'schema',
                'retype-field',
                '报价',
                '--type',
                'number',
                ...(step === 'apply' ? ['--yes'] : []),
              ];
        const result = await cli(db, project, args);
        assert.equal(result.exitCode, 0, result.stderr);
        if (step === 'preview') assert(result.stdout.includes(count + ' 个已填的值'));
        if (step === 'apply') {
          const match = /改动编号 ([^；]+)/.exec(result.stdout);
          assert(match);
          changeId = match[1];
        }
      } else {
        assert(step === 'undo' || step === 'apply' || step === 'preview');
        const result = manageSemanticSchema(
          db,
          step === 'undo' ? { action: step, change_id: changeId } : { action: step, operation }
        );
        assert(result.ok, result.ok ? '' : result.message);
        if (result.action === 'preview') {
          assert(result.preview.kind === 'type');
          assert.deepEqual(
            [result.preview.total, result.preview.failed, result.preview.converted],
            [count, count / 10, count * 0.9]
          );
        }
        if (result.action === 'apply') changeId = result.change.id;
      }
      process.send?.({
        elapsedMs: Math.round(performance.now() - at),
        nextHostTurnMs: await nextTurn,
        initialRssMiB,
        peakRssMiB: Math.round(process.resourceUsage().maxRSS / 1024),
      });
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
        `WITH RECURSIVE n(i) AS (SELECT CAST(? AS INTEGER) UNION ALL SELECT i+1 FROM n WHERE i<?)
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
    async function startWorker() {
      const processWorker = fork(process.argv[1], ['child', path, project], {
        execArgv: ['--import', 'tsx'],
      });
      assert.equal(await reply(processWorker), 'ready');
      return processWorker;
    }
    worker = await startWorker();
    const cellPath = '$.' + JSON.stringify(field.id);
    const records = process.argv.includes('--records');
    const kind = records ? 'record' : 'document';
    if (records) db.prepare("INSERT INTO semantic_record_containers(id) VALUES('writer')").run();
    const seedRecords = db.transaction((first: number, last: number) => {
      db.prepare(
        `WITH RECURSIVE n(i) AS (SELECT CAST(? AS INTEGER) UNION ALL SELECT i+1 FROM n WHERE i<?)
        INSERT INTO semantic_records(id,container_id,position_key) SELECT 'r'||i,'writer','k'||i FROM n`
      ).run(first, last);
      const slice = 'FROM semantic_records WHERE CAST(substr(id,2) AS INTEGER)>=?';
      db.prepare(
        `INSERT INTO semantic_object_tags(object_kind,object_id,record_id,tag_id,created_at)
        SELECT 'record',id,id,?,1 ${slice}`
      ).run(tag.id, first);
      db.prepare(
        `INSERT INTO semantic_object_values(object_kind,object_id,record_id,revision,property_values,updated_at)
        SELECT 'record',id,id,1,jsonb_object(?,CASE WHEN substr(id,-1)='0' THEN '面议' ELSE '1200' END),1 ${slice}`
      ).run(field.id, first);
      db.prepare(
        `INSERT INTO semantic_object_versions(object_kind,object_id,record_id,revision,tag_ids_json,property_values,recorded_at)
        SELECT 'record',object_id,record_id,1,json_array(?),property_values,1 FROM semantic_object_values
        WHERE object_kind='record' AND CAST(substr(object_id,2) AS INTEGER)>=?`
      ).run(tag.id, first);
    });
    // 同一条 SELECT 的快照必须同时看到正确的定义、能转换的值和应清空的值。
    const observe = db.prepare<
      [string, string, string],
      { observed: number; mismatch: number }
    >(`SELECT count(*) observed,
      sum(json_extract(v.property_values,?) IS NOT CASE WHEN f.value_type='text' THEN
        CASE WHEN substr(v.object_id,-1)='0' THEN '面议' ELSE '1200' END
        WHEN substr(v.object_id,-1)<>'0' THEN 1200 END) mismatch
      FROM semantic_properties f CROSS JOIN semantic_object_values v WHERE f.id=? AND v.object_kind=?
      AND v.object_id IN ('r1','r10','r99999','r100000','r999999','r1000000')`);
    const visible = () => {
      const sample = observe.get(cellPath, field.id, kind);
      assert(sample && sample.observed >= 4);
      assert.equal(sample.mismatch, 0);
    };
    const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    for (const [first, count] of [
      [1, 100_000],
      [100_001, 1_000_000],
    ]) {
      (records ? seedRecords : seed)(first, count);
      if (first === 1) {
        // 等待第一批草稿已落库，再中断进程；下一次正式确认必须能认领并回收残留草稿。
        const started = reply(worker);
        worker.send('management/apply/' + count);
        assert.equal(await started, 'started');
        const draft = db.prepare(
          'SELECT 1 FROM semantic_object_versions WHERE retype_token IS NOT NULL LIMIT 1'
        );
        const finished = reply(worker).then(
          () => true,
          () => true
        );
        while (!draft.get())
          assert.equal(await Promise.race([finished, pause(2).then(() => false)]), false);
        const exit = once(worker, 'exit');
        worker.kill('SIGKILL');
        await exit;
        visible();
        assert.equal(layer.listProperties().find(p => p.id === field.id)?.valueType, 'text');
        worker = await startWorker();
      }
      for (const entry of ['management', 'cli']) {
        for (const step of ['preview', 'apply', 'undo']) {
          const started = reply(worker);
          worker.send([entry, step, count].join('/'));
          assert.equal(await started, 'started');
          let done = false;
          const measured = reply(worker).finally(() => {
            done = true;
          });
          let saves = 0,
            maxSaveMs = 0;
          do {
            visible();
            const start = performance.now();
            const result = await cli(db, project, [
              'props',
              'set',
              'workspace:/备注稿',
              '备注=保存' + revision,
              '--rev',
              String(revision),
            ]);
            assert.equal(result.exitCode, 0, result.stderr);
            maxSaveMs = Math.max(maxSaveMs, performance.now() - start);
            revision++;
            saves++;
            await Promise.race([measured, pause(35)]);
          } while (!done);
          const interval = await measured;
          visible();
          const type = step === 'apply' ? 'number' : 'text';
          assert.equal(layer.listProperties().find(p => p.id === field.id)?.valueType, type);
          const values = db
            .prepare<[string, string], { total: number; wrong: number }>(
              `SELECT count(*) total,
            sum(json_extract(v.property_values,?) IS NOT CASE WHEN ?='number' THEN CASE WHEN substr(object_id,-1)<>'0' THEN 1200 END
              ELSE CASE WHEN substr(object_id,-1)='0' THEN '面议' ELSE '1200' END END) wrong
            FROM semantic_object_values v WHERE object_id GLOB 'r[0-9]*'`
            )
            .get(cellPath, type);
          assert.deepEqual(values, { total: count, wrong: 0 });
          console.log(
            JSON.stringify({
              count,
              kind,
              entry,
              step,
              interval,
              saves,
              maxSaveMs: Math.round(maxSaveMs),
            })
          );
        }
      }
      const snapshots = db
        .prepare<[], { wrong: number }>(
          `SELECT count(*) wrong FROM semantic_object_values v
        LEFT JOIN semantic_published_versions h ON (h.object_kind,h.object_id,h.revision)=(v.object_kind,v.object_id,v.revision)
        WHERE h.property_values IS NOT v.property_values`
        )
        .get();
      assert.equal(snapshots?.wrong, 0);
      assert.equal(
        db.prepare("SELECT 1 FROM semantic_retype_publications WHERE state<>'published'").get(),
        undefined
      );
      assert.equal(
        layer.readObject(project, { kind: 'document', id: 'writer' }).revision,
        revision
      );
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
