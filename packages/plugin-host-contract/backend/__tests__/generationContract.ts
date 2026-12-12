import { expect, it, vi } from 'vitest';
import type { GenerationExecution } from '../generation/runtime';
import type { GenerationContractDriver } from '../generation/testRuntime';
import type { GenerationStart, PluginGenerationRequest } from '../pluginGeneration';

const textRequest = { projectId: 'project', kind: 'text', maxConcurrency: 2,
  items: ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id, prompt: id })) } satisfies PluginGenerationRequest;
function generationRequest(kind: 'text' | 'image', ids: readonly string[], maxConcurrency: number): PluginGenerationRequest {
  const items = ids.map(id => ({ id, prompt: 'draft' }));
  const batch = { projectId: 'project', maxConcurrency };
  return kind === 'text' ? { ...batch, kind, items } : {
    ...batch, kind, items: items.map(item => ({ ...item, count: 2, shape: { kind: 'size', size: '2K' } })),
  };
}
function started(result: GenerationStart) {
  if (result.status !== 'started') throw new Error(result.status);
  return result.batch;
}
export function defineGenerationContract(create: (execute: GenerationExecution) => GenerationContractDriver) {
  it('六项以两个并发生成，一项失败后只确认和重试所选项', async () => {
    const releases = new Map<string, () => void>();
    const saved: string[] = [];
    const calls: string[] = [];
    let fail = true;
    const driver = create(async (_p, { item }, modelId) => {
      calls.push(item.id);
      await new Promise<void>(resolve => releases.set(item.id, resolve));
      return fail && item.id === 'c' ? { failure: 'network' } : { output: { kind: 'text', modelId, text: item.prompt } };
    });
    const batch = started(await driver.invoke(e => driver.submit(e, textRequest, id => { saved.push(id); }), 'model'));
    for (const pair of [['a', 'b'], ['c', 'd'], ['e', 'f']]) {
      await vi.waitFor(() => expect(batch.progress().items.filter(i => i.state === 'running').map(i => i.id)).toEqual(pair));
      pair.forEach(id => releases.get(id)?.());
    }
    await batch.settled();
    expect(saved).toEqual(['a', 'b', 'd', 'e', 'f']);
    expect(batch.progress().items[2]).toEqual({ id: 'c', state: 'failed', reason: 'network' });
    expect(await batch.retry({}, ['c'])).toEqual({ status: 'user_interface_required' });
    expect(await driver.invoke(e => batch.retry(e, ['c']), false)).toEqual({ status: 'cancelled' });
    fail = false;
    started(await driver.invoke(e => batch.retry(e, ['c']), 'model'));
    releases.get('c')?.();
    await batch.settled();
    expect(calls).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'c']);
    expect(saved).toHaveLength(6);
    expect(driver.summaries.map(s => s.itemCount)).toEqual([6, 1, 1]);
  });
  it('命令、无人值守事件与取消确认不调用模型；图片缺配置返回稳定原因', async () => {
    const model = vi.fn<GenerationExecution>();
    const driver = create(model);
    const request = { projectId: 'project', kind: 'image', maxConcurrency: 1,
      items: [{ id: 'a', prompt: 'cover', count: 2, shape: { kind: 'size', size: '2K' } }] } satisfies PluginGenerationRequest;
    for (const event of [undefined, { rendererSessionId: 'fake' }])
      expect(await driver.submit(event, request, vi.fn())).toEqual({ status: 'user_interface_required' });
    expect(driver.summaries).toHaveLength(0);
    expect(await driver.invoke(e => driver.submit(e, request, vi.fn()), false)).toEqual({ status: 'cancelled' });
    const batch = started(await driver.invoke(e => driver.submit(e, request, vi.fn()), null));
    await batch.settled();
    expect(batch.progress().items[0]).toMatchObject({ reason: 'image_generation.model_not_configured' });
    expect(driver.summaries[0]).toMatchObject({ projectId: 'project', kind: 'image', itemCount: 1, imageCount: 2 });
    expect(model).not.toHaveBeenCalled();
  });
  it.each(['text', 'image'] as const)('%s · 停止时四项已写回、四项在途，继续只派发最后两项', async kind => {
    const ids = Array.from({ length: 10 }, (_, index) => String(index + 1));
    const request = generationRequest(kind, ids, 4);
    const calls: string[] = [];
    const responses = new Map<string, () => void>();
    const driver = create(async (_project, work, modelId, signal) => {
      const { id } = work.item;
      calls.push(id);
      await new Promise<void>(resolve => responses.set(id, resolve));
      expect(signal.aborted).toBe(false);
      return { output: work.kind === 'text' ? { kind: 'text', text: id, modelId }
        : { kind: 'image', assetIds: [`${id}-1`, `${id}-2`], modelId } };
    });
    const saved: string[] = [];
    let finishWrite: (() => void) | undefined;
    const batch = started(await driver.invoke(event => driver.submit(event, request, async (id, output) => {
      expect(output.kind).toBe(kind);
      if (id === '8') await new Promise<void>(resolve => { finishWrite = resolve; });
      saved.push(id);
    }), 'model'));
    ids.slice(0, 4).forEach(id => responses.get(id)?.());
    await vi.waitFor(() => expect(calls).toEqual(ids.slice(0, 8)));
    expect(saved).toEqual(ids.slice(0, 4));
    batch.stop();
    batch.stop();
    expect(batch.progress()).toMatchObject({ state: 'stopping', inFlightCount: 4 });
    expect(batch.progress().items.slice(8)).toEqual(ids.slice(8).map(id => ({ id, state: 'not_started' })));
    expect(await driver.invoke(event => batch.resume(event), 'model')).toEqual({ status: 'invalid_request' });
    ids.slice(4, 8).forEach(id => responses.get(id)?.());
    await vi.waitFor(() => expect(batch.progress()).toMatchObject({ state: 'stopping', inFlightCount: 1 }));
    expect(saved).toEqual(ids.slice(0, 7));
    finishWrite?.();
    await batch.settled();
    expect(batch.progress()).toMatchObject({ state: 'stopped', inFlightCount: 0 });
    expect(batch.progress().items.filter(item => item.state === 'completed').map(item => item.id)).toEqual(ids.slice(0, 8));
    expect(saved).toEqual(ids.slice(0, 8));
    expect(await batch.resume({})).toEqual({ status: 'user_interface_required' });
    expect(await driver.invoke(event => batch.retry(event, ['9']), 'model')).toEqual({ status: 'invalid_request' });
    expect(await driver.invoke(event => batch.resume(event), false)).toEqual({ status: 'cancelled' });
    expect(calls).toEqual(ids.slice(0, 8));
    started(await driver.invoke(event => batch.resume(event), 'model'));
    expect(driver.summaries.map(s => s.itemCount)).toEqual([10, 2, 2]);
    expect(driver.summaries[2].imageCount).toBe(kind === 'image' ? 4 : 0);
    ids.slice(8).forEach(id => responses.get(id)?.());
    await batch.settled();
    expect(batch.progress().state).toBe('finished');
    expect(calls).toEqual(ids);
    expect(saved).toEqual(ids);
  });

  it.each(['text', 'image'] as const)('%s · 在途失败保留原因，停止尚未派发的重试后仍可分别继续与重试', async kind => {
    const calls: string[] = [];
    const responses = new Map<string, () => void>();
    const driver = create(async (_project, { item }, modelId) => {
      calls.push(item.id);
      await new Promise<void>(resolve => responses.set(item.id, resolve));
      if (['a', 'b'].includes(item.id) && calls.filter(id => id === item.id).length === 1) return { failure: 'network' };
      return { output: kind === 'text' ? { kind, text: item.id, modelId } : { kind, assetIds: [`${item.id}-1`, `${item.id}-2`], modelId } };
    });
    const request = generationRequest(kind, ['a', 'b', 'c'], 1);
    const batch = started(await driver.invoke(event => driver.submit(event, request, vi.fn()), 'model'));
    responses.get('a')?.();
    await vi.waitFor(() => expect(calls).toEqual(['a', 'b']));
    batch.stop();
    responses.get('b')?.();
    await batch.settled();
    const failure = (id: string) => ({ id, state: 'failed', reason: 'network' });
    expect(batch.progress().items).toEqual([failure('a'), failure('b'), { id: 'c', state: 'not_started' }]);
    started(await driver.invoke(event => batch.retry(event, ['a', 'b']), 'model'));
    batch.stop();
    responses.get('a')?.();
    await batch.settled();
    expect(batch.progress().items[1]).toEqual(failure('b'));
    started(await driver.invoke(event => batch.resume(event), 'model'));
    responses.get('c')?.();
    await batch.settled();
    expect(batch.progress().items[1]).toEqual(failure('b'));
    started(await driver.invoke(event => batch.retry(event, ['b']), 'model'));
    responses.get('b')?.();
    await batch.settled();
    expect(calls).toEqual(['a', 'b', 'a', 'c', 'b']);
    expect(batch.progress().items.every(item => item.state === 'completed')).toBe(true);
  });

  it('取消单项和生命周期中止仍会取消在途请求，保留已写回的结果', async () => {
    const saved: string[] = [];
    const cancelled: string[] = [];
    const driver = create(async (_project, { item }, modelId, signal) => {
      if (item.id !== 'a') await new Promise<void>(resolve => signal.addEventListener('abort', () => { cancelled.push(item.id); resolve(); }, { once: true }));
      return { output: { kind: 'text', modelId, text: item.id } };
    });
    const batch = started(await driver.invoke(e => driver.submit(e, textRequest, id => { saved.push(id); }), 'model'));
    await vi.waitFor(() => expect(saved).toEqual(['a']));
    batch.cancelItem('b');
    await vi.waitFor(() => expect(batch.progress().items[1]).toMatchObject({ reason: 'cancelled' }));
    batch.abort();
    await batch.settled();
    expect(batch.progress().state).toBe('stopped');
    expect(saved).toEqual(['a']);
    expect(cancelled).toContain('b');
    expect(batch.progress().items.slice(1).every(i => i.state === 'failed' && i.reason === 'cancelled')).toBe(true);
  });
  it('取消后迟到的模型响应不会写回，重新确认后只写入新响应', async () => {
    let finish: ((text: string) => void) | undefined;
    const execute = vi.fn<GenerationExecution>(async (_p, _work, modelId) => ({ output: { kind: 'text', modelId,
      text: await new Promise<string>(resolve => { finish = resolve; }) } }));
    const driver = create(execute);
    const writeback = vi.fn();
    const request = { ...textRequest, items: [{ id: 'a', prompt: 'draft' }] };
    const batch = started(await driver.invoke(e => driver.submit(e, request, writeback), 'model'));
    batch.cancelItem('a');
    finish?.('cancelled output');
    await batch.settled();
    expect(writeback).not.toHaveBeenCalled();
    started(await driver.invoke(e => batch.retry(e, ['a']), 'next-model'));
    finish?.('new output');
    await batch.settled();
    expect(execute).toHaveBeenCalledTimes(2);
    expect(writeback.mock.calls).toEqual([['a', { kind: 'text', modelId: 'next-model', text: 'new output' }]]);
  });
  it('连续三次失败中止在途模型，取消排队项', async () => {
    const execute = vi.fn<GenerationExecution>(async (_project, { item }, modelId, signal) => {
      if (item.id !== 'a') return { failure: 'provider_rejected' };
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
      return { output: { kind: 'text', text: 'late', modelId } };
    });
    const driver = create(execute);
    const writeback = vi.fn();
    const batch = started(await driver.invoke(e => driver.submit(e, textRequest, writeback), 'model'));
    await batch.settled();
    expect(batch.progress().state).toBe('consecutive_failures');
    expect(batch.progress().items.map(item => item.state === 'failed' && item.reason)).toEqual([
      'cancelled', 'provider_rejected', 'provider_rejected', 'provider_rejected', 'cancelled', 'cancelled',
    ]);
    expect(execute).toHaveBeenCalledTimes(4);
    expect(writeback).not.toHaveBeenCalled();
  });
  it('结果已生成但写回失败时，只重试写回，保留插件给的原始项 ID', async () => {
    const execute = vi.fn<GenerationExecution>(async (_p, _work, modelId) => ({ output: { kind: 'text', modelId, text: 'generated' } }));
    const driver = create(execute);
    const id = ' a ';
    const writeback = vi.fn().mockRejectedValueOnce(new Error('write conflict')).mockResolvedValue(undefined);
    const batch = started(await driver.invoke(e => driver.submit(e, { ...textRequest, items: [{ id, prompt: 'draft' }] }, writeback), 'model'));
    await batch.settled();
    expect(batch.progress().items).toEqual([{ id, state: 'failed', reason: 'writeback_failed' }]);
    started(await driver.invoke(e => batch.retry(e, [id]), 'next-model'));
    await batch.settled();
    expect(batch.progress().items).toEqual([{ id, state: 'completed' }]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(writeback.mock.calls).toEqual([[id, { kind: 'text', modelId: 'model', text: 'generated' }], [id, { kind: 'text', modelId: 'model', text: 'generated' }]]);
  });
}
