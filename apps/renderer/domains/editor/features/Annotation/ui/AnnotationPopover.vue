<!--
 * AnnotationPopover.vue
 * 窄窗格里的段落批注卡片：点段落右侧的批注图标弹出，列出这一段的全部批注，也在这里新建和编辑。
 *
 * 中文说明：
 * - 位置交给 useAnchoredPosition：右沿对齐图标右沿、贴着图标下方，放不下翻到上方，高度不超过可用空间；
 * - 点外面和 Esc 交给 BaseDropdown（浮层栈）：只在卡片打开时挂载它，打开卡片的那次点击不会被当成“点了外面”；
 * - 关闭的收尾（保存编辑、确认或取消新建）由批注摆法状态按关闭原因决定，这里只登记收尾做法。
-->
<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="isVisible"
      class="annotation-popover"
      role="dialog"
      :aria-label="editorMessage('editor.annotation.popover.label')"
      :style="style"
    >
      <div
        v-for="panel in blockAnnotations"
        :key="panel.id"
        class="annotation-popover__item"
        :class="{
          'is-editing': panel.state === AnnotationState.EDITING,
          'is-creating': panel.state === AnnotationState.CREATING,
          'is-resolved': panel.state === AnnotationState.RESOLVED,
          'is-focused': !!panel.id && highlightedIds.has(panel.id),
        }"
        :data-annotation-id="panel.id"
        @pointerenter="panel.id && emphasis.setHovered(panel.id, true)"
        @pointerleave="panel.id && emphasis.setHovered(panel.id, false)"
      >
        <AnnotationItem
          :panel="panel"
          :actions="actions"
        />
      </div>
      <!-- 图标在卡片模式下只负责开关卡片，再写一条的入口放在这里；正写着新的一条时不重复给。 -->
      <BaseButton
        v-if="canAddAnother"
        class="annotation-popover__add"
        variant="ghost"
        size="sm"
        @click="addAnother"
      >
        <template #icon>
          <CommentAddIcon />
        </template>
        {{ editorMessage('editor.annotation.action.addAnother') }}
      </BaseButton>
    </DropdownPanel>
  </Teleport>
  <BaseDropdown
    v-if="openBlockId"
    manual-mode
    is-open
    :external-trigger-ref="anchor"
    :external-content-ref="floating"
    @close="dismiss"
  />
</template>

<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';
import { BaseButton, BaseDropdown, DropdownPanel, useAnchoredPosition } from '@linnya/renderer-ui';
import { CommentAddIcon } from '@linnya/renderer-ui/icons';
import { AnnotationState } from '../commands/AnnoStateCommands';
import {
  ANNOTATION_PANEL_POSITION_MANAGER_KEY,
  ANNOTATION_PRESENTATION_KEY,
  ANNOTATION_RUNTIME_STORE_KEY,
  TRIGGER_ANNOTATION_CREATE_KEY,
  type AnnotationPresentation,
} from '../definitions/injectionKeys';
import { ANNOTATION_POPOVER_GAP } from '../definitions/annotationLayout';
import type { AnnotationRuntimeAnnotation, AnnotationRuntimeStoreLike } from '../readModel';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import AnnotationItem from './AnnotationItem.vue';
import { useAnnotationPanelActions } from './useAnnotationPanelActions';

const injectedPresentation = inject(ANNOTATION_PRESENTATION_KEY);
if (!injectedPresentation) throw new Error('AnnotationPopover 必须挂在提供批注摆法状态的 Editor 内');
const presentation: AnnotationPresentation = injectedPresentation;
const emptyAnnotationStore = ref<AnnotationRuntimeStoreLike | null>(null);
const annotationStore = inject<Ref<AnnotationRuntimeStoreLike | null | undefined>>(
  ANNOTATION_RUNTIME_STORE_KEY,
  emptyAnnotationStore
);
const layoutManager = inject(ANNOTATION_PANEL_POSITION_MANAGER_KEY, ref(null));
const { editorMessage } = useEditorLocalization();
const triggerAnnotationCreate = inject(TRIGGER_ANNOTATION_CREATE_KEY, null);
const actions = useAnnotationPanelActions();
const { emphasis } = presentation;

