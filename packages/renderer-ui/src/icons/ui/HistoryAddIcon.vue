<!--
 * packages/renderer-ui/src/icons/ui/HistoryAddIcon.vue
 * “记录一个版本”图标组件：历史图标加新增徽标，与“查看历史版本”的 HistoryIcon 成对。
-->
<template>
  <svg
    class="linnya-ui-icon"
    data-icon="history-add"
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
      <mask :id="`${uid}-cut`" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="white" stroke="none"/>
        <circle cx="16.5" cy="16.5" r="5.5" fill="black" stroke="none"/>
      </mask>
      <mask :id="`${uid}-badge`" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="white" stroke="none"/>
        <path stroke="black" d="M16.5 14.5v4M14.5 16.5h4"/>
      </mask>
    </defs>
    <g :mask="`url(#${uid}-cut)`">
      <path d="M4.52 11.5A7.5 7.5 0 1 0 5.66 8"/>
      <path d="M5.5 4.5v4h4"/>
      <path d="M11.5 8.5v4h3"/>
    </g>
    <circle cx="16.5" cy="16.5" r="4.5" fill="currentColor" stroke="none" :mask="`url(#${uid}-badge)`"/>
  </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue';

const uid = useId();
</script>
