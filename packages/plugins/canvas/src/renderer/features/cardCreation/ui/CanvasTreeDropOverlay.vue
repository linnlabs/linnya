<template>
  <div v-if="ghost" class="canvas-drop-ghost" :style="ghost">
    <span>{{ t('canvas.input.drop.ghost') }}</span>
  </div>
  <!-- 说明移到 body：按视口坐标定位，再以舞台为边界翻转收边；留在画布容器里会被舞台的 overflow 裁掉。 -->
  <Teleport v-else-if="refusal" to="body">
    <div ref="host" class="canvas-drop-refusal" :style="refusalStyle" role="status">
      {{ t('canvas.input.drop.folder') }}
    </div>
  </Teleport>
</template>
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useAnchoredPosition, type AnchoredAnchor } from '@linnya/renderer-ui';
import type { CanvasCamera } from '@plugin/canvas/shared';
import { canvasText as t } from '../../localization';
import type { CanvasTreeDropHint } from '../definitions/cardCreation';
import { canvasDropGhostStyle } from '../functions/canvasDropGhostStyle';

/** 从文件树拖进画布途中的提示：文档画出松手后卡片的落点框，文件夹在指针旁说明不能放。 */
const props = defineProps<{
  hint: CanvasTreeDropHint | null;
  camera: CanvasCamera;
  stage: HTMLElement | null;
}>();
const ghost = computed(() => canvasDropGhostStyle(props.hint, props.camera));
const host = ref<HTMLElement | null>(null),
  margin = 8;
const refusal = computed(() => (props.hint?.kind === 'folder' && props.stage ? props.hint : null));
// 锚点是指针：提示默认在指针右下（避开光标本身），靠舞台右边或底边放不下时翻到另一侧、收回舞台以内。
const anchor = computed<AnchoredAnchor | null>(() => {
  const value = refusal.value,
    stage = props.stage;
  if (!value || !stage) return null;
  return {
    getBoundingClientRect() {
      const rect = stage.getBoundingClientRect();
      return new DOMRect(rect.left + value.point.x, rect.top + value.point.y, 0, 0);
    },
  };
});
const { style } = useAnchoredPosition({
  anchor,
  floating: host,
  open: () => Boolean(refusal.value),
  placement: () => ({
    side: 'bottom',
    align: 'start',
    gap: 18,
    alignOffset: 14,
    viewportMargin: margin,
    ...(props.stage ? { boundary: props.stage } : {}),
  }),
});
// 舞台很窄时说明折行，不宽过舞台；宽度按内容定，不随离窗口右沿的距离被挤窄。
const refusalStyle = computed(() => ({
  ...style.value,
  maxWidth: `${Math.max(0, (props.stage?.clientWidth ?? 0) - margin * 2)}px`,
}));
</script>
