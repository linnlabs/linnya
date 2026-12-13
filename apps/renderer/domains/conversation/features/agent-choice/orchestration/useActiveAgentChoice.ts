import { computed, ref, type Ref } from 'vue';
import { useNavigationScope } from '@/app/navigation';
import {
  resolveConversationAgentChoiceTextPresentation,
  type LocalizedTextResolver,
} from '@/app/plugins/functions/pluginContributionPresentation';
import type { ConversationMessageResolver } from '../../../definitions/conversationMessages';
import { useAssistantStore } from '../../../store/assistantStore';
import { captureConversationClientNotice } from '../../client-notices';
import {
  resolveConversationAgentChoice,
  type ConversationAgentChoiceDescriptor,
  type ConversationAgentChoiceId,
} from '../definitions/conversationAgentChoice';
import { resolveRetiredConversationAgentName } from '../functions/retiredConversationAgentName';
import { applyConversationAgentChoice } from './applyConversationAgentChoice';

/**
 * 输入框里当前会话的 Agent 选择：用哪个选项展示、会话记录的 Agent 已不可用时怎么提示，以及切换。
 * 会话级 Agent 产品身份是单一真源；菜单项 id 只负责把 registry 贡献映射到该身份。
 */
export function useActiveAgentChoice(input: {
  readonly choices: Readonly<Ref<readonly ConversationAgentChoiceDescriptor[]>>;
  readonly isInputDisabled: Readonly<Ref<boolean>>;
  readonly conversationMessage: ConversationMessageResolver;
  readonly translate: LocalizedTextResolver;
}) {
  const { choices, isInputDisabled, conversationMessage, translate } = input;
  const assistantStore = useAssistantStore();
  const navigationScope = useNavigationScope();

  const isAgentChoiceUpdating = ref(false);

  const activeConversationAgentChoice = computed(() =>
    resolveConversationAgentChoice(
      assistantStore.activeConversation?.selectedAgentId ?? null,
      choices.value
    )
  );
  const activeAgentChoiceId = computed<ConversationAgentChoiceId | null>(() => {
    return activeConversationAgentChoice.value?.id ?? null;
  });
  /** 会话记录的 Agent 已不在可用选项中：仍展示提示，但按警示状态而非选中状态呈现。 */
  const isActiveAgentChoiceUnavailable = computed(() =>
    activeConversationAgentChoice.value === null
    && Boolean(assistantStore.activeConversation?.selectedAgentId)
  );
  const activeAgentChoicePillText = computed(() => {
    const agentChoice = activeConversationAgentChoice.value;
    if (agentChoice) return resolveConversationAgentChoiceTextPresentation(agentChoice, translate).pillText;
    const selectedAgentId = assistantStore.activeConversation?.selectedAgentId;
    if (!selectedAgentId) return null;
    return resolveRetiredConversationAgentName(selectedAgentId, conversationMessage)
      ?? conversationMessage('conversation.input.agentChoice.unavailable');
  });
  const activeAgentChoiceAriaLabel = computed(() => {
    const agentChoice = activeConversationAgentChoice.value;
    return agentChoice
      ? resolveConversationAgentChoiceTextPresentation(agentChoice, translate).ariaLabel
      : assistantStore.activeConversation?.selectedAgentId
        ? conversationMessage('conversation.input.agentChoice.unavailableDescription')
        : null;
  });

  /**
   * 会话级 Agent 选择：Host 持久化成功后才更新 Renderer read model。
   */
  const handleAgentChoiceChange = async (agentChoiceId: ConversationAgentChoiceId | null) => {
    if (isInputDisabled.value || isAgentChoiceUpdating.value) return;

    isAgentChoiceUpdating.value = true;
    try {
      await applyConversationAgentChoice({
        assistantStore,
        scopeStore: navigationScope,
        agentChoiceId,
        choices: choices.value,
      });
    } catch (error) {
      console.error('[AiAssistantInput] 更新会话 Agent 失败:', error);
      captureConversationClientNotice(assistantStore.activeConversationId, { error_kind: 'control', operation: 'select_agent', reason_code: 'agent_choice_not_saved' });
      assistantStore.setError(conversationMessage('conversation.input.agentChoice.persistFailed'));
    } finally {
      isAgentChoiceUpdating.value = false;
    }
  };

  return {
    activeAgentChoiceId,
    isActiveAgentChoiceUnavailable,
    activeAgentChoicePillText,
    activeAgentChoiceAriaLabel,
    isAgentChoiceUpdating,
    handleAgentChoiceChange,
  };
}
