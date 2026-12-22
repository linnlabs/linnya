import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { createSchemaWorker } from 'src/app-hosts/linnya/adapters/semantic-schema-worker/schemaWorker';
import { changeResult } from '../base/src/shared/features/columnManagement/changeResult';
import { previewResult } from '../base/src/shared/features/columnManagement/messages';
import { taskTable } from './fixtures/baseTaskTable';

it('loads the packaged column entry in a workspace thread and rechecks live claims before commit', async ({
  onTestFinished,
}) => {
  // 源码别名会掩盖线程未提供的宿主模块。每次构建独立制品，连同工作线程在磁盘数据库上执行。
  const cache = resolve('node_modules/.cache');
  await mkdir(cache, { recursive: true });
  const root = await mkdtemp(join(cache, 'base-fields-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const artifactDirectory = join(root, 'artifact');
  const out = join(artifactDirectory, 'dist/backend');
  const tsup = createRequire(import.meta.url).resolve('tsup/dist/cli-default.js');
  execFileSync(
    process.execPath,
    [tsup, '--config', 'tsup.plugin.config.ts', '--out-dir', out, '--no-clean'],
    { cwd: resolve('packages/plugins/base') }
  );
  const script = join(root, 'semantic-schema.worker.cjs');
  await build({
    entryPoints: ['src/infra/task-queue/workers/semantic-schema.worker.ts'],
    outfile: script,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    external: ['better-sqlite3'],
  });
  const p = await taskTable(join(root, 'workspace.sqlite'));
  onTestFinished(p.close);
  const { id: pluginId, version, ownedFileTypes } = p.plugin.meta;
  p.db
    .prepare('INSERT INTO installed_plugins (plugin_id,version,installed_at) VALUES (?,?,0)')
    .run(pluginId, version);
  p.db.prepare('INSERT INTO enabled_plugins (plugin_id,enabled_at) VALUES (?,0)').run(pluginId);
  const worker = createSchemaWorker(p.db, script);
  onTestFinished(() => worker.stop());
  const signal = new AbortController().signal;
  async function call(payload: unknown) {
    const reply = await worker.plugin(
      {
        entry: 'plugin',
        pluginId,
        artifactDirectory,
        entryPath: join(out, 'field-work.cjs'),
        documentTypes: ownedFileTypes?.map(file => file.nodeType) ?? [],
        payload,
      },
      { kind: 'user' },
      signal
    );
    return reply.pluginResult;
  }
  const containerId = p.table;
  const change = async (request: object) =>
    changeResult.parse(
      await call({
        op: 'columnChange',
        request: { containerId, expectedLayoutRevision: p.layout().revision, ...request },
      })
    );
  const columnId = p.roles.due;
  const target = { columnId, type: 'text' };
  const preview = async (request: object) =>
    previewResult.parse(await call({ op: 'columnPreview', request: { containerId, ...request } }));
  const planned = await preview(target);
  assert(planned.ok);
  expect(await change({ kind: 'confirm', ...target, confirmation: planned.result })).toMatchObject({
    ok: true,
  });
  const column = () => p.layout().columns.find(c => c.columnId === columnId);
  expect(column()?.type).toBe('text');
  expect(await change({ kind: 'rename', columnId, name: '编号' })).toMatchObject({ ok: true });
  expect(column()?.label).toBe('编号');
  const removed = await change({ kind: 'remove', columnId });
  assert(removed.ok && removed.result.changeId);
  expect(column()).toBeUndefined();
  expect(await change({ kind: 'undo', changeId: removed.result.changeId })).toMatchObject({
    ok: true,
  });
  expect(column()?.label).toBe('编号');
  expect(await change({ kind: 'unique', columnId, unique: true })).toMatchObject({ ok: true });
  expect(column()?.unique).toBe(true);
  const status = { columnId: p.roles.status, type: 'status' };
  const row = p.seed({ [status.columnId]: p.todo });
  const beforeClaim = await preview(status);
  assert(beforeClaim.ok);
  expect(await p.cli(['task', 'claim', containerId, row, '1', 'first'])).toMatchObject({
    ok: true,
  });
  const claimed = { ok: false, code: 'task_status_claimed', claimedCount: 1 };
  expect(await preview(status)).toMatchObject(claimed);
  expect(
    await change({ kind: 'confirm', ...status, confirmation: beforeClaim.result })
  ).toMatchObject(claimed);
  expect(await change({ kind: 'remove', columnId: status.columnId })).toMatchObject(claimed);
  expect(await p.cli(['task', 'release', containerId, row, '3', 'end'])).toMatchObject({
    ok: true,
  });
  for (const request of [status, { ...status, taskRole: 'status' }]) {
    const plan = await preview(request);
    assert(plan.ok);
    expect(await change({ kind: 'confirm', ...request, confirmation: plan.result })).toMatchObject({
      ok: true,
    });
  }
  await expect(change({ kind: 'duplicate', columnId, viewId: 'grid' })).rejects.toThrow(
    '此字段作业'
  );
}, 60_000);
