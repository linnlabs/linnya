<!--
  对话详情右上角的“更多”菜单：与筛选菜单同一套弹出层（挂到 body、按按钮定位、共享动效）。
-->
<template>
  <IconButton
    ref="triggerRef"
    :label="label"
    size="xs"
    variant="ghost"
    :active="isOpen"
    aria-haspopup="menu"
    :aria-expanded="isOpen"
    @click="isOpen = !isOpen"
  >
    <MoreIcon />
  </IconButton>
  <Teleport to="body">
    <!-- 菜单表面挂载时自己播入场，外层只补共享退场；原点按实际落点取角。 -->
    <DropdownTransition leave-only>
      <div
        v-if="isOpen"
        ref="menuRef"
        class="project-overview-filter__menu project-conversation-more"
        :style="menuStyle"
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
          options-max-height="320px"
          :class-names="{ options: 'project-overview-filter__options' }"
          @update:model-value="handleSelect"
          @close="isOpen = false"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>

<script setup lang="ts" generic="Action extends string">
import { computed, ref, type ComponentPublicInstance } from 'vue';
import {
  CustomSelect,
  DropdownTransition,
  IconButton,
  resolveIconButtonElement,
  useAnchoredPosition,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { MoreIcon } from '@linnya/renderer-ui/icons';

defineProps<{
  label: string;
  options: readonly CustomSelectOption<Action>[];
}>();

const emit = defineEmits<{
  select: [action: Action];
}>();

const triggerRef = ref<Element | ComponentPublicInstance | null>(null);
const triggerElement = computed(() => resolveIconButtonElement(triggerRef.value));
const isOpen = ref(false);
const menuRef = ref<HTMLElement | null>(null);
const { style: menuStyle } = useAnchoredPosition({
  anchor: triggerElement,
  floating: menuRef,
  open: isOpen,
  placement: { align: 'end' },
});

function handleSelect(value: Action | null): void {
  isOpen.value = false;
  if (value !== null) emit('select', value);
}
</script>
