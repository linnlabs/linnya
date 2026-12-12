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
          :items="imageDraftStore.items"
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

        <button
          v-if="isModelSetupRequired"
          type="button"
          class="ai-assistant-input__model-setup-overlay"
          :aria-label="conversationMessage('conversation.input.model.configure')"
          @click="openModelSetup"
        >
          <!--
            外层蒙版约束光的轮廓，内部旋转对称锥形渐变由合成器驱动沿描边绕行。
            不能省掉蒙版：圆角矩形轮廓必须由环形蒙版裁切才能贴合四处转角。
          -->
          <span
            class="ai-assistant-input__model-setup-border-flow-track"
            aria-hidden="true"
          >
            <span class="ai-assistant-input__model-setup-border-flow-beam" />
          </span>
          <span class="ai-assistant-input__model-setup-content">
            <span
              class="ai-assistant-input__model-setup-dot"
              aria-hidden="true"
            />
            <span class="ai-assistant-input__model-setup-label">
              {{ conversationMessage('conversation.input.model.configure') }}
            </span>
            <ChevronIcon
              direction="right"
              class="ai-assistant-input__model-setup-arrow"
              aria-hidden="true"
            />
          </span>
        </button>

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
import { useConversationProjectionActions } from '@/domains/conversation/projectionActions';

import { cancelAssistantActivity } from '../assistantActions';
import { registerComposerInputFocus } from '../features/composer-focus';
import { captureConversationClientNotice, currentClientNoticeDraftKey } from '../features/client-notices';
import { computed, ref, shallowRef, watch, onMounted, onBeforeUnmount } from 'vue';
import { Editor as TiptapEditor, EditorContent } from '@tiptap/vue-3';
import type { Content, Editor as TiptapCoreEditor } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { Placeholder, UndoRedo as History } from '@tiptap/extensions';
import HardBreak from '@tiptap/extension-hard-break';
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
import { useConversationAgentChoices } from '@/app/plugins/composables';
import { useLocalization } from '@/app/localization';
import { resolveConversationAgentChoiceTextPresentation } from '@/app/plugins/functions/pluginContributionPresentation';
import { useChatFlowOrchestrator } from '../services/orchestration/chatFlowOrchestrator';
import {
  applyConversationAgentChoice,
  resolveConversationAgentChoice,
  resolveRetiredConversationAgentName,
  type ConversationAgentChoiceId,
} from '../features/agent-choice';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import AiAssistantQuotePreview from './AiAssistantInput/AiAssistantQuotePreview.vue';
import AiAssistantInputFooter from './AiAssistantInput/AiAssistantInputFooter.vue';
import type { ConversationSurfaceVariant } from '../definitions/conversationPresentation';
import { buildUserQuotePayloadFromConversationReferences } from '../functions/conversationReferences';
import { useComposerReferences } from '../features/composer-references';
import {
  type ConversationInputContextBarHandles,
  type ConversationInputExtensionSubmitPayload,
  createRegisteredConversationInputEditorExtensions,
  executeConversationInputExtensionSubmit,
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
  type ConversationImageAttachmentPickerHandle,
  type ConversationImageEntrySource,
  createConversationImageDraftSubmissionSnapshot,
  resolveImageAttachmentErrorMessage,
  resolveConversationImageSubmitPreflight,
  selectConversationImageFiles,
  useConversationImageAttachmentDrafts,
} from '../features/image-attachments';
import {
  projectConversationInformation,
  useContextWindowUsagePresentation,
} from '../features/context-window-usage';
import { prepareComposerReferencesForSubmit } from '../features/composer-references';
import { useHistoryList } from '../history/list';
import { useUIStore } from '../../../shared/stores/ui';
import { useNotificationStore } from '@/app/notification';
import {
  useInteractiveRunStore,
  pauseInteractiveRun,
  continueInteractiveRun,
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
let referencePreparation: AbortController | undefined;
const modelCatalog = useModelCatalogReadModel();
const modelPicker = useModelPickerReadModel();
const modelBindings = useModelPurposeBindings();
const uiStore = useUIStore();
const notificationStore = useNotificationStore();
const navigationScope = useNavigationScope();
const { conversationMessage } = useConversationLocalization();
const { t } = useLocalization();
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
    4000,
  ),
});

