<!-- 工作台只在展开时挂载详情，收起后不再保留材料。 -->
<template>
  <DecisionCard v-if="card" :card="card" placement="workbench" :working="working" :port="detailPort" @updated="update" />
  <div v-else-if="failed" class="workbench-view__state" role="alert">
    <p>{{ workbenchMessage('workbench.needs.decisionReadFailed') }}</p>
    <BaseButton variant="secondary" size="md" @click="read">{{ workbenchMessage('workbench.retry') }}</BaseButton>
  </div>
  <SkeletonRows v-else :rows="3" :label="workbenchMessage('workbench.needs.decision')" />
</template>

<script setup lang="ts">
import { BaseButton, SkeletonRows } from '@linnya/renderer-ui';
import { DecisionCard } from '@/domains/conversation/features/decision-cards';
import type { DecisionCardPort } from '@/domains/conversation/features/decision-cards/port';
import { useWorkbenchLocalization } from '@/domains/workbench';
import { useWorkbenchDecisionDetail } from './orchestration/useWorkbenchDecisionDetail';

const props = defineProps<{ cardId: string; working: boolean; port: DecisionCardPort; complete: () => void }>();
const { workbenchMessage } = useWorkbenchLocalization();
const { card, failed, read, update, detailPort } = useWorkbenchDecisionDetail(
  props.cardId,
  props.port,
  props.complete,
);
</script>
