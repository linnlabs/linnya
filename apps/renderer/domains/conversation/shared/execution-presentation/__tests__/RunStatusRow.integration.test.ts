// @vitest-environment jsdom

import { createPinia, setActivePinia, type Pinia } from 'pinia';
import { createApp, defineComponent, h, nextTick, shallowRef, type App, type ComputedRef } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunIdSchema } from '@linnlabs/linnkit/contracts';
import {
  ConversationExecutionNoticeMetadataSchema,
  ConversationThoughtMessageMetadataSchema,
} from '@app/schemas';
import type { BaseMessage, ThoughtMessage, ToolCallMessage } from '../../../types';
import {
  restoreInteractiveRun,
  useInteractiveRunStore,
  type InteractiveRunStatus,
} from '../../../features/interactive-run';
import {
  createTestAnswerMessage,
  createTestHostNotificationMessage,
  createTestSummarizationProgressMessage,
  createTestToolMessage,
  createTestUserMessage,
} from '../../../testing/functions/createConversationTestMessage';
import type { RunStatusRowView, ToolStatusFacts } from '../definitions/runStatus';
import { useRunStatusRow } from '../composables/useRunStatusRow';
import { resolveRunStatusSignal, resolveRunStatusText } from '../functions/resolveRunStatus';

// 只替换网络这一层：切到后台对话时真实走“查活动运行 → 投影快照”。
const fetchActiveForegroundRun = vi.hoisted(() => vi.fn());
vi.mock('../../../features/interactive-run/orchestration/interactiveRunApi', async importOriginal => ({
  ...await importOriginal<typeof import('../../../features/interactive-run/orchestration/interactiveRunApi')>(),
  fetchActiveForegroundRun,
}));

const CONVERSATION_ID = 'conv-status';
const RUN_ID = 'run-status';
const T0 = Date.parse('2026-11-26T08:00:00.000Z');

const INSPIRATION_TEXT = { key: 'test.runStatus.inspiration', fallback: '寻找灵感中' };
const PLAN_TEXT = { key: 'test.runStatus.plan', fallback: '正在创作计划' };

/**
 * 测试里用工具名代表 owner 声明；真实接线读 ToolUiConfig 的 activity 与 runStatus。
 * find_inspiration / submit_plan 模拟“找灵感一直到提交计划”这类跨多次调用的一段工作。
 */
function testToolStatus(message: ToolCallMessage): ToolStatusFacts | null {
  switch (message.metadata.tool_name) {
    case 'web_search':
      return { uiKey: 'web_search', activity: 'search' };
    case 'find_inspiration':
      return { uiKey: 'find_inspiration', runStatus: { text: INSPIRATION_TEXT, holdUntil: ['submit_plan'] } };
    case 'submit_plan':
      return { uiKey: 'submit_plan', activity: 'plan', runStatus: { text: PLAN_TEXT } };
    default:
      return null;
  }
}

function thought(id: string, startedAt: number, complete: boolean): ThoughtMessage {
  return {
    id,
    role: 'assistant',
    type: 'thought',
    content: '想一想',
    timestamp: startedAt,
    metadata: ConversationThoughtMessageMetadataSchema.parse(complete
      ? { turn_id: 't', run_id: RUN_ID, is_complete: true, thought_started_at: startedAt, thought_completed_at: startedAt + 1 }
      : { turn_id: 't', run_id: RUN_ID, is_complete: false, thought_started_at: startedAt }),
  };
}

function tool(id: string, name: string, status: 'loading' | 'success', at: number): ToolCallMessage {
  return createTestToolMessage({ id, timestamp: at, metadata: { tool_name: name, status, run_id: RUN_ID } });
}

