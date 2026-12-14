<template>
  <ConversationAnswerActions
    v-if="answers.length > 0"
    :variant="variant"
    :copy-title="conversationMessage(variant === 'card' ? 'conversation.card.action.copyAnswer' : 'conversation.turn.action.copyAnswer')"
    :save-title="conversationMessage('conversation.turn.action.saveAsDocument')"
    :copied-text="conversationMessage('conversation.turn.action.copied')"
    :saved-status-text="savedStatusText"
    :show-copied-text="showCopiedText"
    :show-saved-text="showSavedText"
    :is-saving="isSavingAsDocument"
    :disabled="isStreaming"
    @copy="copyAnswers"
    @save="saveAsDocument"
    @mouseenter="resetTransientStatus"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { useActionFeedback } from '../../composables/useActionFeedback';
import type { BaseMessage } from '../../../types';
import type { ConversationMessageKey } from '../../../definitions/conversationMessages';
import { findCitationInMessages } from '../../../features/citation-presentation';
import { useConversationLocalization } from '../../useConversationLocalization';
import ConversationAnswerActions from '../../components/ConversationAnswerActions.vue';
import {
  copyRenderedAnswersToClipboard,
  exportAnswersAsDocument,
  useRenderedAnswerTransfer,
} from '../../tools/knowledge/clipboard';

type SaveStatus = 'saved' | 'saving' | 'empty' | 'failed';

const props = defineProps<{
  answers: readonly BaseMessage[];
  isStreaming: boolean;
  variant: 'card' | 'turn';
}>();

const { conversationMessage } = useConversationLocalization();
const renderedAnswerTransfer = useRenderedAnswerTransfer();
const { feedback: showCopiedText, show: showCopied } = useActionFeedback(false);
const { feedback: showSavedText, show: showSaveStatus, resetAfter: resetSaveStatusAfter } = useActionFeedback(false);
const isSavingAsDocument = ref(false);
const savedStatus = ref<SaveStatus>('saved');
const statusMessageKeys: Readonly<Record<SaveStatus, ConversationMessageKey>> = {
  saved: 'conversation.turn.saveStatus.saved',
  saving: 'conversation.turn.saveStatus.saving',
  empty: 'conversation.turn.saveStatus.empty',
  failed: 'conversation.turn.saveStatus.failed',
};
const savedStatusText = computed(() => conversationMessage(statusMessageKeys[savedStatus.value]));

function resetTransientStatus(): void {
  showCopiedText.value = false;
  showSavedText.value = false;
}

async function copyAnswers(): Promise<void> {
  const answers = props.answers;
  if (answers.length === 0) return;
  try {
    const result = await renderedAnswerTransfer.withRenderedAnswers({ answers }, session => (
      copyRenderedAnswersToClipboard({
        containerEl: session.containerEl,
        plainText: session.plainText,
        copyScope: props.variant === 'card' ? 'card-answer' : 'turn-answer',
        answerMessageIds: session.answerMessageIds,
        findCitationByRef: (runtimeTurnId, ref) => (
          findCitationInMessages(answers, runtimeTurnId, ref)
        ),
        generateCitationId: () => globalThis.crypto.randomUUID(),
        conversationMessage,
      })
    ));
    if (!result.success) {
      console.error('[ConversationVisualRowActions] 复制失败', { error: result.error });
      return;
    }
    showCopied(true, 2000);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return;
    throw error;
  }
}

function readAnswerTurnId(message: BaseMessage): string | undefined {
  if (message.type === 'summarization_progress') return undefined;
  const turnId = message.metadata?.turn_id;
  return typeof turnId === 'string' && turnId.trim().length > 0 ? turnId.trim() : undefined;
}

async function saveAsDocument(): Promise<void> {
  if (isSavingAsDocument.value || props.answers.length === 0) return;
  isSavingAsDocument.value = true;
  savedStatus.value = 'saving';
  showSaveStatus(true);
  try {
    // 直接消费回答源 Markdown 与依赖快照，不再经离屏渲染 DOM 抽取 HTML。
    const result = await exportAnswersAsDocument({
      sources: props.answers.map(answer => ({
        content: answer.content,
        turnId: readAnswerTurnId(answer),
      })),
      findCitationByRef: (runtimeTurnId, ref) => (
        findCitationInMessages(props.answers, runtimeTurnId, ref)
      ),
      generateCitationId: () => globalThis.crypto.randomUUID(),
      conversationMessage,
    });
    savedStatus.value = result.success ? 'saved' : 'failed';
    if (!result.success) {
      console.error('[ConversationVisualRowActions] 转存失败', { error: result.error });
    }
  } catch (error) {
    savedStatus.value = 'failed';
    console.error('[ConversationVisualRowActions] 转存异常', { error });
  } finally {
    isSavingAsDocument.value = false;
    resetSaveStatusAfter(savedStatus.value === 'failed' ? 3000 : 2000);
  }
}
</script>