const contextWindowUsage = useContextWindowUsagePresentation({
  conversationId: computed(() => conversationSelectors.activeConversation.value?.id ?? null),
  historyLoadingConversationId: computed(() => conversationState.historyLoadingConversationId),
  modelId: modelBindings.effectivePrimaryModelId,
  agentId: computed(() => conversationSelectors.activeConversation.value?.selectedAgentId ?? null),
  revision: conversationSelectors.activeMessageWindowRevision,
  busy: computed(() => isInteractiveRunBusy(composerRun.value)),
  runId: computed(() => composerRun.value?.runId),
  liveMessages: computed(() => conversationSelectors.activeConversation.value?.messages ?? []),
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
  onUserMessageCommitted: () => {
    clearComposerDraft();
    imageDraftController.acceptCommitted();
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
});
const { store: imageDraftStore, controller: imageDraftController } =
  useConversationImageAttachmentDrafts();
const imageEntryMessage = ref('');
const isSubmissionStarting = ref(false);
const isAgentChoiceUpdating = ref(false);
const isImageDragActive = ref(false);
const imageAttachmentPickerRef = ref<ConversationImageAttachmentPickerHandle | null>(null);
let imageDragDepth = 0;

// Tiptap 编辑器
/**
 * 这里显式使用 `@tiptap/vue-3` 导出的 Editor 实例类型：
 * - 该类型与 `<editor-content :editor="...">` 的 prop 定义保持一致；
 * - 避免因“同名 Editor 来自不同声明/包”造成的 TS 不兼容报错。
 */
/**
 * 用 `EditorContent` 的 props 类型作为“单一真源”，彻底避免 tiptap 的 Editor 类型在不同导出路径下出现不兼容。
 */
type EditorForEditorContent = InstanceType<typeof EditorContent>['$props']['editor'];

/**
 * 说明：
 * - 我们内部用 `null` 表示“尚未创建 Editor”更符合直觉；
 * - 传给 `<EditorContent>` 时用 `editor ?? undefined` 转换为 `undefined`，与 props 类型对齐。
 */
const editor = shallowRef<EditorForEditorContent | null>(null);
const unregisterInputFocus = registerComposerInputFocus(() => {
  const current = editor.value;
  if (!current || !current.view.dom.getClientRects().length) return false;
  return current.commands.focus();
});

const inputContextBarHandles: ConversationInputContextBarHandles = {
  composer: {
    insertInlineToken(token): boolean {
      if (!editor.value) return false;
      return editor.value
        .chain()
        .focus()
        .insertContent({
          type: token.type,
          attrs: { ...token.attributes },
        })
        .run();
    },
  },
  deactivate(): void | Promise<void> {
    const extension = activeInputExtension.value;
    if (!extension) return;
    return extension.onDeactivate();
  },
};

const clearComposerText = (): void => {
  assistantStore.setInputText('');
  editor.value?.commands.clearContent();
};

const clearComposerDraft = (): void => {
  clearComposerText();
  composerReferences.clearReferences();
};

/**
 * 从 Tiptap Editor 中提取“可发送”的纯文本（保留换行）。
 *
 * 根因说明：
 * - 之前发送前做了 `replace(/\n{2,}/g, '\n')`，会把用户主动输入的多行/空行压扁；
 * - TipTap schema serializer 会调用扩展的 `renderText`，hardBreak 和自定义 inline token
 *   与普通文本走同一条序列化路径，conversation 不按节点名分支。
 */
type PlainTextEditor = Pick<TiptapCoreEditor, 'getText'>;

const getEditorPlainText = (value?: PlainTextEditor | null): string => {
  if (!value) return '';
  return value.getText({ blockSeparator: '\n' });
};

/**
 * 将纯文本（包含 '\n'）转换为可被 Tiptap `setContent` 接收的 JSON 文档。
 *
 * 重要说明（根因关联）：
 * - 本组件内部用 schema serializer 把“段落分隔”和 hardBreak 都序列化为 '\n'；
 * - 因此从纯文本无法可靠还原“这是段落还是 hard_break”，这里统一回放为同一段落内的 `hardBreak`，
 *   目标是确保“视觉换行”稳定不丢（避免 `setContent(string)` 解析时吞掉换行）。
 */
const plainTextToTiptapContent = (text: string): Content => {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const paragraphContent: Array<{ type: 'text'; text: string } | { type: 'hardBreak' }> = [];

  lines.forEach((line, idx) => {
    if (line.length > 0) {
      paragraphContent.push({ type: 'text', text: line });
    }
    if (idx !== lines.length - 1) {
      paragraphContent.push({ type: 'hardBreak' });
    }
  });

  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: paragraphContent,
      },
    ],
  };
};

