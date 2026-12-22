<template>
  <button
    v-if="image"
    type="button"
    class="conversation-file-image"
    @click="openPreview"
  >
    <img
      class="conversation-file-image__content"
      :src="image.url"
      :alt="alt"
      :style="{ width: `${image.widthPx}px`, aspectRatio: image.aspectRatio }"
      @error="onLoadError"
    >
    <ImagePreviewModal
      :is-visible="isPreviewOpen"
      :src="image.url"
      :alt="alt"
      :source-element="previewSource"
      @close="isPreviewOpen = false"
    />
  </button>
  <span
    v-else-if="fact === null"
    class="conversation-file-image is-pending"
    :style="pendingStyle"
    role="img"
    :aria-label="alt"
  />
  <ConversationResourceLinkNode v-else :href="href" :authored-title="authoredTitle" :resolution="resolution" />
</template>

<script setup lang="ts">
import { computed, inject, ref, shallowRef, watch } from 'vue';
import type { ConversationFileLocator } from '@app/schemas';
import { ImagePreviewModal, useImagePreviewSource } from '@linnya/renderer-ui';
import { CONVERSATION_RENDER_SCOPE_KEY } from '../../../definitions/conversationRenderScope';
import {
  calculateAnswerImageBoxSize,
  CONVERSATION_IMAGE_MAX_WIDTH_PX,
  type AnswerImagePlacement,
} from '../../../functions/conversationImageLayout';
import type { ConversationResourceLinkTarget } from '../definitions/conversationResourceLinkPort';
import { normalizeMarkdownFileLocatorHref } from '../functions/normalizeMarkdownFileLocatorHref';
import { useConversationResourceLinkResolution } from '../orchestration/useConversationResourceLinkResolution';
import {
  readConversationFileImageFact,
  rememberConversationFileImageFact,
  type ConversationFileImageFact,
} from '../store/conversationFileImageFacts';
import ConversationResourceLinkNode from './ConversationResourceLinkNode.vue';

/** 回答里的对话图片：能显示就显示成图片，否则就是原来的文件链接。 */
const props = defineProps<{
  readonly href: string;
  readonly locator: ConversationFileLocator;
  /** 作者写的说明，可能为空；退回文件链接时用作标题。 */
  readonly authoredTitle: string;
  /** 图片的替代文字，没有说明时是文件名。 */
  readonly alt: string;
  readonly placement: AnswerImagePlacement;
}>();

const renderScope = inject(CONVERSATION_RENDER_SCOPE_KEY);
if (!renderScope) {
  throw new Error('ConversationRenderScope 未装配：对话图片必须由 ConversationView 渲染');
}
const { conversationId } = renderScope;

// 先按上次知道的样子显示，解析结果回来再改正，重新挂载时不会先占位再出图。
const fact = shallowRef(readConversationFileImageFact(conversationId, props.locator));
const resolution = useConversationResourceLinkResolution(conversationId, normalizeMarkdownFileLocatorHref(props.href));

function updateFact(next: ConversationFileImageFact): void {
  fact.value = next;
  rememberConversationFileImageFact(conversationId, props.locator, next);
}

function projectFact(target: ConversationResourceLinkTarget): ConversationFileImageFact {
  const image = target.state === 'ready' && target.kind === 'conversation' ? target.image : null;
  const failedRevision = fact.value?.kind === 'link' ? fact.value.failedRevision : null;
  if (image && image.revision !== failedRevision) return { kind: 'image', image };
  return { kind: 'link', failedRevision };
}

watch(resolution.target, (target) => {
  if (target) updateFact(projectFact(target));
});
watch(resolution.failed, (failed) => {
  if (failed) updateFact({ kind: 'link', failedRevision: null });
});

const image = computed(() => {
  if (fact.value?.kind !== 'image') return null;
  const { width, height, revision } = fact.value.image;
  const url = window.linnyaMedia.buildConversationImageUrl({ conversation_id: conversationId, locator: props.locator });
  return {
    // 片段不会发给后端。同一页面里浏览器按完整地址复用已加载的图片，不看缓存头；
    // 不带版本的话，文件被同名覆盖后重新打开对话仍是旧图。
    url: `${url}#${revision}`,
    widthPx: calculateAnswerImageBoxSize({ width, height }, props.placement, CONVERSATION_IMAGE_MAX_WIDTH_PX).widthPx,
    aspectRatio: `${width} / ${height}`,
  };
});
const pendingStyle = computed(() => {
  const box = calculateAnswerImageBoxSize(null, props.placement, CONVERSATION_IMAGE_MAX_WIDTH_PX);
  return { width: `min(${box.widthPx}px, 100%)`, height: `${box.heightPx}px` };
});

function onLoadError(): void {
  if (fact.value?.kind !== 'image') return;
  updateFact({ kind: 'link', failedRevision: fact.value.image.revision });
}

const { sourceElement: previewSource, rememberSource } = useImagePreviewSource();
const isPreviewOpen = ref(false);

function openPreview(event: Event): void {
  rememberSource(event);
  isPreviewOpen.value = true;
}
</script>
