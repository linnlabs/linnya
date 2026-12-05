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
      <CanvasColorSwatch :color="modelValue" :kind="kind" />
      <ChevronIcon direction="down" class="canvas-toolbar-menu-arrow" aria-hidden="true" />
    </ToolbarButton>
    <Teleport to="body">
      <div
        v-if="anchor"
        ref="popover"
        class="canvas-portal-menu canvas-color-popover"
        role="dialog"
        tabindex="-1"
        :aria-label="label"
        :style="floatingStyle"
        @pointerdown.stop
        @contextmenu.prevent
        @keydown.stop
        @keydown.esc.prevent="close(true)"
      >
        <CanvasColorPalette
          :label="label"
          :kind="kind"
          :model-value="modelValue"
          :colors="colors"
          @select="choose"
        />
      </div>
    </Teleport>
  </span>
</template>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { ToolbarButton, useAnchoredPosition, type AnchoredAnchor } from '@linnya/renderer-ui';
import { ChevronIcon } from '@linnya/renderer-ui/icons';
import type { CanvasColor } from '@plugin/canvas/shared';
import type { CanvasMenuAnchor } from '../definitions/canvasMenu';
import type { CanvasSwatchKind } from '../definitions/canvasSwatch';
import CanvasColorPalette from './CanvasColorPalette.vue';
import CanvasColorSwatch from './CanvasColorSwatch.vue';

/** 浮条上的颜色按钮：按钮显示当前色，点开是与右键菜单同一块共用取色面板。 */
withDefaults(
  defineProps<{
    label: string;
    modelValue: CanvasColor;
    colors: readonly { readonly color: CanvasColor; readonly text: string }[];
    kind?: CanvasSwatchKind;
    disabled?: boolean;
  }>(),
  { kind: 'paper' }
);
const emit = defineEmits<{ select: [value: CanvasColor] }>();
const root = ref<HTMLElement | null>(null);
const popover = ref<HTMLElement | null>(null);
const anchor = shallowRef<CanvasMenuAnchor | null>(null);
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
    // 焦点先落在面板上：Esc 能关闭，Tab 依次进入色块。
    void nextTick(() => popover.value?.focus());
  } else {
    window.removeEventListener('pointerdown', closeOnOutside, true);
    window.removeEventListener('wheel', closeOnWheel, { capture: true });
    window.removeEventListener('resize', closeOnResize);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', closeOnOutside, true);
  window.removeEventListener('wheel', closeOnWheel, { capture: true });
  window.removeEventListener('resize', closeOnResize);
});
</script>
