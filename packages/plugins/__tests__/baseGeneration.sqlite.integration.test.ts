import { formatHostFileLocator } from '@app/schemas';
import assert from 'node:assert/strict';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createGenerationTestRuntime } from '@linnya/plugin-host-contract/backend/generation/testRuntime';
import type { GenerationExecution } from '@linnya/plugin-host-contract/backend/generation/runtime';
import type { GenerationStart } from '@plugin/backend/pluginGeneration';
import { broadcastRendererPluginMessage } from '@plugin/backend/pluginRendererPush';
import type { BackendPluginIpcHandler } from '@plugin/backend/pluginIpcRuntime';
import { createSemanticFieldPort } from '@plugin/backend/semanticFields';
import { duplicateWorkspaceDocument } from 'src/features/workspace/document-lifecycle/orchestration/duplicateWorkspaceDocument';
import { createWorkspaceDocumentLifecycleProviderResolver } from 'src/app-hosts/linnya/adapters/document-lifecycle/createWorkspaceDocumentLifecycleProviderResolver';
import { registerGeneratedProjectAssets } from 'src/domains/assets/features/generated-image-publication';
import { baseWorkspace } from './fixtures/baseProject';
import { createBaseBackendPlugin } from '../base/src/backend';
import { openBaseRecords } from '../base/src/backend/adapters/baseHost';
import { changeColumn } from '../base/src/backend/features/columnManagement/manageColumns';
import { readLayout } from '../base/src/backend/features/baseDocument/content';
import {
  generationChannel,
  generationChanged,
  generationStart,
  generationProgress,
  referenceImageFields,
  recoverableBatch,
} from '../base/src/shared/features/generation/messages';

// 离线宿主没有桌面窗口；捕获正式频道的失效通知，读写仍走真实 SQLite。
vi.mock('@plugin/backend/pluginRendererPush', () => ({ broadcastRendererPluginMessage: vi.fn() }));

async function studio(execute: GenerationExecution) {
  const p = await baseWorkspace(),
    containerId = p.tableId;
  const host = createGenerationTestRuntime(execute);
  let observed: GenerationStart = { status: 'invalid_request' };
  const plugin = createBaseBackendPlugin(
    openBaseRecords,
    async (...args) => (observed = await host.submit(...args))
  );
  const handlers = new Map<string, BackendPluginIpcHandler>();
  plugin.ipc?.register({ getServices: () => p.context }, (_id, ch, handler) =>
    handlers.set(ch, handler)
  );
  const handler = handlers.get(generationChannel);
  assert(handler);
  async function invoke(message: object, event: unknown = {}) {
    const reply = await handler?.(event, { containerId, ...message });
    return z.object({ success: z.literal(true), data: z.unknown() }).parse(reply).data;
  }
  async function gesture(message: object, model: string | null | false = 'fake') {
    let receipt: unknown;
    await host.invoke(async event => {
      receipt = await invoke(message, event);
      return observed;
    }, model);
    return generationStart.parse(receipt);
  }
  async function finish(batchId: string) {
    assert(observed.status === 'started');
    await observed.batch.settled();
    return generationProgress.parse(await invoke({ op: 'progress', batchId }));
  }
  const layout = () => readLayout(p.db, containerId);
  function field(
    name: string,
    type: 'text' | 'image' | 'relation' | 'file' | 'checkbox' | 'modified_time' | 'modified_by',
    table = containerId,
    targetTableId?: string
  ) {
    const result = changeColumn(p.db, p.projectId, {
      kind: 'create',
      containerId: table,
      name,
      type,
      targetTableId,
      expectedLayoutRevision: readLayout(p.db, table).revision,
      viewId: null,
    });
    assert(result.ok, JSON.stringify(result));
    return result.result.columnId;
  }
  const { records } = openBaseRecords({ db: p.hookDb, projectId: p.projectId });
  async function cli(argv: string[]) {
    const cmd = plugin.pluginCli?.prepare({
      argv,
      conversationRoot: '.',
      invocationId: 'test-generation',
    });
    assert(cmd);
    const result =
      cmd.status === 'completed'
        ? cmd.result
        : await cmd.plan.execute({
            hostContext: p.context,
            projectId: p.projectId,
            signal: new AbortController().signal,
          });
    const receipt: unknown = JSON.parse(result.stdout);
    return receipt;
  }
  async function deactivate() {
    for (const effect of plugin.runtimeEffects ?? [])
      await effect.deactivate('plugin-deactivation');
  }
  return {
    ...p,
    containerId,
    host,
    records,
    field,
    layout,
    invoke,
    gesture,
    finish,
    cli,
    deactivate,
  };
}

