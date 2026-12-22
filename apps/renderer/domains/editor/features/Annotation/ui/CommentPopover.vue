<!--
 * 窗格放不下一列，或用户选了只看图标时，点段落右侧的图标弹出这一段的评论，也在这里写新的一条。
 *
 * 位置交给 useAnchoredPosition，点外面和 Esc 交给 BaseDropdown：只在卡片打开时挂载它，
 * 打开卡片的那次点击不会被当成“点了外面”。
-->
<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="isVisible"
      class="editor-comment-popover"
      role="dialog"
      :aria-label="editorMessage('editor.annotation.popover.label')"
      :style="style"
    >
      <BlockComments
        v-if="blockId"
        :key="blockId"
        v-model:expanded="expanded"
        :block-id="blockId"
        :comments="comments"
        :controller="controller"
        :threads="threads"
        surface="inline"
        @close="dismiss"
      />
      <BaseButton
        v-if="!comments.draft.value"
        class="editor-comment-popover__add"
        variant="ghost"
        size="sm"
        @click="blockId && comments.startDraft({ blockId })"
      >
        <template #icon>
          <CommentAddIcon />
        </template>
        {{ editorMessage('editor.annotation.action.addAnother') }}
      </BaseButton>
    </DropdownPanel>
  </Teleport>
  <BaseDropdown
    v-if="blockId"
    manual-mode
    is-open
    :external-trigger-ref="anchor"
    :external-content-ref="floating"
    @close="dismiss"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, shallowRef, watch } from 'vue';
import type { Editor } from '@tiptap/vue-3';
import { BaseButton, BaseDropdown, DropdownPanel, useAnchoredPosition } from '@linnya/renderer-ui';
import { CommentAddIcon } from '@linnya/renderer-ui/icons';
import type { DocumentCommentsController } from '@/domains/comments';
import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot';
import { useEditorLocalization } from '../../../ui/useEditorLocalization';
import { useRenderVirtualizationKeepAliveLease } from '../../RenderVirtualization';
import { COMMENT_POPOVER_GAP } from '../definitions/commentSurface';
import type { EditorComments } from '../definitions/editorComments';
import BlockComments from './BlockComments.vue';

const props = defineProps<{
  readonly editor: Editor;
  readonly comments: EditorComments;
  readonly controller: DocumentCommentsController;
}>();

const { editorMessage } = useEditorLocalization();
const blockId = props.comments.popoverBlockId;
const anchor = props.comments.popoverAnchor;
const panelRef = shallowRef<InstanceType<typeof DropdownPanel> | null>(null);
const floating = computed(() => panelRef.value?.element ?? null);
const expanded = ref(false);
watch(blockId, () => { expanded.value = false; });

// 列表打开时已有的评论在列表里看，这里只写新的一条。
const threads = computed(() => (
  props.comments.surface.value.popover && blockId.value ? props.comments.threadsByBlock.value.get(blockId.value) ?? [] : []
));
// 图标还没挂上（例如正在滚到那一段）时先不显示，挂上后卡片出现在图标旁。
const isVisible = computed(() => !!blockId.value && !!anchor.value);

// 图标长在段落上，段落滚远了会被换成占位；卡片开着时留住它。
useRenderVirtualizationKeepAliveLease({
  target: () => (props.editor.isDestroyed ? null : props.editor.view.dom),
  blockId,
  reason: 'annotation',
});

const { style } = useAnchoredPosition({
  anchor: () => anchor.value,
  floating,
  open: () => isVisible.value,
  placement: { side: 'bottom', align: 'end', gap: COMMENT_POPOVER_GAP, fitViewportHeight: true },
});

// 一段有很多条时卡片会滚动：点了标记就把对应的那条带进视野。
watch([isVisible, props.comments.activeThreadId], async ([visible, threadId]) => {
  if (!visible || !threadId) return;
  await nextTick();
  floating.value?.querySelector('.comment-thread.is-open')?.scrollIntoView({ block: 'nearest' });
});

function dismiss(): void {
  // 焦点还在卡片里说明是键盘关的：把焦点还给图标，键盘用户能接着走；点外面时焦点已经去了点到的地方。
  const focusWasInside = !!floating.value?.contains(document.activeElement);
  const handle = anchor.value;
  props.comments.closePopover();
  if (focusWasInside && handle?.isConnected) handle.focus({ preventScroll: true });
}

// 图标整个滚出文档窗格就关掉。只在“看得见变成看不见”时关：从别处定位过来时，图标可能还没滚进窗格。
let visibilityObserver: IntersectionObserver | null = null;
watch(anchor, handle => {
  visibilityObserver?.disconnect();
  visibilityObserver = null;
  if (!handle) return;
  let wasVisible = false;
  visibilityObserver = new IntersectionObserver(entries => {
    for (const { isIntersecting } of entries) {
      if (wasVisible && !isIntersecting) props.comments.closePopover();
      wasVisible = isIntersecting;
    }
  }, { root: resolveEditorScrollRoot(props.editor) });
  visibilityObserver.observe(handle);
}, { immediate: true });
onScopeDispose(() => visibilityObserver?.disconnect());
</script>
