import { computed, ref, type Ref } from 'vue';
import type { ConversationMessageResolver } from '../../../definitions/conversationMessages';
import { useAssistantStore } from '../../../store/assistantStore';
import type { HostConversationInputExtension } from '../../input-extensions';
import { resolveConversationImageSubmitPreflight } from '../functions/conversationImageDraftRules';
import { resolveImageAttachmentErrorMessage } from '../functions/resolveImageAttachmentErrorMessage';
import {
  selectConversationImageFiles,
  type ConversationImageEntrySource,
} from '../functions/selectConversationImageFiles';
import type { ConversationImageAttachmentPickerHandle } from '../definitions/conversationImageAttachmentPicker';
import type { useConversationImageAttachmentDrafts } from './useConversationImageAttachmentDrafts';

/**
 * 输入框的图片入口：选择、粘贴、拖入，到草稿条的暂存、移除与重试，以及发送前的图片规则提示。
 * 发送规则只有 `resolveConversationImageSubmitPreflight` 一处，这里把它的结果变成界面需要的状态。
 */
export function useComposerImageEntry(input: {
  readonly drafts: ReturnType<typeof useConversationImageAttachmentDrafts>;
  readonly isInputDisabled: Readonly<Ref<boolean>>;
  /** 激活的输入扩展是否接受图片；没有激活扩展时视为接受。 */
  readonly activeInputExtension: Readonly<Ref<Pick<HostConversationInputExtension, 'acceptsAttachments'> | null>>;
  /** 插话首版只发文字：运行中带图片或引用时不能发出，需要提示原因。 */
  readonly steerBlockedByAttachments: Readonly<Ref<boolean>>;
  readonly hasReferences?: Readonly<Ref<boolean>>;
  readonly activeModelAcceptsUserImages: Readonly<Ref<boolean>>;
  readonly conversationMessage: ConversationMessageResolver;
}) {
  const { drafts, isInputDisabled, activeInputExtension, conversationMessage } = input;
  const { items: imageDraftItems, controller: imageDraftController } = drafts;
  const assistantStore = useAssistantStore();

  const imageEntryMessage = ref('');
  const isImageDragActive = ref(false);
  const imageAttachmentPickerRef = ref<ConversationImageAttachmentPickerHandle | null>(null);
  let imageDragDepth = 0;

  const isImageEntryDisabled = computed(
    () => isInputDisabled.value || activeInputExtension.value?.acceptsAttachments === false
  );
  const imageEntryTitle = computed(() =>
    activeInputExtension.value?.acceptsAttachments === false
      ? conversationMessage('conversation.input.image.extensionUnsupported')
      : conversationMessage('conversation.input.image.add')
  );
  const imageSubmitPreflight = computed(() =>
    resolveConversationImageSubmitPreflight({
      text: assistantStore.inputText,
      mentionedAgents: assistantStore.inputMentionedAgents,
      hasReferences: input.hasReferences?.value ?? false,
      items: imageDraftItems.value,
      activeModelAcceptsUserImages: input.activeModelAcceptsUserImages.value,
      extensionAcceptsAttachments: activeInputExtension.value?.acceptsAttachments ?? true,
    })
  );
  const imageSubmitMessage = computed(() => {
    if (imageEntryMessage.value) return imageEntryMessage.value;
    if (input.steerBlockedByAttachments.value) return conversationMessage('conversation.steer.attachmentsUnsupported');
    if (imageDraftItems.value.length === 0 || imageSubmitPreflight.value.ok) return '';
    if (imageSubmitPreflight.value.reason === 'draft_failed') {
      // 缩略图里放不下原因，发送被它挡住时在这里说明。
      const failed = imageDraftItems.value.find(item => item.status === 'failed');
      return failed?.status === 'failed'
        ? conversationMessage(resolveImageAttachmentErrorMessage(failed.errorCode))
        : '';
    }
    if (imageSubmitPreflight.value.reason === 'model_unsupported') {
      return conversationMessage('conversation.error.imageModelUnsupported');
    }
    if (imageSubmitPreflight.value.reason === 'extension_unsupported') {
      return conversationMessage('conversation.input.image.extensionUnsupported');
    }
    return '';
  });

  function openImageAttachmentPicker(): void {
    imageAttachmentPickerRef.value?.openPicker();
  }

  function stageImageFiles(stageInput: {
    readonly source: ConversationImageEntrySource;
    readonly files: readonly File[];
    readonly hasPlainText?: boolean;
  }): boolean {
    const selection = selectConversationImageFiles(stageInput);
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

  /** 粘贴：返回 true 表示粘贴内容是图片并已处理，编辑器不再插入。 */
  function handleImagePaste(event: ClipboardEvent): boolean {
    return stageImageFiles({
      source: 'paste',
      files: Array.from(event.clipboardData?.files ?? []),
      hasPlainText: (event.clipboardData?.getData('text/plain').length ?? 0) > 0,
    });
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

  return {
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
  };
}