it('suggests a valid generation column name and saves it without a second attempt', async ({ onTestFinished }) => {
  const execute = vi.fn<GenerationExecution>(async () => {
    throw new Error('建列不应启动生成');
  });
  const s = await studio(execute);
  onTestFinished(s.close);
  const input = s.field('标题', 'text');
  const before = s.layout();
  const { tableTagId } = before;
  assert(tableTagId);
  const fields = createSemanticFieldPort(s.db, s.projectId, tableTagId);
  // 活动字段可属于该标签而未绑定到表布局，命名检查仍须包含它。
  fields.create({ name: '生成图片', valueType: 'asset_refs' });
  const candidates = ['标题 · 图片', '生成图片', '图 1'];
  const name = z.string().parse(await s.invoke({ op: 'suggestColumnName', candidates }));

  expect(name).toBe('图 1');
  expect(fields.list()).toHaveLength(2);
  expect(s.layout()).toEqual(before);
  const saved = changeColumn(s.db, s.projectId, {
    kind: 'create',
    containerId: s.tableId,
    viewId: null,
    expectedLayoutRevision: before.revision,
    type: 'image',
    name,
    generation: {
      kind: 'image',
      inputColumnIds: [input],
      template: '{{1}}',
      shape: { kind: 'aspect_ratio', aspectRatio: '1:1' },
      count: 1,
    },
  });
  expect(saved.ok).toBe(true);
  expect(s.layout().columns).toEqual(expect.arrayContaining([
    expect.objectContaining({ label: name, generation: expect.any(Object) }),
  ]));
  expect(execute).not.toHaveBeenCalled();
});

it('trials a row, confirms six rows, retries only the provider failure and regenerates only changed inputs', async ({
  onTestFinished,
}) => {
  let reject = false;
  const execute = vi.fn<GenerationExecution>(async (_project, work) => {
    if (reject && work.item.prompt === '场景 4') return { failure: 'provider_rejected' };
    return { output: { kind: 'text', modelId: 'text-model', text: `成稿 ${work.item.prompt}` } };
  });
  const s = await studio(execute);
  onTestFinished(s.close);
  const input = s.field('题目', 'text'),
    columnId = s.field('生成说明', 'text');
  const settings = { kind: 'text', template: '场景 {{1}}', inputColumnIds: [input] };
  await s.invoke({
    op: 'configure',
    columnId,
    expectedLayoutRevision: s.layout().revision,
    settings,
  });
  expect(await s.cli(['read', 'structure', s.tableId])).toMatchObject({
    result: {
      columns: expect.arrayContaining([
        expect.objectContaining({
          columnId,
          generation: { revision: s.layout().revision, settings },
        }),
      ]),
    },
  });
  const rows = Array.from({ length: 6 }, (_, i) => {
    const r = s.records.write({
      kind: 'create',
      expectedRevision: 0,
      containerId: s.tableId,
      positionKey: String(i),
      cells: { [input]: { value: String(i) } },
    });
    assert(r.kind === 'written');
    return r.receipt.id;
  });
  // 在界面里确认的生成记到用户名下；补这两列本身不影响依据是否过期。
  const modified = s.field('修改时间', 'modified_time');
  const editor = s.field('修改人', 'modified_by');
  const untouched = s.records.read(rows[0])?.values[modified];
  const sample = { op: 'submit', columnId, scope: { kind: 'sample', limit: 1 } };
  expect(await s.invoke(sample)).toEqual({ status: 'user_interface_required' });
  expect(await s.cli(['generation', 'submit', s.tableId, columnId])).toMatchObject({
    code: 'user_interface_required',
  });
  expect(await s.gesture(sample, false)).toEqual({ status: 'cancelled' });
  expect(execute).not.toHaveBeenCalled();
  const trial = await s.gesture(sample);
  assert(trial.status === 'started');
  expect((await s.finish(trial.batchId)).items).toHaveLength(1);
  const generated = s.records.read(rows[0])?.values;
  expect(generated?.[modified]).not.toBe(untouched);
  expect(generated?.[editor]).toEqual({ kind: 'actor', actor: { kind: 'user', id: 'local' } });
  reject = true;
  const all = await s.gesture({ op: 'submit', columnId, scope: { kind: 'all' } });
  assert(all.status === 'started');
  const first = await s.finish(all.batchId);
  expect(first.items.filter(i => i.state === 'completed')).toHaveLength(5);
  expect(first.items.filter(i => i.state === 'failed')).toEqual([
    { id: rows[4], state: 'failed', reason: 'provider_rejected' },
  ]);
  expect(await s.invoke({ op: 'listRecoverable' })).toEqual([]);
  reject = false;
  expect(await s.invoke({ op: 'retry', batchId: all.batchId, rowIds: [rows[4]] })).toEqual({
    status: 'user_interface_required',
  });
  expect(await s.gesture({ op: 'retry', batchId: all.batchId, rowIds: [rows[4]] })).toEqual(all);
  expect((await s.finish(all.batchId)).items.every(i => i.state === 'completed')).toBe(true);
  expect(s.host.summaries.map(c => c.itemCount)).toEqual([1, 1, 6, 1]);
  expect(execute).toHaveBeenCalledTimes(8);
  const row = rows[2],
    previous = s.records.read(row);
  assert(previous);
  expect(previous.values[columnId]).toBe('成稿 场景 2');
  expect(await s.cli(['read', 'row', s.tableId, row, '--sources'])).toMatchObject({
    result: { sources: { [columnId]: { kind: 'generation', batchId: all.batchId } } },
  });
  expect(
    await s.cli(['write', 'set', s.tableId, row, String(previous.revision), columnId, '"改稿"'])
  ).toMatchObject({ code: 'generated_column_readonly' });
  expect(
    s.records.write({
      kind: 'set',
      id: row,
      expectedRevision: previous.revision,
      cells: { [input]: { value: '改题' } },
    }).kind
  ).toBe('written');
  expect(await s.cli(['read', 'generation-stale', s.tableId, columnId])).toMatchObject({
    result: {
      rows: [{ rowId: row, inputsChanged: true, settingsChanged: false }],
      nextOffset: null,
    },
  });
  const stale = await s.gesture({ op: 'submit', columnId, scope: { kind: 'stale' } });
  assert(stale.status === 'started');
  expect((await s.finish(stale.batchId)).items).toEqual([{ id: row, state: 'completed' }]);
  const changed = s.records.read(row);
  assert(changed);
  expect(changed.values[columnId]).toBe('成稿 场景 改题');
  s.records.write({
    kind: 'set',
    id: row,
    expectedRevision: changed.revision,
    cells: { [columnId]: { value: null } },
  });
  expect(
    await s.gesture({ op: 'submit', columnId, scope: { kind: 'selected', rowIds: [row] } })
  ).toMatchObject({ status: 'nothing_to_generate', items: [{ id: row, reason: 'manual_value' }] });
  const returned = await s.gesture({
    op: 'submit',
    columnId,
    scope: { kind: 'regenerateCell', rowId: row },
  });
  assert(returned.status === 'started');
  expect((await s.finish(returned.batchId)).items[0].state).toBe('completed');
});

