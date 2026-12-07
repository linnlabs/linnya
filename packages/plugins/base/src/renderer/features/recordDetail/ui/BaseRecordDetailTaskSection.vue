<script setup lang="ts">
import { BaseButton, CustomTextInput, DETAIL_PANE_CLASSES, IconButton } from '@linnya/renderer-ui';
import { ClockIcon, CloseIcon, DocumentPersonIcon } from '@linnya/renderer-ui/icons';
import { computed, ref } from 'vue';
import {
  defaultTaskTranslate,
  formatTaskLastActivity,
  formatTaskMessage,
  type BaseGridTaskActionKind,
  type BaseGridTaskRowState,
  type GridTaskNotice,
  type GridTranslateFn,
  type TaskMessageKey,
} from '../../grid';

const props = withDefaults(
  defineProps<{
    state: BaseGridTaskRowState;
    busy?: boolean;
    notice?: GridTaskNotice | null;
    translate?: GridTranslateFn;
  }>(),
  {
    busy: false,
    notice: null,
    translate: defaultTaskTranslate,
  }
);

const emit = defineEmits<{
  action: [kind: BaseGridTaskActionKind, note?: string];
  clearNotice: [];
}>();

const submitNote = ref('');

function tTask(
  key: TaskMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatTaskMessage(props.translate, key, params);
}

const activityText = computed(() =>
  formatTaskLastActivity(props.state.lastActivityAt, props.translate)
);

const canShowSubmitNote = computed(
  () => props.state.actions.submit.visible && !props.state.actions.submit.disabled
);

function handleAction(kind: BaseGridTaskActionKind): void {
  if (kind === 'submit') {
    const note = submitNote.value.trim();
    emit('action', 'submit', note || undefined);
    submitNote.value = '';
    return;
  }
  emit('action', kind);
}
</script>

<template>
  <section :class="DETAIL_PANE_CLASSES.section" data-detail-section="task">
    <h3 :class="DETAIL_PANE_CLASSES.label">
      {{ tTask('base.grid.task.sectionTitle') }}
    </h3>

    <div class="base-detail-task">
      <div class="base-detail-task__facts">
        <div class="base-detail-task__fact-row">
          <span class="base-detail-task__fact-label">
            {{ tTask('base.grid.task.claimantLabel') }}
          </span>
          <span class="base-detail-task__fact-value" data-detail-task-claimant="true">
            <DocumentPersonIcon class="base-grid-task__icon" aria-hidden="true" />
            <span>{{ state.claimantLabel ?? tTask('base.grid.task.unclaimed') }}</span>
          </span>
        </div>
        <div class="base-detail-task__fact-row">
          <span class="base-detail-task__fact-label">
            {{ tTask('base.grid.task.lastActivityLabel') }}
          </span>
          <span class="base-detail-task__fact-value" data-detail-task-activity="true">
            <ClockIcon class="base-grid-task__icon" aria-hidden="true" />
            <span>{{ activityText }}</span>
          </span>
        </div>
      </div>

      <p
        v-if="state.claimedByOther && state.claimantLabel"
        class="base-detail-task__other-banner"
        role="status"
        data-detail-task-claimed-other="true"
      >
        {{ tTask('base.grid.task.claimedByOther', { claimant: state.claimantLabel }) }}
      </p>

      <div
        v-if="notice"
        class="base-detail-task__error"
        role="alert"
        data-detail-task-notice="true"
      >
        <span>{{ notice.text }}</span>
        <IconButton
          size="xs"
          variant="ghost"
          :label="tTask('base.grid.task.clearNoticeAria')"
          @click="emit('clearNotice')"
        >
          <CloseIcon />
        </IconButton>
      </div>

      <CustomTextInput
        v-if="canShowSubmitNote"
        size="compact"
        :model-value="submitNote"
        :placeholder="tTask('base.grid.task.submitNotePlaceholder')"
        :disabled="busy"
        data-detail-task-note="true"
        @update:model-value="submitNote = $event"
      />

      <div class="base-detail-task__actions">
        <BaseButton
          v-if="state.actions.claim.visible"
          size="sm"
          variant="secondary"
          :disabled="busy || state.actions.claim.disabled"
          :title="state.actions.claim.disabledReason"
          data-detail-task-action="claim"
          @click="handleAction('claim')"
        >
          {{ tTask('base.grid.task.actionClaim') }}
        </BaseButton>
        <BaseButton
          v-if="state.actions.submit.visible"
          size="sm"
          variant="primary"
          :disabled="busy || state.actions.submit.disabled"
          :title="state.actions.submit.disabledReason"
          data-detail-task-action="submit"
          @click="handleAction('submit')"
        >
          {{ tTask('base.grid.task.actionSubmit') }}
        </BaseButton>
        <BaseButton
          v-if="state.actions.release.visible"
          size="sm"
          variant="ghost"
          :disabled="busy || state.actions.release.disabled"
          :title="state.actions.release.disabledReason"
          data-detail-task-action="release"
          @click="handleAction('release')"
        >
          {{ tTask('base.grid.task.actionRelease') }}
        </BaseButton>
      </div>
    </div>
  </section>
</template>
