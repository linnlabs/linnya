<script setup lang="ts">
import { BaseButton, TagChip } from '@linnya/renderer-ui';
import { ClockIcon, DocumentPersonIcon } from '@linnya/renderer-ui/icons';
import { computed } from 'vue';
import type { GridTranslateFn } from '../definitions/gridMessages';
import {
  defaultTaskTranslate,
  formatTaskMessage,
  type TaskMessageKey,
} from '../definitions/taskMessages';
import type {
  BaseGridHumanTaskActionKind,
  BaseGridTaskRowState,
} from '../definitions/taskTypes';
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
  action: [kind: BaseGridHumanTaskActionKind, anchorEl: HTMLElement | null];
}>();

function tTask(
  key: TaskMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatTaskMessage(props.translate, key, params);
}

const claimantText = computed(() => {
  const handler = props.state.handler;
  // 行尾只有一行宽度：进行中给“Agent · 对话标题”，交付后给“Agent 已交付”，时间放在右边。
  if (handler) {
    const conversation = handler.conversationTitle ?? tTask('base.grid.task.untitledConversation');
    // 外部终端没有登记的 Agent 时只剩对话，交付后用“对话 已交付”。
    const agent = handler.agentLabel ?? conversation;
    return handler.kind === 'delivered'
      ? tTask('base.grid.task.handlerDelivered', { agent })
      : handler.agentLabel
        ? tTask('base.grid.task.handlerInConversation', { agent, conversation })
        : conversation;
  }
  const label = props.state.claimantLabel;
  if (!label) return tTask('base.grid.task.unclaimed');
  return props.state.claimedByOther
    ? tTask('base.grid.task.claimedByOther', { claimant: label })
    : tTask('base.grid.task.claimedBy', { claimant: label });
});

const activityText = computed(() =>
  formatTaskLastActivity(
    props.state.handler?.kind === 'delivered' && props.state.handler.at !== null
      ? props.state.handler.at
      : props.state.lastActivityAt,
    props.translate
  )
);

const reclaimAction = computed(() => props.state.actions.reclaim);
const cancelAction = computed(() => props.state.actions.cancel);
const approveAction = computed(() => props.state.actions.approve);
const returnAction = computed(() => props.state.actions.return);

// 动作可见性严格以端口状态为准，待办/已完成/已取消无动作时不挂载操作区。
const hasAnyHumanAction = computed(() =>
  Boolean(
    reclaimAction.value?.visible ||
      cancelAction.value?.visible ||
      approveAction.value?.visible ||
      returnAction.value?.visible
  )
);

function triggerAction(kind: BaseGridHumanTaskActionKind, event: MouseEvent): void {
  const anchorEl = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
  emit('action', kind, anchorEl);
}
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
          'base-grid-task__claimant--empty': !state.claimantLabel && !state.handler,
        }"
        data-task-claimant="true"
        :data-linnya-tooltip="claimantText"
      >
        <DocumentPersonIcon class="base-grid-task__icon" aria-hidden="true" />
        <span class="base-grid-task__claimant-text">{{ claimantText }}</span>
      </span>
      <TagChip
        v-if="state.reviewOutputs?.changedDocumentIds.length"
        :label="tTask('base.grid.task.outputChanged')"
        background-color="var(--color-warning-bg)"
        text-color="var(--color-warning-text)"
        :data-linnya-tooltip="activityText"
      />
      <span v-else class="base-grid-task__activity" data-task-activity="true">
        <ClockIcon class="base-grid-task__icon" aria-hidden="true" />
        <span>{{ activityText }}</span>
      </span>
    </div>

    <div v-if="hasAnyHumanAction" class="base-grid-task__actions">
      <span
        v-if="approveAction?.visible"
        class="base-grid-task__action-wrap"
        :data-linnya-tooltip="approveAction.disabled ? approveAction.disabledReason : undefined"
      >
        <BaseButton
          size="sm"
          variant="primary"
          :disabled="busy || approveAction.disabled"
          data-task-action="approve"
          @click.stop="triggerAction('approve', $event)"
        >
          {{ tTask('base.grid.task.actionApprove') }}
        </BaseButton>
      </span>
      <span
        v-if="approveAction?.visible"
        class="base-grid-task__action-wrap"
        :data-linnya-tooltip="approveAction.disabled ? approveAction.disabledReason : undefined"
      >
        <BaseButton
          size="sm"
          variant="ghost"
          :disabled="busy || approveAction.disabled"
          data-task-action="approveWithNote"
          @click.stop="triggerAction('approveWithNote', $event)"
        >
          {{ tTask('base.grid.task.actionApproveWithNote') }}
        </BaseButton>
      </span>
      <span
        v-if="returnAction?.visible"
        class="base-grid-task__action-wrap"
        :data-linnya-tooltip="returnAction.disabled ? returnAction.disabledReason : undefined"
      >
        <BaseButton
          size="sm"
          variant="secondary"
          :disabled="busy || returnAction.disabled"
          data-task-action="return"
          @click.stop="triggerAction('return', $event)"
        >
          {{ tTask('base.grid.task.actionReturn') }}
        </BaseButton>
      </span>
      <span
        v-if="reclaimAction?.visible"
        class="base-grid-task__action-wrap"
        :data-linnya-tooltip="reclaimAction.disabled ? reclaimAction.disabledReason : undefined"
      >
        <BaseButton
          size="sm"
          variant="secondary"
          :disabled="busy || reclaimAction.disabled"
          data-task-action="reclaim"
          @click.stop="triggerAction('reclaim', $event)"
        >
          {{ tTask('base.grid.task.actionReclaim') }}
        </BaseButton>
      </span>
      <span
        v-if="cancelAction?.visible"
        class="base-grid-task__action-wrap"
        :data-linnya-tooltip="cancelAction.disabled ? cancelAction.disabledReason : undefined"
      >
        <BaseButton
          size="sm"
          variant="ghost"
          tone="danger"
          :disabled="busy || cancelAction.disabled"
          data-task-action="cancel"
          @click.stop="triggerAction('cancel', $event)"
        >
          {{ tTask('base.grid.task.actionCancelTask') }}
        </BaseButton>
      </span>
    </div>
  </div>
</template>
