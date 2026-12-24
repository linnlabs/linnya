<template>
  <component
    :is="tag"
    ref="element"
    class="linnya-popover-row"
    :class="{
      'linnya-ui-is-selected': selected,
      'linnya-ui-is-highlighted': highlighted,
      'linnya-ui-is-highlight-managed': highlighted !== undefined,
      'linnya-popover-row--two-line': description !== undefined || $slots.description,
    }"
    :type="tag === 'button' ? 'button' : undefined"
    :disabled="tag === 'button' ? disabled : undefined"
    :aria-disabled="tag !== 'button' && disabled ? 'true' : undefined"
  >
    <span
      v-if="$slots.leading"
      class="linnya-popover-row__leading"
    ><slot name="leading" /></span>
    <component
      :is="split ? 'button' : 'span'"
      v-if="split || !$slots.default"
      class="linnya-popover-row__text"
      :class="{ 'linnya-popover-row__action': split }"
      :type="split ? 'button' : undefined"
      :disabled="split ? disabled : undefined"
      @click="split && emit('activate')"
    >
      <span class="linnya-popover-row__label"><slot name="label">{{ label }}</slot></span>
      <span
        v-if="description !== undefined || $slots.description"
        class="linnya-popover-row__description"
      ><slot name="description">{{ description }}</slot></span>
    </component>
    <slot v-else />
    <span
      v-if="$slots.trailing"
      class="linnya-popover-row__trailing"
    ><slot name="trailing" /></span>
  </component>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { PopoverRowProps, PopoverRowSlots } from '../definitions/popover';

/**
 * 浮层里的一行。行高、内边距、圆角、悬停与选中和 CustomSelect 的选项读同一组 --popover-row-* 变量，
 * 自绘列表与标准菜单因此长得一样；role、aria-* 与 data-* 原样落在行的根节点上。
 */
const props = withDefaults(defineProps<PopoverRowProps>(), {
  as: 'button',
  label: '',
  description: undefined,
  selected: false,
  // undefined 表示“没有键盘高亮这回事”，和“当前没被高亮”要分开。
  highlighted: undefined,
  disabled: false,
  split: false,
});
const emit = defineEmits<{ activate: [] }>();
defineSlots<PopoverRowSlots>();

// 按钮里不能再放按钮，行尾带按钮的行根节点只能是普通容器。
const tag = computed(() => (props.split ? 'div' : props.as));
const element = ref<HTMLElement | null>(null);
/** 行的根节点：从这一行展开子面板时作锚点。 */
defineExpose({ element });
</script>
