<!-- 列表末尾的哨兵：快滚到底时请求下一页。每读完一页就按页数换 key 重建，短页读完仍在视野里也会接着读。 -->
<template>
  <span ref="tail" class="workbench-tail" aria-hidden="true" />
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue';
import { useIntersectionObserver } from '@vueuse/core';

const props = defineProps<{ root: HTMLElement | null }>();
const emit = defineEmits<{ reach: [] }>();
useIntersectionObserver(useTemplateRef('tail'), entries => {
  if (entries.some(entry => entry.isIntersecting)) emit('reach');
}, { root: () => props.root, rootMargin: '400px 0px' });
</script>
