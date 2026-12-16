import { PromptKeys } from '@app/schemas';
import { generateMessageId } from '@shared/utils/idUtils';
import { runOneShot } from '@app/model-inference';
import { useConversationState } from '../../../store/conversationState';
import { historyApiService } from '../../../history/services/historyApiService';
import { useHistoryList } from '../../../history/list';
import type { ConversationTitleCoordinator } from '../definitions/conversationTitle';
import { useConversationTitleCandidateStore } from '../store/conversationTitleCandidateStore';
import { useConversationTitleSettingsStore } from '../store/conversationTitleSettingsStore';
import { createConversationTitleCoordinator } from './conversationTitleCoordinator';

const coordinatorByCandidateStore = new WeakMap<object, ConversationTitleCoordinator>();

export function useConversationTitleFeature(): ConversationTitleCoordinator {
  const candidateStore = useConversationTitleCandidateStore();
  const existing = coordinatorByCandidateStore.get(candidateStore);
  if (existing) return existing;

  const settingsStore = useConversationTitleSettingsStore();
  const conversationState = useConversationState();
  const historyListStore = useHistoryList();
  const coordinator = createConversationTitleCoordinator({
    candidates: candidateStore,
    isAutomaticTitleEnabled: () => settingsStore.isAutomaticTitleEnabled,
    createGenerationId: generateMessageId,
    generateTitle: async (_conversationId, userText, _generationId, signal) => {
      return await runOneShot(PromptKeys.CONVERSATION_TITLE, { userText }, { signal });
    },
    persistTitle: async (conversationId, title) => {
      await historyApiService.updateTitle(conversationId, title);
    },
    commitTitle: (conversationId, title, origin) => {
      conversationState.updateConversationTitle(conversationId, title, origin);
      historyListStore.updateConversation(conversationId, { title });
    },
    reportFallbackPersistenceFailure: (conversationId, error) => {
      console.warn('[ConversationTitle] 首问标题持久化失败', {
        conversationId,
        error,
      });
    },
    reportGenerationFailure: (conversationId, error) => {
      console.warn('[ConversationTitle] 新会话自动标题生成失败，保留首问标题', {
        conversationId,
        error,
      });
    },
  });

  coordinatorByCandidateStore.set(candidateStore, coordinator);
  return coordinator;
}