/**
 * 会话级 Agent 产品身份是单一真源；菜单项 id 只负责把 registry 贡献映射到该身份。
 */
const enabledConversationAgentChoices = useConversationAgentChoices();
const activeConversationAgentChoice = computed(() =>
  resolveConversationAgentChoice(
    assistantStore.activeConversation?.selectedAgentId ?? null,
    enabledConversationAgentChoices.value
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
  if (agentChoice) return resolveConversationAgentChoiceTextPresentation(agentChoice, t).pillText;
  const selectedAgentId = assistantStore.activeConversation?.selectedAgentId;
  if (!selectedAgentId) return null;
  return resolveRetiredConversationAgentName(selectedAgentId, conversationMessage)
    ?? conversationMessage('conversation.input.agentChoice.unavailable');
});
const activeAgentChoiceAriaLabel = computed(() => {
  const agentChoice = activeConversationAgentChoice.value;
  return agentChoice
    ? resolveConversationAgentChoiceTextPresentation(agentChoice, t).ariaLabel
    : assistantStore.activeConversation?.selectedAgentId
      ? conversationMessage('conversation.input.agentChoice.unavailableDescription')
      : null;
});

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
  && (imageDraftStore.items.length > 0 || composerReferences.references.value.length > 0)
);
const isModelSetupRequired = computed(() =>
  shouldPromptForModelSetup(modelPicker.snapshot.value, isInputDisabled.value)
);
const isImageEntryDisabled = computed(
  () => isInputDisabled.value || activeInputExtension.value?.acceptsAttachments === false
);
const imageEntryTitle = computed(() =>
  activeInputExtension.value?.acceptsAttachments === false
    ? conversationMessage('conversation.input.image.extensionUnsupported')
    : conversationMessage('conversation.input.image.add')
);

