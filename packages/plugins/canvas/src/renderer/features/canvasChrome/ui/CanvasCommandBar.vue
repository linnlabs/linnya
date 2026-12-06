<template>
  <div class="canvas-command-dock">
    <CommandBar
      class="canvas-command-bar"
      :aria-label="t('canvas.command.label')"
      @pointerdown.stop
    >
      <ToolbarGroup>
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.command.undo')"
          :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.command.undo'), 'undo')"
          :disabled="readonly || !canUndo"
          @click="emit('undo')"
        >
          <UndoIcon />
        </ToolbarButton>
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.command.redo')"
          :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.command.redo'), 'redo')"
          :disabled="readonly || !canRedo"
          @click="emit('redo')"
        >
          <RedoIcon />
        </ToolbarButton>
      </ToolbarGroup>
      <ToolbarGroup>
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.command.createText')"
          :disabled="readonly"
          @click="emit('createText')"
        >
          <TextIcon />
        </ToolbarButton>
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.command.addDocument')"
          :disabled="readonly"
          @click="emit('addDocument')"
        >
          <DocumentAddIcon />
        </ToolbarButton>
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.command.addImage')"
          :disabled="readonly"
          @click="emit('addImage')"
        >
          <ImageIcon />
        </ToolbarButton>
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.command.newSection')"
          :disabled="readonly"
          @click="emit('newSection')"
        >
          <SectionIcon />
        </ToolbarButton>
      </ToolbarGroup>
      <ToolbarGroup>
        <ToolbarButton
          class="canvas-toolbar-button"
          :label="t('canvas.command.search')"
          :data-linnya-tooltip="canvasShortcutTooltip(t('canvas.command.search'), 'search')"
          @click="emit('search')"
        >
          <SearchIcon />
        </ToolbarButton>
        <slot name="layout" />
      </ToolbarGroup>
      <span
        v-if="!readonly && saveStatus !== 'saved'"
        class="canvas-save-status"
        :class="`is-${saveStatus}`"
        role="status"
        aria-live="polite"
      >
        <span class="canvas-save-status-text">{{ t(`canvas.save.${saveStatus}`) }}</span>
      </span>
    </CommandBar>
  </div>
</template>
<script setup lang="ts">
import { CommandBar, ToolbarButton, ToolbarGroup } from '@linnya/renderer-ui';
import { toRef } from 'vue';
import {
  DocumentAddIcon,
  ImageIcon,
  RedoIcon,
  SearchIcon,
  TextIcon,
  UndoIcon,
} from '@linnya/renderer-ui/icons';

import SectionIcon from '../../../icon/SectionIcon.vue';
import { canvasText as t } from '../../localization';
import { canvasShortcutTooltip } from '../../accessibility';
import { useCanvasSaveStatus } from '../orchestration/useCanvasSaveStatus';

/**
 * 画布顶部命令条，与 Slides 编辑命令条同一组织：撤销重做、插入、画布命令，末尾是保存状态。
 * 插入组与空白处右键菜单的四项一一对应（文字、文档、图片、分区）。
 * 缩放与 Slides 一样不在顶部，见 CanvasZoomControls。只发出命令，执行与错误归页面编排。
 */
const props = withDefaults(
  defineProps<{
    readonly: boolean;
    saving: boolean;
    unsaved: boolean;
    canUndo?: boolean;
    canRedo?: boolean;
  }>(),
  { canUndo: true, canRedo: true }
);
const saveStatus = useCanvasSaveStatus(toRef(props, 'saving'), toRef(props, 'unsaved'));
const emit = defineEmits<{
  undo: [];
  redo: [];
  createText: [];
  addDocument: [];
  addImage: [];
  newSection: [];
  search: [];
}>();
defineSlots<{ layout(): unknown }>();
</script>
