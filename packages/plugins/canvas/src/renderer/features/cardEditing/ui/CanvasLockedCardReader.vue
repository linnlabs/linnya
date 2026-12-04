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
      <button
        type="button"
        class="canvas-locked-reader-action"
        :aria-label="copied ? t('canvas.selection.copied') : t('canvas.selection.copyText')"
        :data-linnya-tooltip="
          copied ? t('canvas.selection.copied') : t('canvas.selection.copyText')
        "
        @click="copyAll"
      >
        <CheckmarkIcon v-if="copied" />
        <CopyIcon v-else />
      </button>
      <button
        type="button"
        class="canvas-locked-reader-action"
        :aria-label="t('canvas.selection.closeReader')"
        :data-linnya-tooltip="t('canvas.selection.closeReader')"
        @click="emit('close')"
      >
        <CloseIcon />
      </button>
    </div>
    <div ref="body" class="markdown-document-content canvas-card-content" />
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { createMarkdownDocumentFragment } from '@linnya/markdown-document-core';
import { JsonValueSchema } from '@app/schemas';
import { useTimer } from '@linnya/renderer-ui';
import { CheckmarkIcon, CloseIcon, CopyIcon } from '@linnya/renderer-ui/icons';
import { RENDERER_UI_THEME_ATTRIBUTE } from '@linnya/renderer-ui/theme';
import type { CanvasCamera, CanvasCard, CanvasCardId } from '@plugin/canvas/shared';
import { cardEditorStyle } from '../functions/cardEditorStyle';
import { installCanvasCardInk } from '../../cardRendering/content';
import { readCanvasIsDark } from '../../../functions/readCanvasAppearance';
import { canvasText as t } from '../../localization';

/** 锁定文字卡的只读阅读与复制浮层：不申请编辑租约、不改文档，允许自由滚动、划词与一键复制。 */
const props = defineProps<{
  card: Extract<CanvasCard, { type: 'text' }>;
  camera: CanvasCamera;
}>();
const emit = defineEmits<{ close: []; visible: [id: CanvasCardId, shown: boolean] }>();
const cardId = props.card.id;
const root = ref<HTMLElement | null>(null);
const body = ref<HTMLElement | null>(null);
const copied = shallowRef(false);
const copyTimer = useTimer();
const dark = shallowRef(readCanvasIsDark());
const theme = new MutationObserver(() => {
  dark.value = readCanvasIsDark();
});
const overlayStyle = computed(() => cardEditorStyle(props.card, props.camera));
function renderContent() {
  const host = body.value;
  if (!host) return;
  host.replaceChildren(
    createMarkdownDocumentFragment(JsonValueSchema.parse(props.card.data.content), document)
  );
  if (root.value) installCanvasCardInk(root.value, props.card.color, dark.value);
  installCanvasCardInk(host, props.card.color, dark.value);
}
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
watch([() => props.card.data.content, () => props.card.color, dark], renderContent);
onMounted(() => {
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [RENDERER_UI_THEME_ATTRIBUTE],
  });
  renderContent();
  emit('visible', cardId, true);
  root.value?.focus({ preventScroll: true });
});
onBeforeUnmount(() => {
  theme.disconnect();
  emit('visible', cardId, false);
});
</script>
