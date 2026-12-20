<!-- 待办类型图标：形状区分要用户做什么，颜色只点在图标上，行本身保持中性。 -->
<template>
  <span class="workbench-need-icon" :class="`workbench-need-icon--${tone}`" aria-hidden="true">
    <component :is="icon" />
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  CommentCheckmarkIcon,
  OptionsIcon,
  PersonIcon,
  QuestionIcon,
  ShieldKeyholeIcon,
} from '@linnya/renderer-ui/icons';
import type { OverviewNeedItem } from '../functions/overviewProjection';

const props = defineProps<{
  readonly item: OverviewNeedItem;
}>();

const TONES = ['blocking', 'decision', 'handoff', 'review'] as const;

const tone = computed(() => TONES[props.item.priorityTier]);
const ICON_BY_KIND = {
  question: QuestionIcon,
  approval: ShieldKeyholeIcon,
  decision: OptionsIcon,
} as const;

/** 任务有两种来意：等用户自己接手，或等用户验收结果。 */
const icon = computed(() => {
  const { need, priorityTier } = props.item;
  if (need.kind !== 'task') return ICON_BY_KIND[need.kind];
  return priorityTier === 2 ? PersonIcon : CommentCheckmarkIcon;
});
</script>