describe('底部运行状态行', () => {
  let app: App<Element> | undefined;
  let pinia: Pinia;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 2_000);
    pinia = createPinia();
    setActivePinia(pinia);
  });

  afterEach(() => {
    app?.unmount();
    app = undefined;
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  function mount(initial: readonly BaseMessage[]) {
    const messages = shallowRef<readonly BaseMessage[]>(initial);
    const holder: { row?: ComputedRef<RunStatusRowView | null> } = {};
    app = createApp(defineComponent({
      setup() {
        holder.row = useRunStatusRow({
          conversationId: () => CONVERSATION_ID,
          messages: () => messages.value,
          resolveToolStatus: testToolStatus,
        });
        return () => h('div');
      },
    }));
    app.use(pinia);
    app.mount(document.createElement('div'));
    const read = (): RunStatusRowView | null => {
      if (!holder.row) throw new Error('status row did not mount');
      return holder.row.value;
    };
    return { messages, read };
  }

  function setRun(status: InteractiveRunStatus): void {
    useInteractiveRunStore().synchronizeSnapshot(CONVERSATION_ID, {
      conversationId: CONVERSATION_ID,
      runId: RUN_ID,
      executionId: 'exec-1',
      status,
    });
  }

  async function advance(ms: number): Promise<void> {
    await vi.advanceTimersByTimeAsync(ms);
    await nextTick();
  }

  it('整轮跟着真实进展换文字，每条至少停留 2 秒，暂停时停表并静止，结束后消失', async () => {
    const user = createTestUserMessage({ id: 'u1', timestamp: T0, metadata: { run_id: RUN_ID } });
    setRun('running');
    const { messages, read } = mount([user]);
    await nextTick();
    // 从用户消息算起：挂载时已过去 2 秒。
    expect(read()).toEqual({ text: '正在分析问题', elapsedText: '2秒', motion: 'sway' });

    // 思考马上开始，但“正在分析问题”还没停够 2 秒，不能一闪而过。
    messages.value = [user, thought('th1', T0 + 2_000, false)];
    await nextTick();
    expect(read()?.text).toBe('正在分析问题');
    await advance(2_000);
    expect(read()?.text).toBe('正在思考');

    // 同一段思考超过 30 秒。
    await advance(29_000);
    expect(read()?.text).toBe('苦思冥想中');
    expect(read()?.elapsedText).toBe('33秒');

    // 思考结束、开始联网搜索：工具 owner 声明的类别决定文字。
    messages.value = [user, thought('th1', T0 + 2_000, true), tool('s1', 'web_search', 'loading', T0 + 33_000)];
    await advance(1_000);
    expect(read()).toMatchObject({ text: '正在查找', motion: 'sway' });

    // 搜索返回、模型还没给出下一步。
    messages.value = [user, thought('th1', T0 + 2_000, true), tool('s1', 'web_search', 'success', T0 + 33_000)];
    await advance(2_000);
    expect(read()?.text).toBe('正在分析结果');
    expect(read()?.elapsedText).toBe('36秒');

    // 用户暂停：立刻显示（不等停留时间），图标静止，计时停住。
    setRun('paused');
    await nextTick();
    expect(read()).toEqual({ text: '已暂停', elapsedText: '36秒', motion: 'still' });
    await advance(60_000);
    expect(read()?.elapsedText).toBe('36秒');

    // 继续后接着计时，不把暂停的一分钟算进去。
    setRun('running');
    await advance(4_000);
    expect(read()?.text).toBe('正在分析结果');
    expect(read()?.elapsedText).toBe('40秒');

    setRun('completed');
    await nextTick();
    expect(read()).toBeNull();
  });

  it('主控被系统提醒叫醒的一轮从提醒送达时算起，不接着一小时前那条用户消息累计', async () => {
    setRun('running');
    const { read } = mount([
      createTestUserMessage({ id: 'u1', timestamp: T0 - 3_600_000, metadata: { run_id: 'run-earlier' } }),
      createTestAnswerMessage({ id: 'a1', timestamp: T0 - 3_590_000, metadata: { run_id: 'run-earlier' } }),
      createTestHostNotificationMessage({
        id: 'woken', timestamp: T0, metadata: { run_id: RUN_ID, delivery: 'run_start', opens_turn: true },
      }),
    ]);
    await nextTick();
    expect(read()?.elapsedText).toBe('2秒');
  });

  it('切到后台已经跑了 5 分钟的对话、本轮用户消息还没加载：用时按运行真实开始时间算，消息晚到也不改', async () => {
    fetchActiveForegroundRun.mockResolvedValue({
      conversation_id: CONVERSATION_ID,
      run: {
        run_id: RUN_ID,
        turn_id: 'turn-1',
        execution_id: 'exec-1',
        status: 'running',
        lane: 'foreground',
        started_at: T0 - 5 * 60_000,
      },
    });
    const { messages, read } = mount([]);
    await restoreInteractiveRun(CONVERSATION_ID);
    await nextTick();
    expect(read()?.elapsedText).toBe('5分钟2秒');

    // 同一运行后续的进度事件不能把开始时间丢掉。
    useInteractiveRunStore().observeEvent({
      type: 'run_status',
      id: 'status-1',
      timestamp: T0 + 2_000,
      lane: 'foreground',
      visibility: 'conversation',
      conversation_id: CONVERSATION_ID,
      run_id: RunIdSchema.parse(RUN_ID),
      turn_id: 'turn-1',
      execution_id: 'exec-1',
      status: 'running',
    });
    expect(useInteractiveRunStore().snapshotFor(CONVERSATION_ID)?.startedAt).toBe(T0 - 5 * 60_000);

    // 消息窗口晚到，只加载到本轮中途的一条工具消息：仍按真实开始时间。
    messages.value = [tool('s1', 'web_search', 'loading', T0)];
    await advance(1_000);
    expect(read()?.elapsedText).toBe('5分钟3秒');
  });

  it('没有声明类别的工具说“努力工作中”，回答流式时说“正在写回答”', async () => {
    const user = createTestUserMessage({ id: 'u1', timestamp: T0, metadata: { run_id: RUN_ID } });
    setRun('running');
    const { messages, read } = mount([user, tool('x1', 'some_plugin_tool', 'loading', T0 + 1_000)]);
    await nextTick();
    expect(read()?.text).toBe('努力工作中');

    messages.value = [
      user,
      tool('x1', 'some_plugin_tool', 'success', T0 + 1_000),
      createTestAnswerMessage({ id: 'a1', metadata: { run_id: RUN_ID, is_complete: false } }),
    ];
    await advance(2_000);
    expect(read()).toMatchObject({ text: '正在生成回答', motion: 'sway' });
  });

  it('工具 owner 开始的一段工作：从找灵感到提交计划一直说“寻找灵感中”，提交计划时换成它自己的文字', async () => {
    const user = createTestUserMessage({ id: 'u1', timestamp: T0, metadata: { run_id: RUN_ID } });
    setRun('running');
    const found = tool('d1', 'find_inspiration', 'success', T0 + 1_000);
    const { messages, read } = mount([user, tool('d1', 'find_inspiration', 'loading', T0 + 1_000)]);
    await nextTick();
    expect(read()).toMatchObject({ text: '寻找灵感中', motion: 'sway' });

    // 中间的思考、查找、运行命令都不换文字。
    messages.value = [user, found, thought('th1', T0 + 3_000, false)];
    await advance(3_000);
    expect(read()?.text).toBe('寻找灵感中');
    messages.value = [user, found, thought('th1', T0 + 3_000, true), tool('s1', 'web_search', 'loading', T0 + 5_000)];
    await advance(3_000);
    expect(read()?.text).toBe('寻找灵感中');
    messages.value = [user, found, tool('s1', 'web_search', 'success', T0 + 5_000), tool('x1', 'some_plugin_tool', 'loading', T0 + 8_000)];
    await advance(3_000);
    expect(read()?.text).toBe('寻找灵感中');

    // 模型刚开始写计划：声明了流式占位的工具，一拿到工具名就有这条 loading 消息（参数还是空的），
    // 这段工作就此结束，换成计划工具自己的文字；等用户批准时说“等你回答”。
    const planning = createTestToolMessage({
      id: 'p1',
      timestamp: T0 + 12_000,
      metadata: { tool_name: 'submit_plan', status: 'loading', phase: 'start', args: {}, run_id: RUN_ID },
    });
    messages.value = [user, found, tool('x1', 'some_plugin_tool', 'success', T0 + 8_000), planning];
    await advance(2_000);
    expect(read()?.text).toBe('正在创作计划');
    setRun('awaiting_user');
    await nextTick();
    expect(read()).toMatchObject({ text: '待回答', motion: 'still' });

    // 批准后继续：不再说“寻找灵感中”，按普通规则显示。
    setRun('running');
    messages.value = [user, found, tool('p1', 'submit_plan', 'success', T0 + 12_000), tool('s2', 'web_search', 'loading', T0 + 20_000)];
    await advance(2_000);
    expect(read()?.text).toBe('正在查找');
  });
});

