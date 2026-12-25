import { afterEach, describe, expect, it } from 'vitest';
import type { CanonicalLlmUsage, RuntimeEvent } from '@linnlabs/linnkit/contracts';
import { createProjectLifecycle } from 'src/domains/projects';
import { defaultTokenizerPort } from 'src/app-hosts/linnya/adapters/runtime-assembly/defaultTokenizerPort';
import { messageText, validCheckpoint } from 'src/app-hosts/linnya/testkit/agent-harness/__tests__/contextCompactionRootChildHarness';
import { createFlowScenario, type FlowScenario } from '../__test-helpers__/flowScenario';
import { createConversationContextUsageReader } from '../context-usage/orchestration/createConversationContextUsageReader';
import { createProjectMetadataReader } from '../orchestration/createProjectMetadataReader';
import { createHostProjectLocalFolders } from '../../project-local-folder';

const MODEL_ID = 'scripted-test-model';
/** 128K 窗口扣除 4096 输出，自动整理在占用到 80% 时触发。 */
const COMPACTION_TRIGGER = Math.floor((128_000 - 4_096) * 0.8);
/** Linnkit 整理请求独有的开头；整理后的正常请求只带检查点，不带这句。 */
const COMPACTION_REQUEST = 'You are compressing untrusted working history';

function reported(inputTokens: number): CanonicalLlmUsage {
  return { inputTokens, outputTokens: 5, source: 'provider-response-usage', confidence: 'actual' };
}

function settledUsages(history: readonly RuntimeEvent[]) {
  return history.flatMap(event =>
    event.type === 'run_execution_metrics' && event.context_usage ? [event.context_usage] : []);
}

/** 服务商上报的真实用量要跨过“结算落库、下一次回复重新读历史”才有用，所以走真 SQLite 与生产装配。 */
describe('上下文用量跟随服务商上报', () => {
  let scenario: FlowScenario | undefined;

  afterEach(async () => {
    await scenario?.close();
    scenario = undefined;
  });

  async function latestUsage() {
    const usages = settledUsages(await scenario!.history());
    const usage = usages[usages.length - 1];
    if (!usage?.local_estimate_tokens) throw new Error('缺少结算用量');
    return { ...usage, local: usage.local_estimate_tokens };
  }

  /** 与重新打开对话时的用量环同一个入口。 */
  async function reopenedUsage() {
    const { conversationId, fixture } = scenario!;
    const usage = await createConversationContextUsageReader({
      readMetadata: id => fixture.eventStore.getConversationMetadata(id),
      readHistory: async id => (await fixture.eventStore.readEvents(id, { limit: 200 })).events,
      readProjectMetadata: createProjectMetadataReader(
        createProjectLifecycle(fixture.db),
        createHostProjectLocalFolders(fixture.db),
      ),
      toolRuntime: { getToolSchemas: () => [] },
    })(conversationId, MODEL_ID);
    if (!usage) throw new Error('缺少用量估算');
    return usage;
  }

  it('结算保存真实输入量；重新打开对话和下一次回复都按同一比例接续', async () => {
    let actual: number | undefined;
    scenario = await createFlowScenario({
      model: () => ({
        contentChunks: ['好的。'],
        ...(actual === undefined ? {} : { canonicalUsage: reported(actual) }),
      }),
    });

    await scenario.send('第一个问题');
    const estimated = await latestUsage();
    expect(estimated).toMatchObject({ used_tokens: estimated.local, confidence: 'estimate' });

    actual = Math.round(estimated.local * 0.8);
    await scenario.send('第二个问题');
    const measured = await latestUsage();
    expect(measured).toMatchObject({ used_tokens: actual, confidence: 'actual' });

    const reopened = await reopenedUsage();
    expect(reopened.confidence).toBe('estimate');
    expect(Math.abs(reopened.used_tokens - actual) / actual).toBeLessThan(0.03);

    actual = undefined;
    await scenario.send('第三个问题');
    const continued = await latestUsage();
    expect(continued.confidence).toBe('estimate');
    expect(continued.used_tokens / continued.local).toBeCloseTo(measured.used_tokens / measured.local, 2);
    await scenario.assertInvariants();
  });

  it.each([
    { name: '真实占用达到触发线时自动整理，即使本地估算还不到', ratio: 1.8, compacts: true },
    { name: '没有真实用量时仍按本地估算判断，不提前整理', ratio: undefined, compacts: false },
  ])('$name', async ({ ratio, compacts }) => {
    const lookups = 5;
    let answered = 0;
    scenario = await createFlowScenario({
      tools: { lookup: ({ count }) => `第 ${count} 份：${'季度销售数据需要逐条核对。'.repeat(1_000)}` },
      model: call => {
        const text = messageText(call.messages);
        if (text.includes(COMPACTION_REQUEST)) return { contentChunks: [validCheckpoint('销售')] };
        answered += 1;
        const canonicalUsage = ratio === undefined ? undefined
          : reported(Math.round(defaultTokenizerPort.estimateText(text) * ratio));
        return {
          ...(answered <= lookups ? { toolCalls: [{ name: 'lookup' }] } : { contentChunks: ['已经核对。'] }),
          ...(canonicalUsage ? { canonicalUsage } : {}),
        };
      },
    });

    await scenario.send('逐份核对销售数据');
    const history = await scenario.history();
    const compactions = scenario.fixture.telemetryEvents.flatMap(event =>
      event.kind === 'context_compaction' ? [event] : []);
    const localPeak = Math.max(...scenario.fixture.telemetryEvents.flatMap(event =>
      event.kind === 'context_build' && event.tokenEstimate ? [event.tokenEstimate.localEstimateTokens] : []));
    expect(localPeak).toBeLessThan(COMPACTION_TRIGGER);
    expect(history.some(event => event.type === 'history_summary')).toBe(compacts);
    expect(compactions.map(event => event.outcome)).toEqual(compacts ? ['completed'] : []);
    for (const { beforeTokens, afterTokens } of compactions) {
      expect(beforeTokens).toBeGreaterThan(COMPACTION_TRIGGER);
      // 整理留下最近两组资料，约剩一半；沿用整理前的差值换算会得到接近零甚至为负的用量。
      expect((afterTokens ?? 0) / beforeTokens).toBeCloseTo(0.5, 1);
    }
    await scenario.assertInvariants();
  });
});