function openImageAttachmentPicker(): void {
  imageAttachmentPickerRef.value?.openPicker();
}
const visibleInputAccessories = useConversationInputAccessories({
  isBlockedByInputExtension: () => activeInputExtension.value !== null,
});
const activeChatModel = computed(() => {
  const activeModelId = modelBindings.effectivePrimaryModelId.value;
  return modelCatalog.models.value.find(model => model.id === activeModelId);
});
const imageSubmitPreflight = computed(() =>
  resolveConversationImageSubmitPreflight({
    text: assistantStore.inputText,
    items: imageDraftStore.items,
    activeModelAcceptsUserImages: modelAcceptsUserImageInput(activeChatModel.value),
    extensionAcceptsAttachments: activeInputExtension.value?.acceptsAttachments ?? true,
  })
);
const imageSubmitMessage = computed(() => {
  if (imageEntryMessage.value) return imageEntryMessage.value;
  if (steerBlockedByAttachments.value) return conversationMessage('conversation.steer.attachmentsUnsupported');
  if (imageDraftStore.items.length === 0 || imageSubmitPreflight.value.ok) return '';
  if (imageSubmitPreflight.value.reason === 'model_unsupported') {
    return conversationMessage('conversation.error.imageModelUnsupported');
  }
  if (imageSubmitPreflight.value.reason === 'extension_unsupported') {
    return conversationMessage('conversation.input.image.extensionUnsupported');
  }
  return '';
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

function stageImageFiles(input: {
  readonly source: ConversationImageEntrySource;
  readonly files: readonly File[];
  readonly hasPlainText?: boolean;
}): boolean {
  const selection = selectConversationImageFiles(input);
  if (selection.files.length === 0) return false;
  if (isImageEntryDisabled.value) {
    if (activeInputExtension.value?.acceptsAttachments === false) {
      imageEntryMessage.value = conversationMessage(
        'conversation.input.image.extensionUnsupported'
      );
    }
    return selection.shouldConsumeEvent;
  }

  const result = imageDraftController.stageFiles(selection.files);
  imageEntryMessage.value =
    result.kind === 'rejected'
      ? conversationMessage(resolveImageAttachmentErrorMessage(result.code))
      : '';
  return selection.shouldConsumeEvent;
}

function handleImageFilesSelected(files: readonly File[]): void {
  stageImageFiles({ source: 'picker', files });
}

function handleRemoveImageDraft(clientId: string): void {
  imageDraftController.remove(clientId);
  imageEntryMessage.value = '';
}

function handleRetryImageDraft(clientId: string): void {
  if (imageDraftController.retry(clientId)) imageEntryMessage.value = '';
}

function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

function handleImageDragEnter(event: DragEvent): void {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  imageDragDepth += 1;
  isImageDragActive.value = true;
}

function handleImageDragOver(event: DragEvent): void {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
}

function handleImageDragLeave(event: DragEvent): void {
  if (!carriesFiles(event)) return;
  imageDragDepth = Math.max(0, imageDragDepth - 1);
  if (imageDragDepth === 0) isImageDragActive.value = false;
}

function handleImageDrop(event: DragEvent): void {
  imageDragDepth = 0;
  isImageDragActive.value = false;
  const handled = stageImageFiles({
    source: 'drop',
    files: Array.from(event.dataTransfer?.files ?? []),
  });
  if (!handled) return;
  event.preventDefault();
  event.stopPropagation();
}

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
useConversationInputPlaceholder(inputPlaceholder, () => editor.value);

const conversationModelSelection = useConversationModelSelection({
  modelCatalog,
  modelPicker,
  modelBindings,
  hasImageDrafts: () => imageDraftStore.items.length > 0,
  isDisabled: () => isInputDisabled.value,
  conversationMessage,
});
const primaryModelValue = conversationModelSelection.primaryModelValue;
const modelSelectOptions = conversationModelSelection.modelSelectOptions;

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
      choices: enabledConversationAgentChoices.value,
    });
  } catch (error) {
    console.error('[AiAssistantInput] 更新会话 Agent 失败:', error);
    captureConversationClientNotice(assistantStore.activeConversationId, { error_kind: 'control', operation: 'select_agent', reason_code: 'agent_choice_not_saved' });
    assistantStore.setError(conversationMessage('conversation.input.agentChoice.persistFailed'));
  } finally {
    isAgentChoiceUpdating.value = false;
  }
};

const handlePrimaryModelChange = conversationModelSelection.selectPrimaryModelMenuValue;

const openModelSettings = () => uiStore.openSettingsModal('model-management');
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