it.for([false, true])(
  'drains paid requests and resumes only undispatched rows (in-flight failure: %s)',
  async (failOnce, { onTestFinished }) => {
    const hold = Promise.withResolvers<void>();
    const calls: string[] = [];
    const s = await studio(async (_project, work) => {
      calls.push(work.item.id);
      // 让前五条样稿和四条铺开结果写回，余下的请求停在模型端，稳定复现用户中途停止。
      const reject = failOnce && calls.length === 10;
      if (calls.length > 9) await hold.promise;
      if (reject) return { failure: 'provider_rejected' };
      return { output: { kind: 'text', modelId: 'fixture', text: work.item.prompt } };
    });
    onTestFinished(s.close);
    const input = s.field('提示词', 'text'),
      columnId = s.field('摘要', 'text');
    await s.invoke({
      op: 'configure',
      columnId,
      expectedLayoutRevision: s.layout().revision,
      settings: { kind: 'text', template: '{{1}}', inputColumnIds: [input] },
    });
    const ids = Array.from({ length: 15 }, (_, i) => {
      const positionKey = String(i).padStart(2, '0');
      const written = s.records.write({
        kind: 'create',
        containerId: s.tableId,
        expectedRevision: 0,
        positionKey,
        cells: { [input]: { value: `材料 ${positionKey}` } },
      });
      assert(written.kind === 'written');
      return written.receipt.id;
    });
    const trial = await s.gesture({ op: 'submit', columnId, scope: { kind: 'sample' } });
    assert(trial.status === 'started');
    await s.finish(trial.batchId);
    expect(calls).toEqual(ids.slice(0, 5));
    const readBatches = async (containerId = s.tableId) =>
      z.array(recoverableBatch).parse(await s.invoke({ op: 'listRecoverable', containerId }));
    expect(await readBatches()).toEqual([]);
    const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'empty' } });
    assert(run.status === 'started');
    try {
      await vi.waitFor(() => expect(calls).toHaveLength(13));
      expect(broadcastRendererPluginMessage).toHaveBeenCalledWith('base', generationChanged, {
        containerId: s.tableId,
      });
      const [found] = await readBatches();
      expect(found).toMatchObject({
        batchId: run.batchId,
        columnId,
        kind: 'text',
        scope: { kind: 'empty' },
        progress: { state: 'running', inFlightCount: 4 },
        actions: { stop: true, resume: false, retry: false },
      });
      expect(await readBatches(s.otherId)).toEqual([]);
      await s.invoke({ op: 'stop', batchId: found.batchId });
      expect(await readBatches()).toMatchObject([
        {
          batchId: found.batchId,
          progress: { state: 'stopping' },
          actions: { stop: false, resume: false, retry: false },
        },
      ]);
      expect(await s.invoke({ op: 'progress', batchId: run.batchId })).toMatchObject({
        state: 'stopping',
        inFlightCount: 4,
      });
      await expect(s.invoke({ op: 'release', batchId: run.batchId })).rejects.toThrow('批次结束');
      expect(await s.gesture({ op: 'resume', batchId: run.batchId })).toEqual({
        status: 'invalid_request',
      });
    } finally {
      hold.resolve();
    }
    const stopped = await s.finish(run.batchId);
    expect(stopped).toMatchObject({ state: 'stopped', inFlightCount: 0 });
    expect(s.host.summaries.map(summary => summary.itemCount)).toEqual([5, 10]);
    expect(stopped.items.map(item => item.id)).toEqual(ids.slice(5));
    expect(stopped.items.filter(item => item.state === 'completed')).toHaveLength(failOnce ? 7 : 8);
    expect(stopped.items.filter(item => item.state === 'not_started').map(item => item.id)).toEqual(
      ids.slice(13)
    );
    const failed = failOnce ? [{ id: ids[9], state: 'failed', reason: 'provider_rejected' }] : [];
    expect(stopped.items.filter(item => item.state === 'failed')).toEqual(failed);
    expect(await readBatches()).toMatchObject([
      {
        batchId: run.batchId,
        progress: stopped,
        actions: { stop: false, resume: true, retry: failOnce },
      },
    ]);
    const resume = { op: 'resume', batchId: run.batchId };
    expect(await s.invoke(resume)).toEqual({ status: 'user_interface_required' });
    // 两页同时继续、关闭停止提示时，另一页不能释放正在确认的原句柄。
    const restarting = s.gesture(resume);
    await expect(s.invoke({ op: 'release', batchId: run.batchId })).rejects.toThrow('批次结束');
    expect(await restarting).toEqual(run);
    expect((await s.finish(run.batchId)).items.filter(item => item.state === 'failed')).toEqual(
      failed
    );
    expect(calls).toEqual(ids);
    if (failOnce) {
      expect(await readBatches()).toMatchObject([
        {
          batchId: run.batchId,
          progress: { state: 'finished', inFlightCount: 0 },
          actions: { stop: false, resume: false, retry: true },
        },
      ]);
      expect(await s.gesture({ op: 'retry', batchId: run.batchId, rowIds: [ids[9]] })).toEqual(run);
      await s.finish(run.batchId);
      expect(calls.slice(ids.length)).toEqual([ids[9]]);
    }
    expect(await readBatches()).toEqual([]);
    expect(ids.every(id => s.records.read(id)?.values[columnId] !== undefined)).toBe(true);
  }
);

