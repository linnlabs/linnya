// @vitest-environment jsdom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationUiMessageSchema, type ConversationUiMessage } from '@app/schemas';
import { loadTail, registerWindowCollapseScopeProvider, useMessageWindowStore } from '../../../message-window';
import type { UiMessagesWindowReadyDto } from '../../../message-window/definitions/uiMessagesDto';
import { toggleTurnWorkFold } from '../orchestration/toggleTurnWorkFold';
import { useTurnWorkFoldStore } from '../store/turnWorkFoldStore';

const network = vi.hoisted(() => ({ fetch: vi.fn<(url: string) => Promise<Response>>() }));
vi.mock('@shared/services/aiService/common', () => ({
  getApiBaseUrl: async () => 'http://localhost.test',
  apiFetch: network.fetch,
}));

const CONVERSATION = 'conv-long';
const AGENT_WORK = { duration_ms: 2_125_000, ended_at: 9, outcome: 'completed' as const };

function row(overrides: Partial<ConversationUiMessage>): ConversationUiMessage {
  const messageId = overrides.message_id ?? 'answer';
  return ConversationUiMessageSchema.parse({
    message_id: messageId, conversation_id: CONVERSATION, turn_id: 'turn-1', role: 'assistant',
    message_type: 'final_answer', sort_seq: 1, timestamp: 100, content: 'text',
    payload: { answer_id: messageId, is_complete: true, completion_reason: 'terminal', first_token_at: 100 },
    merge_key: null, presentation: null, run_id: 'run-1',
    ...overrides,
  });
}

const user = row({ message_id: 'user-long', role: 'user', message_type: 'user_input', sort_seq: 1, payload: { agent_work: AGENT_WORK } });
const answer = row({ message_id: 'answer-long', sort_seq: 402 });
const steps = Array.from({ length: 3 }, (_, index) => row({
  message_id: `say-${index}`, sort_seq: 2 + index, message_type: 'tool_preamble',
  payload: { answer_id: `say-${index}`, is_complete: true, completion_reason: 'tool_call', first_token_at: 100 },
}));

function windowDto(messages: readonly ConversationUiMessage[]): UiMessagesWindowReadyDto {
  return {
    success: true, conversation_id: CONVERSATION, messages, latest_context_usage: null, leading_turn: null,
    foldable_turn_ids: ['user-long'], has_more_before: false, has_more_after: false, revision: 4, citation_dependencies: {},
  };
}

/** 模拟后端：按请求里声明的完整读取轮次决定返回收起的还是完整的窗口。 */
function respondLikeBackend(): void {
  network.fetch.mockImplementation(async url => {
    const expanded = new URL(url).searchParams.get('full_turns') === 'user-long';
    const body = expanded ? windowDto([user, ...steps, answer]) : windowDto([user, answer]);
    return new Response(JSON.stringify(body), { status: 200 });
  });
}

const requestedUrls = (): URL[] => network.fetch.mock.calls.map(([url]) => new URL(url));

describe('点开与收起一轮：窗口按新的范围重读', () => {
  let unregister: () => void = () => {};

  beforeEach(() => {
    setActivePinia(createPinia());
    network.fetch.mockReset();
    const foldStore = useTurnWorkFoldStore();
    unregister = registerWindowCollapseScopeProvider(conversationId => ({
      fullTurnIds: [...(foldStore.expandedByConversation.get(conversationId) ?? [])],
      keptToolNames: ['generate_image'],
    }));
  });
  afterEach(() => unregister());

  it('打开对话时过程行不进窗口；点开后读进来，再收起又让出窗口', async () => {
    respondLikeBackend();
    const store = useMessageWindowStore();
    await loadTail(CONVERSATION, {}, { readLiveMessages: () => [] });

    const [tail] = requestedUrls();
    expect(tail?.pathname).toBe(`/api/v1/conversation/${CONVERSATION}/ui-messages/tail`);
    expect(Object.fromEntries(tail?.searchParams ?? [])).toEqual({ limit: '80', collapse: 'true', kept_tools: 'generate_image' });
    expect(store.rows.map(item => item.messageId)).toEqual(['user-long', 'answer-long']);
    expect(store.foldableTurnIds).toEqual(['user-long']);

    await toggleTurnWorkFold(CONVERSATION, 'user-long');
    const expand = requestedUrls()[1];
    expect(expand?.pathname).toBe(`/api/v1/conversation/${CONVERSATION}/ui-messages/refresh`);
    // 对话没有新内容（revision 没变），靠 scope_changed 让后端按新范围重读。
    expect(Object.fromEntries(expand?.searchParams ?? [])).toEqual({
      known_revision: '4', first_sort_seq: '1', last_sort_seq: '402', follow_tail: 'true',
      scope_changed: 'true', collapse: 'true', full_turns: 'user-long', kept_tools: 'generate_image',
    });
    expect(store.rows.map(item => item.messageId)).toEqual(['user-long', 'say-0', 'say-1', 'say-2', 'answer-long']);

    await toggleTurnWorkFold(CONVERSATION, 'user-long');
    expect(requestedUrls()[2]?.searchParams.has('full_turns')).toBe(false);
    expect(store.rows.map(item => item.messageId)).toEqual(['user-long', 'answer-long']);
    expect(useTurnWorkFoldStore().isExpanded(CONVERSATION, 'user-long')).toBe(false);
  });

  it('没有安装收起范围时窗口照旧读取全部行', async () => {
    unregister();
    respondLikeBackend();
    await loadTail(CONVERSATION, {}, { readLiveMessages: () => [] });
    expect(Object.fromEntries(requestedUrls()[0]?.searchParams ?? [])).toEqual({ limit: '80' });
  });
});
