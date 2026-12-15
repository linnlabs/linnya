<template>
  <div
    ref="hostRef"
    class="text-file-editor"
    data-overlay-scroll-theme="linnya"
    data-overlay-scroll-visibility="strict-hover"
  >
    <div
      ref="viewportMountRef"
      class="text-file-editor-viewport"
      data-overlayscrollbars-initialize
    >
      <slot />
    </div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useOverlayScrollViewport } from '@linnya/renderer-ui/scroll';
// 样式随组件加载：Skill 详情等独立文件编辑不会先打开工作区文档，不能指望编辑器总样式已经载入。
import '../styles/text-file-editor.css';

const hostRef = ref<HTMLElement | null>(null);
const viewportMountRef = ref<HTMLElement | null>(null);
const viewportRef = ref<HTMLElement | null>(null);
const scroll = useOverlayScrollViewport({
  bindings: { hostRef, viewportMountRef, viewportRef },
  options: { overflow: { x: 'scroll', y: 'scroll' } },
});
onMounted(() => scroll.init());
</script>
