<template>
  <!-- 共用取色面板按 var(--变量名) 画色块；画布的纸色、线色要随主题由画布算出，经内联变量交给面板。 -->
  <div class="canvas-color-palette" :style="variables">
    <ColorPickerPanel
      :background-colors="options"
      :current-background-value="modelValue"
      :show-text="false"
      :show-clear-button="false"
      :background-title="label"
      compare-mode="by-value"
      @select-background="choose($event.value)"
    />
  </div>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { ColorPickerPanel, type ColorPickerOption } from '@linnya/renderer-ui';
import type { CanvasColor } from '@plugin/canvas/shared';
import type { CanvasSwatchKind } from '../definitions/canvasSwatch';
import { readCanvasSwatchStyle } from '../functions/readCanvasSwatchStyle';
import { readCanvasIsDark } from '../../../functions/readCanvasAppearance';

/** 画布颜色面板：卡片、连线的浮条与右键菜单共用 Renderer UI 的取色面板，不另画一套色板。 */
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
const variable = (color: CanvasColor) => `--canvas-palette-${color}`;
const options = computed<readonly ColorPickerOption[]>(() =>
  props.colors.map(({ color, text }) => ({
    value: color,
    labelKey: color,
    label: text,
    cssVar: variable(color),
    fallbackHex: '#ffffff',
  }))
);
const variables = computed(() =>
  Object.fromEntries(
    props.colors.map(({ color }) => [
      variable(color),
      readCanvasSwatchStyle(color, dark, props.kind).backgroundColor,
    ])
  )
);
function choose(value: string) {
  const picked = props.colors.find(item => item.color === value);
  if (picked) emit('select', picked.color);
}
</script>
