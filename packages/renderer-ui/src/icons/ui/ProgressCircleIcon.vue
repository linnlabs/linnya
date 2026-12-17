<!--
 * packages/renderer-ui/src/icons/ui/ProgressCircleIcon.vue
 * “进度圆（未开始 / 进行中 / 待审核 / 已完成）”图标组件。
-->
<template>
  <svg
    class="linnya-ui-icon"
    data-icon="progress-circle"
    :data-state="props.progress"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <defs>
      <mask :id="`${uid}-check`" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="white" stroke="none"/>
        <path stroke="black" d="M9 12l2 2 4-4"/>
      </mask>
    </defs>
    <circle v-if="(props.progress) !== 'complete'" cx="12" cy="12" r="7.5"/>
    <path v-if="(props.progress) === 'half'" fill="currentColor" stroke="none" d="M12 7.5a4.5 4.5 0 0 1 0 9z"/>
    <circle v-if="(props.progress) === 'review'" cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>
    <circle v-if="(props.progress) === 'complete'" cx="12" cy="12" r="8" fill="currentColor" stroke="none" :mask="`url(#${uid}-check)`"/>
  </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue';

const props = defineProps<{ readonly progress: 'empty' | 'half' | 'review' | 'complete' }>();
const uid = useId();
</script>
