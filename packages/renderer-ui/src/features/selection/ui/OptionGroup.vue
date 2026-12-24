<template>
  <div
    class="linnya-option-group"
    :class="{ 'linnya-option-group--icon-only': iconOnly, 'linnya-option-group--stretch': stretch }"
    :style="{ '--linnya-option-group-count': options.length, '--linnya-option-group-index': currentIndex }"
    role="radiogroup"
    :aria-label="label"
    @keydown="handleKeydown"
  >
    <span
      v-if="currentIndex >= 0"
      class="linnya-option-group__thumb"
      aria-hidden="true"
    />
    <button
      v-for="(option, index) in options"
      :key="option.value"
      ref="buttons"
      type="button"
      class="linnya-option-group__option"
      role="radio"
      :aria-checked="index === currentIndex"
      :aria-label="iconOnly ? option.label : undefined"
      :data-linnya-tooltip="iconOnly ? option.label : undefined"
      :data-option-value="option.value"
      :tabindex="index === tabStop ? 0 : -1"
      :disabled="disabled || option.disabled"
      @click="choose(index)"
    >
      <component
        :is="option.icon"
        v-if="option.icon"
        class="linnya-option-group__icon"
        aria-hidden="true"
      />
      <span
        v-if="!iconOnly"
        class="linnya-option-group__label"
      >{{ option.label }}</span>
    </button>
  </div>
</template>

<script setup lang="ts" generic="Value extends string = string">
import { computed, ref } from 'vue';
import type { OptionGroupProps } from '../definitions/optionGroup';
import { moveOptionIndex } from '../functions/optionGroupNavigation';

/**
 * 几个并排的选项里选一个，选中后改的是一个设置或显示方式，页面内容不换。
 * 换到另一页内容用 SegmentedTabs；选项多或名称长用 CustomSelect。
 */
const props = withDefaults(defineProps<OptionGroupProps<Value>>(), {
  iconOnly: false,
  stretch: false,
  disabled: false,
});
const emit = defineEmits<{ 'update:modelValue': [value: Value] }>();

const buttons = ref<HTMLButtonElement[]>([]);
const currentIndex = computed(() => props.options.findIndex((option) => option.value === props.modelValue));
// Tab 只停一次，停在当前项；没有当前项时停在第一个可选的。
const tabStop = computed(() =>
  currentIndex.value >= 0 ? currentIndex.value : props.options.findIndex((option) => !option.disabled),
);

function choose(index: number): void {
  const option = props.options[index];
  if (option && option.value !== props.modelValue) emit('update:modelValue', option.value);
}

function handleKeydown(event: KeyboardEvent): void {
  const next = moveOptionIndex(event.key, buttons.value.findIndex((button) => button === event.target), props.options);
  if (next === null) return;
  // 选项组常放在浮层和页面底栏里，方向键不能再去移动菜单或翻页。
  event.preventDefault();
  event.stopPropagation();
  buttons.value[next]?.focus();
  choose(next);
}
</script>