it('keeps concurrent edits and trash intact while confirmed model calls finish', async ({
  onTestFinished,
}) => {
  const gate = Promise.withResolvers<void>();
  const s = await studio(async () => {
    await gate.promise;
    return { output: { kind: 'text', modelId: 'text-model', text: 'late' } };
  });
  onTestFinished(s.close);
  const input = s.field('题目', 'text'),
    columnId = s.field('摘要', 'text');
  await s.invoke({
    op: 'configure',
    columnId,
    expectedLayoutRevision: s.layout().revision,
    settings: { kind: 'text', template: '摘要', inputColumnIds: [input] },
  });
  const rows = ['a', 'b'].map(positionKey => {
    const r = s.records.write({
      kind: 'create',
      containerId: s.tableId,
      positionKey,
      expectedRevision: 0,
      cells: { [input]: { value: positionKey } },
    });
    assert(r.kind === 'written');
    return r.receipt;
  });
  const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'all' } });
  assert(run.status === 'started');
  s.records.write({ kind: 'trash', id: rows[0].id, expectedRevision: rows[0].revision });
  s.records.write({
    kind: 'set',
    id: rows[1].id,
    expectedRevision: rows[1].revision,
    cells: { [input]: { value: 'changed' } },
  });
  gate.resolve();
  expect((await s.finish(run.batchId)).items).toEqual([
    { id: rows[0].id, state: 'skipped', reason: 'row_unavailable' },
    { id: rows[1].id, state: 'skipped', reason: 'row_changed' },
  ]);
  expect(s.records.read(rows[1].id)?.values[columnId]).toBeUndefined();
});

it('persists a concrete image shape at configuration and submits exactly that shape', async ({
  onTestFinished,
}) => {
  const execute = vi.fn<GenerationExecution>(async () => ({
    output: { kind: 'image', modelId: 'fixture', assetIds: ['cover'] },
  }));
  const s = await studio(execute);
  onTestFinished(s.close);
  const input = s.field('画面', 'text'),
    columnId = s.field('封面', 'image');
  s.db
    .prepare(
      "INSERT INTO assets(id,uri,storage_status,created_at) VALUES ('cover','asset:cover','local',1)"
    )
    .run();
  registerGeneratedProjectAssets(s.db, s.projectId, ['cover']);
  const row = s.records.write({
    kind: 'create',
    containerId: s.tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: { [input]: { value: '星空' } },
  });
  assert(row.kind === 'written');
  for (const [draft, saved] of [
    [{ kind: 'size' }, { kind: 'size', size: '1024x1024' }],
    [
      { kind: 'size', size: '512x768' },
      { kind: 'size', size: '512x768' },
    ],
    [{ kind: 'aspect_ratio' }, { kind: 'aspect_ratio', aspectRatio: '1:1' }],
    [
      { kind: 'aspect_ratio', aspectRatio: '16:9' },
      { kind: 'aspect_ratio', aspectRatio: '16:9' },
    ],
  ]) {
    await s.invoke({
      op: 'configure',
      columnId,
      expectedLayoutRevision: s.layout().revision,
      settings: {
        kind: 'image',
        template: '{{1}}',
        inputColumnIds: [input],
        shape: draft,
        count: 1,
      },
    });
    expect(
      s.layout().columns.find(col => col.columnId === columnId)?.generation?.settings
    ).toMatchObject({ shape: saved });
    const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'all' } });
    assert(run.status === 'started');
    expect((await s.finish(run.batchId)).items).toEqual([
      { id: row.receipt.id, state: 'completed' },
    ]);
    expect(execute.mock.lastCall?.[1].item).toMatchObject({ shape: saved });
  }
});

