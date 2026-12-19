
import { useConversationProjectionActions } from '@/domains/conversation/projectionActions';
import type { NavigationScope } from '@/app/navigation';
import {
  areNavigationScopesEqual,
  useNavigationScope,
} from '@/app/navigation';
import { discardComposerDraft } from '../../features/composer-drafts';
import { useConversationTitleFeature } from '../../features/conversation-title';
import { useInteractiveRunStore } from '../../features/interactive-run';
import { useMessageWindowStore } from '../../message-window/store/messageWindowStore';
import { useAssistantStore } from '../../store/assistantStore';
import { useConversationState } from '../../store/conversationState';
import { useHistoryList } from '../list';
import { useHistoryLoader } from '../loader';

/**
 * 后端已经完成完整删除后，Renderer 才一次性丢弃本地 read model。普通删除与失败
 * cleanup 重试必须共用这里，避免其中一条入口遗漏迟到加载、运行或导航状态。
 */
export function prepareConversationDeletionCommit(input: {
  readonly conversationId: string;
  readonly scope: NavigationScope;
}): () => void {
  const { conversationId, scope } = input;
  const assistantStore = useAssistantStore();
  const conversationState = useConversationState();
  const historyListStore = useHistoryList();
  const historyLoaderStore = useHistoryLoader();
  const interactiveRunStore = useInteractiveRunStore();
  const messageWindowStore = useMessageWindowStore();
  const titleFeature = useConversationTitleFeature();
  const navigationScope = useNavigationScope();
  return () => {
    const isActiveAtCommit = conversationState.activeConversationId === conversationId;
    titleFeature.discardConversation(conversationId);
    discardComposerDraft(conversationId);
    const loadingInvalidation = historyLoaderStore.forgetConversation(conversationId);
    if (loadingInvalidation.bufferRequestToken !== null) {
      useConversationProjectionActions().discardHistoryLoadingSseBuffer(
        conversationId,
        loadingInvalidation.bufferRequestToken,
        'conversation-deleted',
      );
    }
    if (
      loadingInvalidation.ownsLoadingState
      && conversationState.historyLoadingConversationId === conversationId
    ) {
      conversationState.setHistoryLoadingConversation(null);
    }
    useConversationProjectionActions().cleanupConversationProjection(conversationId);
    interactiveRunStore.forgetConversation(conversationId);

    if (assistantStore.selectedConversationId === conversationId) {
      assistantStore.setSelectedConversation(null);
    }
    if (messageWindowStore.conversationId === conversationId) {
      messageWindowStore.clear();
    }

    historyListStore.forgetConversation(conversationId);
    if (conversationState.conversations.some(conversation => conversation.id === conversationId)) {
      conversationState.deleteConversation(conversationId);
    }
    if (navigationScope.getLastActiveConversation(scope) === conversationId) {
      navigationScope.forgetLastActiveConversation(scope);
    }
    if (
      isActiveAtCommit
      && areNavigationScopesEqual(navigationScope.currentScope, scope)
    ) {
      navigationScope.startDraft(scope);
      assistantStore.clearError();
    }
  };
}
