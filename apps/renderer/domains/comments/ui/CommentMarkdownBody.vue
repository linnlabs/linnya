<!-- 展开态评论正文的只读 Markdown 投影：按需加载核心解析器，链接点击走宿主安全打开。 -->
<template>
  <div class="comment-markdown">
    <div
      v-if="hasRendered"
      ref="contentRef"
      class="markdown-document-content"
      @click="handleCommentMarkdownLinkClick"
      @auxclick="handleCommentMarkdownLinkClick"
    />
    <p v-else class="comment-markdown__plain">{{ markdown }}</p>
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  getLoadedCommentMarkdownRuntime,
  handleCommentMarkdownLinkClick,
  loadCommentMarkdownRuntime,
  renderCommentMarkdownFragment,
  type CommentMarkdownRuntime,
} from '../functions/commentMarkdown';

const props = defineProps<{
  readonly markdown: string;
}>();

const contentRef = ref<HTMLElement | null>(null);
const hasRendered = ref(getLoadedCommentMarkdownRuntime() !== null);
let disposed = false;
let renderToken = 0;

function applyFragment(markdown: string, runtime: CommentMarkdownRuntime): void {
  const el = contentRef.value;
  if (!el) return;
  const fragment = renderCommentMarkdownFragment(markdown, el.ownerDocument, runtime);
  el.replaceChildren(fragment);
}

async function renderMarkdown(markdown: string): Promise<void> {
  const token = ++renderToken;
  const loaded = getLoadedCommentMarkdownRuntime();
  if (loaded) {
    if (!hasRendered.value) {
      hasRendered.value = true;
      await nextTick();
    }
    if (!disposed && token === renderToken) applyFragment(markdown, loaded);
    return;
  }

  const runtime = await loadCommentMarkdownRuntime();
  if (disposed || token !== renderToken) return;
  hasRendered.value = true;
  await nextTick();
  if (!disposed && token === renderToken) applyFragment(markdown, runtime);
}

onMounted(() => {
  void renderMarkdown(props.markdown);
});

watch(
  () => props.markdown,
  nextMarkdown => {
    void renderMarkdown(nextMarkdown);
  },
);

onBeforeUnmount(() => {
  disposed = true;
  renderToken += 1;
});
</script>
