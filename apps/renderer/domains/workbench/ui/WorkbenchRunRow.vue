<!-- 一次正在进行的运行：哪段对话、谁在做、这会儿在做什么。 -->
<template>
  <button
    type="button"
    class="workbench-row workbench-run"
    :class="{ 'is-child': child }"
    data-testid="workbench-run"
    @click="emit('open')"
  >
    <span class="workbench-run__dot" :class="`is-${tone}`" aria-hidden="true" />
    <span class="workbench-row__main">
      <span class="workbench-row__title">{{ title }}</span>
      <span class="workbench-row__detail">
        <span class="workbench-run__state" :class="`is-${tone}`">{{ stateText }}</span>
        <template v-for="part in origins" :key="part"><span class="workbench-row__separator" aria-hidden="true">·</span>{{ part }}</template>
      </span>
    </span>
    <span class="workbench-row__time">{{ workbenchMessage('workbench.running.started', { time: historyTime(run.started_at) }) }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useHistoryTime } from '@app/localization';
import type { WorkbenchRun } from '@app/schemas/workbench';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';

const props = defineProps<{
  readonly run: WorkbenchRun;
  /** 同步子任务：缩进显示在发起它的运行下面。 */
  readonly child?: boolean;
  /** 发起它的 Agent 名；只有子任务需要。 */
  readonly parentAgentName?: string;
}>();
const emit = defineEmits<{ open: [] }>();

const { workbenchMessage } = useWorkbenchLocalization();
const { agentName, describeStep } = useWorkbenchPresentation();
const { historyTime } = useHistoryTime();

const title = computed(() => {
  // 子任务没有自己的对话标题，说清是谁的子任务即可。
  if (props.child) return workbenchMessage('workbench.running.subtask', { agent: props.parentAgentName ?? agentName(null) });
  return props.run.conversation_title ?? workbenchMessage('workbench.untitledConversation');
});

const tone = computed<'active' | 'waiting' | 'still'>(() => {
  switch (props.run.activity.state) {
    case 'running': return 'active';
    case 'awaiting_answer':
    case 'awaiting_approval': return 'waiting';
    default: return 'still';
  }
});

const stateText = computed(() => {
  switch (props.run.activity.state) {
    case 'awaiting_answer': return workbenchMessage('workbench.running.awaitingAnswer');
    case 'awaiting_approval': return workbenchMessage('workbench.running.awaitingApproval');
    case 'interrupted': return workbenchMessage('workbench.running.paused');
    case 'unavailable': return workbenchMessage('workbench.running.unavailable');
    default: return describeStep(props.run.step);
  }
});

/** 谁在做、谁派的。被派对话里用户自己接着聊的那轮，也要看得出对话是谁派的。 */
const origins = computed(() => {
  // 子 Agent 是 Agent 内部的协作，没有面向用户的名字；标题已经写了是谁的子任务。
  if (props.child) return [];
  const parts = [agentName(props.run.agent_id)];
  const { trigger, delegated_by: lead } = props.run;
  if (trigger === 'delegated' || lead) {
    parts.push(lead?.conversation_title
      ? workbenchMessage('workbench.running.delegatedBy', { conversation: lead.conversation_title })
      : workbenchMessage('workbench.running.delegatedByUnknown'));
  } else if (trigger === 'scheduled') {
    parts.push(workbenchMessage('workbench.running.scheduled'));
  } else if (trigger === 'external') {
    parts.push(workbenchMessage('workbench.running.external'));
  }
  return parts;
});
</script>
