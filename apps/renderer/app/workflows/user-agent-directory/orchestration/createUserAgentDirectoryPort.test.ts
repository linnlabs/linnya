import { createPinia, setActivePinia } from 'pinia';
import { computed, ref } from 'vue';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConversationSelectedAgentIdSchema } from '@app/schemas';
import { useCustomAgentsStore } from '@/domains/custom-agents';
import { CONVERSATION_MESSAGE_FALLBACKS } from '@/domains/conversation/definitions/conversationMessageCatalog';
import type { ConversationMessageResolver } from '@/domains/conversation/definitions/conversationMessages';
import { useActiveAgentChoice } from '@/domains/conversation/features/agent-choice';
import { registerUserAgentDirectoryPort } from '@/domains/conversation/features/user-agents';
import { useConversationState } from '@/domains/conversation/store/conversationState';
import { createUserAgentDirectoryPort } from './createUserAgentDirectoryPort';

const message: ConversationMessageResolver = (key, params) => {
  let template: string = CONVERSATION_MESSAGE_FALLBACKS[key];
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      template = template.split(`{${name}}`).join(String(value));
    }
  }
  return template;
};

describe('createUserAgentDirectoryPort', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    registerUserAgentDirectoryPort(null);
  });

  it('列表读取失败时，接手的 Agent 不显示“已删除”且可以发送', () => {
    const customAgentsStore = useCustomAgentsStore();
    customAgentsStore.markLoading();
    customAgentsStore.markError();
    const directory = createUserAgentDirectoryPort();
    expect(directory.ready.value).toBe(false);
    registerUserAgentDirectoryPort(directory);

    const state = useConversationState();
    const convId = state.createConversation({ id: 'c1', title: '测试', autoActivate: true });
    state.setConversationSelectedAgent(convId, ConversationSelectedAgentIdSchema.parse('custom:review'));

    const active = useActiveAgentChoice({
      choices: computed(() => []),
      isInputDisabled: ref(false),
      conversationMessage: message,
      modelPickerSnapshot: ref(null),
    });

    expect(active.isActiveAgentChoicePending.value).toBe(true);
    expect(active.isActiveAgentChoiceDeleted.value).toBe(false);
    expect(active.isActiveAgentChoiceUnavailable.value).toBe(false);
    expect(active.activeAgentChoicePillText.value).toBeNull();
    expect(active.activeAgentSendBlock.value).toEqual({ blocked: false });
  });
});
