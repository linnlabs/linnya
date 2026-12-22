<!--
 * packages/plugins/base/src/renderer/icon/StarIcon.vue
 * “星形（空心 / 实心）”图标组件。
-->
<template>
  <svg
    class="linnya-ui-icon"
    data-icon="star"
    :data-state="props.filled ? 'filled' : 'regular'"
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
    <path v-if="(props.filled ? 'filled' : 'regular') !== 'filled'" d="M11.55 5.11A0.5 0.5 0 0 1 12.45 5.11L14.38 9.03A0.5 0.5 0 0 0 14.76 9.3L19.07 9.93A0.5 0.5 0 0 1 19.35 10.79L16.23 13.83A0.5 0.5 0 0 0 16.09 14.27L16.82 18.57A0.5 0.5 0 0 1 16.09 19.1L12.23 17.07A0.5 0.5 0 0 0 11.77 17.07L7.91 19.1A0.5 0.5 0 0 1 7.18 18.57L7.91 14.27A0.5 0.5 0 0 0 7.77 13.83L4.65 10.79A0.5 0.5 0 0 1 4.93 9.93L9.24 9.3A0.5 0.5 0 0 0 9.62 9.03z"/>
    <path v-if="(props.filled ? 'filled' : 'regular') === 'filled'" fill="currentColor" d="M11.55 5.11A0.5 0.5 0 0 1 12.45 5.11L14.38 9.03A0.5 0.5 0 0 0 14.76 9.3L19.07 9.93A0.5 0.5 0 0 1 19.35 10.79L16.23 13.83A0.5 0.5 0 0 0 16.09 14.27L16.82 18.57A0.5 0.5 0 0 1 16.09 19.1L12.23 17.07A0.5 0.5 0 0 0 11.77 17.07L7.91 19.1A0.5 0.5 0 0 1 7.18 18.57L7.91 14.27A0.5 0.5 0 0 0 7.77 13.83L4.65 10.79A0.5 0.5 0 0 1 4.93 9.93L9.24 9.3A0.5 0.5 0 0 0 9.62 9.03z"/>
  </svg>
</template>

<script setup lang="ts">
const props = withDefaults(defineProps<{ filled?: boolean }>(), { filled: false });
</script>
