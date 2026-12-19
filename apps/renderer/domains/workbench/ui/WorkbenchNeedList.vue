<!-- 待你决定：一条就是一件事，条数等于“需要你”的数字。 -->
<template>
  <section class="workbench-block workbench-block--needs">
    <h3 class="workbench-block__title">{{ workbenchMessage('workbench.needs.title') }}</h3>
    <p v-if="needs.length === 0" class="workbench-block__none">{{ workbenchMessage(areNeedsUncertain(unavailable, stale) ? 'workbench.needs.unread' : 'workbench.needs.none') }}</p>
    <ul v-else class="workbench-list">
      <li v-for="need in list.visible.value" :key="`${need.kind}:${need.id}`">
        <WorkbenchDecisionNeed v-if="need.kind === 'decision' && $slots.decision" :need="need" @open="emit('open', need)">
          <slot name="decision" :card="need.card" />
        </WorkbenchDecisionNeed>
        <WorkbenchNeedRow v-else :need="need" @open="emit('open', need)" />
      </li>
    </ul>
    <WorkbenchListMore :list="list" />
  </section>
</template>

<script setup lang="ts">
import type { PendingDecision } from '@app/schemas/conversation-decisions';
import type { WorkbenchNeed } from '@app/schemas/workbench';
import { areNeedsUncertain } from '../functions/workbenchProjects';
import { useCappedList } from './useCappedList';
import { useWorkbenchLocalization } from './useWorkbenchLocalization';
import { useWorkbenchStale } from './useWorkbenchStale';
import { useWorkbenchUnavailable } from './useWorkbenchUnavailable';
import WorkbenchDecisionNeed from './WorkbenchDecisionNeed.vue';
import WorkbenchListMore from './WorkbenchListMore.vue';
import WorkbenchNeedRow from './WorkbenchNeedRow.vue';

const props = defineProps<{ readonly projectId: string; readonly needs: readonly WorkbenchNeed[] }>();
const emit = defineEmits<{ open: [need: WorkbenchNeed] }>();
defineSlots<{ decision?: (props: { card: PendingDecision }) => unknown }>();

const { workbenchMessage } = useWorkbenchLocalization();
const unavailable = useWorkbenchUnavailable();
const stale = useWorkbenchStale();
const list = useCappedList(() => `needs:${props.projectId}`, () => props.needs);
</script>
