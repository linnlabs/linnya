<template>
  <span
    ref="root"
    class="linnya-toolbar-menu-button"
  >
    <ToolbarButton
      :label="label"
      :data-linnya-tooltip="tooltip ?? label"
      :active="open || active"
      :disabled="disabled"
      :aria-haspopup="slots.panel ? 'dialog' : 'menu'"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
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
      <!-- 关闭时整个菜单层按共享退场动效淡出（与对话里的菜单一致）；入场由里面的菜单表面播放，外层不再叠一次。 -->
      <DropdownTransition leave-only>
        <div
          v-if="open"
          :id="menuId"
          ref="layer"
          class="linnya-toolbar-menu-button__layer"
          :style="layerStyle"
          @pointerdown.stop
          @contextmenu.prevent
          @keydown.stop
          @keydown.esc.stop="closeOnEscape"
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
                :class="panelInset && POPOVER_INSET_CLASSES[panelInset]"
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
      </DropdownTransition>
    </Teleport>
  </span>
</template>

<script setup lang="ts" generic="Value extends CustomSelectOptionValue = CustomSelectOptionValue">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import { ChevronIcon } from '../../../icons';
import { useAnchoredPosition } from '../../anchored-position';
import { rendererUiOverlayLayer } from '../../overlays';
import { POPOVER_INSET_CLASSES } from '../../popover';
import { CustomSelect, DropdownTransition, type CustomSelectOptionValue } from '../../select-menu';
import type { ToolbarMenuButtonProps } from '../definitions/toolbar';
import ToolbarButton from './ToolbarButton.vue';

/**
 * 工具条上的下拉按钮：ToolbarButton 触发，菜单移到 body 在按钮下方 8px 弹出，放不下翻到上方。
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
  active: false,
  align: 'start',
  arrow: true,
  panelInset: undefined,
});
const emit = defineEmits<{
  /** 菜单即将打开：调用方在这里读取打开时刻的状态（当前选区的颜色、要加链接的范围等）。 */
  open: [];
  select: [value: Value];
}>();
const slots = defineSlots<{
  default(): unknown;
  panel?(props: { close: () => void }): unknown;
}>();

const root = ref<HTMLElement | null>(null);
const layer = ref<HTMLElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const open = ref(false);
// 按钮用 aria-controls 指向菜单层：菜单移到了 body，读屏和宿主（如编辑器判断点击是否落在浮条内）靠它找到对应的菜单。
const menuId = useId();
const trigger = computed(() =>
  root.value?.firstElementChild instanceof HTMLElement ? root.value.firstElementChild : null,
);
// 定位样式带着按实际落点（含翻转）算出的入场变量，里面的菜单面板继承它们，从靠按钮的那个角长出来。
const { style } = useAnchoredPosition({
  anchor: trigger,
  floating: layer,
  open,
  // 离按钮 8px：工具条自带 4px 内边距，菜单与工具条外沿之间还留 4px，看得出是浮出来的（用户 2026-12-05 定）。
  placement: () => ({ side: 'bottom', align: props.align, gap: 8 }),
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
function closeOnEscape(event: KeyboardEvent) {
  // 面板里的输入框组字时按 Esc 是取消候选，不关菜单。
  if (event.isComposing) return;
  event.preventDefault();
  close(true);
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
  emit('open');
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
  // 自绘面板没有菜单项可聚焦：面板里标了 autofocus 的控件（如链接输入框）先拿焦点，否则落在面板上，
  // Esc 能关闭，Tab 依次进入面板里的控件。动态插入的元素浏览器不会处理 autofocus，所以在这里手动聚焦。
  if (isOpen && slots.panel) {
    void nextTick(() => (panel.value?.querySelector<HTMLElement>('[autofocus]') ?? panel.value)?.focus());
  }
});
onBeforeUnmount(() => listen(false));
</script>
