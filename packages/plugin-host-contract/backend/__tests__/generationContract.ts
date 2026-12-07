import { expect, it, vi } from 'vitest';
import type { GenerationExecution } from '../generation/runtime';
import type { GenerationContractDriver } from '../generation/testRuntime';
import type { GenerationStart, PluginGenerationRequest } from '../pluginGeneration';

const textRequest = { projectId: 'project', kind: 'text', maxConcurrency: 2,
  items: ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id, prompt: id })) } satisfies PluginGenerationRequest;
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
  it('取消单项和停止整批时向在途请求传递取消，保留已写回的结果', async () => {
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
    batch.stop();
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
  it('连续三次失败停止剩余项', async () => {
    const execute = vi.fn<GenerationExecution>(async () => ({ failure: 'provider_rejected' }));
    const driver = create(execute);
    const batch = started(await driver.invoke(e => driver.submit(e, { ...textRequest, maxConcurrency: 1 }, vi.fn()), 'model'));
    await batch.settled();
    expect(batch.progress().state).toBe('consecutive_failures');
    expect(execute).toHaveBeenCalledTimes(3);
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
