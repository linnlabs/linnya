<!-- apps/renderer/features/AiAssistant/ui/AiAssistantInput.vue -->
<template>
  <div
    class="ai-assistant-input conversation-footer-shell"
    :class="`ai-assistant-input--${variant}`"
    @dragenter.capture="handleImageDragEnter"
    @dragover.capture="handleImageDragOver"
    @dragleave.capture="handleImageDragLeave"
    @drop.capture="handleImageDrop"
  >
    <!-- 输入区域 -->
    <div class="input-container">
      <RunTaskProgressTray
        v-if="runTaskProgress"
        :key="runTaskProgressKey"
        :task-state="runTaskProgress"
        :compact="variant === 'compact'"
      />
      <PendingSteerTray
        v-if="runSteering.items.value.length > 0"
        :items="runSteering.items.value"
        :compact="variant === 'compact'"
        @edit="handleSteerEdit"
        @withdraw="handleSteerWithdraw"
        @interrupt="handleSteerInterrupt"
      />
      <div
        class="input-wrapper conversation-footer-surface"
        :class="{
          'is-selector-interacting': isSelectorInteracting,
          'is-disabled': isInputDisabled,
          'has-input-accessories': visibleInputAccessories.length > 0,
        }"
      >
        <component
          :is="activeInputExtension.contextBar.component"
          v-if="activeInputExtension"
          :key="activeInputExtension.id"
          :payload="activeInputExtension.contextBar.payload.value"
          :handles="inputContextBarHandles"
        />

        <ConversationInputAccessoryHost
          :accessories="visibleInputAccessories"
          :disabled="isInputDisabled"
        />

        <AiAssistantQuotePreview />

        <ConversationImageAttachmentDraftStrip
          :items="imageDraftItems"
          :message="imageSubmitMessage"
          :disabled="isSubmissionStarting"
          @remove="handleRemoveImageDraft"
          @retry="handleRetryImageDraft"
        />

        <ConversationImageAttachmentPicker
          ref="imageAttachmentPickerRef"
          :disabled="isImageEntryDisabled"
          :title="imageEntryTitle"
          :show-trigger="false"
          @files-selected="handleImageFilesSelected"
        />

        <!-- 上栏：文本输入区域 -->
        <div class="input-top-section">
          <EditorContent
            :editor="editor ?? undefined"
            class="input-editor"
            :class="{ 'is-disabled': isInputDisabled }"
          />
        </div>

        <!-- 下栏：选择器和发送按钮 -->
        <AiAssistantInputFooter
          :variant="variant"
          :active-agent-choice-id="activeAgentChoiceId"
          :active-agent-choice-pill-text="activeAgentChoicePillText"
          :active-agent-choice-aria-label="activeAgentChoiceAriaLabel"
          :is-active-agent-choice-unavailable="isActiveAgentChoiceUnavailable"
          :fixed-model-state="fixedModelState"
          :primary-model-value="primaryModelValue"
          :model-select-options="modelSelectOptions"
          :primary-action="primaryAction"
          :is-primary-action-disabled="isPrimaryActionDisabled"
          :is-models-loading="isModelsLoading"
          :is-image-attachment-disabled="isImageEntryDisabled"
          :context-window-usage="contextWindowUsage"
          :context-window-conversation-information="contextWindowConversationInformation"
          :context-window-usage-scope-key="conversationSelectors.activeConversation.value?.id ?? null"
          :disabled="isInputDisabled"
          @update:agent-choice="handleAgentChoiceChange"
          @update:primary-model-value="handlePrimaryModelChange"
          @manage-models="openModelSettings"
          @manage-agents="openCustomAgentsPage"
          @selector-interaction-change="handleSelectorInteractionChange"
          @request-image-attachment="openImageAttachmentPicker"
          @submit="handleSubmit"
        >
          <template #command-permission>
            <ConversationCommandPermissionSelect
              :view="commandPermissionView"
              :loading="commandPermissionLoadState === 'loading'"
              :running="isInteractiveRunBusy(composerRun)"
              :disabled="disabled || isSubmissionStarting"
              @select="selectCommandPermission"
              @open-settings="uiStore.openSettingsModal('command-permission')"
            />
          </template>
        </AiAssistantInputFooter>

        <AiAssistantModelSetupOverlay
          v-if="isModelSetupRequired"
          @configure="openModelSetup"
        />

        <div
          v-if="isImageDragActive"
          class="ai-assistant-input__image-drop-overlay"
          :class="{ 'is-blocked': isImageEntryDisabled }"
        >
          {{
            conversationMessage(
              isImageEntryDisabled
                ? 'conversation.input.image.dropBlocked'
                : 'conversation.input.image.drop'
            )
          }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import ConversationCommandPermissionSelect from '../features/command-permissions/ui/ConversationCommandPermissionSelect.vue';
import { useConversationCommandPermission } from '../features/command-permissions/orchestration/useConversationCommandPermission';
import { ensureMaterializedConversation } from '../services/orchestration/ensureMaterializedConversation';
import { confirmPermissionLevelExpansion, useSettingsLocalization } from '@/domains/settings/public';

import { cancelAssistantActivity } from '../assistantActions';
import { currentClientNoticeDraftKey } from '../features/client-notices';
import { computed, ref, watch } from 'vue';
import { EditorContent } from '@tiptap/vue-3';
import { useAssistantStore } from '../store/assistantStore';
import { useConversationState } from '../store/conversationState';
import { useConversationSelectors } from '../store/selectors';
import {
  modelAcceptsUserImageInput,
  shouldPromptForModelSetup,
  useModelCatalogReadModel,
  useModelPickerReadModel,
  useModelPurposeBindings,
} from '@/domains/model-configuration';
import { useNavigationScope } from '@/app/navigation';
import { getWorkspaceNavigationPort } from '@/shared/ports/workspaceNavigationPort';
import { useChatFlowOrchestrator } from '../services/orchestration/chatFlowOrchestrator';
import {
  useActiveAgentChoice,
  useUnifiedConversationAgentChoices,
} from '../features/agent-choice';
import AiAssistantQuotePreview from './AiAssistantInput/AiAssistantQuotePreview.vue';
import AiAssistantInputFooter from './AiAssistantInput/AiAssistantInputFooter.vue';
import AiAssistantModelSetupOverlay from './AiAssistantInput/AiAssistantModelSetupOverlay.vue';
import type { ConversationSurfaceVariant } from '../definitions/conversationPresentation';
import { useComposerReferences } from '../features/composer-references';
import { useComposerEditor } from '../features/composer-editor';
import { useComposerSubmit } from '../features/composer-submit';
import {
  type ConversationInputContextBarHandles,
  useConversationInputExecution,
} from '../features/input-extensions';
import {
  ConversationInputAccessoryHost,
  useConversationInputAccessories,
} from '../features/input-accessories';
import { useConversationReferenceSuggestion } from '../features/reference-mention';
import { useConversationModelSelection } from '../features/model-selection/orchestration/useConversationModelSelection';
import { useConversationLocalization } from './useConversationLocalization';
import { useConversationInputPlaceholder } from './composables/useConversationInputPlaceholder';
import {
  ConversationImageAttachmentDraftStrip,
  ConversationImageAttachmentPicker,
  useComposerImageEntry,
  useConversationImageAttachmentDrafts,
} from '../features/image-attachments';
import {
  projectConversationInformation,
  useContextWindowUsagePresentation,
} from '../features/context-window-usage';
import { useHistoryList } from '../history/list';
import { useUIStore } from '../../../shared/stores/ui';
import { useNotificationStore } from '@/app/notification';
import {
  useInteractiveRunStore,
  pauseInteractiveRun,
  useDetachedInteractiveRunObservation,
  isInteractiveRunBusy,
  resolveComposerRunControl,
} from '../features/interactive-run';
import { useRunSteering } from '../features/run-steering/orchestration/useRunSteering';
import PendingSteerTray from '../features/run-steering/ui/PendingSteerTray.vue';
import { RunTaskProgressTray, useRunTaskProgress } from '../features/run-task-progress';

const props = defineProps<{
  placeholder?: string;
  variant?: ConversationSurfaceVariant;
  disabled?: boolean;
  onUserMessageCommitted?: () => void;
}>();

const variant = computed(() => props.variant ?? 'regular');

// Store
const assistantStore = useAssistantStore();
const interactiveRunStore = useInteractiveRunStore();
useDetachedInteractiveRunObservation(() => assistantStore.activeConversationId);
const conversationState = useConversationState();
const conversationSelectors = useConversationSelectors(conversationState);
const historyListStore = useHistoryList();
const composerReferences = useComposerReferences();
const modelCatalog = useModelCatalogReadModel();
const modelPicker = useModelPickerReadModel();
const modelBindings = useModelPurposeBindings();
const uiStore = useUIStore();
const notificationStore = useNotificationStore();
const navigationScope = useNavigationScope();
const { conversationMessage } = useConversationLocalization();
const composerRun = computed(() => interactiveRunStore.snapshotFor(assistantStore.activeConversationId));
const { settingsMessage } = useSettingsLocalization();
const permissionTarget = computed(() => assistantStore.activeConversationId
  ? { conversation_id: assistantStore.activeConversationId, project_id: navigationScope.currentProjectId }
  : null);
const {
  current: commandPermissionView,
  loadState: commandPermissionLoadState,
  busy: commandPermissionBusy,
  select: selectCommandPermission,
} = useConversationCommandPermission({
  target: permissionTarget,
  runStatus: computed(() => `${composerRun.value?.runId ?? ''}:${composerRun.value?.status ?? ''}`),
  draftKey: computed(currentClientNoticeDraftKey),
  materialize: () => {
    ensureMaterializedConversation(assistantStore, navigationScope);
    return permissionTarget.value;
  },
  confirmFullAccess: () => confirmPermissionLevelExpansion(settingsMessage, 'full_access', {
    title: conversationMessage('conversation.commandPermission.confirmFullAccessTitle'),
  }),
  reportWriteFailure: () => notificationStore.show(
    conversationMessage('conversation.commandPermission.changeFailed'),
    'error',
  ),
});

const contextWindowConversationInformation = computed(() => {
  const conversation = conversationSelectors.activeConversation.value;
  if (!conversation) return null;

  const historyConversation = historyListStore.conversations.find(
    candidate => candidate.conversation_id === conversation.id
  );
  return projectConversationInformation({
    createdAt: conversation.createdAt,
    messages: conversationSelectors.activeMessages.value,
    persistedUserMessageCount:
      historyConversation?.user_message_count ?? conversation.userMessageCount,
  });
});
// 编排器
const chatFlowOrchestrator = useChatFlowOrchestrator({
  onUserMessageCommitted: conversationId => {
    clearComposerDraft(conversationId);
    imageDrafts.acceptCommittedDraft(conversationId);
    // 消息已提交、草稿已清空，发送这一步就结束了；运行期间输入框转为插话。
    isSubmissionStarting.value = false;
    props.onUserMessageCommitted?.();
  },
});
// 没送达的插话转成新消息时，不能清空输入框或认领图片草稿：用户可能正在写下一条。
const steerFlowOrchestrator = useChatFlowOrchestrator({
  onUserMessageCommitted: () => props.onUserMessageCommitted?.(),
});
const inputExecution = useConversationInputExecution({
  isBusy: () => assistantStore.isBusy,
  isLoading: () => assistantStore.isLoading,
  isStreaming: () => assistantStore.isStreaming,
  cancel: () => cancelAssistantActivity(),
});
const activeInputExtension = inputExecution.activeExtension;
const referenceSuggestion = useConversationReferenceSuggestion({
  canUseReferences: () => activeInputExtension.value?.acceptsReferences ?? true,
  canMentionAgents: () => !isSteerMode.value && activeInputExtension.value === null,
  getCurrentProjectId: () => navigationScope.currentProjectId,
  getActiveAgentId: () => assistantStore.activeConversation?.selectedAgentId ?? null,
  onMaxAgentsReached: () => {
    notificationStore.show(conversationMessage('conversation.input.mention.maxAgentsReached'), 'info');
  },
  message: conversationMessage,
});
const imageDrafts = useConversationImageAttachmentDrafts();
const { items: imageDraftItems } = imageDrafts;
const isSubmissionStarting = ref(false);

const inputContextBarHandles: ConversationInputContextBarHandles = {
  composer: {
    insertInlineToken: token => insertInlineToken(token),
  },
  deactivate(): void | Promise<void> {
    const extension = activeInputExtension.value;
    if (!extension) return;
    return extension.onDeactivate();
  },
};

/** 消息提交前可能已经切到别的对话，只清发出的那一份，不动眼前正在写的。 */
const clearComposerDraft = (draftOwner: string = assistantStore.composerDraftOwner): void => {
  if (draftOwner === assistantStore.composerDraftOwner) clearComposerText();
  else assistantStore.setInputText('', draftOwner);
  composerReferences.clearReferences(draftOwner);
};

const isLoading = inputExecution.isLoading;
const isStreaming = inputExecution.isStreaming;
/** 正文运行进行中：输入框保持可用，发送就是插话（扩展运行仍按原规则禁用）。 */
const isSteerMode = computed(() =>
  !activeInputExtension.value && isInteractiveRunBusy(composerRun.value)
);
const isInputDisabled = computed(
  () =>
    props.disabled === true ||
    isLoading.value ||
    (inputExecution.isBusy.value && !isSteerMode.value) ||
    isSubmissionStarting.value
);
const unifiedAgentChoices = useUnifiedConversationAgentChoices();
const {
  activeAgentChoiceId,
  isActiveAgentChoiceUnavailable,
  activeAgentChoicePillText,
  activeAgentChoiceAriaLabel,
  fixedModelState,
  activeAgentSendBlock,
  isAgentChoiceUpdating,
  handleAgentChoiceChange,
} = useActiveAgentChoice({
  choices: unifiedAgentChoices,
  isInputDisabled,
  conversationMessage,
  modelPickerSnapshot: modelPicker.snapshot,
  catalogModels: modelCatalog.models,
});
const effectiveConversationModelId = computed(() =>
  fixedModelState.value.locked
    ? fixedModelState.value.modelConfigId
    : modelBindings.effectivePrimaryModelId.value
);
const contextWindowUsage = useContextWindowUsagePresentation({
  conversationId: computed(() => conversationSelectors.activeConversation.value?.id ?? null),
  historyLoadingConversationId: computed(() => conversationState.historyLoadingConversationId),
  modelId: effectiveConversationModelId,
  agentId: computed(() => conversationSelectors.activeConversation.value?.selectedAgentId ?? null),
  revision: conversationSelectors.activeMessageWindowRevision,
  busy: computed(() => isInteractiveRunBusy(composerRun.value)),
  runId: computed(() => composerRun.value?.runId),
  liveMessages: computed(() => conversationSelectors.activeConversation.value?.messages ?? []),
});
// 任务进度托盘读当前运行最新一次 task_write；换对话时重建托盘，展开状态不带到别的对话。
const runTaskProgress = useRunTaskProgress({
  conversationId: () => assistantStore.activeConversationId,
  messages: () => assistantStore.activeMessages,
});
const runTaskProgressKey = computed(() => assistantStore.activeConversationId ?? '');
const runSteering = useRunSteering({
  conversationId: computed(() => assistantStore.activeConversationId),
  readDraft: () => assistantStore.inputText,
  writeDraft: text => assistantStore.setInputText(text),
  sendAsNewMessage: text => steerFlowOrchestrator.sendChatMessage({ text }, {}),
  pauseRun: conversationId => pauseInteractiveRun(conversationId),
});
/** 插话首版只发文字：有图片或引用时不能在运行中发出。 */
const steerBlockedByAttachments = computed(() =>
  isSteerMode.value
  && (imageDraftItems.value.length > 0 || composerReferences.references.value.length > 0)
);
const isModelSetupRequired = computed(() =>
  shouldPromptForModelSetup(modelPicker.snapshot.value, isInputDisabled.value)
);
const visibleInputAccessories = useConversationInputAccessories({
  isBlockedByInputExtension: () => activeInputExtension.value !== null,
});
const activeChatModel = computed(() => {
  const activeModelId = effectiveConversationModelId.value;
  return modelCatalog.models.value.find(model => model.id === activeModelId);
});
const {
  imageAttachmentPickerRef,
  isImageDragActive,
  isImageEntryDisabled,
  imageEntryTitle,
  imageSubmitPreflight,
  imageSubmitMessage,
  openImageAttachmentPicker,
  handleImageFilesSelected,
  handleRemoveImageDraft,
  handleRetryImageDraft,
  handleImagePaste,
  handleImageDragEnter,
  handleImageDragOver,
  handleImageDragLeave,
  handleImageDrop,
} = useComposerImageEntry({
  drafts: imageDrafts,
  isInputDisabled,
  activeInputExtension,
  steerBlockedByAttachments,
  hasReferences: computed(() => composerReferences.references.value.length > 0),
  activeModelAcceptsUserImages: computed(() => modelAcceptsUserImageInput(activeChatModel.value)),
  conversationMessage,
});

// 切换 Agent 的保存很短：只拦发送，不把输入框置为禁用外观，否则正文和占位符会闪一下。
const canSend = computed(() => {
  return imageSubmitPreflight.value.ok && !isInputDisabled.value && !isAgentChoiceUpdating.value && !commandPermissionBusy.value
    && !steerBlockedByAttachments.value;
});
const primaryControl = computed(() =>
  resolveComposerRunControl({
    // 非空但尚未就绪的附件仍表示发送意图；禁用发送，不能误点成继续旧运行。
    hasDraft: imageSubmitPreflight.value.ok || imageSubmitPreflight.value.reason !== 'empty_input',
    run: activeInputExtension.value
      ? undefined
      : composerRun.value,
    extensionStreaming: Boolean(activeInputExtension.value && isStreaming.value),
  })
);
const primaryAction = computed(() => primaryControl.value.action);
const isPrimaryActionDisabled = computed(
  () =>
    props.disabled === true ||
    primaryControl.value.disabled ||
    (primaryAction.value === 'send' && !canSend.value)
);

const isModelsLoading = computed(() => modelCatalog.activeOperation.value !== null);
const isFooterSelectorInteracting = ref(false);
const isSelectorInteracting = computed(
  () => isFooterSelectorInteracting.value || referenceSuggestion.isOpen.value
);

const inputPlaceholder = computed(() => {
  if (props.placeholder && props.placeholder.trim().length > 0) {
    return props.placeholder;
  }
  if (isSteerMode.value) return conversationMessage('conversation.input.steerPlaceholder');
  return conversationMessage('conversation.input.placeholder');
});

const { editor, insertInlineToken, readPlainText, readMentionedAgents, clearComposerText } = useComposerEditor({
  isDisabled: isInputDisabled,
  isStreaming,
  placeholder: inputPlaceholder,
  suggestionExtension: referenceSuggestion.editorExtension,
  isSuggestionOpen: () => referenceSuggestion.isOpen.value,
  onSubmit: () => { void handleSubmit(); },
  onPaste: handleImagePaste,
  onTextChange: text => { activeInputExtension.value?.onTextChange?.(text); },
});
useConversationInputPlaceholder(inputPlaceholder, () => editor.value);

const conversationModelSelection = useConversationModelSelection({
  modelCatalog,
  modelPicker,
  modelBindings,
  hasImageDrafts: () => imageDraftItems.value.length > 0,
  isDisabled: () => isInputDisabled.value,
  conversationMessage,
});
const primaryModelValue = conversationModelSelection.primaryModelValue;
const modelSelectOptions = conversationModelSelection.modelSelectOptions;

const handlePrimaryModelChange = conversationModelSelection.selectPrimaryModelMenuValue;

const openModelSettings = () => uiStore.openSettingsModal('model-management');
const openCustomAgentsPage = () => {
  void getWorkspaceNavigationPort().openCustomAgents({
    projectId: navigationScope.currentProjectId,
  });
};
const openModelSetup = (): void => {
  uiStore.openSettingsModal('model');
};

/**
 * 中文说明：
 * - 过去依赖 `:has(select:focus)` 推断“底栏选择器是否正在交互”；
 * - 但这里实际使用的是自定义下拉，不是原生 select，导致样式判断既不准确也会触发昂贵的 CSS 重算；
 * - 改为由 footer 显式上报交互状态，父组件只做简单 class 切换。
 */
const handleSelectorInteractionChange = (value: boolean) => {
  isFooterSelectorInteracting.value = value;
};

const checkBeforeSend = (): boolean => {
  const block = activeAgentSendBlock.value;
  if (!block.blocked) return true;
  if (block.kind === 'pending') return false;
  if (block.kind === 'deleted') {
    notificationStore.show(block.message, 'warning');
    return false;
  }
  notificationStore.show(block.message, 'warning', {
    action: {
      label: block.actionLabel,
      onClick: () => {
        void getWorkspaceNavigationPort().openCustomAgents({
          projectId: navigationScope.currentProjectId,
          agentId: block.rawAgentId,
        });
      },
    },
  });
  return false;
};

const { handleSubmit, handleSteerEdit, handleSteerWithdraw, handleSteerInterrupt } = useComposerSubmit({
  chatFlow: chatFlowOrchestrator,
  runSteering,
  composerReferences,
  imageDraftItems,
  activeInputExtension,
  readPlainText,
  readMentionedAgents,
  beforeSend: checkBeforeSend,
  clearComposerDraft,
  isSubmissionStarting,
  isSteerMode,
  canSend,
  primaryAction,
  isPrimaryActionDisabled,
});

watch(activeInputExtension, (nextExtension, previousExtension) => {
  if (previousExtension && previousExtension.id !== nextExtension?.id) {
    clearComposerText();
  }
});
</script>
