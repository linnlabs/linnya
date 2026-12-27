import { currentClientNoticeDraftKey, getConversationClientNotices } from '../../features/client-notices';
import type { BaseMessage, Conversation } from '../../types';
import {
  type NavigationScope,
} from '@/app/navigation';
import { hasRenderableConversationMessages } from '../../functions/renderableConversationMessage';
import { useConversationTitleFeature } from '../../features/conversation-title';
import { useMessageWindowStore } from '../../message-window';

export interface ConversationMaterializationAssistantStore {
  activeConversation: Conversation | null;
  createNewConversation: (projectId?: string | null) => string;
}

export interface ConversationMaterializationScopeStore {
  currentScope: NavigationScope;
  materializeCurrentDraft: (conversationId: string) => void;
}

function resolveProjectIdFromScope(scope: NavigationScope): string | null {
  return scope.kind === 'project' ? scope.projectId : null;
}

/**
 * 把当前空白草稿正式化为 conversation。
 *
 * 中文说明：
 * - “创建 conversation + materialize draft”必须是同一个业务动作；
 * - 各业务入口不能各自直接 `createNewConversation`，否则历史归属和 scope 会再次分叉；
 * - 已有活跃 conversation 时，本函数不做额外写入，只返回当前会话。
 */
export function ensureMaterializedConversation(
  assistantStore: ConversationMaterializationAssistantStore,
  scopeStore: ConversationMaterializationScopeStore
): Conversation | null {
  if (assistantStore.activeConversation) {
    return assistantStore.activeConversation;
  }

  const noticeDraftKey = currentClientNoticeDraftKey();
  const conversationId = assistantStore.createNewConversation(resolveProjectIdFromScope(scopeStore.currentScope));
  // 所有正式化入口共用此交接，避免选 Agent/批注先创建会话时丢下草稿错误。
  getConversationClientNotices().bindDraft(noticeDraftKey, conversationId);
  scopeStore.materializeCurrentDraft(conversationId);
  // 消息窗口同一时间只装一段对话。进入草稿时它还装着刚才那段，不清掉的话，新对话会一直被当成
  // “窗口属于别的对话”而跳过后台检查，Host 随后发起的轮次（例如主控被叫醒）就不会出现。
  useMessageWindowStore().clear();
  useConversationTitleFeature().registerAutomaticCandidate(conversationId);

  return assistantStore.activeConversation;
}

export function hasRenderableConversationContent(
  conversation: Conversation | null | undefined,
  messages: readonly BaseMessage[] = conversation?.messages ?? [],
): boolean {
  return conversation ? hasRenderableConversationMessages(messages) : false;
}
