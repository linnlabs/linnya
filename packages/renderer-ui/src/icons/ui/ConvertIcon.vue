<!--
 * packages/renderer-ui/src/icons/ui/ConvertIcon.vue
 * “转换”图标组件。
-->
<template>
  <svg
    class="linnya-ui-icon"
    data-icon="convert"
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
    <mask :id="`${uid}-m`" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
    <rect width="24" height="24" fill="white" stroke="none"/>
    <path stroke="black" stroke-width="3" d="M19.5 9.5v2a2 2 0 0 1-2 2H14M16 11.5l-2 2 2 2"/>
    </mask>
    </defs>
    <rect x="5.5" y="4.5" width="11" height="5" rx="1.5"/>
    <rect :mask="`url(#${uid}-m)`" x="5.5" y="12.5" width="11" height="7" rx="1.5"/>
    <path d="M9 16.5h4"/>
    <path d="M19.5 7.5v4a2 2 0 0 1-2 2H14M16 11.5l-2 2 2 2"/>
  </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue';

const uid = useId();
</script>
