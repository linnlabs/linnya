<template>
  <div
    class="canvas-minimap"
    role="group"
    :aria-label="t('canvas.minimap.toggle')"
    @pointerdown.stop
  >
    <div v-if="sectionOptions.length" class="canvas-minimap-header">
      <ToolbarMenuButton
        :label="t('canvas.minimap.jump')"
        :options="sectionOptions"
        :model-value="null"
        min-width="200px"
        align="end"
        class="canvas-minimap-sections"
        @select="emit('locate', $event)"
      >
        <span class="canvas-minimap-sections-label">{{ t('canvas.minimap.jump') }}</span>
      </ToolbarMenuButton>
    </div>
    <div
      ref="map"
      class="canvas-minimap-map"
      role="img"
      :aria-label="t('canvas.minimap.label')"
      :style="{ width: `${SIZE.width}px`, height: `${SIZE.height}px` }"
      @pointerdown="press"
      @pointermove="drag"
      @pointerup="release"
      @pointercancel="release"
    >
      <canvas ref="paper" class="canvas-minimap-paper" @contextrestored="draw" />
      <div class="canvas-minimap-viewport" :style="viewportStyle" />
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { RENDERER_UI_THEME_ATTRIBUTE } from '@linnya/renderer-ui/theme';
import type { CanvasCamera, CanvasCard, CanvasCardId, CanvasElement } from '@plugin/canvas/shared';
import { orderCanvasCardsForReading } from '@plugin/canvas/shared';
import { ToolbarMenuButton } from '@linnya/renderer-ui';
import { canvasText as t } from '../../localization';
import {
  canvasMinimapFrame,
  canvasMinimapPanTo,
  canvasMinimapRect,
  canvasViewportWorldRect,
} from '../functions/canvasMinimapFrame';

/**
 * 小地图：缩略只在内容或主题变化时重画；相机变化只移动视口框，平移缩放时不重画。
 * 显卡进程重启会清空已画的内容，恢复后（contextrestored）也要重画一次。
 * 点或拖动小地图把那一点移到视口中央；“跳到分区”交给页面按定位命令飞过去（可用“返回原视角”退回）。
 */
const SIZE = { width: 240, height: 150 } as const,
  PADDING = 8;
const props = defineProps<{
  elements: readonly CanvasElement[];
  camera: CanvasCamera;
  /** 画布舞台元素，用来跟踪视口尺寸。 */
  host: HTMLElement;
}>();
const emit = defineEmits<{ pan: [dx: number, dy: number]; locate: [id: CanvasCardId] }>();
const map = ref<HTMLDivElement | null>(null),
  paper = ref<HTMLCanvasElement | null>(null);
const viewport = ref({ width: props.host.clientWidth, height: props.host.clientHeight });
const resize = new ResizeObserver(() => {
  viewport.value = { width: props.host.clientWidth, height: props.host.clientHeight };
});
const theme = new MutationObserver(draw);
const cards = computed(() =>
  props.elements.flatMap<CanvasCard>(element => (element.type === 'edge' ? [] : [element]))
);
const frame = computed(() => canvasMinimapFrame(cards.value, SIZE, PADDING));
// 只给分区排序：分区之间的先后与整板阅读顺序一致，不必对上万张卡整体排一遍。
const sectionOptions = computed(() =>
  orderCanvasCardsForReading(
    cards.value.filter(card => card.type === 'section'),
    []
  ).map(card => ({
    value: card.id,
    text: (card.type === 'section' && card.data.title.trim()) || t('canvas.card.section'),
  }))
);
function draw() {
  const canvas = paper.value,
    context = canvas?.getContext('2d');
  if (!canvas || !context) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = SIZE.width * ratio;
  canvas.height = SIZE.height * ratio;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, SIZE.width, SIZE.height);
  const style = getComputedStyle(canvas);
  const fill = (card: CanvasCard) => {
    const box = canvasMinimapRect(frame.value, card);
    // 缩到不足 1 像素的卡仍画 1 像素，远处的小卡不会从地图上消失。
    context.fillRect(box.x, box.y, Math.max(1, box.width), Math.max(1, box.height));
  };
  // 分区先画、颜色更浅，卡片叠在上面。
  context.fillStyle = style.getPropertyValue('--canvas-minimap-section').trim();
  for (const card of cards.value) if (card.type === 'section') fill(card);
  context.fillStyle = style.getPropertyValue('--canvas-minimap-card').trim();
  for (const card of cards.value) if (card.type !== 'section') fill(card);
}
const viewportStyle = computed(() => {
  const box = canvasMinimapRect(frame.value, canvasViewportWorldRect(props.camera, viewport.value));
  return {
    left: `${box.x}px`,
    top: `${box.y}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  };
});
let dragging: number | null = null;
function center(event: PointerEvent) {
  const box = map.value?.getBoundingClientRect();
  if (!box) return;
  const { dx, dy } = canvasMinimapPanTo(frame.value, props.camera, viewport.value, {
    x: event.clientX - box.left,
    y: event.clientY - box.top,
  });
  emit('pan', dx, dy);
}
function press(event: PointerEvent) {
  if (event.button !== 0) return;
  dragging = event.pointerId;
  map.value?.setPointerCapture(event.pointerId);
  center(event);
}
function drag(event: PointerEvent) {
  if (dragging === event.pointerId) center(event);
}
function release(event: PointerEvent) {
  if (dragging !== event.pointerId) return;
  dragging = null;
  map.value?.releasePointerCapture(event.pointerId);
}
onMounted(() => {
  resize.observe(props.host);
  theme.observe(document.documentElement, {
    attributes: true,
    attributeFilter: [RENDERER_UI_THEME_ATTRIBUTE],
  });
  draw();
});
watch(() => props.elements, draw);
onBeforeUnmount(() => {
  resize.disconnect();
  theme.disconnect();
});
</script>
