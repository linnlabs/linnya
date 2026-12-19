<!-- 一个项目：进展在上，正在发生与待你决定并排；窄宽度时依次排列。 -->
<template>
  <article ref="root" class="workbench-project" data-testid="workbench-project" :data-project-id="project.project_id">
    <header class="workbench-project__header">
      <h2 class="workbench-project__name">
        <button
          ref="openButton"
          type="button"
          class="workbench-project__open"
          :aria-label="workbenchMessage('workbench.project.open', { name: project.name })"
          @click="emit('open', { kind: 'project', projectId: project.project_id })"
        >{{ project.name }}</button>
      </h2>
      <span v-if="project.needs.length > 0" class="workbench-project__needs">
        {{ workbenchMessage('workbench.project.needs', { count: project.needs.length }) }}
      </span>
      <CustomSelect
        class="workbench-project__more"
        semantic-role="menu"
        variant="minimal"
        min-width="168px"
        hide-arrow
        use-portal-to-body
        :bordered="false"
        :model-value="null"
        :options="menu"
        :trigger-tooltip="workbenchMessage('workbench.project.more')"
        :class-names="{ trigger: 'workbench-project__more-trigger' }"
        @update:model-value="handleMenu"
      >
        <template #selected-value><MoreIcon class="workbench-project__more-icon" /></template>
      </CustomSelect>
    </header>

    <WorkbenchProgressBlock :project="project" @open-document="openDocument">
      <template #excerpt="slotProps"><slot name="excerpt" v-bind="slotProps" /></template>
    </WorkbenchProgressBlock>

    <!-- 只有异常提示的项目不必摆两栏“没有”。 -->
    <div v-if="project.running.length > 0 || project.needs.length > 0" class="workbench-project__columns">
      <WorkbenchRunList :project-id="project.project_id" :runs="project.running" @open-conversation="openConversation" />
      <WorkbenchNeedList :project-id="project.project_id" :needs="project.needs" @open="openNeed">
        <template v-if="$slots.decision" #decision="slotProps"><slot name="decision" v-bind="slotProps" /></template>
      </WorkbenchNeedList>
    </div>

    <WorkbenchNoticeList v-if="project.notices.length > 0" :notices="project.notices" @open="openNotice" />
  </article>
</template>

<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import type { PendingDecision } from '@app/schemas/conversation-decisions';
import type { WorkbenchNeed, WorkbenchNotice, WorkbenchProject } from '@app/schemas/workbench';
import { CustomSelect, type CustomSelectOption } from '@linnya/renderer-ui';
import { MoreIcon } from '@linnya/renderer-ui/icons';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import WorkbenchNeedList from './WorkbenchNeedList.vue';
import WorkbenchNoticeList from './WorkbenchNoticeList.vue';
import WorkbenchProgressBlock from './WorkbenchProgressBlock.vue';
import WorkbenchRunList from './WorkbenchRunList.vue';

const props = defineProps<{ readonly project: WorkbenchProject }>();
const emit = defineEmits<{
  open: [target: WorkbenchTarget];
  'choose-progress': [];
  'clear-progress': [];
}>();
defineSlots<{
  excerpt?: (props: { markdown: string }) => unknown;
  decision?: (props: { card: PendingDecision }) => unknown;
}>();

const { workbenchMessage } = useWorkbenchLocalization();

const root = useTemplateRef<HTMLElement>('root');
const openButton = useTemplateRef<HTMLElement>('openButton');
// 办完的那条会从列表里消失，焦点跟着丢到页面开头。接到剩下最急的一条上，没有了就回到项目名。
watch(() => props.project.needs, async () => {
  if (!root.value?.querySelector('.workbench-block--needs')?.contains(document.activeElement)) return;
  await nextTick();
  if (document.activeElement !== document.body) return;
  (root.value?.querySelector<HTMLElement>('.workbench-need') ?? openButton.value)?.focus({ preventScroll: true });
});

type MenuAction = 'choose' | 'clear';
const menu = computed<CustomSelectOption<MenuAction>[]>(() => (props.project.progress
  ? [
      { value: 'choose', text: workbenchMessage('workbench.progress.change') },
      { value: 'clear', text: workbenchMessage('workbench.progress.clear') },
    ]
  : [{ value: 'choose', text: workbenchMessage('workbench.progress.choose') }]));

function handleMenu(action: MenuAction | null): void {
  if (action === 'choose') emit('choose-progress');
  else if (action === 'clear') emit('clear-progress');
}

function openConversation(conversationId: string): void {
  emit('open', { kind: 'conversation', projectId: props.project.project_id, conversationId });
}

function openDocument(documentId: string, title: string): void {
  emit('open', { kind: 'document', projectId: props.project.project_id, documentId, title });
}

/** 提问和审批在原对话里处理，决策卡打开提出它的对话；任务打开那张表并定位到那一条。 */
function openNeed(need: WorkbenchNeed): void {
  switch (need.kind) {
    case 'question':
    case 'approval':
      openConversation(need.conversation_id);
      return;
    case 'decision':
      emit('open', {
        kind: 'conversation', projectId: props.project.project_id,
        conversationId: need.card.conversation_id, decisionCardId: need.id,
      });
      return;
    case 'task':
      emit('open', {
        kind: 'record', projectId: props.project.project_id,
        documentId: need.document_node_id, recordId: need.record_id, title: need.title ?? '',
      });
  }
}

function openNotice(notice: WorkbenchNotice): void {
  if (notice.scheduled_task_id !== null) {
    emit('open', { kind: 'scheduled-task', projectId: props.project.project_id, scheduledTaskId: notice.scheduled_task_id });
  } else if (notice.conversation_id !== null) {
    openConversation(notice.conversation_id);
  }
}
</script>
