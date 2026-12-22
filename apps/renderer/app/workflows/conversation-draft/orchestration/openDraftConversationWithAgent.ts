import { nextTick } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import {
  applyConversationAgentChoice,
  useUnifiedConversationAgentChoices,
} from '@/domains/conversation/features/agent-choice';
import { focusRegisteredComposerInput } from '@/domains/conversation/features/composer-focus';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import {
  getWorkspaceNavigationPort,
  type WorkspaceNavigationScope,
} from '@/shared/ports/workspaceNavigationPort';

/**
 * 打开新对话并选中指定用户 Agent，光标在输入框，不发送。
 * 新对话的草稿按范围保存，里面可能有用户没发出去的话，这里不改文字，只切换 Agent。
 * 用户取消离开当前页面时什么都不做。
 */
export async function openDraftConversationWithAgent(
  scope: WorkspaceNavigationScope,
  agentId: string,
): Promise<void> {
  if (!await getWorkspaceNavigationPort().openDraftConversation(scope)) return;
  await applyConversationAgentChoice({
    assistantStore: useAssistantStore(),
    scopeStore: useNavigationScope(),
    agentChoiceId: `custom:${agentId}`,
    choices: useUnifiedConversationAgentChoices().value,
  });
  await nextTick();
  focusRegisteredComposerInput();
}
