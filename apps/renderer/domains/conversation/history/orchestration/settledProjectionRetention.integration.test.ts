import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  createSSERequiresUserInteractionEvent,
  createSSEToolCallDecisionEvent,
  RunIdSchema,
  ToolCallIdSchema,
  type SSEEventInput,
} from '@linnlabs/linnkit/contracts';
import { useInteractiveRunStore } from '../../features/interactive-run';
import * as runApi from '../../features/interactive-run/orchestration/interactiveRunApi';
import { messageWindowApi } from '../../message-window/orchestration/messageWindowApi';
import { readUiMessagesWindowDto } from '../../message-window/functions/uiMessagesDtoGuards';
import { useConversationProjectionActions } from '../../projectionActions';
import { useAssistantStore } from '../../store/assistantStore';
import { useConversationState } from '../../store/conversationState';
import { useHistoryLoader } from '../loader';
import { historyApiService } from '../services/historyApiService';

vi.mock('@/app/navigation', () => ({
  useNavigationScope: () => ({
    currentScope: { kind: 'linnya-assistant' },
    currentProjectId: null,
    rememberLastActiveConversation: vi.fn(),
  }),
}));

function beginTurn(id: string, committed = true) {
  const state = useConversationState();
  const projection = useConversationProjectionActions();
  state.createConversation({ id, title: id });
  useInteractiveRunStore().beginStart(id, new AbortController());
  const scope = {
    conversation_id: id, turn_id: `turn-${id}`, run_id: RunIdSchema.parse(`run-${id}`),
    execution_id: `execution-${id}`, lane: 'foreground', visibility: 'conversation',
  } as const;
  if (committed) {
    projection.commitUserInput({
      type: 'user_input_committed', id: `question-${id}`, operation: 'append', timestamp: 1,
      conversation_id: id, turn_id: scope.turn_id, content: '问题', raw_content: '问题',
    });
  }
  const dispatch = async (event: SSEEventInput) => {
    const result = await projection.handleSseEvent(id, event);
    expect(result.success, result.reason).toBe(true);
  };
  const chunk = (seq: number, text: string, last: boolean) => dispatch({
    ...scope, type: 'final_answer_chunk', id: `chunk-${id}-${seq}`, timestamp: seq + 2,
    answer_id: `answer-${id}`, seq, chunk: text, is_last: last,
  });
  const end = async (status: 'completed' | 'paused' | 'awaiting_user') => {
    await dispatch({ ...scope, type: 'run_status', status, id: `status-${id}`, timestamp: 5 });
    await dispatch({ ...scope, type: 'transport_end', reason: 'complete', id: `end-${id}`, timestamp: 6 });
  };
  const finish = async () => {
    await chunk(1, '回答', true);
    await dispatch({
      ...scope, type: 'final_answer', id: `answer-${id}`, answer_id: `answer-${id}`,
      timestamp: 4, completion_reason: 'terminal', content: '完整回答',
    });
    await end('completed');
  };
  return { scope, dispatch, chunk, end, finish };
}

async function complete(id: string, committed = true) {
  const turn = beginTurn(id, committed);
  await turn.chunk(0, '完整', false);
  await turn.finish();
}

function live(id: string) {
  return useConversationState().conversations.find(item => item.id === id)?.messages;
}

function lastLiveMessage(id: string) {
  const messages = live(id);
  return messages?.[messages.length - 1];
}

