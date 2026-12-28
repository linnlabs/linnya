<!-- 评论与回复共用的“更多”动作菜单：挂载到 body 并由统一定位与浮层栈接管。 -->
<template>
  <IconButton
    ref="triggerRef"
    :label="label"
    :size="size"
    variant="ghost"
    :active="isOpen"
    aria-haspopup="menu"
    :aria-expanded="isOpen"
    @click.stop="toggle"
  >
    <MoreIcon />
  </IconButton>
  <Teleport to="body">
    <DropdownTransition leave-only>
      <div
        v-if="isOpen"
        ref="menuRef"
        class="comment-action-menu__portal"
        :style="layerStyle"
        @click.stop
      >
        <CustomSelect
          :model-value="null"
          :options="options"
          :manual-mode="true"
          :parent-is-open="isOpen"
          semantic-role="menu"
          variant="minimal"
          :bordered="false"
          :external-trigger-ref="triggerElement"
          :enable-keyboard-nav="true"
          :trigger-aria-label="label"
          @update:model-value="handleSelect"
          @close="close"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, markRaw, ref, watch, type ComponentPublicInstance } from 'vue';
import {
  CustomSelect,
  DropdownTransition,
  IconButton,
  rendererUiOverlayLayer,
  resolveIconButtonElement,
  useAnchoredPosition,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { DeleteIcon, EditIcon, MoreIcon } from '@linnya/renderer-ui/icons';
import type { CommentActionMenuKind } from '../definitions/commentUi';
import { useCommentsMessages } from '../locales/commentMessages';

const props = withDefaults(
  defineProps<{
    readonly actions: readonly CommentActionMenuKind[];
    readonly size?: 'xs' | 'sm';
  }>(),
  { size: 'sm' },
);

const emit = defineEmits<{
  select: [action: CommentActionMenuKind];
  'open-change': [open: boolean];
}>();

const { message } = useCommentsMessages();
const label = computed(() => message('comments.action.more'));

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

const options = computed<CustomSelectOption<CommentActionMenuKind>[]>(() => {
  const result: CustomSelectOption<CommentActionMenuKind>[] = [];
  const hasEdit = props.actions.includes('edit');
  const hasDelete = props.actions.includes('delete');
  if (hasEdit) {
    result.push({
      value: 'edit',
      text: message('comments.action.edit'),
      iconComponent: markRaw(EditIcon),
    });
  }
  if (hasEdit && hasDelete) {
    result.push({ isSeparator: true });
  }
  if (hasDelete) {
    result.push({
      value: 'delete',
      text: message('comments.action.delete'),
      iconComponent: markRaw(DeleteIcon),
      variant: 'danger',
    });
  }
  return result;
});

watch(isOpen, next => {
  emit('open-change', next);
});

function toggle(): void {
  isOpen.value = !isOpen.value;
}

function close(): void {
  isOpen.value = false;
}

function handleSelect(value: CommentActionMenuKind | null): void {
  isOpen.value = false;
  if (value !== null) emit('select', value);
}

defineExpose({
  focus: () => triggerElement.value?.focus(),
});
</script>
