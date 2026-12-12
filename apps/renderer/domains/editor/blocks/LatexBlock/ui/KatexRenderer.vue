<template>
  <span v-if="renderedHtml !== null" v-html="renderedHtml"></span>
  <slot v-else name="error"><span class="katex-render-error">!</span></slot>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import '@/shared/math/katexRuntime';
import { renderWorkspaceLatex } from '@linnya/markdown-document-core/workspace-presentation';

// 符号按钮使用紧凑的行内排版，块预览沿用正文的显示模式和 KaTeX 信任策略。
const props = defineProps<{ latex: string; displayMode?: boolean }>();
const renderedHtml = computed(() => {
  try {
    return renderWorkspaceLatex(props.latex, props.displayMode === true);
  } catch (error) {
    console.error('[KatexRenderer] KaTeX 渲染错误:', error);
    return null;
  }
});
</script>
