<!-- 项目进度环：弧长是已完成任务的占比，颜色跟随项目状态；精确数字写在卡片底部，这里对辅助技术隐藏。 -->
<template>
  <svg
    class="workbench-ring"
    :class="health ? `workbench-ring--${health}` : null"
    viewBox="0 0 16 16"
    aria-hidden="true"
  >
    <circle class="workbench-ring__track" cx="8" cy="8" r="6" />
    <circle
      v-if="ratio > 0"
      class="workbench-ring__arc"
      cx="8"
      cy="8"
      r="6"
      pathLength="100"
      :stroke-dasharray="`${Math.round(ratio * 100)} 100`"
    />
  </svg>
</template>

<script setup lang="ts">
import type { WorkbenchProjectHealth } from '@app/schemas/workbench';

defineProps<{
  readonly ratio: number;
  readonly health: WorkbenchProjectHealth | null;
}>();
</script>
