<template>
  <div class="shared-color-picker-panel" :class="{ [POPOVER_INSET_CLASSES.content]: !noPadding }">
    <div v-for="section in sections" :key="section.target" class="shared-color-picker-panel__section">
      <!-- 只有一组颜色时，入口按钮已经说明是什么颜色，不再重复标题；名称仍留给读屏。 -->
      <PopoverText v-if="sections.length > 1" kind="label" class="shared-color-picker-panel__title">{{ section.title }}</PopoverText>
      <ColorSwatchGrid
        :label="section.title"
        :shape="section.shape"
        :options="section.options"
        :model-value="section.current"
        :empty-option="section.empty"
        @select="select(section.target, $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts" generic="LabelKey extends string = string">
import { computed } from 'vue';
import { useSharedComponentLocalization } from '../../../localization';
import { POPOVER_INSET_CLASSES, PopoverText } from '../../popover';
import type {
  ColorPickerOption,
  ColorPickerPanelProps,
  ColorPickerTarget,
} from '../definitions/colorPicker';
import type { ColorSwatchEmptyOption, ColorSwatchOption, ColorSwatchShape } from '../definitions/colorSwatch';
import { isColorPickerOptionCurrent } from '../functions/colorPickerSelection';
import ColorSwatchGrid from './ColorSwatchGrid.vue';

const props = withDefaults(defineProps<ColorPickerPanelProps<LabelKey>>(), {
  backgroundColors: () => [],
  textColors: () => [],
  currentBackgroundValue: undefined,
  currentTextValue: undefined,
  showBackground: true,
  showText: true,
  showClearButton: true,
  noPadding: false,
  compareMode: 'by-value',
});

const emit = defineEmits<{
  (event: 'select-background', color: ColorPickerOption<LabelKey>): void;
  (event: 'select-text', color: ColorPickerOption<LabelKey>): void;
  (event: 'clear', target: ColorPickerTarget): void;
}>();

interface Section {
  readonly target: ColorPickerTarget;
  readonly title: string;
  readonly shape: ColorSwatchShape;
  readonly options: readonly ColorSwatchOption[];
  readonly current: string | null | undefined;
  readonly empty: ColorSwatchEmptyOption | undefined;
}

const { sharedComponentMessage } = useSharedComponentLocalization();

const sections = computed<readonly Section[]>(() => [
  ...(props.showBackground ? [{
    target: 'background' as const,
    title: props.backgroundTitle || sharedComponentMessage('shared.colorPicker.backgroundTitle'),
    shape: 'square' as const,
    options: props.backgroundColors.map(toSwatch),
    current: currentValue(props.currentBackgroundValue, props.backgroundColors),
    empty: props.showClearButton
      ? { label: props.clearButtonText || sharedComponentMessage('shared.colorPicker.none') }
      : undefined,
  }] : []),
  ...(props.showText ? [{
    target: 'text' as const,
    title: props.textTitle || sharedComponentMessage('shared.colorPicker.textTitle'),
    shape: 'round' as const,
    options: props.textColors.map(toSwatch),
    current: currentValue(props.currentTextValue, props.textColors),
    empty: props.showClearButton
      ? {
          label: props.clearButtonText || sharedComponentMessage('shared.colorPicker.defaultText'),
          color: 'var(--color-text-primary)',
        }
      : undefined,
  }] : []),
]);

function toSwatch(color: ColorPickerOption<LabelKey>): ColorSwatchOption {
  return {
    value: color.value,
    label: props.labelResolver?.(color.labelKey) ?? color.label,
    color: `var(${color.cssVar}, ${color.fallbackHex})`,
    edgeColor: color.edgeCssVar ? `color-mix(in srgb, var(${color.edgeCssVar}) 32%, transparent)` : undefined,
  };
}

function readDocumentCssVariable(cssVariable: string): string {
  return window.getComputedStyle(document.documentElement).getPropertyValue(cssVariable);
}

/** 业务值可能是色值而不是选项值，先对应到具体选项；不在色板里的颜色不标当前项。 */
function currentValue(
  value: string | null | undefined,
  colors: readonly ColorPickerOption<LabelKey>[],
): string | null | undefined {
  if (value === null || value === undefined) return value;
  return colors.find((color) =>
    isColorPickerOptionCurrent(value, color, props.compareMode, readDocumentCssVariable)
  )?.value;
}

function select(target: ColorPickerTarget, value: string | null): void {
  if (value === null) {
    emit('clear', target);
    return;
  }
  if (target === 'background') {
    const color = props.backgroundColors.find((item) => item.value === value);
    if (color) emit('select-background', color);
    return;
  }
  const color = props.textColors.find((item) => item.value === value);
  if (color) emit('select-text', color);
}
</script>