const handleSubmit = async () => {
  if (isPrimaryActionDisabled.value) return;
  const conversationId = assistantStore.activeConversationId;
  if (primaryAction.value === 'pause' || primaryAction.value === 'resume') {
    if (!conversationId) return;
    try {
      if (primaryAction.value === 'pause') await pauseInteractiveRun(conversationId);
      else await continueInteractiveRun(conversationId, useConversationProjectionActions().handleSseEvent);
    } catch (error) {
      console.error('[AiAssistantInput] 运行控制失败:', error);
    }
    return;
  }

  if (!canSend.value) return;
  if (isSteerMode.value) {
    // 运行中：发出的是插话，等这一批工具做完后交给正在运行的这次回复。
    const steerText = getEditorPlainText(editor.value).replace(/\r\n/g, '\n').trimEnd();
    if (steerText.trim().length === 0) return;
    clearComposerDraft();
    try {
      await runSteering.submit(steerText);
    } catch (error) {
      console.error('[AiAssistantInput] 插话失败:', error);
      assistantStore.setInputText(steerText);
    }
    return;
  }
  // 发送点击后立即冻结草稿；后续历史尾窗和文档上下文读取都可能异步等待。
  isSubmissionStarting.value = true;

  // 从编辑器读取当前文本，确保换行按 '\n' 保留；只做 Windows 换行归一化
  const rawText = getEditorPlainText(editor.value);
  const normalizedText = rawText.replace(/\r\n/g, '\n');
  const message = normalizedText.trimEnd();
  const imageSubmission = createConversationImageDraftSubmissionSnapshot(imageDraftStore.items);

  // 在清空之前快照当前扩展与引用，确保结构化 userQuote 不因清空 composer 丢失。
  const extensionSnapshot = activeInputExtension.value;
  const conversationReferencesSnapshot = [...composerReferences.references.value];
  const projectId = navigationScope.currentProjectId;
  const preparation = new AbortController();
  referencePreparation = preparation;
  try {
    const preparedReferences = await prepareComposerReferencesForSubmit({
      references: conversationReferencesSnapshot,
      conversationId, projectId,
      signal: preparation.signal,
      isCurrent: () => assistantStore.activeConversationId === conversationId
        && navigationScope.currentProjectId === projectId
        && activeInputExtension.value === extensionSnapshot
        && composerReferences.references.value.length === conversationReferencesSnapshot.length
        && composerReferences.references.value.every((reference, index) => reference.id === conversationReferencesSnapshot[index]?.id),
    });
    if (preparedReferences === null) return;
    const userQuotePayload = buildUserQuotePayloadFromConversationReferences(preparedReferences);
    const extensionSubmitPayload: ConversationInputExtensionSubmitPayload = {
      text: message,
      references: preparedReferences,
    };
    if (extensionSnapshot) {
      await executeConversationInputExtensionSubmit({
        extension: extensionSnapshot,
        payload: extensionSubmitPayload,
        clearDraftAfterStart: clearComposerDraft,
      });
    } else {
      await chatFlowOrchestrator.sendChatMessage(
        {
          text: message,
          ...(userQuotePayload ? { userQuote: userQuotePayload } : {}),
        },
        {},
        imageSubmission
      );
    }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') return;
    assistantStore.setError(error instanceof Error ? error.message : String(error));
    console.error('[AiAssistantInput] 发送消息失败:', error);
  } finally {
    if (referencePreparation === preparation) referencePreparation = undefined;
    isSubmissionStarting.value = false;
  }
};

async function handleSteerEdit(inputId: string): Promise<void> {
  try {
    await runSteering.edit(inputId);
  } catch (error) {
    console.error('[AiAssistantInput] 编辑插话失败:', error);
  }
}

async function handleSteerWithdraw(inputId: string): Promise<void> {
  try {
    await runSteering.withdraw(inputId);
  } catch (error) {
    console.error('[AiAssistantInput] 撤回插话失败:', error);
  }
}

async function handleSteerInterrupt(): Promise<void> {
  try {
    await runSteering.interrupt();
  } catch (error) {
    console.error('[AiAssistantInput] 立即打断失败:', error);
  }
}

/**
 * 中文说明（根因级修复）：
 * - 之前这里监听旧模式选择器并在 nextTick 里调 editor.commands.focus()；
 * - Tiptap focus() 会创建并分发 ProseMirror 事务（即使文档没变），触发：
 *   1) 所有插件的 apply/handleDOMEvents
 *   2) 浏览器焦点事件级联（focusin/focusout）
 *   3) CSS :focus-within 变动，引发多层 box-shadow 过渡动画的逐帧重绘
 * - 编辑器已有较多内容时，整条链路代价显著更高
 * - 而且这个 watch 的 UX 也不好：用户刚点了选择器，焦点却被强制拉回编辑器
 * - 移除后，用户下次点击编辑器或按 Tab 自然获得焦点即可
 */

const syncEditorEditable = () => {
  /**
   * 历史会话正在恢复时，底部输入框必须真正不可编辑。
   * 只改视觉 class 不够：Tiptap 仍可能保留焦点并接收键盘事件。
   */
  // emitUpdate=false：切换可编辑状态不是正文变化。Tiptap 默认会发 update，onUpdate 随即把编辑器正文
  // 写回草稿 store 并通知输入扩展重新解析（挂载时一次、每轮回复开始和结束各一次）；草稿真值在 store，
  // 这三次写回都没有新内容，却可能在恢复与写回交错时把尚未同步的编辑器内容当成新草稿。
  editor.value?.setEditable(!isInputDisabled.value, false);
};