it('preserves the shape mismatch when a different model confirms a saved ratio', async ({
  onTestFinished,
}) => {
  const execute = vi.fn<GenerationExecution>(async () => ({ failure: 'image_shape_mismatch' }));
  const s = await studio(execute);
  onTestFinished(s.close);
  const input = s.field('场景', 'text'),
    columnId = s.field('图片', 'image');
  const shape = { kind: 'aspect_ratio', aspectRatio: '16:9' };
  await s.invoke({
    op: 'configure',
    columnId,
    expectedLayoutRevision: s.layout().revision,
    settings: { kind: 'image', template: '{{1}}', inputColumnIds: [input], count: 1, shape },
  });
  const row = s.records.write({
    kind: 'create',
    containerId: s.tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: { [input]: { value: '月亮' } },
  });
  assert(row.kind === 'written');
  const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'sample' } }, 'pixel-only');
  assert(run.status === 'started');
  expect((await s.finish(run.batchId)).items).toEqual([
    { id: row.receipt.id, state: 'failed', reason: 'image_shape_mismatch' },
  ]);
  expect(execute.mock.lastCall?.[1].item).toMatchObject({ shape });
  expect(s.records.read(row.receipt.id)?.values[columnId]).toBeUndefined();
});

it('forwards the missing image model reason and appends project assets on a confirmed retry', async ({
  onTestFinished,
}) => {
  const execute = vi.fn<GenerationExecution>(async () => ({
    output: { kind: 'image', modelId: 'first-model', assetIds: ['frame'] },
  }));
  const s = await studio(execute);
  onTestFinished(s.close);
  const input = s.field('场景', 'text'),
    columnId = s.field('候选图', 'image');
  await s.invoke({
    op: 'configure',
    columnId,
    expectedLayoutRevision: s.layout().revision,
    settings: {
      kind: 'image',
      template: '拍摄 {{1}}',
      shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
      count: 1,
      inputColumnIds: [input],
    },
  });
  const r = s.records.write({
    kind: 'create',
    containerId: s.tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: { [input]: { value: '落日' } },
  });
  assert(r.kind === 'written');
  const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'sample' } }, null);
  assert(run.status === 'started');
  expect((await s.finish(run.batchId)).items).toEqual([
    { id: r.receipt.id, state: 'failed', reason: 'image_generation.model_not_configured' },
  ]);
  expect(execute).not.toHaveBeenCalled();
  expect(await s.gesture({ op: 'retry', batchId: run.batchId, rowIds: [r.receipt.id] })).toEqual(
    run
  );
  expect((await s.finish(run.batchId)).items[0]).toMatchObject({
    state: 'failed',
    reason: 'writeback_failed',
  });
  for (const id of ['frame', 'frame2']) {
    s.db
      .prepare("INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,?,'local',1)")
      .run(id, `asset:${id}`);
  }
  // 正式生成端口先发布到项目；只有成功写回的结果才属于这张表。
  registerGeneratedProjectAssets(s.db, s.projectId, ['frame', 'frame2']);
  const linked = () =>
    s.db
      .prepare(
        'SELECT asset_id FROM document_asset_links WHERE document_node_id=? ORDER BY asset_id'
      )
      .all(s.tableId);
  expect(linked()).toEqual([]);
  expect(await s.gesture({ op: 'retry', batchId: run.batchId, rowIds: [r.receipt.id] })).toEqual(
    run
  );
  expect((await s.finish(run.batchId)).items[0].state).toBe('completed');
  expect(execute).toHaveBeenCalledTimes(1);
  expect(linked()).toEqual([{ asset_id: 'frame' }]);
  expect(s.records.readCellSource(r.receipt.id, columnId)).toMatchObject({
    modelId: 'first-model',
  });
  execute.mockResolvedValueOnce({
    output: { kind: 'image', modelId: 'new-model', assetIds: ['frame2'] },
  });
  const more = await s.gesture({ op: 'submit', columnId, scope: { kind: 'all' } });
  assert(more.status === 'started');
  await s.finish(more.batchId);
  expect(s.records.readCellSource(r.receipt.id, columnId)).toMatchObject({ modelId: 'new-model' });
  expect(s.records.read(r.receipt.id)?.values[columnId]).toMatchObject({
    kind: 'assets',
    assetIds: ['frame', 'frame2'],
  });
  expect(linked()).toEqual([{ asset_id: 'frame' }, { asset_id: 'frame2' }]);
});

it('lists the target tag’s image fields through generation IPC and accepts their IDs in saved settings', async ({
  onTestFinished,
}) => {
  const execute = vi.fn<GenerationExecution>(async () => {
    throw new Error('读取或保存设置不应启动模型');
  });
  const s = await studio(execute);
  onTestFinished(s.close);
  const input = s.field('提示词', 'text');
  const output = s.field('结果图', 'image');
  const relation = s.field('角色', 'relation', s.tableId, s.otherId);
  s.field('角色说明', 'text', s.otherId);
  const choices = async () =>
    referenceImageFields.parse(await s.invoke({ op: 'listReferenceImageFields', columnId: relation }));

  expect(await choices()).toEqual([]);
  const portrait = s.field('定妆照', 'image', s.otherId);
  expect(await choices()).toEqual([{ id: portrait, name: '定妆照' }]);

  const { tableTagId } = readLayout(s.db, s.otherId);
  assert(tableTagId);
  // 旧设置可能指向还未绑定到布局的共享字段，读取时仍须按后端的校验范围返回名称。
  const concept = createSemanticFieldPort(s.db, s.projectId, tableTagId).create({
    name: '概念图', valueType: 'asset_refs',
  });
  const fields = await choices();
  expect(fields).toHaveLength(2);
  expect(fields).toEqual(expect.arrayContaining([
    { id: portrait, name: '定妆照' }, { id: concept.id, name: '概念图' },
  ]));
  const settings = {
    kind: 'image',
    shape: { kind: 'aspect_ratio', aspectRatio: '1:1' },
    count: 1,
    template: '{{1}}',
    inputColumnIds: [input],
    referenceColumnId: relation,
    referenceFieldId: concept.id,
  };
  await s.invoke({ op: 'configure', columnId: output, expectedLayoutRevision: s.layout().revision, settings });
  expect(s.layout().columns.find(column => column.columnId === output)?.generation?.settings).toEqual(settings);
  expect(execute).not.toHaveBeenCalled();
});

