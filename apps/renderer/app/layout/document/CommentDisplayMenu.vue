<!-- 评论列表标题栏的显示方式菜单：展开卡片 / 只留图标 / 全部隐藏，当前项打勾。 -->
<template>
  <IconButton
    ref="triggerRef"
    :label="menuLabel"
    size="sm"
    variant="ghost"
    :active="isOpen"
    aria-haspopup="menu"
    :aria-expanded="isOpen"
    @click.stop="toggle"
  >
    <EyeIcon :visible="commentsView.display !== 'hidden'" />
  </IconButton>
  <Teleport to="body">
    <DropdownTransition leave-only>
      <div
        v-if="isOpen"
        ref="menuRef"
        class="comment-display-menu__portal"
        :style="layerStyle"
        @click.stop
        @keydown.esc.stop
      >
        <CustomSelect
          :model-value="commentsView.display"
          :options="options"
          :manual-mode="true"
          :parent-is-open="isOpen"
          semantic-role="menu"
          variant="minimal"
          :bordered="false"
          :show-selected-checkmark="true"
          min-width="144px"
          :external-trigger-ref="triggerElement"
          :enable-keyboard-nav="true"
          :trigger-aria-label="menuLabel"
          @update:model-value="handleSelect"
          @close="isOpen = false"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, type ComponentPublicInstance } from 'vue';
import {
  CustomSelect,
  DropdownTransition,
  IconButton,
  rendererUiOverlayLayer,
  resolveIconButtonElement,
  useAnchoredPosition,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { EyeIcon } from '@linnya/renderer-ui/icons';
import {
  useCommentsMessages,
  useCommentsViewStore,
  type CommentDisplayMode,
} from '@/domains/comments';

const commentsView = useCommentsViewStore();
const { message } = useCommentsMessages();

const menuLabel = computed(() => message('comments.display.label'));
const triggerRef = ref<Element | ComponentPublicInstance | null>(null);
const triggerElement = computed(() => resolveIconButtonElement(triggerRef.value));
const isOpen = ref(false);
const menuRef = ref<HTMLElement | null>(null);

const { style: menuStyle } = useAnchoredPosition({
  anchor: triggerElement,
  floating: menuRef,
  open: isOpen,
  placement: { side: 'bottom', align: 'end', gap: 8 },
});

const layerStyle = computed(() => ({
  ...menuStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const options = computed<CustomSelectOption<CommentDisplayMode>[]>(() => [
  { value: 'cards', text: message('comments.display.cards') },
  { value: 'icons', text: message('comments.display.icons') },
  { value: 'hidden', text: message('comments.display.hidden') },
]);

function toggle(): void {
  isOpen.value = !isOpen.value;
}

function handleSelect(value: CommentDisplayMode | null): void {
  isOpen.value = false;
  if (value !== null) {
    commentsView.setDisplay(value);
  }
}
</script>
