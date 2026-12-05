<template>
  <ToolbarMenuButton :label="label" :disabled="disabled">
    <CanvasColorSwatch :color="modelValue" :kind="kind" />
    <template #panel="{ close }">
      <CanvasColorPalette
        :label="label"
        :kind="kind"
        :model-value="modelValue"
        :colors="colors"
        @select="choose($event, close)"
      />
    </template>
  </ToolbarMenuButton>
</template>
<script setup lang="ts">
import { ToolbarMenuButton } from '@linnya/renderer-ui';
import type { CanvasColor } from '@plugin/canvas/shared';
import type { CanvasSwatchKind } from '../definitions/canvasSwatch';
import CanvasColorPalette from './CanvasColorPalette.vue';
import CanvasColorSwatch from './CanvasColorSwatch.vue';

/**
 * 浮条上的颜色按钮：按钮显示当前色，点开是与右键菜单同一块共用取色面板。
 * 弹出位置、箭头与关闭方式与浮条上其他下拉一致，都由 ToolbarMenuButton 负责。
 */
withDefaults(
  defineProps<{
    label: string;
    modelValue: CanvasColor;
    colors: readonly { readonly color: CanvasColor; readonly text: string }[];
    kind?: CanvasSwatchKind;
    disabled?: boolean;
  }>(),
  { kind: 'paper' }
);
const emit = defineEmits<{ select: [value: CanvasColor] }>();
function choose(color: CanvasColor, close: () => void) {
  close();
  emit('select', color);
}
</script>
