<template>
  <!-- 自定义颜色子菜单开着时 Esc 只收起子菜单、焦点回到“自定义颜色”这一行，不会冒泡到菜单层把整个色板关掉。 -->
  <div
    ref="surface"
    class="slides-element-color"
    :class="POPOVER_INSET_CLASSES.content"
    @keydown.esc="dismissCustom"
  >
    <ColorSwatchGrid
      autofocus
      :shape="kind === 'text' ? 'round' : 'square'"
      :label="label"
      :options="ELEMENT_PROPERTY_COLOR_OPTIONS"
      :model-value="color?.toUpperCase()"
      :disabled="disabled"
      @select="selectPreset"
    />
    <PopoverFooter>
      <PopoverRow
        ref="triggerRow"
        class="slides-element-color__custom"
        :label="message('slides.elementProperties.customColor')"
        :aria-pressed="isCustom"
        :aria-expanded="open"
        :aria-controls="open ? submenuId : undefined"
        :disabled="disabled"
        @mouseenter="show()"
        @mouseleave="scheduleClose"
        @click="show(true)"
        @keydown="handleRowKeydown"
      >
        <template #leading>
          <span
            class="slides-element-color__swatch"
            :class="[`slides-element-color__swatch--${kind}`, { 'slides-element-color__swatch--current': isCustom }]"
            :style="{ '--slides-custom-color': color ?? 'transparent' }"
          />
        </template>
        <template #trailing>
          <ChevronIcon direction="right" class="slides-element-color__chevron" />
        </template>
      </PopoverRow>
    </PopoverFooter>
    <!-- 留在色板菜单的 DOM 里：点子菜单仍算点在菜单内，焦点归属不变；fixed 定位不受色板滚动裁剪。 -->
    <DropdownPanel
      :id="submenuId"
      ref="submenu"
      :show="open"
      inset="content"
      class="slides-element-color__submenu"
      :style="submenuStyle"
      role="group"
      tabindex="-1"
      :aria-label="message('slides.elementProperties.customColor')"
      @mouseenter="keepOpen"
      @mouseleave="scheduleClose"
      @focusout="scheduleClose"
      @pointerdown.stop="pin"
      @keydown.stop
      @keydown.esc.stop.prevent="close(true)"
    >
      <ColorEditor
        :initial-color="color"
        :disabled="disabled"
        @apply="applyCustom"
        @cancel="close(true)"
      />
    </DropdownPanel>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import {
  ColorEditor,
  ColorSwatchGrid,
  DropdownPanel,
  POPOVER_INSET_CLASSES,
  PopoverFooter,
  PopoverRow,
} from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { ELEMENT_PROPERTY_COLOR_OPTIONS } from '../definitions/elementPropertyPalette';
import { useCustomColorSubmenu } from '../orchestration/useCustomColorSubmenu';
import { useElementPropertyLocalization } from './useElementPropertyLocalization';

const props = defineProps<{
  color: string | null;
  kind: 'text' | 'fill';
  label: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{ select: [color: string] }>();
const { elementPropertyMessage: message } = useElementPropertyLocalization();
// 外沿挂在自己身上而不是交给面板：二级面板要贴着整块色板的外边展开，得量得到带外沿的框。
const surface = ref<HTMLDivElement | null>(null);
const triggerRow = ref<InstanceType<typeof PopoverRow> | null>(null);
const trigger = computed(() => triggerRow.value?.element ?? null);
const submenu = ref<InstanceType<typeof DropdownPanel> | null>(null);
const submenuId = useId();
const { open, style: submenuStyle, show, pin, close, keepOpen, scheduleClose, handleRowKeydown } = useCustomColorSubmenu({
  trigger, panel: computed(() => submenu.value?.element ?? null), surface,
  disabled: computed(() => props.disabled === true),
});
const isCustom = computed(() => props.color !== null
  && !ELEMENT_PROPERTY_COLOR_OPTIONS.some(option => option.value === props.color?.toUpperCase()));
function dismissCustom(event: KeyboardEvent): void {
  if (!open.value) return;
  event.preventDefault();
  event.stopPropagation();
  close(true);
}
function selectPreset(color: string | null): void {
  close();
  if (color) emit('select', color);
}
function applyCustom(color: string): void {
  close();
  emit('select', color);
}
</script>
