<!--
  保存筛选条件 / 重命名筛选的小弹层：挂到 body、贴着触发按钮。
  条件与已保存的某一项相同时，先提示打开那一项，用户坚持时仍然保存。
-->
<template>
  <Teleport to="body">
    <!-- 自绘表单面板用完整的共享过渡：从贴着按钮的那个角长出来。 -->
    <DropdownTransition>
      <form
        v-if="open"
        ref="panelRef"
        :class="[DROPDOWN_SURFACE_CLASSES.root, DROPDOWN_SURFACE_CLASSES.content, 'project-overview-save']"
        :style="panelStyle"
        role="dialog"
        :aria-label="title"
        @submit.prevent="submit"
        @keydown.esc.stop.prevent="emit('cancel')"
      >
        <PopoverText kind="title" as="p" class="project-overview-save__title">{{ title }}</PopoverText>
        <CustomTextInput
          ref="inputRef"
          v-model="name"
          size="compact"
          :placeholder="placeholder"
          :maxlength="PROJECT_SAVED_FILTER_NAME_MAX_LENGTH"
        />
        <p v-if="duplicateNotice" class="project-overview-save__notice">{{ duplicateNotice }}</p>
        <p v-else-if="hint" class="project-overview-save__hint">{{ hint }}</p>
        <ActionButtons
          class="project-overview-save__actions"
          secondary-variant="plain"
          :primary-action-text="duplicateNotice ? openDuplicateText : primaryText"
          :secondary-action-text="duplicateNotice ? saveAnywayText : cancelText"
          :is-primary-action-disabled="!duplicateNotice && !name.trim()"
          @primary-click="duplicateNotice ? emit('open-duplicate') : submit()"
          @secondary-click="duplicateNotice ? submit() : emit('cancel')"
        />
      </form>
    </DropdownTransition>
  </Teleport>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { PROJECT_SAVED_FILTER_NAME_MAX_LENGTH } from '@app/schemas';
import { ActionButtons, CustomTextInput, DROPDOWN_SURFACE_CLASSES, DropdownTransition, PopoverText, useAnchoredPosition } from '@linnya/renderer-ui';

const props = defineProps<{
  open: boolean;
  anchor: HTMLElement | null;
  align: 'start' | 'end';
  title: string;
  initialName: string;
  placeholder: string;
  primaryText: string;
  cancelText: string;
  hint: string | null;
  /** 条件相同的已有筛选的提示；null 为没有。 */
  duplicateNotice: string | null;
  openDuplicateText: string;
  saveAnywayText: string;
}>();

const emit = defineEmits<{
  submit: [name: string];
  'open-duplicate': [];
  cancel: [];
}>();

const name = ref('');
const inputRef = ref<{ focus: () => void } | null>(null);
const panelRef = ref<HTMLElement | null>(null);
const { style: panelStyle } = useAnchoredPosition({
  anchor: () => props.anchor,
  floating: panelRef,
  open: () => props.open,
  placement: () => ({ align: props.align }),
});

watch(() => props.open, async open => {
  if (!open) return;
  name.value = props.initialName;
  // 名称要到下一次渲染才写进输入框，写进去之后再聚焦并全选，否则全选的是空框、光标停在末尾。
  // 从页签右键菜单打开时，菜单稍后收起也不会把焦点还给页签。
  await nextTick();
  inputRef.value?.focus();
  panelRef.value?.querySelector('input')?.select();
}, { flush: 'post' });

function submit(): void {
  const trimmed = name.value.trim();
  if (trimmed) emit('submit', trimmed);
}

function closeOnOutside(event: PointerEvent): void {
  const target = event.target instanceof Node ? event.target : null;
  if (target && (panelRef.value?.contains(target) || props.anchor?.contains(target))) return;
  emit('cancel');
}
watch(() => props.open, open => {
  if (open) document.addEventListener('pointerdown', closeOnOutside, true);
  else document.removeEventListener('pointerdown', closeOnOutside, true);
});
onBeforeUnmount(() => document.removeEventListener('pointerdown', closeOnOutside, true));
</script>
