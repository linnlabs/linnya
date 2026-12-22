import { computed, ref, watch, type Ref } from 'vue';
import type { ModelPickerSnapshot } from '@app/schemas/model-picker';
import { useNavigationScope } from '@/app/navigation';
import type { ConversationMessageResolver } from '../../../definitions/conversationMessages';
import { useAssistantStore } from '../../../store/assistantStore';
import { captureConversationClientNotice } from '../../client-notices';
import {
  findUserAgentDirectoryPort,
  isCustomAgentRuntimeId,
  type UserAgentDirectoryPort,
} from '../../user-agents';
import {
  resolveConversationAgentChoice,
  type ConversationAgentChoiceDescriptor,
  type ConversationAgentChoiceId,
} from '../definitions/conversationAgentChoice';
import {
  resolveFixedAgentModelState,
  type FixedAgentCatalogModel,
  type FixedAgentModelState,
} from '../functions/fixedAgentModel';
import { resolveRetiredConversationAgentName } from '../functions/retiredConversationAgentName';
import { applyConversationAgentChoice } from './applyConversationAgentChoice';

export type ActiveAgentSendBlock =
  | { readonly blocked: false }
  | { readonly blocked: true; readonly kind: 'pending' }
  | { readonly blocked: true; readonly kind: 'deleted'; readonly message: string }
  | {
      readonly blocked: true;
      readonly kind: 'fixed_model_unavailable';
      readonly message: string;
      readonly actionLabel: string;
      readonly rawAgentId: string | null;
    };

/**
 * 输入框里当前会话的 Agent 选择：用哪个选项展示、已删除/已不可用与固定模型锁定时怎么提示，以及切换。
 * 会话级 Agent 产品身份是单一真源；插件贡献与用户自定义 Agent 合并后共用同一查找。
 */
