<!-- 待你决定：一条就是一件事，条数等于“需要你”的数字。 -->
<template>
  <section class="workbench-block workbench-block--needs">
    <h3 class="workbench-block__title">{{ workbenchMessage('workbench.needs.title') }}</h3>
    <p v-if="needs.length === 0" class="workbench-block__none">{{ workbenchMessage('workbench.needs.none') }}</p>
    <ul v-else class="workbench-list">
      <li v-for="need in list.visible.value" :key="`${need.kind}:${need.id}`">
        <!-- 决策卡由页面决定怎么显示：提供了 decision 插槽就用完整卡片，否则显示标题、推荐项和“去处理”。 -->
        <slot v-if="need.kind === 'decision'" name="decision" :card="need.card" :open="() => emit('open', need)">
          <WorkbenchNeedRow :need="need" @open="emit('open', need)" />
        </slot>
        <WorkbenchNeedRow v-else :need="need" @open="emit('open', need)" />
      </li>
    </ul>
    <WorkbenchListMore :list="list" />
  </section>
</template>

<script setup lang="ts">
import type { DecisionCard } from '@app/schemas/conversation-decisions';
import type { WorkbenchNeed } from '@app/schemas/workbench';
import { useCappedList } from './useCappedList';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import WorkbenchListMore from './WorkbenchListMore.vue';
import WorkbenchNeedRow from './WorkbenchNeedRow.vue';

const props = defineProps<{ readonly projectId: string; readonly needs: readonly WorkbenchNeed[] }>();
const emit = defineEmits<{ open: [need: WorkbenchNeed] }>();
defineSlots<{ decision?: (props: { card: DecisionCard; open: () => void }) => unknown }>();

const { workbenchMessage } = useWorkbenchLocalization();
const list = useCappedList(() => `needs:${props.projectId}`, () => props.needs);
</script>
