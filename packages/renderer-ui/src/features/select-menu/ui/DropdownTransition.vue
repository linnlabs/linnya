<template>
  <!-- 方向不在这里选：挂载那一刻还不知道会不会翻转，入场原点与位移读浮层上的 --linnya-popup-* 变量。 -->
  <Transition
    name="linnya-dropdown"
    :appear="!leaveOnly"
    v-bind="leaveOnly ? SKIP_ENTER : {}"
    @before-enter="setInteractive($event, true)"
    @before-leave="setInteractive($event, false)"
    @leave-cancelled="setInteractive($event, true)"
  >
    <slot />
  </Transition>
</template>

<script setup lang="ts">
import type { DropdownTransitionProps } from '../definitions/dropdownPanel';

defineProps<DropdownTransitionProps>();
defineSlots<{ default(): unknown }>();
// 入场类名留空：Vue 跳过空类名，元素上也没有过渡，入场立即完成。
const SKIP_ENTER = { enterFromClass: '', enterActiveClass: '', enterToClass: '' } as const;
function setInteractive(element: Element, interactive: boolean): void {
  // 退出动画中的旧表面不能继续接收 Tab 或点击；重开时恢复同一节点。
  if (element instanceof HTMLElement) element.inert = !interactive;
}
</script>
