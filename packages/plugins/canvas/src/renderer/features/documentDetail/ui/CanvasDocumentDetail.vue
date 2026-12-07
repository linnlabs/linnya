<template>
  <section
    ref="overlay"
    class="canvas-document-detail"
    :class="{
      'canvas-document-detail-ready': detail?.state.ready.value,
      'canvas-document-detail-locked': card.locked,
    }"
    :style="style"
    :aria-label="t('canvas.detail.label')"
    tabindex="0"
    @pointerdown.stop
    @dragstart.prevent
    @contextmenu.prevent.stop="context"
    @wheel.stop
    @keydown="keydown"
  >
    <div
      ref="body"
      class="canvas-document-detail-body"
      :class="{ 'canvas-document-detail-loading': !detail?.state.ready.value }"
      :style="bodyStyle"
    />
    <p
      v-if="detail?.state.notice.value"
      class="canvas-document-detail-notice"
      role="status"
      :title="detail.state.notice.value"
    >
      {{ detail.state.notice.value }}
    </p>
  </section>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import type { CanvasCamera, CanvasRectangle } from '@plugin/canvas/shared';
import type {
  CanvasDocumentDetailCard,
  CanvasDocumentDetailPort,
} from '../definitions/documentDetail';
import { createCanvasDocumentDetail } from '../orchestration/createCanvasDocumentDetail';
import { installCanvasDocumentGestures } from '../orchestration/installCanvasDocumentGestures';
import { cardEditorStyle } from '../../cardEditing';
import { canvasText as t } from '../../localization';
import { readCanvasCardCssPalette } from '@plugin/canvas/shared';
import { RENDERER_UI_THEME_ATTRIBUTE } from '@linnya/renderer-ui/theme';
import { readCanvasIsDark } from '../../../functions/readCanvasAppearance';

const props = defineProps<{
  card: CanvasDocumentDetailCard;
  camera: CanvasCamera;
  /** 改尺寸拖动到新尺寸落地前的外框；与其他卡片一样，正文保持旧排版、裁在新纸面内。 */
  frame?: CanvasRectangle | null;
  projectId: string;
  port: CanvasDocumentDetailPort;
}>();
const emit = defineEmits<{ close: [] }>();
const overlay = ref<HTMLElement | null>(null),
  body = ref<HTMLElement | null>(null),
  detail = shallowRef<ReturnType<typeof createCanvasDocumentDetail> | null>(null),
  dark = ref(false);
const style = computed(() => {
  const ink = readCanvasCardCssPalette(props.card.color, dark.value);
  return {
    ...cardEditorStyle(props.frame ?? props.card, props.camera),
    display: 'flex',
    color: ink.body,
    '--color-text-primary': ink.body,
    '--canvas-card-title-color': ink.title,
    '--canvas-card-muted-color': ink.muted,
    '--canvas-card-paper-color': ink.paper,
  };
});
// 正文按存储尺寸排版：拖动中不逐帧重排，落地后存储尺寸更新再按新宽度原地换成新排版。
const heldSize = shallowRef<{ readonly width: number; readonly height: number } | null>(null);
watch(
  () => props.frame,
  frame => {
    if (frame) heldSize.value ??= { width: props.card.width, height: props.card.height };
    // 卡宽没变就不会重排，没有新排版可等。
    else if (heldSize.value?.width === props.card.width) heldSize.value = null;
  },
  { immediate: true }
);
const bodyStyle = computed(() => {
  // 挂载失败时没有正文可保持旧排版；沿用旧尺寸的正文槽会把提示挤出纸面。
  if (detail.value?.state.notice.value) return undefined;
  if (props.frame)
    return { flex: 'none', width: `${props.card.width}px`, height: `${props.card.height}px` };
  // 落地后宽度放开给重排量取，高度等新排版就绪再放开，旧排版不先露出原来裁掉的部分。
  return heldSize.value ? { flex: 'none', height: `${heldSize.value.height}px` } : undefined;
});
let stopGestures: (() => void) | null = null,
  theme: MutationObserver | null = null;
const close = () => {
  emit('close');
  props.port.focus();
};
// 详情盖住了画布：右键要和未选中的卡片一样弹出卡片菜单。左键按下（拖动、单击、双击打开文档）交给画布，
// 见 installCanvasDocumentGestures；正文里的图片和链接原生可拖，会被浏览器当成拖放打断拖卡，所以根节点拦下 dragstart。
const context = (event: MouseEvent) => {
  void props.port.context(props.card.id, { x: event.clientX, y: event.clientY });
};
const keydown = (event: KeyboardEvent) => {
  // 详情有焦点（Tab 进来或点了标题）时按键留在详情里，Delete 不会删掉卡片；画布搜索/加入对话仍由页面同一快捷键入口处理。
  if (
    !event.isComposing &&
    (event.metaKey || event.ctrlKey) &&
    ['f', 'k'].includes(event.key.toLowerCase())
  )
    return;
  event.stopPropagation();
  if (!event.isComposing && event.key === 'Escape') {
    event.preventDefault();
    close();
  }
};
onMounted(() => {
  if (!body.value || !overlay.value) return;
  const ownerDocument = overlay.value.ownerDocument;
  const root = ownerDocument.documentElement;
  const readTheme = () => {
    dark.value = readCanvasIsDark(ownerDocument);
  };
  readTheme();
  theme = new MutationObserver(readTheme);
  theme.observe(root, { attributes: true, attributeFilter: [RENDERER_UI_THEME_ATTRIBUTE] });
  stopGestures = installCanvasDocumentGestures(overlay.value, props.port);
  detail.value = createCanvasDocumentDetail({
    card: props.card,
    projectId: props.projectId,
    element: body.value,
    port: props.port,
    rendered: () => {
      if (!props.frame) heldSize.value = null;
    },
  });
  void detail.value.mount();
});
onBeforeUnmount(() => {
  theme?.disconnect();
  stopGestures?.();
  detail.value?.dispose();
});
</script>
