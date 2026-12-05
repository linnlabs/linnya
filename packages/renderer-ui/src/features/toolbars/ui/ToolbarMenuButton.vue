<template>
  <span
    ref="root"
    class="linnya-toolbar-menu-button"
  >
    <ToolbarButton
      :label="label"
      :data-linnya-tooltip="tooltip ?? label"
      :active="open"
      :disabled="disabled"
      :aria-haspopup="slots.panel ? 'dialog' : 'menu'"
      :aria-expanded="open"
      @click="toggle"
    >
      <slot />
      <ChevronIcon
        v-if="arrow"
        direction="down"
        class="linnya-toolbar-menu-button__arrow"
        aria-hidden="true"
      />
    </ToolbarButton>
    <!-- 菜单整包移到 body：工具条所在容器的 overflow 与 transform 会让 fixed 子菜单错位、被裁切。 -->
    <Teleport to="body">
      <div
        v-if="open"
        ref="layer"
        class="linnya-toolbar-menu-button__layer"
        :style="layerStyle"
        @pointerdown.stop
        @contextmenu.prevent
        @keydown.stop
        @keydown.esc.stop.prevent="close(true)"
      >
        <!-- @vue-generic {Value} -->
        <CustomSelect
          :model-value="modelValue"
          :options="options"
          :manual-mode="true"
          :parent-is-open="true"
          :external-trigger-ref="trigger"
          semantic-role="menu"
          variant="minimal"
          :trigger-aria-label="label"
          :min-width="minWidth"
          :options-max-height="optionsMaxHeight"
          :show-selected-checkmark="showSelectedCheckmark"
          :options-motion-direction="side === 'top' ? 'up' : 'down'"
          @update:model-value="choose"
          @close="close(false)"
        >
          <template
            v-if="slots.panel"
            #panel
          >
            <div
              ref="panel"
              class="linnya-toolbar-menu-button__panel"
              role="dialog"
              tabindex="-1"
              :aria-label="label"
            >
              <slot
                name="panel"
                :close="closePanel"
              />
            </div>
          </template>
        </CustomSelect>
      </div>
    </Teleport>
  </span>
</template>

<script setup lang="ts" generic="Value extends CustomSelectOptionValue = CustomSelectOptionValue">
import { computed, nextTick, onBeforeUnmount, ref, useSlots, watch } from 'vue';
import { ChevronIcon } from '../../../icons';
import { useAnchoredPosition } from '../../anchored-position';
import { rendererUiOverlayLayer } from '../../overlays';
import { CustomSelect, type CustomSelectOptionValue } from '../../select-menu';
import type { ToolbarMenuButtonProps } from '../definitions/toolbar';
import ToolbarButton from './ToolbarButton.vue';

/**
 * 工具条上的下拉按钮：ToolbarButton 触发，菜单移到 body 贴着按钮弹出，放不下翻到上方。
 * 菜单内容是 CustomSelect 的动作菜单；panel 插槽换成自绘面板（如色板）时按对话框语义处理焦点。
 * 打开期间滚轮与窗口尺寸变化即关闭：锚点所在的画布、文档会随之平移，菜单不再贴着按钮。
 */
const props = withDefaults(defineProps<ToolbarMenuButtonProps<Value>>(), {
  tooltip: undefined,
  options: () => [],
  modelValue: null,
  showSelectedCheckmark: false,
  minWidth: '160px',
  disabled: false,
  align: 'start',
  arrow: true,
});
const emit = defineEmits<{ select: [value: Value] }>();
const slots = defineSlots<{
  default(): unknown;
  panel?(props: { close: () => void }): unknown;
}>();

const root = ref<HTMLElement | null>(null);
const layer = ref<HTMLElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const open = ref(false);
const trigger = computed(() =>
  root.value?.firstElementChild instanceof HTMLElement ? root.value.firstElementChild : null,
);
const { style, side } = useAnchoredPosition({
  anchor: trigger,
  floating: layer,
  open,
  // 与 CustomSelect 下拉面板同一间距：贴着按钮 4px。
  placement: () => ({ side: 'bottom', align: props.align, gap: 4 }),
});
const layerStyle = computed(() => ({
  ...style.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));
const optionsMaxHeight = ref('');

function close(restoreFocus: boolean) {
  open.value = false;
  if (restoreFocus) trigger.value?.focus();
}
function closePanel() {
  close(true);
}
function toggle() {
  if (open.value) {
    close(false);
    return;
  }
  // 菜单可以比按钮下方剩余空间高：放不下时由统一定位翻到上方，再不够就在菜单里滚动。
  optionsMaxHeight.value = `${Math.max(120, window.innerHeight - 16)}px`;
  open.value = true;
}
function choose(value: Value) {
  open.value = false;
  emit('select', value);
}

const closeOnWheel = (event: WheelEvent) => {
  if (!(event.target instanceof Node) || !layer.value?.contains(event.target)) close(false);
};
const closeOnResize = () => close(false);
function listen(active: boolean) {
  if (active) {
    window.addEventListener('wheel', closeOnWheel, { capture: true, passive: true });
    window.addEventListener('resize', closeOnResize);
    return;
  }
  window.removeEventListener('wheel', closeOnWheel, { capture: true });
  window.removeEventListener('resize', closeOnResize);
}
watch(open, (isOpen) => {
  listen(isOpen);
  // 自绘面板没有菜单项可聚焦：焦点先落在面板上，Esc 能关闭，Tab 依次进入面板里的控件。
  if (isOpen && slots.panel) void nextTick(() => panel.value?.focus());
});
onBeforeUnmount(() => listen(false));
</script>
