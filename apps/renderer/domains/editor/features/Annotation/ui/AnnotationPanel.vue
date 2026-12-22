<!--
 * AnnotationPanel.vue
 * 批注列：窗格放得下时，批注逐条排在正文右侧、与所在段落对齐。
 *
 * 职责：
 * 1. 按 store 里的位置摆放每条批注，并在高度变化时请布局器避让重叠；
 * 2. 悬停批注时高亮对应段落，并让虚拟化保住该段；
 * 3. 点到正在写的批注以外时收尾（保存编辑、确认或取消新建）。
 * 每条批注的展示与操作在 AnnotationItem / useAnnotationPanelActions，与段落卡片共用。
-->
<template>
  <div
    v-for="panel in localAnnotations"
    :key="panel.id"
    class="annotation-panel"
    :class="{
      'is-visible': true,
      'is-editing': panel.state === AnnotationState.EDITING,
      'is-creating': panel.state === AnnotationState.CREATING,
      'is-resolved': panel.state === AnnotationState.RESOLVED,
      'is-focused': emphasis.focusedIds.value.has(panel.id)
    }"
    :style="getPanelStyle(panel.position)"
    :data-block-id="panel.blockId"
    :data-annotation-id="panel.id"
    :data-state="panel.state"
    @pointerenter="onPanelPointerEnter(panel)"
    @pointerleave="onPanelPointerLeave(panel)"
  >
    <div class="annotation-content">
      <div class="annotation-body">
        <AnnotationItem
          :panel="panel"
          :actions="actions"
          @layout-change="onPanelLayoutChange"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, inject, onMounted, onBeforeUnmount, watch } from 'vue';
import { AnnotationState } from '../commands/AnnoStateCommands';
import highlightState from '../AnnoHighlightState';
import AnnotationItem from './AnnotationItem.vue';
import { EDITOR_KEY } from '../../../core/tokens';
import { useAnnotationVirtualizationKeepAlive } from './useAnnotationVirtualizationKeepAlive';
import { useAnnotationPanelActions } from './useAnnotationPanelActions';
import {
  ANNOTATION_PANEL_POSITION_MANAGER_KEY,
  ANNOTATION_PRESENTATION_KEY,
  ANNOTATION_RUNTIME_STORE_KEY,
} from '../definitions/injectionKeys';

const storeProvider = inject(ANNOTATION_RUNTIME_STORE_KEY, ref(null));
const panelPositionManagerProvider = inject(ANNOTATION_PANEL_POSITION_MANAGER_KEY, ref(null));
const presentation = inject(ANNOTATION_PRESENTATION_KEY);
const { emphasis } = presentation;
const editor = inject(EDITOR_KEY, ref(null));
const actions = useAnnotationPanelActions();

const localAnnotations = ref([]);

watch(() => storeProvider.value?.annotations, (annotations) => {
  localAnnotations.value = Array.isArray(annotations) ? [...annotations] : [];
}, { deep: true, immediate: true });

const annotationVirtualizationKeepAlive = useAnnotationVirtualizationKeepAlive({
  editor,
  annotations: localAnnotations,
  activeStates: [AnnotationState.CREATING, AnnotationState.EDITING],
});

// 列宽随窗格宽度分档（见 resolveAnnotationColumnWidth），与“放不放得下这一列”的判断用同一个宽度。
const getPanelStyle = (position) => {
  const width = `${presentation.columnWidth.value}px`;
  if (!position || typeof position.top !== 'number' || typeof position.left !== 'number') {
    return { position: 'absolute', top: '0px', left: '-9999px', width, opacity: 0, pointerEvents: 'none' };
  }
  return {
    position: 'absolute',
    top: `${position.top}px`,
    left: `${position.left}px`,
    width,
    opacity: 1,
    pointerEvents: 'auto'
  };
};

const onPanelPointerEnter = (panel) => {
  annotationVirtualizationKeepAlive.setPanelHoverState(panel?.id, true);
  emphasis.setHovered(panel.id, true);
  // 说的是几个字时只加深那几个字；整段的、原文已改动的才突出整段。
  if (panel.blockId && (!panel.quote || panel.quoteChanged)) highlightState.highlightPanel(panel.id, panel.blockId);
};

const onPanelPointerLeave = (panel) => {
  annotationVirtualizationKeepAlive.setPanelHoverState(panel?.id, false);
  emphasis.setHovered(panel.id, false);
  if (panel.blockId) highlightState.clearPanelHighlight(panel.id, panel.blockId);
};

// 某条批注高度变了（开始编辑、输入换行）：只重新避让重叠，不改各自的理想位置，避免面板跳动。
const onPanelLayoutChange = async (annotationId) => {
  const manager = panelPositionManagerProvider.value;
  if (!manager) return;
  try {
    manager.invalidateLayoutCacheForAnnotation(annotationId);
    await manager.handleOverlapsOnly();
  } catch (error) {
    console.error('[AnnotationPanel] 批注高度变化后避让重叠失败:', error);
  }
};

// 点到正在写的批注以外：按离开处理（编辑保存草稿，新建有内容确认、空的取消）。
const handleGlobalMouseDown = (event) => {
  const pendingPanel = localAnnotations.value.find(panel =>
    panel.state === AnnotationState.EDITING || panel.state === AnnotationState.CREATING
  );
  if (!pendingPanel) return;
  const panelElement = event.target instanceof Element ? event.target.closest('.annotation-panel') : null;
  if (panelElement?.dataset.annotationId === pendingPanel.id) return;
  actions.commitPendingAnnotation(pendingPanel);
};

onMounted(() => {
  window.addEventListener('mousedown', handleGlobalMouseDown);
});

onBeforeUnmount(() => {
  window.removeEventListener('mousedown', handleGlobalMouseDown);
});
</script>
