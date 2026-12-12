<template>
  <div
    ref="root"
    class="canvas-editor-overlay canvas-locked-reader"
    :style="overlayStyle"
    role="region"
    :aria-label="t('canvas.selection.lockedReadHint')"
    tabindex="-1"
    @pointerdown.stop
    @keydown.esc.stop.prevent="emit('close')"
  >
    <div class="canvas-locked-reader-bar" @pointerdown.stop>
      <IconButton
        size="xs"
        :label="copied ? t('canvas.selection.copied') : t('canvas.selection.copyText')"
        @click="copyAll"
      >
        <CheckmarkIcon v-if="copied" />
        <CopyIcon v-else />
      </IconButton>
      <IconButton size="xs" :label="t('canvas.selection.closeReader')" @click="emit('close')">
        <CloseIcon />
      </IconButton>
    </div>
    <div ref="body" class="markdown-document-content canvas-card-content" />
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, watchEffect } from 'vue';
import { IconButton, useTimer } from '@linnya/renderer-ui';
import { CheckmarkIcon, CloseIcon, CopyIcon } from '@linnya/renderer-ui/icons';
import { RENDERER_UI_THEME_ATTRIBUTE } from '@linnya/renderer-ui/theme';
import type { CanvasCamera, CanvasCard, CanvasCardId } from '@plugin/canvas/shared';
import { cardEditorStyle } from '../functions/cardEditorStyle';
import type { CanvasCardContent } from '../../cardMedia';
import { installCanvasCardInk } from '../../cardRendering/content';
import { readCanvasIsDark } from '../../../functions/readCanvasAppearance';
import { canvasText as t } from '../../localization';

/** 锁定文字卡的只读阅读与复制浮层：不申请编辑租约、不改文档，允许自由滚动、划词与一键复制。 */
const props = defineProps<{
  card: Extract<CanvasCard, { type: 'text' }>;
  camera: CanvasCamera;
  prepareText: CanvasCardContent['prepareText'];
}>();
const emit = defineEmits<{
  close: [];
  visible: [id: CanvasCardId, shown: boolean];
  error: [error: unknown];
}>();
const cardId = props.card.id;
const root = ref<HTMLElement | null>(null);
const body = ref<HTMLElement | null>(null);
const ready = shallowRef(false);
const copied = shallowRef(false);
const copyTimer = useTimer();
const dark = shallowRef(readCanvasIsDark());
const theme = new MutationObserver(() => {
  dark.value = readCanvasIsDark();
});
const overlayStyle = computed(() =>
  cardEditorStyle(ready.value ? props.card : undefined, props.camera)
);
watchEffect(() => {
  if (root.value) installCanvasCardInk(root.value, props.card.color, dark.value);
  if (body.value) installCanvasCardInk(body.value, props.card.color, dark.value);
});
watch([body, () => props.card.data.content], async ([host, content], _previous, onCleanup) => {
  if (!host) return;
  // 读取图片时可能已关闭阅读器或换了正文，迟到的成功与失败都不能影响当前阅读。
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const fragment = await props.prepareText(content, controller.signal);
    if (controller.signal.aborted) return;
    host.replaceChildren(fragment);
    ready.value = true;
  } catch (error) {
    if (controller.signal.aborted) return;
    emit('error', error);
    emit('close');
  }
});
// 等正文接入后才撤下卡面位图，取图期间不显示空白阅读器。
watch(
  ready,
  () => {
    emit('visible', cardId, true);
    root.value?.focus({ preventScroll: true });
  },
  { flush: 'post' }
);
async function copyAll() {
  const text = body.value?.innerText?.trim() ?? '';
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    copied.value = true;
    copyTimer.start(() => {
      copied.value = false;
    }, 1600);
  } catch {
    // 剪贴板不可用时保留用户直接划词复制能力。
  }
}
onMounted(() => {
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [RENDERER_UI_THEME_ATTRIBUTE],
  });
});
onBeforeUnmount(() => {
  theme.disconnect();
  if (ready.value) emit('visible', cardId, false);
});
</script>
