<template>
  <div
    class="linnya-color-swatch-grid"
    :class="`linnya-color-swatch-grid--${shape}`"
    :style="{ '--linnya-color-swatch-columns': columns }"
    role="radiogroup"
    :aria-label="label"
    @keydown="handleKeydown"
  >
    <button
      v-for="(cell, index) in cells"
      :key="cell.value ?? ''"
      type="button"
      class="linnya-color-swatch"
      :class="{
        'linnya-ui-is-current': index === currentIndex,
        'linnya-color-swatch--none': cell.color === undefined,
      }"
      :style="{ '--linnya-color-swatch-color': cell.color, '--linnya-color-swatch-edge': cell.edgeColor }"
      role="radio"
      :aria-checked="index === currentIndex"
      :aria-label="cell.label"
      :data-linnya-tooltip="cell.label"
      :data-color-value="cell.value ?? ''"
      :tabindex="index === tabStop ? 0 : -1"
      :disabled="disabled"
      :autofocus="autofocus && index === tabStop"
      @click="emit('select', cell.value)"
      @focus="focusedIndex = index"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ColorSwatchGridProps } from '../definitions/colorSwatch';
import { colorSwatchColumns, moveColorSwatchIndex } from '../functions/colorSwatchGrid';

/** 一组可单选的色块。颜色、顺序和名称由调用方决定，这里只管排布、当前项、提示与键盘。 */
const props = withDefaults(defineProps<ColorSwatchGridProps>(), {
  // 不给 null 默认值：undefined 是“颜色不一致”，和“没有颜色”要分开。
  modelValue: undefined,
  shape: 'square',
  emptyOption: undefined,
  disabled: false,
  autofocus: false,
});
const emit = defineEmits<{ select: [value: string | null] }>();

interface Cell {
  readonly value: string | null;
  readonly label: string;
  readonly color?: string;
  readonly edgeColor?: string;
}

const cells = computed<readonly Cell[]>(() => [
  ...(props.emptyOption ? [{ value: null, ...props.emptyOption }] : []),
  ...props.options,
]);
const columns = computed(() => colorSwatchColumns(cells.value.length));
const currentIndex = computed(() => cells.value.findIndex((cell) => cell.value === props.modelValue));
const focusedIndex = ref<number | null>(null);
// Tab 只停一次：先停在当前色，方向键走过之后停在走到的那一格。
const tabStop = computed(() => focusedIndex.value ?? Math.max(currentIndex.value, 0));

function handleKeydown(event: KeyboardEvent): void {
  if (!(event.currentTarget instanceof HTMLElement)) return;
  const next = moveColorSwatchIndex(event.key, tabStop.value, cells.value.length, columns.value);
  if (next === null) return;
  // 色板常放在菜单里，方向键不能再让菜单跟着移动。
  event.preventDefault();
  event.stopPropagation();
  const target = event.currentTarget.children[next];
  if (target instanceof HTMLElement) target.focus();
}
</script>
