<template>
  <OverviewSplit :selected="active?.item.key ?? null">
    <p v-if="!items.length" class="workbench-empty" :data-testid="uncertain ? 'workbench-needs-unread' : 'workbench-needs-empty'">
      {{ workbenchMessage(uncertain ? 'workbench.needs.unread' : 'workbench.needs.none') }}
    </p>
    <template v-for="group in groups" :key="group.key">
      <h2 v-if="group.title" class="workbench-group-title" :data-need-group="group.key">
        <MiddleTruncateText :text="group.title" :data-linnya-tooltip="group.title" />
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
    <template #panel>
      <OverviewNeedPanel
        v-if="active"
        :key="active.item.key"
        :item="active.item"
        :index="active.index"
        :total="items.length"
        :complete="completed"
        @prev="step(-1)"
        @next="step(1)"
        @next-available="selectFirst"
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
import { computed } from 'vue';
import type { WorkbenchSummary } from '@app/schemas/workbench';
import { MiddleTruncateText } from '@linnya/renderer-ui';
import type { OverviewNeedSlots } from '../definitions/overviewSlots';
import type { WorkbenchTarget } from '../definitions/workbenchPresentation';
import { useOverviewNeeds } from '../orchestration/useOverviewNeeds';
import { useWorkbenchStore } from '../store/workbenchStore';
import { useWorkbenchViewStore } from '../store/workbenchViewStore';
import OverviewNeedPanel from './OverviewNeedPanel.vue';
import OverviewNeedRow from './OverviewNeedRow.vue';
import OverviewSplit from './OverviewSplit.vue';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchPresentation } from './useWorkbenchPresentation';

const props = defineProps<{ summary: WorkbenchSummary }>();
const emit = defineEmits<{ open: [target: WorkbenchTarget] }>();
defineSlots<OverviewNeedSlots>();
const { workbenchMessage } = useWorkbenchLocalization();
const view = useWorkbenchViewStore();
const store = useWorkbenchStore();
const uncertain = computed(() => store.isNeedsCountPartial);
const { active, groups, items, display, step, selectFirst, completed } = useOverviewNeeds(
  () => props.summary, useWorkbenchPresentation(), workbenchMessage,
);
</script>
