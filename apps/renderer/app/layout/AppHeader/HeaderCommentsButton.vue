<!-- 文档窗格顶栏的评论入口按钮：复用共享 ToolbarButton 与 CommentIcon，无未解决时仅显示图标。 -->
<template>
  <ToolbarButton
    v-if="visible"
    ref="buttonRef"
    :label="ariaLabel"
    :active="isOpen"
    :aria-pressed="isOpen"
    data-linnya-tooltip-placement="bottom"
    class="project-workspace-action header-comments-button"
    :class="{ 'header-comments-button--with-count': countBadge.length > 0, 'is-open': isOpen }"
    @pointerdown="onPointerDown"
    @keydown="onKeydown"
    @click="toggle"
  >
    <CommentIcon class="header-comments-button__icon" />
    <span v-if="countBadge" class="header-comments-button__count" aria-hidden="true">
      {{ countBadge }}
    </span>
  </ToolbarButton>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { ToolbarButton } from '@linnya/renderer-ui';
import { CommentIcon } from '@linnya/renderer-ui/icons';
import {
  resolveButtonHostElement,
  useDocumentCommentsHeader,
} from '../composables/useDocumentCommentsHeader';

const props = defineProps<{
  readonly documentId: string | null;
}>();

const buttonRef = ref<{ readonly $el?: unknown } | null>(null);

const {
  visible,
  countBadge,
  isOpen,
  ariaLabel,
  onPointerDown,
  onKeydown,
  toggle,
} = useDocumentCommentsHeader({
  documentId: () => props.documentId,
  getButtonElement: () => resolveButtonHostElement(buttonRef),
});
</script>
