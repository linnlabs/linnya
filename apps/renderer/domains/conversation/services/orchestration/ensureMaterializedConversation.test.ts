import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationUiMessageSchema } from '@app/schemas';
import type { Conversation } from '../../types';
import { createTestUserMessage } from '../../testing/functions/createConversationTestMessage';
import {
  loadTail,
  refreshCurrentWindow,
  useMessageWindowStore,
  type MessageWindowApiPort,
  type UiMessagesWindowReadyDto,
} from '../../message-window';
import { ensureMaterializedConversation } from './ensureMaterializedConversation';

const titleFeature = vi.hoisted(() => ({
  registerAutomaticCandidate: vi.fn(),
  bindDraft: vi.fn(),
}));

vi.mock('../../features/client-notices', () => ({
  currentClientNoticeDraftKey: () => 'project-A:1',
  getConversationClientNotices: () => ({ bindDraft: titleFeature.bindDraft }),
}));

vi.mock('../../features/conversation-title', () => ({
  useConversationTitleFeature: () => titleFeature,
}));

function windowWith(conversationId: string, messageId: string, content: string): UiMessagesWindowReadyDto {
  return {
    success: true,
    conversation_id: conversationId,
    messages: [ConversationUiMessageSchema.parse({
      message_id: messageId, conversation_id: conversationId, turn_id: 'turn-1', run_id: 'run-1', role: 'assistant',
      message_type: 'final_answer', sort_seq: 1, timestamp: 1, content, merge_key: null, presentation: null,
      payload: { answer_id: messageId, is_complete: true, completion_reason: 'terminal', first_token_at: 1 },
    })],
    latest_context_usage: null,
    leading_turn: null,
    foldable_turn_ids: [],
    citation_dependencies: {},
    has_more_before: false,
    has_more_after: false,
    revision: 1,
  };
}

function apiReturning(dto: UiMessagesWindowReadyDto): MessageWindowApiPort {
  const unexpected = async (): Promise<never> => { throw new Error('这个场景只读尾部窗口'); };
  return { readTail: async () => dto, readBefore: unexpected, readAfter: unexpected, readAround: unexpected, readRefresh: unexpected };
}

describe('ensureMaterializedConversation', () => {
  beforeEach(() => { setActivePinia(createPinia()); });

  it('默认新会话 materialize 时登记一次自动标题资格', () => {
    let activeConversation: Conversation | null = null;
    const assistantStore = {
      get activeConversation() {
        return activeConversation;
      },
      createNewConversation: vi.fn(() => {
        activeConversation = {
          id: 'conversation-1',
          title: '新对话',
          titleOrigin: 'default',
          createdAt: 1,
          updatedAt: 1,
          messages: [],
          selectedAgentId: null,
        };
        return 'conversation-1';
      }),
    };
    const scopeStore = {
      currentScope: { kind: 'linnya-assistant' as const },
      materializeCurrentDraft: vi.fn(),
    };

    const result = ensureMaterializedConversation(assistantStore, scopeStore);

    expect(result?.id).toBe('conversation-1');
    expect(scopeStore.materializeCurrentDraft).toHaveBeenCalledWith('conversation-1');
    expect(titleFeature.registerAutomaticCandidate).toHaveBeenCalledWith('conversation-1');
    expect(titleFeature.bindDraft).toHaveBeenCalledWith('project-A:1', 'conversation-1');
  });

  it('已有会话和历史会话不会重新登记资格', () => {
    const conversation: Conversation = {
      id: 'history-conversation',
      title: '稳定标题',
      titleOrigin: 'explicit',
      createdAt: 1,
      updatedAt: 2,
      messages: [],
      selectedAgentId: null,
    };
    const assistantStore = {
      activeConversation: conversation,
      createNewConversation: vi.fn(() => 'unused'),
    };
    const scopeStore = {
      currentScope: { kind: 'linnya-assistant' as const },
      materializeCurrentDraft: vi.fn(),
    };
    titleFeature.registerAutomaticCandidate.mockClear();
    titleFeature.bindDraft.mockClear();

    expect(ensureMaterializedConversation(assistantStore, scopeStore)).toBe(conversation);
    expect(titleFeature.registerAutomaticCandidate).not.toHaveBeenCalled();
    expect(titleFeature.bindDraft).not.toHaveBeenCalled();
  });

  it('从别的对话进草稿再发第一句，Host 随后发起的轮次仍会出现在新对话里', async () => {
    const store = useMessageWindowStore();
    await loadTail('conversation-before', {}, {
      store, readLiveMessages: () => [], api: apiReturning(windowWith('conversation-before', 'old-answer', '刚才那段对话')),
    });
    let activeConversation: Conversation | null = null;
    const created: Conversation = {
      id: 'conversation-lead', title: '新对话', titleOrigin: 'default', createdAt: 1, updatedAt: 1, messages: [], selectedAgentId: null,
    };

    ensureMaterializedConversation({
      get activeConversation() { return activeConversation; },
      createNewConversation: () => { activeConversation = created; return created.id; },
    }, { currentScope: { kind: 'linnya-assistant' }, materializeCurrentDraft: vi.fn() });

    await expect(refreshCurrentWindow('conversation-lead', {
      store,
      readLiveMessages: () => [createTestUserMessage({ id: 'live-user', content: '第四章请找人补上' })],
      api: apiReturning(windowWith('conversation-lead', 'woken-answer', '已让它接着做')),
    })).resolves.toBe('updated');
    expect(store.rows.map(row => row.messageId)).toEqual(['woken-answer']);
  });
});
