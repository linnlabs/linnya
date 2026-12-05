<template>
  <div v-if="ghost" class="canvas-drop-ghost" :style="ghost">
    <span>{{ t('canvas.input.drop.ghost') }}</span>
  </div>
  <div
    v-else-if="hint?.kind === 'folder'"
    class="canvas-drop-refusal"
    :style="{ left: `${hint.point.x + 14}px`, top: `${hint.point.y + 18}px` }"
    role="status"
  >
    {{ t('canvas.input.drop.folder') }}
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import type { CanvasCamera } from '@plugin/canvas/shared';
import { canvasText as t } from '../../localization';
import type { CanvasTreeDropHint } from '../definitions/cardCreation';
import { canvasDropGhostStyle } from '../functions/canvasDropGhostStyle';

/** 从文件树拖进画布途中的提示：文档画出松手后卡片的落点框，文件夹在指针旁说明不能放。 */
const props = defineProps<{ hint: CanvasTreeDropHint | null; camera: CanvasCamera }>();
const ghost = computed(() => canvasDropGhostStyle(props.hint, props.camera));
</script>
<style scoped>
/* 落点框与松手后的文档卡同位同尺寸，随缩放变化。 */
.canvas-drop-ghost {
  position: absolute;
  z-index: 5;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1.5px dashed var(--color-accent);
  border-radius: var(--radius-lg);
  background: color-mix(in srgb, var(--color-accent) 6%, transparent);
  color: var(--color-accent);
  font-size: var(--font-size-sm);
  pointer-events: none;
}
/* 拖文件夹时跟着指针的说明：浏览器同时显示“不能放”的光标。 */
.canvas-drop-refusal {
  position: absolute;
  z-index: 7;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-md);
  background: var(--color-bg-default);
  box-shadow: var(--shadow-command-bar);
  color: var(--color-text-primary);
  font-size: var(--font-size-sm);
  white-space: nowrap;
  pointer-events: none;
}
</style>
