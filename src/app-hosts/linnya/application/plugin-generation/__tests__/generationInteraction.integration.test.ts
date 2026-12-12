import { expect, it, vi } from 'vitest';
import { defineGenerationContract } from '@linnya/plugin-host-contract/backend/__tests__/generationContract';
import type { GenerationExecution, GenerationSummary } from '@linnya/plugin-host-contract/backend/generation/runtime';
import type { GenerationStart } from '@linnya/plugin-host-contract/backend/pluginGeneration';
import { GENERATION_BEGIN_CHANNEL, GENERATION_DECIDE_CHANNEL, GenerationDecisionSchema } from '@app/schemas';
import { buildGenerationPreloadApi } from 'src/electron-main/preload/modules/generation-preload';
import { submitPluginGeneration } from 'src/plugin-sdk/backend/pluginGeneration';
import { createGenerationInteraction } from '../orchestration/generationInteraction';

function input() { return { pluginId: 'fixture', pluginName: 'Fixture', sessionId: 'window', event: {}, signal: new AbortController().signal }; }

defineGenerationContract(execute => {
  const interaction = createGenerationInteraction(execute, () => 'Target', () => true);
  const summaries: GenerationSummary[] = [];
  return { summaries, submit: submitPluginGeneration, async invoke(action, model) {
    const origin = input();
    let outcome: GenerationStart | undefined;
    const preload = buildGenerationPreloadApi({ async invoke(channel, raw) {
      if (channel === GENERATION_DECIDE_CHANNEL) return interaction.decide(origin.sessionId, GenerationDecisionSchema.parse(raw));
      if (channel !== GENERATION_BEGIN_CHANNEL) throw new Error(channel);
      return interaction.begin(origin, async () => {
        outcome = await action(origin.event);
        return { success: true, data: outcome.status };
      });
    } }, () => true);
    preload.installGenerationConfirmation(async (prompt, confirmUserAction) => {
      expect(prompt.pluginName).toBe('Fixture');
      expect(prompt.projectName).toBe('Target');
      summaries.push({ ...prompt, projectId: 'project' });
      return model === false || !confirmUserAction() ? null : { modelId: model };
    });
    await preload.invokePluginGeneration('fixture', 'generate', {});
    if (!outcome) throw new Error('missing handler result');
    return outcome;
  } };
});

it('确认只能由原窗口结算一次；旧事件不能再次提交，重复确认只写回一次', async () => {
  const execute = vi.fn(async () => ({ output: { kind: 'text' as const, modelId: 'model', text: 'generated' } }));
  const host = createGenerationInteraction(execute, () => 'Target', () => true);
  const origin = input();
  const saved = vi.fn();
  const request = { projectId: 'project', kind: 'text' as const, items: [{ id: '1', prompt: 'initial' }], maxConcurrency: 1 };
  const reply = await host.begin(origin, async () => {
    const start = await submitPluginGeneration(origin.event, request, saved);
    if (start.status === 'started') await start.batch.settled();
    return start.status;
  });
  if (reply.stage !== 'confirm') throw new Error('expected confirmation');
  request.items[0].prompt = 'replacement';
  expect(await submitPluginGeneration(origin.event, request, saved)).toEqual({ status: 'user_interface_required' });
  const decision = { id: reply.id, answer: { modelId: 'model' } };
  await expect(host.decide('other-window', decision)).rejects.toThrow('unavailable');
  expect(execute).not.toHaveBeenCalled();
  const first = host.decide(origin.sessionId, decision);
  await expect(host.decide(origin.sessionId, decision)).rejects.toThrow('unavailable');
  await expect(first).resolves.toEqual({ stage: 'result', value: 'started' });
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute).toHaveBeenCalledWith('project', { kind: 'text', item: { id: '1', prompt: 'initial' } }, 'model', expect.any(AbortSignal));
  expect(saved).toHaveBeenCalledTimes(1);
});

it('页面自动任务不能弹框；生成按钮也不能替换 Host 的确认处理器', async () => {
  const invoke = vi.fn();
  const present = vi.fn();
  const preload = buildGenerationPreloadApi({ invoke }, () => false);
  preload.installGenerationConfirmation(present);
  expect(() => preload.installGenerationConfirmation(vi.fn())).toThrow('already_installed');
  expect(await preload.invokePluginGeneration('fixture', 'generate', {})).toEqual({ success: false, error: 'user_interface_required' });
  expect(invoke).not.toHaveBeenCalled();
  expect(present).not.toHaveBeenCalled();
});

it.each(['close', 'disable'])('等待确认时原窗口关闭或插件停用，旧答复不能启动模型（%s）', async change => {
  const execute = vi.fn();
  const controller = new AbortController();
  const origin = { ...input(), signal: controller.signal };
  let enabled = true;
  const host = createGenerationInteraction(execute, () => 'Target', () => enabled);
  const done = vi.fn();
  const reply = await host.begin(origin, async () => {
    const result = await submitPluginGeneration(origin.event, { kind: 'text', projectId: 'project',
      maxConcurrency: 1, items: [{ id: 'one', prompt: 'draft' }] }, vi.fn());
    done(result.status);
    return result.status;
  });
  if (reply.stage !== 'confirm') throw new Error('expected confirmation');
  const answer = { id: reply.id, answer: { modelId: 'model' } };
  if (change === 'close') {
    controller.abort();
    await expect(host.decide(origin.sessionId, answer)).rejects.toThrow('unavailable');
  } else {
    enabled = false;
    expect(await host.decide(origin.sessionId, answer)).toEqual({ stage: 'result', value: 'cancelled' });
  }
  await vi.waitFor(() => expect(done).toHaveBeenCalledWith('cancelled'));
  expect(execute).not.toHaveBeenCalled();
});

it('手动停止等待结果时宿主撤销作用域，仍中断在途项并丢弃迟到响应', async () => {
  const controller = new AbortController();
  const origin = { ...input(), signal: controller.signal };
  const execute = vi.fn<GenerationExecution>(async (_project, _work, modelId, signal) => {
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    return { output: { kind: 'text', modelId, text: 'late' } };
  });
  const writeback = vi.fn();
  const host = createGenerationInteraction(execute, () => 'Target', () => true);
  const prompt = await host.begin(origin, async () => {
    const start = await submitPluginGeneration(origin.event, { kind: 'text', projectId: 'project', maxConcurrency: 1,
      items: [{ id: 'one', prompt: 'draft' }] }, writeback);
    if (start.status !== 'started') throw new Error(start.status);
    start.batch.stop();
    expect(start.batch.progress()).toMatchObject({ state: 'stopping', inFlightCount: 1 });
    controller.abort();
    await start.batch.settled();
    return start.batch.progress();
  });
  if (prompt.stage !== 'confirm') throw new Error('应先确认本次请求');
  expect(await host.decide(origin.sessionId, { id: prompt.id, answer: { modelId: 'model' } })).toEqual({
    stage: 'result', value: { state: 'stopped', inFlightCount: 0, items: [{ id: 'one', state: 'failed', reason: 'cancelled' }] },
  });
  expect(writeback).not.toHaveBeenCalled();
});
