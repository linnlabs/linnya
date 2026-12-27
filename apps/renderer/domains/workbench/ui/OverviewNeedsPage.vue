<template>
  <OverviewHandledPage v-if="view.handledScroll !== null" :summary="summary" @open="target => emit('open', target)" />
  <OverviewSplit v-else :selected="active?.item.key ?? null">
    <OverviewTaskPluginNote :tasks="inactiveTasks" message="workbench.needs.tasksOff" @open="target => emit('open', target)" />
    <p v-if="!items.length" class="workbench-empty" :data-testid="uncertain ? 'workbench-needs-unread' : 'workbench-needs-empty'">
      {{ workbenchMessage(uncertain ? 'workbench.needs.unread' : inactiveTasks ? 'workbench.needs.noneOther' : 'workbench.needs.none') }}
    </p>
    <template v-for="group in groups" :key="group.key">
      <h2 v-if="group.title" class="workbench-group-title" :data-need-group="group.key">
        <MiddleTruncateText :text="group.title" :data-linnya-tooltip="group.title" data-linnya-tooltip-truncated-only />
        <span class="workbench-group-title__count">{{ group.items.length }}</span>
      </h2>
      <OverviewNeedRow
        v-for="item in group.items"
        :key="item.key"
        :item="item"
        :display="display"
        :compact="!!active"
        :selected="active?.item.key === item.key"
        @select="view.openNeedPanel(item)"
      />
    </template>
    <p v-if="!active" class="workbench-quiet-line">
      <button ref="handled" type="button" class="workbench-quiet-link" data-testid="workbench-handled-open" @click="view.openHandled()">
        {{ workbenchMessage('workbench.handled.open') }}<ChevronIcon direction="right" />
      </button>
    </p>
    <template #panel>
      <OverviewNeedPanel
        v-if="active"
        :key="active.item.key"
        :item="active.item"
        :index="active.index"
        :total="items.length"
        :complete="refreshWorkbench"
        @prev="step(-1)"
        @next="step(1)"
        @next-available="advance"
        @close="view.closePanel"
        @open="target => emit('open', target)"
      >
        <template v-if="$slots.decision" #decision="slotProps"><slot name="decision" v-bind="slotProps" /></template>
        <template v-if="$slots.question" #question="slotProps"><slot name="question" v-bind="slotProps" /></template>
        <template v-if="$slots.approval" #approval="slotProps"><slot name="approval" v-bind="slotProps" /></template>
        <template v-if="$slots.preview" #preview="slotProps"><slot name="preview" v-bind="slotProps" /></template>
      </OverviewNeedPanel>
    </template>
  </OverviewSplit>
</template>

<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { MiddleTruncateText } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import type { OverviewNeedSlots } from '../definitions/overviewSlots';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { findInactiveTasks } from '../functions/taskAvailability';
import { refreshWorkbench } from '../orchestration/refreshWorkbench';
import { useOverviewNeeds } from '../orchestration/useOverviewNeeds';
import { useWorkbenchStore } from '../store/workbenchStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewHandledPage from './OverviewHandledPage.vue';
import OverviewNeedPanel from './OverviewNeedPanel.vue';
import OverviewNeedRow from './OverviewNeedRow.vue';
import OverviewSplit from './OverviewSplit.vue';
import OverviewTaskPluginNote from './OverviewTaskPluginNote.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';

const props = defineProps<{ summary: WorkbenchSummary }>();
const emit = defineEmits<{ open: [target: WorkbenchTarget] }>();
defineSlots<OverviewNeedSlots>();
const { workbenchMessage } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const store = useWorkbenchStore();
const uncertain = computed(() => store.isNeedsCountPartial);
const inactiveTasks = computed(() => findInactiveTasks(props.summary.projects));
const handled = useTemplateRef('handled');
// 从已处理返回后，焦点回到刚才点的入口。
watch(() => view.handledScroll, async position => {
  if (position !== null) return;
  await nextTick();
  handled.value?.focus();
});
const { active, groups, items, display, step, advance } = useOverviewNeeds(
  () => props.summary, useWorkbenchPresentation(), workbenchMessage,
);
</script>