export function useActiveAgentChoice(input: {
  readonly choices: Readonly<Ref<readonly ConversationAgentChoiceDescriptor[]>>;
  readonly isInputDisabled: Readonly<Ref<boolean>>;
  readonly conversationMessage: ConversationMessageResolver;
  readonly userAgentDirectory?: UserAgentDirectoryPort;
  readonly modelPickerSnapshot?: Readonly<Ref<ModelPickerSnapshot | null>>;
  readonly catalogModels?: Readonly<Ref<readonly FixedAgentCatalogModel[]>>;
}) {
  const { choices, isInputDisabled, conversationMessage } = input;
  const userAgentDirectory = input.userAgentDirectory ?? findUserAgentDirectoryPort();
  const assistantStore = useAssistantStore();
  const navigationScope = useNavigationScope();

  const isAgentChoiceUpdating = ref(false);
  const deletedAgentNamesById = ref<Record<string, string | null>>({});

  const selectedAgentId = computed(() => assistantStore.activeConversation?.selectedAgentId ?? null);

  const activeConversationAgentChoice = computed(() =>
    resolveConversationAgentChoice(selectedAgentId.value, choices.value),
  );
  const activeAgentChoiceId = computed<ConversationAgentChoiceId | null>(() => {
    return activeConversationAgentChoice.value?.id ?? null;
  });

  /** 自定义 Agent 名录尚未完成首次加载时，不把历史记录里的 `custom:` Agent 闪成“已不可用”。 */
  const isActiveAgentChoicePending = computed(() =>
    isCustomAgentRuntimeId(selectedAgentId.value)
    && activeConversationAgentChoice.value === null
    && !userAgentDirectory.ready.value,
  );

  const isActiveAgentChoiceDeleted = computed(() =>
    isCustomAgentRuntimeId(selectedAgentId.value)
    && activeConversationAgentChoice.value === null
    && userAgentDirectory.ready.value,
  );

  let deletedLookupSeq = 0;
  watch(
    () => [selectedAgentId.value, isActiveAgentChoiceDeleted.value] as const,
    ([targetAgentId, isDeleted]) => {
      if (!targetAgentId || !isDeleted) return;
      if (targetAgentId in deletedAgentNamesById.value) return;
      const seq = ++deletedLookupSeq;
      void userAgentDirectory.resolveDeletedAgentName(targetAgentId).then((name) => {
        if (seq !== deletedLookupSeq && selectedAgentId.value !== targetAgentId) return;
        deletedAgentNamesById.value = {
          ...deletedAgentNamesById.value,
          [targetAgentId]: name,
        };
      });
    },
    { immediate: true },
  );

  const deletedAgentName = computed<string | null>(() => {
    const id = selectedAgentId.value;
    if (!id || !isActiveAgentChoiceDeleted.value) return null;
    return deletedAgentNamesById.value[id] ?? null;
  });

  /** 会话记录的 Agent 已不在可用选项中：仍展示提示，但按警示状态而非选中状态呈现。 */
  const isActiveAgentChoiceUnavailable = computed(() =>
    !isActiveAgentChoicePending.value
    && activeConversationAgentChoice.value === null
    && Boolean(selectedAgentId.value),
  );

  const activeAgentChoicePillText = computed(() => {
    if (isActiveAgentChoicePending.value) return null;
    const agentChoice = activeConversationAgentChoice.value;
    if (agentChoice) return agentChoice.pillText;
    const id = selectedAgentId.value;
    if (!id) return null;
    if (isActiveAgentChoiceDeleted.value) {
      return deletedAgentName.value
        ? conversationMessage('conversation.input.agentChoice.deletedNamed', { name: deletedAgentName.value })
        : conversationMessage('conversation.input.agentChoice.deleted');
    }
    return resolveRetiredConversationAgentName(id, conversationMessage)
      ?? conversationMessage('conversation.input.agentChoice.unavailable');
  });

  const activeAgentChoiceAriaLabel = computed(() => {
    if (isActiveAgentChoicePending.value) return null;
    const agentChoice = activeConversationAgentChoice.value;
    if (agentChoice) return agentChoice.ariaLabel;
    const id = selectedAgentId.value;
    if (!id) return null;
    if (isActiveAgentChoiceDeleted.value) {
      return deletedAgentName.value
        ? conversationMessage('conversation.input.agentChoice.deletedSendBlocked', { name: deletedAgentName.value })
        : conversationMessage('conversation.input.agentChoice.deletedUnnamedSendBlocked');
    }
    return conversationMessage('conversation.input.agentChoice.unavailableDescription');
  });

  const fixedModelState = computed<FixedAgentModelState>(() => resolveFixedAgentModelState({
    activeChoice: activeConversationAgentChoice.value,
    pickerSnapshot: input.modelPickerSnapshot?.value ?? null,
    catalogModels: input.catalogModels?.value ?? [],
    conversationMessage,
  }));

  const activeAgentSendBlock = computed<ActiveAgentSendBlock>(() => {
    if (isActiveAgentChoicePending.value) {
      return { blocked: true, kind: 'pending' };
    }
    if (isActiveAgentChoiceDeleted.value) {
      return {
        blocked: true,
        kind: 'deleted',
        message: deletedAgentName.value
          ? conversationMessage('conversation.input.agentChoice.deletedSendBlocked', { name: deletedAgentName.value })
          : conversationMessage('conversation.input.agentChoice.deletedUnnamedSendBlocked'),
      };
    }
    if (fixedModelState.value.locked && !fixedModelState.value.available) {
      return {
        blocked: true,
        kind: 'fixed_model_unavailable',
        message: conversationMessage('conversation.input.agentChoice.fixedModelUnavailableNotice', {
          name: fixedModelState.value.agentName,
        }),
        actionLabel: conversationMessage('conversation.input.agentChoice.editAction'),
        rawAgentId: fixedModelState.value.rawAgentId,
      };
    }
    return { blocked: false };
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
    activeConversationAgentChoice,
    activeAgentChoiceId,
    isActiveAgentChoicePending,
    isActiveAgentChoiceDeleted,
    isActiveAgentChoiceUnavailable,
    activeAgentChoicePillText,
    activeAgentChoiceAriaLabel,
    fixedModelState,
    activeAgentSendBlock,
    isAgentChoiceUpdating,
    handleAgentChoiceChange,
  };
}
