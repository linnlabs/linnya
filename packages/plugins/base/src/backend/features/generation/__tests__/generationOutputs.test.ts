import assert from 'node:assert/strict';
import type { GenerationWork } from '@linnya/plugin-host-contract/backend/generation/runtime';
import { createGenerationTestRuntime } from '@linnya/plugin-host-contract/backend/generation/testRuntime';
import { createSemanticRecordTestRuntime } from '@linnya/plugin-host-contract/backend/semanticRecordTestRuntime';
import type { GenerationStart } from '@plugin/backend/pluginGeneration';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import { afterEach, expect, it, vi } from 'vitest';
import type { BaseColumnTypeId } from '../../../../shared/definitions/columnTypes';
import {
  generationProgress,
  generationStart,
} from '../../../../shared/features/generation/messages';
import * as content from '../../baseDocument/content';
import { projectFields } from '../../columnManagement/projection';
import { baseColumnTypes } from '../../columnTypes';
import { generationBatches } from '../batches';

afterEach(() => vi.restoreAllMocks());

function fixture(
  type: BaseColumnTypeId,
  inputs: {
    readonly extra: readonly { readonly columnId: string; readonly type: BaseColumnTypeId }[];
    readonly template: string;
    readonly retryText?: string;
  } = { extra: [], template: '{{1}}' }
) {
  const containerId = 'table',
    columnId = 'result';
  const records = createSemanticRecordTestRuntime({
    projectId: 'project',
    documents: [{ id: containerId, revision: 1, inTrash: false, container: true }],
  });
  // 只替换布局读取和事务外壳。列投影、批次调度、写回与来源均走正式实现或宿主合同夹具。
  const db: PluginSqliteDatabasePort = {
    prepare: vi.fn(),
    exec: vi.fn(),
    transaction: fn => ({ immediate: fn, deferred: fn }),
  };
  vi.spyOn(content, 'readLayout').mockImplementation(() =>
    projectFields(
      {
        formatVersion: 2,
        revision: 1,
        views: [],
        columns: [
          { columnId: 'input', type: 'text' },
          ...inputs.extra,
          {
            columnId,
            type,
            tagId: 'tag',
            generation: {
              revision: 1,
              settings: {
                kind: 'text',
                template: inputs.template,
                inputColumnIds: ['input', ...inputs.extra.map(c => c.columnId)],
              },
            },
            ...(type === 'rating' && { settings: { ratingMax: 8 } }),
          },
        ],
      },
      () => ({ id: columnId, name: '结果', valueType: baseColumnTypes[type].storage, options: [] })
    )
  );

  let releaseFirstRound: () => void;
  const firstRound = new Promise<void>(resolve => {
    releaseFirstRound = resolve;
  });
  const works: GenerationWork[] = [];
  const host = createGenerationTestRuntime(async (_project, work, modelId) => {
    works.push(work);
    await firstRound;
    return {
      output: {
        kind: 'text',
        modelId,
        text: modelId === 'retry' ? (inputs.retryText ?? 'new@example.org') : work.item.prompt,
      },
    };
  });
  let submitted: GenerationStart = { status: 'invalid_request' };
  const batches = generationBatches(
    async (...args) => (submitted = await host.submit(...args)),
    () => {}
  );
  function add(
    input: string,
    previous?: number,
    extraCells: Readonly<Record<string, { value: boolean | string }>> = {}
  ) {
    const result = records.write({
      kind: 'create',
      expectedRevision: 0,
      containerId,
      positionKey: input,
      cells: {
        input: { value: input },
        ...extraCells,
        ...(previous !== undefined && { result: { value: previous } }),
      },
    });
    assert(result.kind === 'written');
    return result.receipt.id;
  }
  let batchId: string;
  async function run(
    scope:
      | { kind: 'all' }
      | { kind: 'regenerateCell'; rowId: string }
      | { op: 'resume' }
      | { op: 'retry'; rowIds: string[] },
    stopAfterDispatch = false
  ) {
    const result = await host.invoke(
      async event => {
        const start = generationStart.parse(
          'op' in scope
            ? await batches.control(db, event, { ...scope, containerId, batchId })
            : await batches.start(db, 'project', records, event, {
                op: 'submit',
                containerId,
                columnId,
                scope,
              })
        );
        assert(start.status === 'started');
        batchId = start.batchId;
        return submitted;
      },
      'op' in scope && scope.op === 'retry' ? 'retry' : 'first'
    );
    assert(result.status === 'started');
    // 在首批四个请求返回之前停止，确保其余行处于未派发状态。
    if (stopAfterDispatch) await batches.control(db, {}, { op: 'stop', containerId, batchId });
    releaseFirstRound();
    await result.batch.settled();
    return generationProgress.parse(
      await batches.control(db, {}, { op: 'progress', containerId, batchId })
    );
  }
  return { add, records, run, host, works, close: batches.close };
}

