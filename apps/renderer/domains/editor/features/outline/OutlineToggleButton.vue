<template>
  <button
    ref="toggleButtonRef"
    v-show="outlineHasHeadings && outlineHostGeometryReady"
    class="outline-toggle-button"
    type="button"
    :aria-expanded="isOutlineExpanded"
    :aria-label="outlineHandleLabel"
    :style="toggleStyle"
    :class="{
      'fade-in': outlineReady,
      'is-previewed': isOutlineExpanded,
      'is-active': uiStore.outlineVisible,
      'is-pinned': uiStore.outlineVisible,
    }"
    @mouseenter="handleTriggerMouseEnter"
    @mouseleave="scheduleTriggerMouseLeave"
    @focus="setHandleFocused(true)"
    @blur="setHandleFocused(false)"
    @click="handleTriggerClick"
  >
    <span
      class="outline-rail-trigger__thumb"
      aria-hidden="true"
    />
  </button>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useFrameBatch, useTimer } from '@linnya/renderer-ui';
import { useUIStore } from '../../../../shared/stores/ui';
import { useOutlineRuntimeState } from './store/useOutlineRuntimeState';
import { calculateOutlineTriggerTop } from './functions/outlineFloatingGeometry';
import { useEditorLocalization } from '../../ui/useEditorLocalization';

const uiStore = useUIStore();
const { editorMessage } = useEditorLocalization();
const {
  hasHeadings: outlineHasHeadings,
  outlineReady,
  outlinePreviewVisible,
  outlineHostTop,
  outlineHostHeight,
  outlineHostGeometryReady,
  outlineMarginDockable,
  setHandleHovered,
  setHandleFocused,
  setHostGeometry,
  resetHostGeometry,
} = useOutlineRuntimeState();

const OUTLINE_TRIGGER_HEIGHT = 104;
const OUTLINE_FLOATING_EDGE_GAP = 16;

const toggleButtonRef = ref(null);
const isOutlineExpanded = computed(() => uiStore.outlineVisible || outlinePreviewVisible.value);
const triggerLeaveTimer = useTimer();
let hostResizeObserver = null;

const toggleStyle = computed(() => ({
  top: `${Math.max(
    0,
    calculateOutlineTriggerTop({
      hostTop: outlineHostTop.value,
      hostHeight: outlineHostHeight.value,
      viewportHeight: globalThis.innerHeight,
      edgeGap: OUTLINE_FLOATING_EDGE_GAP,
      triggerHeight: OUTLINE_TRIGGER_HEIGHT,
    }) - outlineHostTop.value,
  )}px`,
}));

const outlineHandleLabel = computed(() => {
  if (!uiStore.outlineVisible) return editorMessage('editor.outline.togglePreview');
  return outlineMarginDockable.value
    ? editorMessage('editor.outline.togglePinned')
    : editorMessage('editor.outline.togglePinnedNarrow');
});

const resolveOutlineHostElement = () => {
  const button = toggleButtonRef.value;
  if (!button) return null;

  // 中文说明：目录竖条与面板直接挂在当前文档 pane（.document-pane__body）内，
  // 水平坐标由原生 CSS left: 0 跟随文档窗格丝滑移动；这里测量窗格高度与正文左留白。
  return (
    button.closest('.document-pane__body') ||
    button.closest('.document-pane') ||
    button.parentElement
  );
};

const handleTriggerMouseEnter = () => {
  triggerLeaveTimer.cancel();
  setHandleHovered(true);
};

const scheduleTriggerMouseLeave = () => {
  // 中文说明：给鼠标从竖条移动到目录面板留一点时间，避免预览层在边界处闪关。
  triggerLeaveTimer.start(() => {
    setHandleHovered(false);
  }, 140);
};

const handleTriggerClick = () => {
  const wasPinned = uiStore.outlineVisible;
  uiStore.toggleOutline();

  if (wasPinned) {
    // 中文说明：点击取消固定后按钮仍会保持 DOM focus。
    // 这里必须清掉 focus 驱动的预览态，只保留真实 hover；
    // 否则鼠标离开竖条后 outlinePreviewVisible 仍会被 focus 撑住。
    setHandleFocused(false);
  }
};

const measureHostGeometryNow = () => {
  const hostElement = resolveOutlineHostElement();
  if (!hostElement) {
    resetHostGeometry();
    return;
  }

  const rect = hostElement.getBoundingClientRect();
  const rootBlocks = Array.from(hostElement.querySelectorAll('.ProseMirror .root-block'));
  const sampleBlock = rootBlocks.find(block => !block.querySelector('table[data-table-wide="true"]')) ?? rootBlocks[0] ?? null;
  const contentLeftOffset = sampleBlock
    ? Math.max(0, Math.round(sampleBlock.getBoundingClientRect().left - rect.left))
    : 0;
  setHostGeometry({
    left: Math.max(0, Math.round(rect.left)),
    top: Math.max(0, Math.round(rect.top)),
    width: Math.max(0, Math.round(rect.width)),
    height: Math.max(0, Math.round(rect.height)),
    contentLeftOffset,
  });
};

const hostGeometryBatch = useFrameBatch(measureHostGeometryNow);
const updateHostGeometry = () => {
  hostGeometryBatch.request();
};

watch(outlineReady, (ready) => {
  if (ready) {
    void nextTick(measureHostGeometryNow);
  }
});

onMounted(async () => {
  await nextTick();
  // 等待布局时文档可能已经关闭，不能在卸载后再注册全局监听或覆盖下一页的位置。
  const hostElement = resolveOutlineHostElement();
  if (!hostElement) return;
  measureHostGeometryNow();

  if (typeof globalThis.ResizeObserver !== 'undefined') {
    hostResizeObserver = new globalThis.ResizeObserver(updateHostGeometry);
    hostResizeObserver.observe(hostElement);
  }

  globalThis.addEventListener('resize', updateHostGeometry);
  globalThis.addEventListener('pointerup', updateHostGeometry);
  globalThis.document?.addEventListener('transitionend', updateHostGeometry, true);
});

onBeforeUnmount(() => {
  triggerLeaveTimer.cancel();
  hostGeometryBatch.cancel();
  hostResizeObserver?.disconnect();
  globalThis.removeEventListener('resize', updateHostGeometry);
  globalThis.removeEventListener('pointerup', updateHostGeometry);
  globalThis.document?.removeEventListener('transitionend', updateHostGeometry, true);
  setHandleHovered(false);
  setHandleFocused(false);
  resetHostGeometry();
});
</script>
