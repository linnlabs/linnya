<template>
  <div
    ref="revisionToolbarTarget"
    class="document-surface__editor-viewport"
  >
    <div class="document-surface__editor-shell editor-shell">
      <div class="scroll-content-wrapper">
        <MarkdownEditorPage />
        <div class="annotation-layer" />
      </div>
    </div>
    <DocumentReferenceReturnPill />
  </div>
</template>

<script setup lang="ts">
import { provide, ref } from 'vue';
// 编辑器样式与 KaTeX/mhchem 运行时随编辑器表面 chunk 一并加载，Vite 会在组件解析前等待样式就绪。
import '@/domains/editor/styles/index.css';
import '@/shared/math/katexRuntime';
import { REVISION_TOOLBAR_OVERLAY_TARGET_KEY } from '@/domains/editor/features/Revision';
import MarkdownEditorPage from '@/app/pages/MarkdownEditorPage/MarkdownEditorPage.vue';
import { DocumentReferenceReturnPill } from '@/domains/editor/features/document-references';

const revisionToolbarTarget = ref<HTMLElement | null>(null);
provide(REVISION_TOOLBAR_OVERLAY_TARGET_KEY, revisionToolbarTarget);
</script>