it.for([
  ['currency', '¥1,234.50', 1234.5],
  ['percent', '25%', 0.25],
  ['percent', '0.25', 0.25],
  ['rating', '7/8', 7],
  ['rating', '0', 0],
  ['phone', '  021-6888 1234  ', '021-6888 1234'],
  ['email', '  Ann@example.org ', 'Ann@example.org'],
  ['color', '#abc, rgb(31,111,235)', '#AABBCC, #1F6FEB'],
] as const)(
  '将生成的 %s 按本列规则存储并登记来源',
  async ([type, raw, value], { onTestFinished }) => {
    const s = fixture(type);
    onTestFinished(s.close);
    const id = s.add(raw);
    expect((await s.run({ kind: 'all' })).items).toEqual([{ id, state: 'completed' }]);
    expect(s.records.read(id)?.values.result).toBe(value);
    expect(s.records.readCellSource(id, 'result')).toMatchObject({
      kind: 'generation',
      modelId: 'first',
    });
  }
);

it('重新生成超过列上限的评分时保留该格旧值、来源和版本并说明范围', async ({ onTestFinished }) => {
  const s = fixture('rating');
  onTestFinished(s.close);
  const id = s.add('9', 5);
  const before = s.records.read(id),
    source = s.records.readCellSource(id, 'result');
  const progress = await s.run({ kind: 'regenerateCell', rowId: id });
  expect(progress.items).toMatchObject([
    { id, state: 'failed', message: expect.stringContaining('0 到 8') },
  ]);
  expect(s.records.read(id)).toEqual(before);
  expect(s.records.readCellSource(id, 'result')).toEqual(source);
});

it('连续无效的邮箱不阻断后续行，重试只重新生成指定的失败格', async ({ onTestFinished }) => {
  const s = fixture('email');
  onTestFinished(s.close);
  // 连续失败数超过宿主停批阈值，最后一行排在首轮四个并发请求之后。
  const bad = ['a', 'b', 'c', 'd', 'e'].map(input => s.add(input));
  const good = s.add('valid@example.org');
  const first = await s.run({ kind: 'all' });
  expect(first.state).toBe('finished');
  expect(first.items).toMatchObject([
    ...bad.map(id => ({
      id,
      state: 'failed',
      reason: 'invalid_response',
      message: expect.stringContaining('邮箱'),
    })),
    { id: good, state: 'completed' },
  ]);
  for (const id of bad) {
    expect(s.records.read(id)?.values.result).toBeUndefined();
    expect(s.records.readCellSource(id, 'result')).toBeNull();
  }
  expect(s.records.read(good)?.values.result).toBe('valid@example.org');
  const retried = await s.run({ op: 'retry', rowIds: [bad[0]] });
  expect(s.host.summaries.map(item => item.itemCount)).toEqual([6, 1]);
  expect(retried.items).toEqual([{ id: bad[0], state: 'completed' }, ...first.items.slice(1)]);
  expect(s.records.read(bad[0])?.values.result).toBe('new@example.org');
  expect(s.records.readCellSource(bad[0], 'result')).toMatchObject({ modelId: 'retry' });
});