describe('终态对话的实时投影回收', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('两篇以内保留，超过上限同时释放正文和 reducer；重开只读持久窗口', async () => {
    const state = useConversationState();
    const projections = useConversationProjectionActions().messageProjectionStates;
    await complete('a');
    await complete('b');
    expect(live('a')?.map(message => message.content)).toEqual(['问题', '完整回答']);
    await complete('c');
    expect(live('a')).toEqual([]);
    expect([...projections.keys()]).toEqual(['b', 'c']);

    // 只替换 HTTP 边界，实际走 loading 壳、窗口接纳、控制面恢复和合成视图。
    vi.spyOn(historyApiService, 'fetchMetadata').mockResolvedValue({
      conversation_id: 'a', title: '原对话', created_at: 1, last_event_at: 6, event_count: 4,
      user_message_count: 1, project_id: null, is_pinned: false, selected_agent_id: null, current_revision: 4,
    });
    vi.spyOn(runApi, 'fetchActiveForegroundRun').mockResolvedValue({ conversation_id: 'a', run: null });
    const common = { conversation_id: 'a', run_id: 'run-a', turn_id: 'turn-a', merge_key: null, presentation: null };
    vi.spyOn(messageWindowApi, 'readTail').mockResolvedValue(readUiMessagesWindowDto({
      success: true, conversation_id: 'a', revision: 4, has_more_before: false, has_more_after: false,
      latest_context_usage: null, leading_turn: null, foldable_turn_ids: [], citation_dependencies: {},
      messages: [
        { ...common, message_id: 'question-a', role: 'user', message_type: 'user_input',
          sort_seq: 1, timestamp: 1, content: '问题', payload: null },
        { ...common, message_id: 'answer-a', role: 'assistant', message_type: 'final_answer',
          sort_seq: 2, timestamp: 4, content: '完整回答',
          payload: { answer_id: 'answer-a', first_token_at: 2, completion_reason: 'terminal', is_complete: true } },
      ],
    }));
    await expect(useHistoryLoader().loadConversation('a')).resolves.toMatchObject({ status: 'committed' });
    expect(state.getActiveConversation()).toMatchObject({ id: 'a', title: '原对话', messages: [] });
    expect(useAssistantStore().activeMessages.map(message => message.content)).toEqual(['问题', '完整回答']);
    expect(projections.has('a')).toBe(false);
  });

  it('有后台运行先后结束时，当前正在看的旧对话仍占用一个保留名额', async () => {
    await complete('a');
    useConversationState().setActiveConversation('a');
    await complete('b');
    await complete('c');
    expect(live('a')).toHaveLength(2);
    expect(live('b')).toEqual([]);
    expect(live('c')).toHaveLength(2);
    useConversationState().setActiveConversation(null);
    await complete('d');
    expect(live('a')).toEqual([]);
  });

  it('回切中收到终态，等历史 FIFO 回放到同一执行的结束事件才腾出名额', async () => {
    await complete('a');
    await complete('b');
    const stream = beginTurn('returning');
    await stream.chunk(0, '完整', false);
    const projection = useConversationProjectionActions();
    useConversationState().setActiveConversation('returning');
    projection.beginHistoryLoadingSseBuffer('returning', 1);
    await stream.finish();
    expect(live('a')).toHaveLength(2);
    await expect(projection.replayBufferedHistoryLoadingEvents('returning', 1, () => true))
      .resolves.toBe('replayed');
    expect(lastLiveMessage('returning')?.content).toBe('完整回答');
    expect(live('a')).toEqual([]);
    expect(live('b')).toHaveLength(2);
  });

  it('切走时尚未提交的首块在后台继续拼接，收尾后才按完成顺序参与回收', async () => {
    const stream = beginTurn('stream');
    const state = useConversationState();
    state.setActiveConversation('stream');
    await stream.chunk(0, '完整', false);
    state.setActiveConversation(null);
    await complete('b');
    await complete('c');
    await complete('d');
    expect(useInteractiveRunStore().hasTransport('stream')).toBe(true);
    await stream.finish();
    expect(lastLiveMessage('stream')).toMatchObject({ content: '完整回答', metadata: { is_complete: true } });
    await complete('e');
    await complete('f');
    expect(live('stream')).toEqual([]);
  });

  it('等待审批、暂停待恢复以及没有落盘回执的内容不作为终态缓存淘汰', async () => {
    const waiting = beginTurn('approval');
    const { scope } = waiting;
    const tool = ToolCallIdSchema.parse('ask-1');
    await waiting.dispatch(createSSEToolCallDecisionEvent(
      'decision', 'approval', scope.turn_id, 'ask', tool, 'start', 'loading', { ...scope, args: {} },
    ));
    await waiting.dispatch(createSSERequiresUserInteractionEvent('ask', 'approval', scope.turn_id, {
      ...scope, tool_call_id: tool, interaction_id: 'permission', checkpoint_revision: 2, resume_token: 'resume',
      interaction_status: 'pending', form: { data: {}, observation: '等待审批' },
    }));
    await waiting.end('awaiting_user');
    const paused = beginTurn('paused');
    await paused.chunk(0, '待继续', false);
    await paused.end('paused');
    await complete('unconfirmed', false);
    await complete('b');
    await complete('c');
    await complete('d');
    expect(useInteractiveRunStore().hasTransport('approval')).toBe(false);
    expect(lastLiveMessage('approval')?.metadata).toMatchObject({
      interaction: { status: 'active', interactionId: 'permission' },
    });
    expect(useInteractiveRunStore().snapshotFor('paused')?.status).toBe('paused');
    expect(lastLiveMessage('paused')?.content).toBe('待继续');
    expect(lastLiveMessage('unconfirmed')?.content).toBe('完整回答');
  });
});
