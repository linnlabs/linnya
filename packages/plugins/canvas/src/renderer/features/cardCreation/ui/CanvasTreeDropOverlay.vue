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
