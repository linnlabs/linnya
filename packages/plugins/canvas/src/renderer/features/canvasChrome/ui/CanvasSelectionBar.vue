<template>
  <FloatingToolbar
    ref="toolbar"
    :show="true"
    :position="position"
    class="canvas-selection-bar"
    role="toolbar"
    :aria-label="t('canvas.selection.label', { count })"
    @pointerdown.stop
  >
    <ToolbarGroup>
      <ToolbarButton
        class="canvas-toolbar-button canvas-selection-ai"
        :label="t('canvas.selection.converse')"
        :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.selection.converse'), 'converse')"
        @click="emit('converse')"
      >
        <LinnyaIcon />
        <span>AI</span>
      </ToolbarButton>
    </ToolbarGroup>
    <ToolbarGroup v-if="count > 1">
      <span class="canvas-selection-count">{{ t('canvas.selection.count', { count }) }}</span>
    </ToolbarGroup>
    <ToolbarGroup>
      <ToolbarButton
        v-if="count === 1"
        class="canvas-toolbar-button"
        :label="lockedText ? t('canvas.selection.readLocked') : t('canvas.selection.edit')"
        :data-linnya-tooltip="
          canvasShortcutTooltip(
            lockedText ? t('canvas.selection.readLocked') : t('canvas.selection.edit'),
            'edit'
          )
        "
        @click="emit('edit')"
      >
        <ExternalLinkIcon v-if="document" />
        <ReadIcon v-else-if="lockedText" />
        <EditIcon v-else />
      </ToolbarButton>
      <ToolbarButton
        v-if="count > 1"
        class="canvas-toolbar-button"
        :label="t('canvas.zoom.fitSelection')"
        :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.zoom.fitSelection'), 'fitSelection')"
        @click="emit('action', 'fit-selection')"
      >
        <LocateIcon />
      </ToolbarButton>
      <ToolbarButton
        v-if="image"
        class="canvas-toolbar-button"
        :label="t('canvas.selection.editImage')"
        :data-linnya-tooltip="t('canvas.selection.editImageTip')"
        :disabled="readonly || imageLocked"
        @click="emit('editImage')"
      >
        <ImageIcon />
      </ToolbarButton>
      <ToolbarButton
        class="canvas-toolbar-button"
        :label="t('canvas.selection.duplicate')"
        :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.selection.duplicate'), 'duplicate')"
        :disabled="readonly"
        @click="emit('duplicate')"
      >
        <DuplicateIcon />
      </ToolbarButton>
      <ToolbarButton
        v-if="count === 2"
        class="canvas-toolbar-button"
        :label="t('canvas.selection.connect')"
        :disabled="readonly"
        @click="emit('connect')"
      >
        <ConnectorIcon />
      </ToolbarButton>
    </ToolbarGroup>
    <template v-if="count > 1 && !readonly">
      <!-- 与 Slides 多选工具条同一形态：常用对齐、等距分布直接点，“更多”里仍有完整选项。 -->
      <ToolbarGroup>
        <ToolbarButton
          v-for="item in CANVAS_ALIGNMENT_ITEMS"
          :key="item.value"
          class="canvas-toolbar-button"
          :label="t(item.label)"
          :data-linnya-tooltip="t(item.label)"
          @click="emit('action', item.value)"
        >
          <component :is="canvasMenuIcons[item.icon]" />
        </ToolbarButton>
      </ToolbarGroup>
      <ToolbarGroup>
        <ToolbarButton
          v-for="item in CANVAS_DISTRIBUTION_ITEMS"
          :key="item.value"
          class="canvas-toolbar-button"
          :label="t(item.label)"
          :data-linnya-tooltip="
            count < 3 ? t('canvas.selection.distributeNeedsThree') : t(item.label)
          "
          :disabled="count < 3"
          @click="emit('action', item.value)"
        >
          <component :is="canvasMenuIcons[item.icon]" />
        </ToolbarButton>
      </ToolbarGroup>
    </template>
    <ToolbarGroup>
      <CanvasColorPicker
        v-if="colorable"
        :label="t('canvas.selection.color')"
        :colors="colors"
        :model-value="color"
        :disabled="readonly"
        @select="emit('color', $event)"
      />
      <CanvasToolbarMenu
        :label="t('canvas.selection.more')"
        :options="moreActions"
        :disabled="readonly"
        min-width="170px"
        align="end"
        :arrow="false"
        @select="emit('action', $event)"
      >
        <MoreIcon />
      </CanvasToolbarMenu>
    </ToolbarGroup>
  </FloatingToolbar>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type CSSProperties } from 'vue';
import {
  FloatingToolbar,
  ToolbarButton,
  ToolbarGroup,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import {
  DuplicateIcon,
  EditIcon,
  ExternalLinkIcon,
  ImageIcon,
  LinnyaIcon,
  LocateIcon,
  MoreIcon,
  ReadIcon,
} from '@linnya/renderer-ui/icons';
import ConnectorIcon from '../../../icon/ConnectorIcon.vue';
import type { CanvasColor } from '@plugin/canvas/shared';
import { canvasText as t } from '../../localization';
import { canvasShortcutTooltip } from '../../accessibility';
import CanvasColorPicker from './CanvasColorPicker.vue';
import CanvasToolbarMenu from './CanvasToolbarMenu.vue';
import { canvasMenuIcons } from '../functions/canvasMenuIcons';
import {
  CANVAS_ALIGNMENT_ITEMS,
  CANVAS_DISTRIBUTION_ITEMS,
} from '../definitions/canvasArrangeItems';

/** 选区浮条：位置由画布投影给出，命令执行归页面编排。 */
const props = defineProps<{
  placement: CSSProperties;
  count: number;
  color: CanvasColor;
  colors: readonly { readonly color: CanvasColor; readonly text: string }[];
  moreActions: readonly CustomSelectOption<string>[];
  readonly: boolean;
  image: boolean;
  imageLocked: boolean;
  document?: boolean;
  lockedText?: boolean;
  /** 选区里有可染色的卡；纯图片选区不给颜色：图片铺满纸面，纸色看不见。 */
  colorable: boolean;
}>();
const emit = defineEmits<{
  converse: [];
  edit: [];
  editImage: [];
  duplicate: [];
  connect: [];
  color: [value: CanvasColor];
  action: [value: string];
  /** 浮条实际宽度；多选露出对齐分布后变宽，页面据此把浮条夹在视口内。 */
  measure: [width: number];
}>();
const toolbar = ref<InstanceType<typeof FloatingToolbar> | null>(null);
const observer = new ResizeObserver(entries => {
  for (const entry of entries)
    if (entry.target instanceof HTMLElement) emit('measure', entry.target.offsetWidth);
});
watch(
  () => toolbar.value?.element ?? null,
  element => {
    observer.disconnect();
    if (element) observer.observe(element);
  },
  { flush: 'post' }
);
onBeforeUnmount(() => observer.disconnect());
const pixels = (value: CSSProperties['left']) =>
  typeof value === 'string' ? Number.parseFloat(value) : typeof value === 'number' ? value : 0;
const position = computed(() => ({
  top: pixels(props.placement.top),
  left: pixels(props.placement.left),
}));
</script>
