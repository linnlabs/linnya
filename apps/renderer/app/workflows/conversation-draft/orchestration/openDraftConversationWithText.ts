import { nextTick } from 'vue';
import { focusRegisteredComposerInput } from '@/domains/conversation/features/composer-focus';
import { useAssistantStore } from '@/domains/conversation/store/assistantStore';
import {
  getWorkspaceNavigationPort,
  type WorkspaceNavigationScope,
} from '@/shared/ports/workspaceNavigationPort';

/**
 * 打开新对话并把一句开头填进输入框，光标在末尾，不发送。用户取消离开当前页面时什么都不做。
 * 新对话的草稿按范围保存，里面可能有用户没发出去的话，所以接在后面，不覆盖。
 */
export async function openDraftConversationWithText(
  scope: WorkspaceNavigationScope,
  text: string,
): Promise<void> {
  if (!await getWorkspaceNavigationPort().openDraftConversation(scope)) return;
  const assistantStore = useAssistantStore();
  const unsent = assistantStore.inputText.trimEnd();
  assistantStore.setInputText(unsent ? `${unsent}\n${text}` : text);
  await nextTick();
  focusRegisteredComposerInput();
}
