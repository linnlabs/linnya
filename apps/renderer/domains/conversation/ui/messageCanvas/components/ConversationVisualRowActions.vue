<template>
  <ConversationAnswerActions
    v-if="answers.length > 0"
    :variant="variant"
    :copy-title="conversationMessage(variant === 'card' ? 'conversation.card.action.copyAnswer' : 'conversation.turn.action.copyAnswer')"
    :save-title="conversationMessage('conversation.turn.action.saveAsDocument')"
    :copied-text="copiedText"
    :saved-status-text="savedStatusText"
    :show-copied-text="showCopiedText"
    :show-saved-text="showSavedText"
    :is-saving="isSavingAsDocument"
    :disabled="isStreaming"
    :keep-visible="showSavedText && omittedImageCount > 0"
    @copy="copyAnswers"
    @save="saveAsDocument"
    @mouseenter="resetTransientStatus"
  />
</template>

<script setup lang="ts">
import { useActionFeedback } from '@linnya/renderer-ui';
import { computed, inject, ref } from 'vue';
import type { BaseMessage } from '../../../types';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';
import { CONVERSATION_RENDER_SCOPE_KEY } from '../../../definitions/conversationRenderScope';
import { findCitationInMessages } from '../../../features/citation-presentation';
import { useConversationLocalization } from '../../useConversationLocalization';
import ConversationAnswerActions from '../../components/ConversationAnswerActions.vue';
import {
  copyAnswersToClipboard,
  exportAnswersAsDocument,
  readAnswerCitationSources,
} from '../../tools/knowledge/clipboard';

type SaveStatus = 'saved' | 'saving' | 'empty' | 'failed';

const props = defineProps<{
  answers: readonly BaseMessage[];
  isStreaming: boolean;
  variant: 'card' | 'turn';
}>();

const { conversationMessage } = useConversationLocalization();
const renderScope = inject(CONVERSATION_RENDER_SCOPE_KEY, null);
const { feedback: showCopiedText, show: showCopyStatus } = useActionFeedback(false);
const copyFailed = ref(false);
const copiedText = computed(() => conversationMessage(
  copyFailed.value ? 'conversation.turn.export.copyFailed' : 'conversation.turn.action.copied',
));
const { feedback: showSavedText, show: showSaveStatus, resetAfter: resetSaveStatusAfter } = useActionFeedback(false);
const isSavingAsDocument = ref(false);
const savedStatus = ref<SaveStatus>('saved');
const omittedImageCount = ref(0);
const statusMessageKeys: Readonly<Record<SaveStatus, ConversationMessageKey>> = {
  saved: 'conversation.turn.saveStatus.saved',
  saving: 'conversation.turn.saveStatus.saving',
  empty: 'conversation.turn.saveStatus.empty',
  failed: 'conversation.turn.saveStatus.failed',
};
const savedStatusText = computed(() => (
  savedStatus.value === 'saved' && omittedImageCount.value > 0
    ? conversationMessage('conversation.turn.saveStatus.savedWithOmittedImages', { count: omittedImageCount.value })
    : conversationMessage(statusMessageKeys[savedStatus.value])
));

function resetTransientStatus(): void {
  showCopiedText.value = false;
  showSavedText.value = false;
}

async function copyAnswers(): Promise<void> {
  const answers = props.answers;
  if (answers.length === 0) return;
  const result = await copyAnswersToClipboard({
    sources: readAnswerCitationSources(answers),
    copyScope: props.variant === 'card' ? 'card-answer' : 'turn-answer',
    findCitationByRef: (runtimeTurnId, ref) => findCitationInMessages(answers, runtimeTurnId, ref),
    generateCitationId: () => globalThis.crypto.randomUUID(),
    conversationMessage,
  });
  // 原因已由复制用例记录；失败时剪贴板没有变化，必须让用户知道，不能像没点到一样。
  copyFailed.value = !result.success;
  showCopyStatus(true, result.success ? 2000 : 3000);
}

async function saveAsDocument(): Promise<void> {
  if (isSavingAsDocument.value || props.answers.length === 0) return;
  isSavingAsDocument.value = true;
  savedStatus.value = 'saving';
  omittedImageCount.value = 0;
  showSaveStatus(true);
  try {
    // 回答里的图片属于这个消息窗口的对话，不能在保存时改读可能已切换的当前对话。
    if (!renderScope) throw new Error('ConversationRenderScope 未装配：另存必须由 ConversationView 渲染');
    const result = await exportAnswersAsDocument({
      sources: readAnswerCitationSources(props.answers),
      conversationId: renderScope.conversationId,
      findCitationByRef: (runtimeTurnId, ref) => (
        findCitationInMessages(props.answers, runtimeTurnId, ref)
      ),
      conversationMessage,
    });
    savedStatus.value = result.success ? 'saved' : 'failed';
    omittedImageCount.value = result.omittedImageCount ?? 0;
    if (!result.success) {
      console.error('[ConversationVisualRowActions] 转存失败', { error: result.error });
    }
  } catch (error) {
    savedStatus.value = 'failed';
    console.error('[ConversationVisualRowActions] 转存异常', { error });
  } finally {
    isSavingAsDocument.value = false;
    // 有图没带上的提示比“已保存”长，多留一会儿才读得完。
    if (omittedImageCount.value > 0) resetSaveStatusAfter(5000);
    else resetSaveStatusAfter(savedStatus.value === 'failed' ? 3000 : 2000);
  }
}
</script>