it('marks only shots using the changed reference image and separates settings changes from input changes', async ({
  onTestFinished,
}) => {
  const execute = vi.fn<GenerationExecution>(async () => ({
    output: { kind: 'image', modelId: 'image-model', assetIds: ['shot'] },
  }));
  const s = await studio(execute);
  onTestFinished(s.close);
  const input = s.field('提示词', 'text'),
    portrait = s.field('定妆照', 'image', s.otherId),
    actor = s.field('角色', 'relation', s.tableId, s.otherId),
    columnId = s.field('关键帧', 'image');
  for (const id of ['portrait1', 'portrait2', 'shot']) {
    s.db
      .prepare("INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,?,'local',1)")
      .run(id, `asset:${id}`);
    s.db
      .prepare('INSERT INTO document_asset_links(document_node_id,asset_id) VALUES (?,?)')
      .run(s.otherId, id);
  }
  const assets = (id: string) => ({ kind: 'assets' as const, assetIds: [id], selectedAssetId: id });
  const actors = ['a', 'b'].map(positionKey => {
    const r = s.records.write({
      kind: 'create',
      containerId: s.otherId,
      expectedRevision: 0,
      positionKey,
      cells: { [portrait]: { value: assets('portrait1') } },
    });
    assert(r.kind === 'written');
    return r.receipt;
  });
  const shots = actors.map(({ id }, i) => {
    const r = s.records.write({
      kind: 'create',
      containerId: s.tableId,
      expectedRevision: 0,
      positionKey: String(i),
      cells: {
        [input]: { value: '夜景' },
        [actor]: { value: { kind: 'relation', targets: [{ kind: 'record', id }] } },
      },
    });
    assert(r.kind === 'written');
    return r.receipt;
  });
  const settings = {
    kind: 'image',
    template: '绘制 {{1}}',
    shape: { kind: 'aspect_ratio', aspectRatio: '1:1' },
    count: 1,
    inputColumnIds: [input],
    referenceColumnId: actor,
    referenceFieldId: portrait,
  };
  const configure = (template: string) =>
    s.invoke({
      op: 'configure',
      columnId,
      expectedLayoutRevision: s.layout().revision,
      settings: { ...settings, template },
    });
  await configure(settings.template);
  const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'all' } });
  assert(run.status === 'started');
  expect((await s.finish(run.batchId)).items.every(i => i.state === 'completed')).toBe(true);
  expect(execute.mock.calls[0][1]).toMatchObject({ item: { referenceAssetIds: ['portrait1'] } });
  s.records.write({
    kind: 'set',
    id: actors[1].id,
    expectedRevision: actors[1].revision,
    cells: { [portrait]: { value: assets('portrait2') } },
  });
  const page = (offset: number) => s.invoke({ op: 'stale', columnId, offset, limit: 1 });
  expect(await page(0)).toEqual({ rows: [], nextOffset: 1 });
  expect(await page(1)).toEqual({
    rows: [{ rowId: shots[1].id, inputsChanged: true, settingsChanged: false }],
    nextOffset: null,
  });
  await configure('改为远景 {{1}}');
  expect(await page(0)).toMatchObject({
    rows: [{ rowId: shots[0].id, inputsChanged: false, settingsChanged: true }],
  });
  expect(execute).toHaveBeenCalledTimes(2);
});

it('creates the result field and its generation settings together and rolls both back for a missing input', async ({
  onTestFinished,
}) => {
  const s = await studio(async () => {
    throw new Error('建列不应启动模型');
  });
  onTestFinished(s.close);
  const input = s.field('输入', 'text');
  const create = (fields: string[]) =>
    changeColumn(s.db, s.projectId, {
      kind: 'create',
      containerId: s.tableId,
      name: '生成结果',
      type: 'text',
      viewId: null,
      expectedLayoutRevision: s.layout().revision,
      generation: { kind: 'text', template: '{{1}}', inputColumnIds: fields },
    });
  expect(create(['missing'])).toMatchObject({ ok: false, code: 'invalid_definition' });
  const result = create([input]);
  assert(result.ok);
  expect(s.layout().columns).toHaveLength(2);
  expect(
    s.layout().columns.find(c => c.columnId === result.result.columnId)?.generation
  ).toMatchObject({ settings: { kind: 'text', inputColumnIds: [input] } });
});

