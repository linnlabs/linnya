<script setup lang="ts">
import { BaseButton, TagChip } from '@linnya/renderer-ui';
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
import { agentLabelBesideConversation, handlerAgentLabel } from '../functions/taskAgentLabel';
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
  // 只有一行宽度：进行中给“Agent · 对话标题”，交付后给“Agent 已交付”，时间放在右边。
  if (handler) {
    const conversation = handler.conversationTitle ?? tTask('base.grid.task.untitledConversation');
    const agentLabel = handlerAgentLabel(handler, props.translate);
    // 早期交接没有执行者身份时只剩对话，交付后用“对话 已交付”。
    if (handler.kind === 'delivered') {
      return tTask('base.grid.task.handlerDelivered', { agent: agentLabel ?? conversation });
    }
    const agent = agentLabelBesideConversation(agentLabel, handler.conversationTitle);
    return agent
      ? tTask('base.grid.task.handlerInConversation', { agent, conversation })
      : conversation;
  }
  // 没人领取也没有交付时留空：大多数待办都是这样，逐行写“未领取”只会淹没有内容的行。
  return props.state.claimantLabel ?? '';
});

const activityText = computed(() =>
  formatTaskLastActivity(
    props.state.handler?.kind === 'delivered' && props.state.handler.at !== null
      ? props.state.handler.at
      : props.state.lastActivityAt,
    props.translate
  )
);

const outputChanged = computed(() =>
  Boolean(props.state.reviewOutputs?.changedDocumentIds.length)
);

// 时间在有按钮的行上会让位，名称和提醒也可能被省略，悬停提示里始终给全。
const metaTooltip = computed(() =>
  [
    outputChanged.value ? tTask('base.grid.task.outputChanged') : '',
    claimantText.value,
    activityText.value,
  ]
    .filter(Boolean)
    .join(' · ')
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

// 待审核的行在等人处理，按钮常显；进行中的动作会打断 Agent，悬停或选中该行时才出现。
const awaitingReview = computed(() =>
  Boolean(approveAction.value?.visible || returnAction.value?.visible)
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
      'base-grid-task__row-cell--actions-visible': hasAnyHumanAction && (showActions || busy),
      'base-grid-task__row-cell--review': awaitingReview,
    }"
    :data-task-row="state.rowId"
    :data-task-claimed-other="state.claimedByOther ? 'true' : undefined"
    :data-task-actions-visible="awaitingReview || showActions || busy ? 'true' : undefined"
    @mousedown.stop
    @dblclick.stop
  >
    <div
      v-if="claimantText || outputChanged"
      class="base-grid-task__meta"
      :data-linnya-tooltip="metaTooltip"
    >
      <!-- 产出改过时提醒优先于交付者：审核前要先知道内容已变，名称和时间在提示里。 -->
      <TagChip
        v-if="outputChanged"
        :label="tTask('base.grid.task.outputChanged')"
        background-color="var(--color-warning-bg)"
        text-color="var(--color-warning-text)"
        :class-names="{
          root: 'base-grid-task__output-changed',
          label: 'base-grid-task__output-changed-label',
        }"
      />
      <template v-else>
        <span class="base-grid-task__claimant" data-task-claimant="true">{{ claimantText }}</span>
        <span class="base-grid-task__activity" data-task-activity="true">{{ activityText }}</span>
      </template>
    </div>

    <div v-if="hasAnyHumanAction" class="base-grid-task__actions">
      <span
        v-if="approveAction?.visible"
        class="base-grid-task__action-wrap"
        :data-linnya-tooltip="approveAction.disabled ? approveAction.disabledReason : undefined"
      >
        <BaseButton
          size="sm"
          variant="tint"
          :disabled="busy || approveAction.disabled"
          data-task-action="approve"
          @click.stop="triggerAction('approve', $event)"
        >
          {{ tTask('base.grid.task.actionApprove') }}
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