describe('运行状态信号的优先级', () => {
  const now = T0 + 10_000;
  const base = {
    runStatus: 'running' as const,
    executionId: 'exec-1',
    awaitingApproval: false,
    now,
    resolveToolStatus: testToolStatus,
  };
  const text = (input: Parameters<typeof resolveRunStatusSignal>[0]) => {
    const { label } = resolveRunStatusText(resolveRunStatusSignal(input));
    return label.source === 'conversation' ? label.key : label.text.key;
  };

  it('球在用户这边时优先说明：等回答、等批准命令', () => {
    const loading = [tool('s1', 'web_search', 'loading', T0)];
    expect(text({ ...base, runStatus: 'awaiting_user', runMessages: loading })).toBe('conversation.runStatus.awaitingAnswer');
    expect(text({ ...base, awaitingApproval: true, runMessages: loading })).toBe('conversation.runStatus.awaitingApproval');
    expect(text({ ...base, runStatus: 'pausing', runMessages: loading })).toBe('conversation.runStatus.paused');
  });

  it('上下文摘要进行中说“正在整理上下文”；只有本次执行的重试才说“正在重试”', () => {
    expect(text({ ...base, runMessages: [createTestSummarizationProgressMessage()] }))
      .toBe('conversation.runStatus.compacting');

    const notice = (executionId: string): BaseMessage => ({
      id: `notice-${executionId}`,
      role: 'system',
      type: 'execution_notice',
      content: '',
      timestamp: T0,
      metadata: ConversationExecutionNoticeMetadataSchema.parse({
        turn_id: 't',
        run_id: RUN_ID,
        execution_id: executionId,
        retry: {
          retry_id: 'r1', status: 'waiting', category: 'transport', attempt: 1,
          max_retries: 3, total_attempts: 1, started_at: T0, updated_at: T0,
        },
      }),
    });
    expect(text({ ...base, runMessages: [notice('exec-1')] })).toBe('conversation.runStatus.retrying');
    // 暂停后继续是新的执行；旧执行留下的重试通知不能让状态行一直说在重试。
    expect(text({ ...base, runMessages: [notice('exec-old')] })).toBe('conversation.runStatus.working');
  });

  it('并行工具里还有在跑的就说它在做什么，全部返回才说“正在分析结果”', () => {
    const searching = tool('s1', 'web_search', 'loading', T0);
    const done = tool('o1', 'other_tool', 'success', T0 + 1);
    expect(text({ ...base, runMessages: [searching, done] })).toBe('conversation.runStatus.search');
    expect(text({ ...base, runMessages: [tool('s1', 'web_search', 'success', T0), done] }))
      .toBe('conversation.runStatus.reviewingResults');
  });

  it('一段工作进行中，暂停、等批准、重试仍优先说明', () => {
    const holding = [tool('d1', 'find_inspiration', 'success', T0), tool('s1', 'web_search', 'loading', T0 + 1)];
    expect(text({ ...base, runMessages: holding })).toBe(INSPIRATION_TEXT.key);
    expect(text({ ...base, awaitingApproval: true, runMessages: holding })).toBe('conversation.runStatus.awaitingApproval');
    expect(text({ ...base, runStatus: 'paused', runMessages: holding })).toBe('conversation.runStatus.paused');
    expect(text({ ...base, runMessages: [...holding, createTestSummarizationProgressMessage()] }))
      .toBe('conversation.runStatus.compacting');
  });

  it('结束一段工作的工具开始后，后来再找灵感会重新开始这段工作', () => {
    const afterPlan = [tool('d1', 'find_inspiration', 'success', T0), tool('p1', 'submit_plan', 'success', T0 + 1)];
    expect(text({ ...base, runMessages: afterPlan })).toBe('conversation.runStatus.reviewingResults');
    expect(text({ ...base, runMessages: [...afterPlan, tool('d2', 'find_inspiration', 'success', T0 + 2)] }))
      .toBe(INSPIRATION_TEXT.key);
  });
});
