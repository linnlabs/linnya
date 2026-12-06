<template>
  <span
    ref="anchorRef"
    class="semantic-schema-pick"
  >
    <BaseButton
      variant="plain"
      size="sm"
      :disabled="disabled || options.length === 0"
      @click="isOpen = !isOpen"
    >
      {{ label }}
    </BaseButton>
    <Teleport to="body">
      <!-- 菜单表面挂载时自己播入场，外层只补共享退场；原点按实际落点取角。 -->
      <DropdownTransition leave-only>
        <div
          v-if="isOpen"
          ref="menuRef"
          class="project-overview-filter__menu semantic-schema-pick__menu"
          :style="menuStyle"
        >
          <CustomSelect
            model-value=""
            :options="options"
            :manual-mode="true"
            :parent-is-open="isOpen"
            semantic-role="menu"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="anchorRef"
            :enable-keyboard-nav="true"
            options-max-height="280px"
            option-label-overflow="ellipsis"
            :class-names="{ options: 'project-overview-filter__options' }"
            @update:model-value="pick"
            @close="isOpen = false"
          />
        </div>
      </DropdownTransition>
    </Teleport>
  </span>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { BaseButton, CustomSelect, DropdownTransition, useAnchoredPosition, type CustomSelectOption } from '@linnya/renderer-ui';

/** 按钮加一个选项菜单（合并到哪个标签）；与文件页筛选菜单同一套定位和动效。 */
defineProps<{
  label: string;
  options: readonly CustomSelectOption<string>[];
  disabled?: boolean;
}>();

const emit = defineEmits<{ pick: [value: string] }>();

const anchorRef = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const menuRef = ref<HTMLElement | null>(null);
const { style: menuStyle } = useAnchoredPosition({ anchor: anchorRef, floating: menuRef, open: isOpen });

function pick(value: string | null): void {
  isOpen.value = false;
  if (value) emit('pick', value);
}
</script>