it('手动停止后先重试校验失败的格子，仍能继续尚未派发的行', async ({ onTestFinished }) => {
  const s = fixture('email');
  onTestFinished(s.close);
  const bad = s.add('a');
  for (const name of ['b', 'c', 'd']) s.add(`${name}@example.org`);
  const last = s.add('e@example.org');
  const stopped = await s.run({ kind: 'all' }, true);
  expect(stopped.items[0]).toMatchObject({ id: bad, state: 'failed' });
  expect(stopped.items[4]).toEqual({ id: last, state: 'not_started' });
  const retried = await s.run({ op: 'retry', rowIds: [bad] });
  expect(retried.state).toBe('stopped');
  expect(retried.items[0]).toEqual({ id: bad, state: 'completed' });
  const resumed = await s.run({ op: 'resume' });
  expect(resumed.state).toBe('finished');
  expect(resumed.items).toEqual(stopped.items.map(({ id }) => ({ id, state: 'completed' })));
  expect(s.records.read(last)?.values.result).toBe('e@example.org');
  expect(s.host.summaries.map(item => item.itemCount)).toEqual([5, 1, 1]);
});

it('旧设置里的复选框依据列不进提示词，文字类依据列照常进入', async ({ onTestFinished }) => {
  // 模拟改规则前保存的设置：依据列里混有复选框；测试模型原样回显提示词。
  const s = fixture('text', {
    extra: [
      { columnId: 'done', type: 'checkbox' },
      { columnId: 'link', type: 'url' },
    ],
    template: '标题：{{1}}；完成：{{2}}',
  });
  onTestFinished(s.close);
  const id = s.add('苹果', undefined, {
    done: { value: true },
    link: { value: 'https://example.org/apple' },
  });
  expect((await s.run({ kind: 'all' })).items).toEqual([{ id, state: 'completed' }]);
  const prompt = s.records.read(id)?.values.result;
  expect(prompt).toBe('标题：苹果；完成：\nhttps://example.org/apple');
  expect(prompt).not.toContain('true');
});

it('评分列把列名和接受范围作为固定说明发给模型，失败后只重试一格时说明仍在', async ({ onTestFinished }) => {
  const s = fixture('rating', { extra: [], template: '{{1}}', retryText: '7' });
  onTestFinished(s.close);
  const invalid = s.add('9');
  const valid = s.add('8');
  const first = await s.run({ kind: 'all' });
  expect(first.items).toHaveLength(2);
  expect(first.items).toEqual(expect.arrayContaining([
    expect.objectContaining({
      id: invalid, state: 'failed', reason: 'invalid_response', message: expect.stringContaining('0 到 8'),
    }),
    { id: valid, state: 'completed' },
  ]));
  const initial = s.works.slice(0, 2);
  expect(initial).toHaveLength(2);
  for (const work of initial) {
    expect(work.kind).toBe('text');
    if (work.kind !== 'text') throw new Error('应为文字生成');
    expect(work.instructions).toContain('结果');
    expect(work.instructions).toContain('0 到 8');
  }
  const failedWork = initial.find(work => work.item.id === invalid);
  if (!failedWork || failedWork.kind !== 'text') throw new Error('未收到失败格的请求');
  expect(failedWork.item.prompt).toBe('9');
  const retried = await s.run({ op: 'retry', rowIds: [invalid] });
  expect(retried.items).toEqual(expect.arrayContaining([
    { id: invalid, state: 'completed' },
    { id: valid, state: 'completed' },
  ]));
  const retryWorks = s.works.slice(2);
  expect(retryWorks).toHaveLength(1);
  const retryWork = retryWorks[0];
  expect(retryWork.kind).toBe('text');
  if (retryWork.kind !== 'text') throw new Error('应为文字生成');
  expect(retryWork.instructions).toBe(failedWork.instructions);
  expect(retryWork.item.prompt).toBe('9');
});
