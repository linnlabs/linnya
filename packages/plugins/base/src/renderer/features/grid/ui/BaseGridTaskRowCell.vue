<script setup lang="ts">
import { BaseButton } from '@linnya/renderer-ui';
import { ClockIcon, DocumentPersonIcon } from '@linnya/renderer-ui/icons';
import { computed } from 'vue';
import type { GridTranslateFn } from '../definitions/gridMessages';
import {
  defaultTaskTranslate,
  formatTaskMessage,
  type TaskMessageKey,
} from '../definitions/taskMessages';
import type { BaseGridTaskActionKind, BaseGridTaskRowState } from '../definitions/taskTypes';
import { formatTaskLastActivity } from '../orchestration/useGridTasks';

const props = withDefaults(
  defineProps<{
    state: BaseGridTaskRowState;
    busy?: boolean;
    showActions?: boolean;
    translate?: GridTranslateFn;
  }>(),
  {
    busy: false,
    showActions: false,
    translate: defaultTaskTranslate,
  }
);

const emit = defineEmits<{
  action: [kind: BaseGridTaskActionKind];
}>();

function tTask(
  key: TaskMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatTaskMessage(props.translate, key, params);
}

const claimantText = computed(() => {
  const label = props.state.claimantLabel;
  if (!label) return tTask('base.grid.task.unclaimed');
  return props.state.claimedByOther
    ? tTask('base.grid.task.claimedByOther', { claimant: label })
    : tTask('base.grid.task.claimedBy', { claimant: label });
});

const activityText = computed(() =>
  formatTaskLastActivity(props.state.lastActivityAt, props.translate)
);
</script>

<template>
  <div
    class="base-grid-task__row-cell"
    :class="{
      'base-grid-task__row-cell--actions-visible': showActions || busy,
    }"
    :data-task-row="state.rowId"
    :data-task-claimed-other="state.claimedByOther ? 'true' : undefined"
    :data-task-actions-visible="showActions || busy ? 'true' : undefined"
    @mousedown.stop
    @dblclick.stop
  >
    <div class="base-grid-task__meta">
      <span
        class="base-grid-task__claimant"
        :class="{
          'base-grid-task__claimant--other': state.claimedByOther,
          'base-grid-task__claimant--empty': !state.claimantLabel,
        }"
        data-task-claimant="true"
        :title="claimantText"
      >
        <DocumentPersonIcon class="base-grid-task__icon" aria-hidden="true" />
        <span class="base-grid-task__claimant-text">{{ claimantText }}</span>
      </span>
      <span class="base-grid-task__activity" data-task-activity="true">
        <ClockIcon class="base-grid-task__icon" aria-hidden="true" />
        <span>{{ activityText }}</span>
      </span>
    </div>

    <div class="base-grid-task__actions">
      <BaseButton
        v-if="state.actions.claim.visible"
        size="sm"
        variant="secondary"
        :disabled="busy || state.actions.claim.disabled"
        :title="state.actions.claim.disabledReason"
        data-task-action="claim"
        @click.stop="emit('action', 'claim')"
      >
        {{ tTask('base.grid.task.actionClaim') }}
      </BaseButton>
      <BaseButton
        v-if="state.actions.submit.visible"
        size="sm"
        variant="primary"
        :disabled="busy || state.actions.submit.disabled"
        :title="state.actions.submit.disabledReason"
        data-task-action="submit"
        @click.stop="emit('action', 'submit')"
      >
        {{ tTask('base.grid.task.actionSubmit') }}
      </BaseButton>
      <BaseButton
        v-if="state.actions.release.visible"
        size="sm"
        variant="ghost"
        :disabled="busy || state.actions.release.disabled"
        :title="state.actions.release.disabledReason"
        data-task-action="release"
        @click.stop="emit('action', 'release')"
      >
        {{ tTask('base.grid.task.actionRelease') }}
      </BaseButton>
    </div>
  </div>
</template>
