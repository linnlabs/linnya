<!--
 * packages/plugins/base/src/renderer/icon/StarIcon.vue
 * “评分星形”图标组件；filled 为实心（已评到的星），否则为空心描边。
 * 图标库还没有这个图形，收录后改用库里的；先按 renderer-ui 图标的线宽与视框在插件内画。
-->
<script setup lang="ts">
withDefaults(defineProps<{ filled?: boolean }>(), { filled: false });
</script>

<template>
  <svg
    class="linnya-ui-icon"
    data-icon="star"
    :data-filled="filled ? 'true' : 'false'"
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    :fill="filled ? 'currentColor' : 'none'"
    stroke="currentColor"
    stroke-width="1"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M12 4.6l2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L4.8 9.9l5-.7z"/>
  </svg>
</template>
