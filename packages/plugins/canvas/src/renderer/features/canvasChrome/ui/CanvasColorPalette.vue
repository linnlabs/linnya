<template>
  <div class="canvas-color-palette" :class="POPOVER_INSET_CLASSES.content">
    <ColorSwatchGrid
      autofocus
      :shape="kind === 'line' ? 'round' : 'square'"
      :label="label"
      :options="options"
      :model-value="modelValue ?? undefined"
      @select="choose"
    />
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import {
  ColorSwatchGrid,
  POPOVER_INSET_CLASSES,
  type ColorSwatchOption,
} from '@linnya/renderer-ui';
import type { CanvasColor } from '@plugin/canvas/shared';
import type { CanvasSwatchKind } from '../definitions/canvasSwatch';
import { readCanvasSwatchStyle } from '../functions/readCanvasSwatchStyle';
import { readCanvasIsDark } from '../../../functions/readCanvasAppearance';

/** 画布颜色面板：卡片、连线的浮条与右键菜单共用 Renderer UI 的色块，不另画一套色板。 */
const props = defineProps<{
  label: string;
  kind: CanvasSwatchKind;
  /** 当前颜色；多选颜色不一致时为 null，不标当前项。 */
  modelValue: CanvasColor | null;
  colors: readonly { readonly color: CanvasColor; readonly text: string }[];
}>();
const emit = defineEmits<{ select: [value: CanvasColor] }>();
// 面板只在打开时挂载，挂载时的主题就是用户看到它时的主题。
const dark = readCanvasIsDark();
const options = computed<readonly ColorSwatchOption[]>(() =>
  props.colors.map(({ color, text }) => {
    const swatch = readCanvasSwatchStyle(color, dark, props.kind);
    return {
      value: color,
      label: text,
      color: swatch.backgroundColor,
      edgeColor: swatch.borderColor,
    };
  })
);
function choose(value: string | null) {
  const picked = props.colors.find(item => item.color === value);
  if (picked) emit('select', picked.color);
}
</script>
