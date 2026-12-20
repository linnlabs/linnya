<!--
  总览里的就地提问表单：复用对话的 QuestionnaireHeader / QuestionItem / QuestionActions 与 useQuestionnaire，
  禁用 Esc 跳过以免与关闭面板冲突，草稿随条目保留。
-->
<template>
  <div class="workbench-review__question-host">
    <div v-if="readFailed" class="workbench-view__state" role="alert">
      <p>{{ workbenchMessage('workbench.needs.questionReadFailed') }}</p>
      <BaseButton variant="secondary" size="md" @click="read">
        {{ workbenchMessage('workbench.retry') }}
      </BaseButton>
    </div>

    <SkeletonRows
      v-else-if="loading && !detail"
      :rows="3"
      :label="workbenchMessage('workbench.needs.question')"
    />

    <div v-else-if="detail" class="ask-questions-card questionnaire-renderer">
      <QuestionnaireHeader
        :title="questionnaireData.title || fallbackTitle"
        :description="questionnaireData.description"
      />

      <p
        v-if="submitError"
        class="workbench-panel__error"
        role="alert"
        data-testid="workbench-question-error"
      >
        {{ submitError }}
      </p>

      <div v-if="validationErrors['__global__']" class="global-error">
        {{ validationErrors['__global__'] }}
      </div>

      <div class="questions-container" :class="{ 'questions-disabled': isCompleted }">
        <QuestionItem
          v-for="(question, index) in questionnaireData.questions"
          :key="question.id"
          :question="question"
          :index="index"
          :is-completed="isCompleted"
          :answers="answers"
          :multi-answers="multiAnswers"
          :text-answers="textAnswers"
          :other-answers="otherAnswers"
          :validation-errors="validationErrors"
          :conversation-message="conversationMessage"
          :update-single-answer="updateSingleAnswer"
          :update-multi-answer="updateMultiAnswer"
          :update-text-answer="updateTextAnswer"
          :update-other-answer="updateOtherAnswer"
        />
      </div>

      <QuestionActions
        :is-submitting="isSubmitting"
        :is-completed="isCompleted"
        :can-respond="canRespond"
        :is-form-valid="isFormValid"
        :has-questions="questionnaireData.questions.length > 0"
        :submit-label="questionnaireData.submitLabel"
        :questionnaire-status="questionnaireStatus"
        :conversation-message="conversationMessage"
        :allow-skip="questionnaireData.allowSkip"
        :allow-escape-skip="false"
        @submit="handleSubmit"
        @skip="handleSkip"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import type { QuestionnaireAnswers } from '@app/schemas';
import { BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import {
  QuestionActions,
  QuestionItem,
  QuestionnaireHeader,
  useQuestionnaire,
  type AskPresentationData,
} from '@/domains/conversation/ui/tools/questionnaire';
import type { ToolCardPresentation } from '@/domains/conversation/ui/tools/types';
import { useConversationLocalization } from '@/domains/conversation/ui/useConversationLocalization';
import { useWorkbenchLocalization } from '@/domains/workbench';
import { useWorkbenchQuestionDetail } from './orchestration/useWorkbenchQuestionDetail';

const props = defineProps<{
  readonly needKey: string;
  readonly runId: string;
  readonly fallbackTitle: string;
}>();

const emit = defineEmits<{
  completed: [];
}>();

const { workbenchMessage } = useWorkbenchLocalization();
const { conversationMessage } = useConversationLocalization();
const { detail, loading, readFailed, read, submitAnswers, readDraft, writeDraft } = useWorkbenchQuestionDetail(
  props.needKey,
  props.runId,
);

const submitError = ref<string | null>(null);

const presentation = computed<ToolCardPresentation<AskPresentationData>>(() => {
  const current = detail.value;
  if (!current) {
    return {
      uiKey: 'ask',
      status: 'loading',
      phase: 'update',
      data: {
        toolCallId: '',
        toolName: 'ask',
        questionnaire: { kind: 'placeholder' },
        interaction: { type: 'pending' },
      },
    };
  }
  return {
    uiKey: 'ask',
    status: 'loading',
    phase: 'update',
    data: {
      toolCallId: current.tool_call_id,
      toolName: 'ask',
      questionnaire: { kind: 'canonical', data: current.questionnaire },
      interaction: { type: 'active' },
    },
  };
});

async function runAnswer(answers: QuestionnaireAnswers | null): Promise<void> {
  submitError.value = null;
  const result = await submitAnswers(answers);
  if (result.outcome === 'ok') {
    emit('completed');
    return;
  }
  if (result.outcome === 'conflict') {
    submitError.value = workbenchMessage('workbench.needs.conflict');
    return;
  }
  submitError.value = workbenchMessage('workbench.needs.submitFailed', { reason: result.reason });
}

const questionnaireProps = reactive({
  presentation,
});

const {
  isSubmitting,
  validationErrors,
  isFormValid,
  questionnaireData,
  questionnaireStatus,
  isCompleted,
  canRespond,
  answers,
  multiAnswers,
  textAnswers,
  otherAnswers,
  updateSingleAnswer,
  updateMultiAnswer,
  updateTextAnswer,
  updateOtherAnswer,
  handleSubmit,
  handleSkip,
  handleKeyDown,
} = useQuestionnaire(questionnaireProps, conversationMessage, {
  submit: payload => runAnswer(payload),
  skip: () => runAnswer(null),
  escapeToSkip: false,
  initialDraft: readDraft(),
  onDraftChange: writeDraft,
});

onMounted(() => {
  document.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  document.removeEventListener('keydown', handleKeyDown);
});
</script>
