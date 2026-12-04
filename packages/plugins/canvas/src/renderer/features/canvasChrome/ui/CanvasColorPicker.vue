<template>
  <span ref="root" class="canvas-toolbar-menu">
    <ToolbarButton
      class="canvas-toolbar-button"
      :label="label"
      :data-linnya-tooltip="label"
      :active="Boolean(anchor)"
      :disabled="disabled"
      aria-haspopup="menu"
      :aria-expanded="Boolean(anchor)"
      @click="toggle"
    >
      <CanvasColorSwatch :color="modelValue" />
      <ChevronIcon direction="down" class="canvas-toolbar-menu-arrow" aria-hidden="true" />
    </ToolbarButton>
    <Teleport to="body">
      <div
        v-if="anchor"
        ref="popover"
        class="canvas-portal-menu canvas-color-popover"
        role="menu"
        :aria-label="label"
        :style="floatingStyle"
        @pointerdown.stop
        @contextmenu.prevent
        @keydown.stop="onPopoverKeydown"
      >
        <button
          v-for="(item, index) in colors"
          :key="item.color"
          :ref="el => setDotRef(el, index)"
          type="button"
          class="canvas-color-dot"
          :class="{ 'is-selected': item.color === modelValue }"
          role="menuitemradio"
          :aria-checked="item.color === modelValue"
          :aria-label="item.text"
          :data-linnya-tooltip="item.text"
          :style="readCanvasSwatchStyle(item.color, dark)"
          @click="choose(item.color)"
        />
      </div>
    </Teleport>
  </span>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { ToolbarButton, useAnchoredPosition, type AnchoredAnchor } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import { RENDERER_UI_THEME_ATTRIBUTE } from '@linnya/renderer-ui/theme';
import type { CanvasColor } from '@plugin/canvas/shared';
import type { CanvasMenuAnchor } from '../definitions/canvasMenu';
import { readCanvasSwatchStyle } from '../functions/readCanvasSwatchStyle';
import { readCanvasIsDark } from '../../../functions/readCanvasAppearance';
import CanvasColorSwatch from './CanvasColorSwatch.vue';

/** 横排紧凑圆点色板：替代高竖列表，点按即切色并保留完整键盘方向键与无障碍语义。 */
const props = defineProps<{
  label: string;
  modelValue: CanvasColor;
  colors: readonly { readonly color: CanvasColor; readonly text: string }[];
  disabled?: boolean;
}>();
const emit = defineEmits<{ select: [value: CanvasColor] }>();
const root = ref<HTMLElement | null>(null);
const popover = ref<HTMLElement | null>(null);
const anchor = shallowRef<CanvasMenuAnchor | null>(null);
const dotButtons = ref<(HTMLButtonElement | null)[]>([]);
const dark = shallowRef(readCanvasIsDark());
const theme = new MutationObserver(() => {
  dark.value = readCanvasIsDark();
});
theme.observe(document.documentElement, {
  attributes: true,
  attributeFilter: [RENDERER_UI_THEME_ATTRIBUTE],
});
const trigger = computed(() =>
  root.value?.firstElementChild instanceof HTMLElement ? root.value.firstElementChild : null
);
const anchorRect = computed<AnchoredAnchor | null>(() => {
  if (!anchor.value) return null;
  const { left, top, right, bottom } = anchor.value;
  const rect = new DOMRect(left, top, right - left, bottom - top);
  return { getBoundingClientRect: () => rect };
});
const open = computed(() => Boolean(anchor.value));
const { style: floatingStyle } = useAnchoredPosition({
  anchor: anchorRect,
  floating: popover,
  open,
  placement: () => ({ side: 'top', align: 'center', gap: 8 }),
});
function setDotRef(el: unknown, index: number) {
  dotButtons.value[index] = el instanceof HTMLButtonElement ? el : null;
}
function close(restoreFocus = false) {
  anchor.value = null;
  if (restoreFocus) trigger.value?.focus();
}
function toggle() {
  const rect = trigger.value?.getBoundingClientRect();
  anchor.value =
    anchor.value || !rect
      ? null
      : { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, align: 'start' };
}
function choose(color: CanvasColor) {
  anchor.value = null;
  emit('select', color);
}
function onPopoverKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    close(true);
    return;
  }
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
  const buttons = dotButtons.value.filter((b): b is HTMLButtonElement => Boolean(b));
  if (!buttons.length) return;
  const current = buttons.findIndex(b => b === document.activeElement);
  const delta = event.key === 'ArrowRight' ? 1 : -1;
  const next = (current + delta + buttons.length) % buttons.length;
  buttons[next]?.focus();
}
const closeOnOutside = (event: PointerEvent) => {
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (popover.value?.contains(target) || trigger.value?.contains(target)) return;
  close(false);
};
const closeOnWheel = (event: WheelEvent) => {
  if (!(event.target instanceof Node) || !popover.value?.contains(event.target)) close(false);
};
const closeOnResize = () => close(false);
watch(open, isOpen => {
  if (isOpen) {
    window.addEventListener('pointerdown', closeOnOutside, true);
    window.addEventListener('wheel', closeOnWheel, { capture: true, passive: true });
    window.addEventListener('resize', closeOnResize);
    void nextTick(() => {
      const selectedIndex = props.colors.findIndex(item => item.color === props.modelValue);
      dotButtons.value[Math.max(0, selectedIndex)]?.focus();
    });
  } else {
    window.removeEventListener('pointerdown', closeOnOutside, true);
    window.removeEventListener('wheel', closeOnWheel, { capture: true });
    window.removeEventListener('resize', closeOnResize);
  }
});
onBeforeUnmount(() => {
  theme.disconnect();
  window.removeEventListener('pointerdown', closeOnOutside, true);
  window.removeEventListener('wheel', closeOnWheel, { capture: true });
  window.removeEventListener('resize', closeOnResize);
});
</script>