// 复选框、关联这类列的值拼进提示词没有意义，组装时会被跳过；写入口当场拒绝，调用方才知道这一列不起作用。
it('refuses non-text input columns when creating a generation column or saving its settings', async ({
  onTestFinished,
}) => {
  const s = await studio(async () => {
    throw new Error('保存设置不应启动模型');
  });
  onTestFinished(s.close);
  const done = s.field('完成', 'checkbox'),
    cover = s.field('封面', 'image'),
    brief = s.field('简介', 'text');
  const before = s.layout().columns.length;
  const created = changeColumn(s.db, s.projectId, {
    kind: 'create',
    containerId: s.tableId,
    name: '生成结果',
    type: 'text',
    viewId: null,
    expectedLayoutRevision: s.layout().revision,
    generation: { kind: 'text', template: '{{1}} {{2}}', inputColumnIds: [brief, done] },
  });
  assert(!created.ok);
  expect(created).toMatchObject({ code: 'invalid_definition' });
  expect(created.message).toContain('依据列「完成」是 checkbox 列');
  expect(created.message).toContain('text、select');
  // 拒绝时字段和设置一起回滚，不留半个生成列。
  expect(s.layout().columns).toHaveLength(before);

  const output = s.field('配图', 'image');
  const revision = s.layout().revision;
  await expect(
    s.invoke({
      op: 'configure',
      columnId: output,
      expectedLayoutRevision: revision,
      settings: {
        kind: 'image',
        template: '{{1}}',
        inputColumnIds: [cover],
        count: 1,
        shape: { kind: 'size', size: '1024x1024' },
      },
    })
  ).rejects.toThrow('图片列请作参考图');
  expect(s.layout().columns.find(c => c.columnId === output)?.generation).toBeUndefined();
  expect(s.layout().revision).toBe(revision);

  await s.invoke({
    op: 'configure',
    columnId: output,
    expectedLayoutRevision: revision,
    settings: {
      kind: 'image',
      template: '{{1}}',
      inputColumnIds: [brief],
      referenceColumnId: cover,
      count: 1,
      shape: { kind: 'size', size: '1024x1024' },
    },
  });
  expect(s.layout().columns.find(c => c.columnId === output)?.generation).toMatchObject({
    settings: { inputColumnIds: [brief], referenceColumnId: cover },
  });
});

it.for([false, true])(
  'keeps stopped work accessible until release, including repeated provider refusal: %s',
  async (refuse, { onTestFinished }) => {
    const gate = Promise.withResolvers<void>();
    const s = await studio(async () => {
      await gate.promise;
      if (refuse) return { failure: 'provider_rejected' };
      return { output: { kind: 'text', modelId: 'text-model', text: 'draft' } };
    });
    onTestFinished(s.close);
    const input = s.field('输入', 'text'),
      columnId = s.field('结果', 'text');
    await s.invoke({
      op: 'configure',
      columnId,
      expectedLayoutRevision: s.layout().revision,
      settings: { kind: 'text', template: '{{1}}', inputColumnIds: [input] },
    });
    const rows = Array.from({ length: 6 }, (_, i) => {
      const r = s.records.write({
        kind: 'create',
        containerId: s.tableId,
        expectedRevision: 0,
        positionKey: String(i),
        cells: { [input]: { value: 'a' } },
      });
      assert(r.kind === 'written');
      return r.receipt.id;
    });
    const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'all' } });
    assert(run.status === 'started');
    const { batchId } = run;
    await s.invoke({ op: 'cancelItem', batchId, rowId: rows[5] });
    expect(await s.invoke({ op: 'progress', batchId })).toMatchObject({
      items: expect.arrayContaining([{ id: rows[5], state: 'failed', reason: 'cancelled' }]),
    });
    await s.invoke({ op: 'stop', batchId });
    gate.resolve();
    const stopped = await s.finish(batchId);
    expect(stopped.state).toBe(refuse ? 'consecutive_failures' : 'stopped');
    expect(stopped.items.slice(0, 4)).toMatchObject(
      rows.slice(0, 4).map(id => ({ id, state: refuse ? 'failed' : 'completed' }))
    );
    expect(await s.invoke({ op: 'listRecoverable' })).toMatchObject([
      { batchId, progress: stopped, actions: { stop: false, resume: true, retry: true } },
    ]);
    expect(stopped.items.slice(4)).toEqual([
      { id: rows[4], state: 'not_started' },
      { id: rows[5], state: 'failed', reason: 'cancelled' },
    ]);
    expect(rows.filter(id => s.records.read(id)?.values[columnId] !== undefined)).toEqual(
      refuse ? [] : rows.slice(0, 4)
    );
    await s.invoke({ op: 'release', batchId });
    expect(await s.invoke({ op: 'listRecoverable' })).toEqual([]);
    await expect(s.invoke({ op: 'progress', batchId })).rejects.toThrow('没有这次生成记录');
  }
);

it('waits for an interrupted execution to settle on deactivation and discards its late output', async ({
  onTestFinished,
}) => {
  const aborted = Promise.withResolvers<void>();
  const output = Promise.withResolvers<void>();
  const s = await studio(async (_project, _work, _model, signal) => {
    signal.addEventListener('abort', () => aborted.resolve(), { once: true });
    await output.promise;
    return { output: { kind: 'text', modelId: 'fixture', text: '迟到的结果' } };
  });
  onTestFinished(s.close);
  const input = s.field('标题', 'text'),
    columnId = s.field('简介', 'text');
  await s.invoke({
    op: 'configure',
    columnId,
    expectedLayoutRevision: s.layout().revision,
    settings: { kind: 'text', template: '{{1}}', inputColumnIds: [input] },
  });
  const row = s.records.write({
    kind: 'create',
    containerId: s.tableId,
    expectedRevision: 0,
    positionKey: '1',
    cells: { [input]: { value: '海岸' } },
  });
  assert(row.kind === 'written');
  const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'sample' } });
  assert(run.status === 'started');
  let closed = false;
  const closing = s.deactivate().then(() => {
    closed = true;
  });
  await aborted.promise;
  expect(closed).toBe(false);
  output.resolve();
  await closing;
  expect(s.records.read(row.receipt.id)?.values[columnId]).toBeUndefined();
  await expect(s.invoke({ op: 'progress', batchId: run.batchId })).rejects.toThrow(
    '没有这次生成记录'
  );
});