// 监听来自 store 的 inputText 变化，并同步到编辑器
watch(
  () => assistantStore.inputText,
  newText => {
    if (!editor.value) return;

    /**
     * 根因修复：
     * - 之前用 `editor.getText()` 做比较，遇到 hard_break/原子节点时序列化规则不一致，导致误判“内容不同”；
     * - 随后 `setContent(string)` 会把 '\n' 当作普通文本/HTML 解析掉，直接抹掉换行节点；
     * - 这里改为：用同一套序列化函数 `getEditorPlainText` 对齐比较口径，并用 JSON content 回写，确保换行稳定。
     */
    const currentText = getEditorPlainText(editor.value);
    if (currentText === newText) return;

    // emitUpdate=false：避免“回写编辑器”再次触发 onUpdate，引发不必要的状态抖动
    editor.value.commands.setContent(plainTextToTiptapContent(newText), { emitUpdate: false });
  }
);

watch(isInputDisabled, syncEditorEditable);
watch(
  () => [assistantStore.activeConversationId, currentClientNoticeDraftKey()],
  () => referencePreparation?.abort(),
);

watch(activeInputExtension, (nextExtension, previousExtension) => {
  if (previousExtension && previousExtension.id !== nextExtension?.id) {
    clearComposerText();
  }
});

// Tiptap 编辑器初始化
onMounted(() => {
  editor.value = new TiptapEditor({
    extensions: [
      Document,
      Paragraph.configure({
        HTMLAttributes: {
          class: 'ai-assistant-paragraph',
        },
      }),
      Text,
      HardBreak,
      referenceSuggestion.editorExtension,
      ...createRegisteredConversationInputEditorExtensions(),
      History,
      Placeholder.configure({
        placeholder: () => inputPlaceholder.value,
      }),
    ],
    // Surface 在主区与右侧之间切换时会按生命周期重建编辑器；草稿真值在 store，
    // 初始化必须从同一真值恢复，不能等待一次不会发生的 inputText 变更。
    content: plainTextToTiptapContent(assistantStore.inputText),
    autofocus: false,
    editable: !isInputDisabled.value,
    editorProps: {
      attributes: {
        class: 'ai-assistant-tiptap-editor',
        'data-linnya-scrollbar': 'medium',
        spellcheck: 'false',
        autocorrect: 'off',
        autocapitalize: 'off',
      },
      handleKeyDown: (view, event) => {
        if (isInputDisabled.value && !isStreaming.value) {
          return true;
        }

        // @ 候选打开时，键盘事件必须交给 Suggestion 插件；否则宿主会先吃掉 Enter 并发送消息。
        if (referenceSuggestion.isOpen.value) {
          return false;
        }

        // 处理回车键行为
        if (event.key === 'Enter') {
          if (event.shiftKey) {
            // Shift + Enter: 插入硬换行符
            event.preventDefault();
            return editor.value?.commands.setHardBreak() || false;
          } else {
            // Enter: 发送消息
            event.preventDefault();
            handleSubmit();
            return true;
          }
        }
        return false;
      },
      handlePaste: (_view, event) =>
        stageImageFiles({
          source: 'paste',
          files: Array.from(event.clipboardData?.files ?? []),
          hasPlainText: (event.clipboardData?.getData('text/plain').length ?? 0) > 0,
        }),
    },
    onUpdate: ({ editor }) => {
      // 使用统一序列化逻辑，确保换行稳定保留
      const currentText = getEditorPlainText(editor);
      assistantStore.setInputText(currentText);
      activeInputExtension.value?.onTextChange?.(currentText);

      // 根因修复：
      // 输入区滚动位置应由编辑器原生行为和用户光标位置共同决定，
      // 不能在每次更新时强制拉到底部，否则会破坏“在中间/开头编辑长文本”的体验。
    },
  });

  syncEditorEditable();
});
// 组件销毁前销毁Tiptap编辑器
onBeforeUnmount(() => {
  unregisterInputFocus();
  referencePreparation?.abort();
  if (editor.value) {
    editor.value.destroy();
  }
});
</script>
