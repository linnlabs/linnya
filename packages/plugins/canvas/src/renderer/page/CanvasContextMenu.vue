<template>
  <CanvasPortalMenu
    v-if="anchor"
    :key="`${anchor.left},${anchor.top}`"
    :label="t('canvas.menu.label')"
    :options="actions"
    :color-picker="color"
    :anchor="anchor"
    min-width="170px"
    @select="emit('select', $event)"
    @close="surface.closeContext()"
  />
</template>
<script setup lang="ts">
import { computed } from 'vue';
import { CanvasPortalMenu, type CanvasMenuAnchor } from '../features/canvasChrome';
import { canvasText as t } from '../features/localization';
import {
  canvasContextColorPicker,
  canvasContextMenuActions,
  type CanvasConversionMenu,
  type CanvasSectionDeleteMode,
} from '../functions/canvasMenuActions';
import type { CanvasContextMenuSurface } from '../definitions/canvasPageCommands';

const props = defineProps<{
  surface: CanvasContextMenuSurface;
  stage: HTMLElement | null;
  colorable: boolean;
  sectionDeleteMode: CanvasSectionDeleteMode;
  conversion: CanvasConversionMenu;
}>();
const emit = defineEmits<{ select: [value: string] }>();
// 右键点相对画布宿主；换成视口坐标交给移到 body 的菜单。菜单未打开时先短路，避免平移缩放每帧触发同步重排。
const anchor = computed<CanvasMenuAnchor | null>(() => {
  const point = props.surface.contextPoint.value;
  if (!point) return null;
  void props.surface.camera.value;
  const rect = props.stage?.getBoundingClientRect();
  if (!rect) return null;
  const left = rect.left + point.x,
    top = rect.top + point.y;
  return { left, top, right: left, bottom: top, align: 'start' };
});
const actions = computed(() =>
  canvasContextMenuActions({
    selectionCount: props.surface.selection.ids.value.length,
    colorable: props.colorable,
    edge: Boolean(props.surface.connections.selected.value),
    readonly: props.surface.readonly.value,
    sectionDeleteMode: props.sectionDeleteMode,
    tags: props.surface.tags.menu(props.surface.selectedCards.value),
    conversion: props.conversion,
  })
);
const color = computed(() =>
  canvasContextColorPicker({
    edge: props.surface.connections.selected.value,
    cards: props.surface.selectedCards.value,
  })
);
</script>
