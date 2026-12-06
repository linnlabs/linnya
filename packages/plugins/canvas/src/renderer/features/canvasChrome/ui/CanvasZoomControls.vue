<template>
  <!-- 与 Slides 底栏的舞台缩放同一组织：“− 百分比 +”，百分比菜单里先放适应视图，再放常用档位。
       外壳与顶部命令条同为 renderer-ui CommandBar，分组和分隔线由 ToolbarGroup 画，这里不再复制表面样式。 -->
  <CommandBar class="canvas-zoom-controls" :aria-label="t('canvas.zoom.group')" @pointerdown.stop>
    <ToolbarGroup>
      <ToolbarButton
        v-if="canGoBack"
        class="canvas-toolbar-button canvas-viewport-back"
        :label="t('canvas.zoom.back')"
        :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.zoom.back'), 'back')"
        @click="emit('back')"
      >
        <ChevronIcon direction="left" />
      </ToolbarButton>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.zoom.out')"
        :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.zoom.out'), 'zoomOut')"
        :disabled="zoom <= CANVAS_ZOOM_LIMITS.min"
        @click="emit('zoom', zoom / CANVAS_ZOOM_STEP)"
      >
        <SubtractIcon />
      </ToolbarButton>
      <ToolbarMenuButton
        :label="t('canvas.zoom.level')"
        :options="options"
        :model-value="preset"
        min-width="160px"
        :show-selected-checkmark="true"
        align="end"
        class="canvas-zoom-menu"
        @select="choose"
      >
        <span class="canvas-zoom-value">{{ Math.round(zoom * 100) }}%</span>
      </ToolbarMenuButton>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.zoom.in')"
        :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.zoom.in'), 'zoomIn')"
        :disabled="zoom >= CANVAS_ZOOM_LIMITS.max"
        @click="emit('zoom', zoom * CANVAS_ZOOM_STEP)"
      >
        <AddIcon />
      </ToolbarButton>
    </ToolbarGroup>
    <ToolbarGroup>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.minimap.toggle')"
        :data-linnya-tooltip="t('canvas.minimap.toggle')"
        :active="minimap"
        @click="emit('minimap')"
      >
        <GlanceIcon />
      </ToolbarButton>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.shortcuts.title')"
        :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.shortcuts.title'), 'shortcuts')"
        @click="emit('shortcuts')"
      >
        <QuestionIcon />
      </ToolbarButton>
    </ToolbarGroup>
  </CommandBar>
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { CommandBar, ToolbarButton, ToolbarGroup, ToolbarMenuButton } from '@linnya/renderer-ui';
import {
  AddIcon,
  ChevronIcon,
  GlanceIcon,
  QuestionIcon,
  SubtractIcon,
} from '@linnya/renderer-ui/icons';
import {
  CANVAS_ZOOM_LIMITS,
  CANVAS_ZOOM_STEP,
  canvasZoomMenuOptions,
  canvasZoomPreset,
  type CanvasZoomMenuValue,
} from '../functions/canvasZoomMenu';
import { canvasText as t } from '../../localization';
import { canvasShortcutTooltip } from '../../accessibility';

/** 画布缩放：只发出目标倍率、“显示全部”或返回原视角，相机夹取与动画由页面编排。 */
const props = defineProps<{ zoom: number; canGoBack?: boolean; minimap?: boolean }>();
const emit = defineEmits<{
  zoom: [value: number];
  fit: [];
  back: [];
  shortcuts: [];
  minimap: [];
}>();
const options = computed(() => canvasZoomMenuOptions());
const preset = computed(() => canvasZoomPreset(props.zoom));
function choose(value: CanvasZoomMenuValue) {
  if (value === 'fit') emit('fit');
  else if (value === 'shortcuts') emit('shortcuts');
  else emit('zoom', value);
}
</script>
