<!--
 * packages/renderer-ui/src/icons/ui/ArrowSortIcon.vue
 * “排序（双向 / 升序 / 降序）”图标组件。
-->
<template>
  <svg
    class="linnya-ui-icon"
    data-icon="arrow-sort"
    :data-state="props.direction"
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
    <path v-if="(props.direction) === 'both'" d="M4.5 8.5l3-3 3 3M7.5 5.5v13M13.5 15.5l3 3 3-3M16.5 18.5v-13"/>
    <path v-if="(props.direction) === 'up'" d="M13.5 7.5l3-3 3 3M16.5 4.5v15M4.5 17.5h9M7.5 14.5h6M10.5 11.5h3"/>
    <path v-if="(props.direction) === 'down'" d="M13.5 16.5l3 3 3-3M16.5 19.5v-15M4.5 6.5h9M7.5 9.5h6M10.5 12.5h3"/>
  </svg>
</template>

<script setup lang="ts">
const props = withDefaults(defineProps<{ direction?: 'both' | 'up' | 'down' }>(), { direction: 'both' });
</script>
