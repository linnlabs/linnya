<!-- 待办类型图标：形状区分要用户做什么，颜色只点在图标上，行本身保持中性。处理完的不给 `group`，不再上色。 -->
<template>
  <span class="workbench-need-icon" :class="group && `workbench-need-icon--${group}`" aria-hidden="true">
    <component :is="icon" />
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import {
  ArchiveCheckmarkIcon,
  CheckboxCheckedIcon,
  CommentCheckmarkIcon,
  OptionsIcon,
  QuestionIcon,
  ShieldKeyholeIcon,
} from '@linnya/renderer-ui/icons';
import type { OverviewNeedGroupKey, OverviewNeedItem } from '../definitions/overviewProjection';
import '../styles/overviewNeedIcon.css';

const props = defineProps<{
  readonly kind: OverviewNeedItem['need']['kind'] | 'incoming';
  readonly group?: OverviewNeedGroupKey;
}>();

const ICON_BY_KIND = {
  question: QuestionIcon,
  approval: ShieldKeyholeIcon,
  decision: OptionsIcon,
  incoming: ArchiveCheckmarkIcon,
} as const;

/** 任务有两种来意：要用户本人去做，或等用户验收结果。 */
const icon = computed(() => {
  if (props.kind !== 'task') return ICON_BY_KIND[props.kind];
  return props.group === 'todo' ? CheckboxCheckedIcon : CommentCheckmarkIcon;
});
</script>
