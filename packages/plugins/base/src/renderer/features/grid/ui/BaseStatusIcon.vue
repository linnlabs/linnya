<script setup lang="ts">
import {
  ProgressCircleIcon,
  QuestionIcon,
  SubtractCircleIcon,
  SubtractIcon,
} from '@linnya/renderer-ui/icons';
import type { StatusIconKind } from '../functions/statusOptionGroups';

/** 状态选项的类别图标；种类由 statusIconKind 决定，颜色和尺寸由外层的 class、style 给。 */
defineProps<{ readonly kind: StatusIconKind }>();
</script>

<template>
  <ProgressCircleIcon v-if="kind === 'todo'" progress="empty" />
  <ProgressCircleIcon v-else-if="kind === 'doing'" progress="half" />
  <ProgressCircleIcon v-else-if="kind === 'review'" progress="review" />
  <ProgressCircleIcon v-else-if="kind === 'done'" progress="complete" />
  <SubtractCircleIcon v-else-if="kind === 'canceled'" />
  <QuestionIcon v-else-if="kind === 'triage'" data-status-icon="triage" />
  <SubtractIcon v-else data-status-icon="none" />
</template>