const openBlockId = presentation.openBlockId;
const anchor = presentation.openAnchor;
const panelRef = shallowRef<InstanceType<typeof DropdownPanel> | null>(null);
const floating = computed(() => panelRef.value?.element ?? null);

const blockAnnotations = computed<readonly AnnotationRuntimeAnnotation[]>(() => {
  const blockId = openBlockId.value;
  return blockId ? annotationStore.value?.getAnnotationsByBlockId?.(blockId) ?? [] : [];
});

const isBeingWritten = ({ state }: AnnotationRuntimeAnnotation): boolean => (
  state === AnnotationState.EDITING || state === AnnotationState.CREATING
);

// 几条都是同一处时突出谁都没有意义，只有分得出“是这几条、不是那几条”时才突出；正在写时输入框已经够明显。
const highlightedIds = computed<ReadonlySet<string>>(() => {
  if (blockAnnotations.value.some(isBeingWritten)) return new Set();
  const focused = blockAnnotations.value.flatMap(({ id }) => id && emphasis.focusedIds.value.has(id) ? [id] : []);
  return new Set(focused.length < blockAnnotations.value.length ? focused : []);
});

// 图标还没挂上（例如定位后正在滚到那一段、大文档正在水合）时先不显示，挂上后卡片出现在图标旁。
const isVisible = computed(() => !!openBlockId.value && !!anchor.value && blockAnnotations.value.length > 0);

const { style } = useAnchoredPosition({
  anchor: () => anchor.value,
  floating,
  open: () => isVisible.value,
  placement: { side: 'bottom', align: 'end', gap: ANNOTATION_POPOVER_GAP, fitViewportHeight: true },
});

const canAddAnother = computed(() => blockAnnotations.value.every(({ state }) => state !== AnnotationState.CREATING));

function addAnother(): void {
  if (openBlockId.value) void triggerAnnotationCreate?.({ blockId: openBlockId.value });
}

// 一段有很多条时卡片会滚动：点了标记就把对应的那条带进视野。
watch([isVisible, emphasis.activeIds], async ([visible, [annotationId]]) => {
  if (!visible || !annotationId) return;
  await nextTick();
  floating.value?.querySelector(`[data-annotation-id="${CSS.escape(annotationId)}"]`)?.scrollIntoView({ block: 'nearest' });
});

// 卡片离开时（点外面、再点图标、Esc、图标滚出视野）按离开处理正在写的那条：与批注列点外面的规则一致。
const unbindPendingCommit = presentation.bindPendingCommit(() => {
  const pending = blockAnnotations.value.find(isBeingWritten);
  if (pending) actions.commitPendingAnnotation(pending);
});

function dismiss(): void {
  // 焦点还在卡片里说明是键盘关的（Esc）：把焦点还给图标，键盘用户能接着走；点外面时焦点已经去了点到的地方。
  const focusWasInside = !!floating.value?.contains(document.activeElement);
  const handle = anchor.value;
  presentation.closePopover(focusWasInside ? 'escape' : 'outside');
  if (focusWasInside && handle?.isConnected) handle.focus({ preventScroll: true });
}

// 正文滚动时卡片跟着图标走（useAnchoredPosition 监听滚动）；图标整个滚出文档窗格就关掉卡片。
let visibilityObserver: IntersectionObserver | null = null;
watch(
  [anchor, () => layoutManager.value?.getLayoutViewportElement?.() ?? null],
  ([handle, viewport]) => {
    visibilityObserver?.disconnect();
    visibilityObserver = null;
    if (!handle || !viewport) return;
    // 只在“看得见 → 看不见”时关：定位入口打开卡片时正文可能还在平滑滚动，图标尚未进入窗格。
    let wasVisible = false;
    visibilityObserver = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (wasVisible && !entry.isIntersecting) presentation.closePopover('scroll-out');
        wasVisible = entry.isIntersecting;
      }
    }, { root: viewport });
    visibilityObserver.observe(handle);
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  visibilityObserver?.disconnect();
  unbindPendingCommit();
});
</script>