it('copies generation inputs and self-related reference-image fields onto independent field IDs', async ({
  onTestFinished,
}) => {
  const s = await studio(async () => {
    throw new Error('复制设置不应启动模型');
  });
  onTestFinished(s.close);
  const input = s.field('题目', 'text'),
    portrait = s.field('参考', 'image'),
    ref = s.field('角色', 'relation', s.tableId, s.tableId),
    output = s.field('结果', 'image');
  await s.invoke({
    op: 'configure',
    columnId: output,
    expectedLayoutRevision: s.layout().revision,
    settings: {
      kind: 'image',
      shape: { kind: 'size', size: '1K' },
      count: 1,
      inputColumnIds: [input],
      template: '{{1}}',
      referenceColumnId: ref,
      referenceFieldId: portrait,
    },
  });
  const copy = await duplicateWorkspaceDocument({
    workspace: s.context.workspaceService,
    resolveProvider: createWorkspaceDocumentLifecycleProviderResolver({ db: s.db, ...s.context }),
    nodeId: s.tableId,
  });
  const [copiedInput, copiedPortrait, copiedRef, copiedOutput] = readLayout(
    s.db,
    copy.nodeId
  ).columns;
  expect(copiedInput.columnId).not.toBe(input);
  expect(copiedRef.targetTagId).toBe(copiedPortrait.tagId);
  expect(copiedOutput.generation?.settings).toMatchObject({
    inputColumnIds: [copiedInput.columnId],
    referenceColumnId: copiedRef.columnId,
    referenceFieldId: copiedPortrait.columnId,
  });
});

it('hands only file names from a file column to the model, never full local paths', async ({
  onTestFinished,
}) => {
  const prompts: string[] = [];
  const s = await studio(async (_project, work) => {
    prompts.push(work.item.prompt);
    return { output: { kind: 'text', modelId: 'fixture', text: '摘要' } };
  });
  onTestFinished(s.close);
  const files = s.field('附件', 'file'),
    columnId = s.field('摘要', 'text');
  await s.invoke({
    op: 'configure',
    columnId,
    expectedLayoutRevision: s.layout().revision,
    settings: { kind: 'text', template: '整理：{{1}}', inputColumnIds: [files] },
  });
  const written = s.records.write({
    kind: 'create',
    containerId: s.tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: {
      [files]: {
        value: {
          kind: 'files',
          locators: [
            formatHostFileLocator('/Users/me/合同/报价单.pdf'),
            formatHostFileLocator('/Users/me/素材'),
          ],
        },
      },
    },
  });
  assert(written.kind === 'written');
  const trial = await s.gesture({ op: 'submit', columnId, scope: { kind: 'sample' } });
  assert(trial.status === 'started');
  await s.finish(trial.batchId);
  expect(prompts).toEqual(['整理：报价单.pdf、素材']);
});

it('generates from a row image alone when the image column is the reference and no input column is chosen', async ({
  onTestFinished,
}) => {
  const execute = vi.fn<GenerationExecution>(async () => ({
    output: { kind: 'image', modelId: 'image-model', assetIds: ['watercolor'] },
  }));
  const s = await studio(execute);
  onTestFinished(s.close);
  const cover = s.field('封面', 'image'),
    columnId = s.field('水彩图', 'image');
  for (const id of ['cover1', 'watercolor'])
    s.db
      .prepare("INSERT INTO assets(id,uri,storage_status,created_at) VALUES (?,?,'local',1)")
      .run(id, `asset:${id}`);
  s.db
    .prepare('INSERT INTO document_asset_links(document_node_id,asset_id) VALUES (?,?)')
    .run(s.tableId, 'cover1');
  registerGeneratedProjectAssets(s.db, s.projectId, ['watercolor']);
  const written = s.records.write({
    kind: 'create',
    containerId: s.tableId,
    expectedRevision: 0,
    positionKey: 'a',
    cells: { [cover]: { value: { kind: 'assets', assetIds: ['cover1'], selectedAssetId: 'cover1' } } },
  });
  assert(written.kind === 'written');
  // 从图片列头建图片生成列时依据列为空，这一列只作参考图。
  await s.invoke({
    op: 'configure',
    columnId,
    expectedLayoutRevision: s.layout().revision,
    settings: {
      kind: 'image',
      template: '改成水彩风格',
      inputColumnIds: [],
      shape: { kind: 'aspect_ratio', aspectRatio: '1:1' },
      count: 1,
      referenceColumnId: cover,
    },
  });
  const run = await s.gesture({ op: 'submit', columnId, scope: { kind: 'all' } });
  assert(run.status === 'started');
  expect((await s.finish(run.batchId)).items).toEqual([{ id: written.receipt.id, state: 'completed' }]);
  expect(execute.mock.calls[0][1]).toMatchObject({
    item: { prompt: '改成水彩风格', referenceAssetIds: ['cover1'] },
  });
});
