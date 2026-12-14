<script setup lang="ts">
import { DropdownPanel, rendererUiOverlayLayer, useAnchoredPosition } from '@linnya/renderer-ui';
import { computed, ref, type CSSProperties } from 'vue';

/*
 * 视图工具条与看板、画廊配置条的下拉面板外壳（排序、筛选、显示的列、卡片字段）。
 * 外观逐项对齐 CustomSelect 菜单，数值写在 toolbarPanel.css；这里只负责传送、贴着按钮定位和层级。
 * 开关、点外部关闭与 Escape 留在各面板自己：它们的边界和例外不同（筛选要放过日期面板，显示的列拖动时不关）。
 * 调用方用 v-if 挂载本组件，挂上即打开。
 */
defineOptions({ inheritAttrs: false });

const props = defineProps<{
  anchorEl: HTMLElement;
}>();

defineSlots<{
  /** 标题行：标题用 .base-toolbar-panel__title，右侧可放一个轻操作按钮。 */
  header?: () => unknown;
  default: () => unknown;
  /** 底部操作行；有内容时自动在上方画一条与菜单分隔线相同的线。 */
  footer?: () => unknown;
}>();

const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const element = computed(() => panelRef.value?.element ?? null);

const { style: anchoredStyle } = useAnchoredPosition({
  open: computed(() => true),
  anchor: computed(() => props.anchorEl),
  floating: element,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('popover'),
}));

// 各面板用它判断点外部、计算拖放位置，形状与 DropdownPanel 暴露的 element 相同。
defineExpose({ element });
</script>

<template>
  <Teleport to="body">
    <DropdownPanel
      ref="panelRef"
      :show="true"
      direction="down"
      class="base-toolbar-panel"
      :style="panelStyle"
      v-bind="$attrs"
    >
      <div v-if="$slots.header" class="base-toolbar-panel__header">
        <slot name="header" />
      </div>
      <slot />
      <template v-if="$slots.footer">
        <div class="base-toolbar-panel__separator" aria-hidden="true" />
        <div class="base-toolbar-panel__footer">
          <slot name="footer" />
        </div>
      </template>
    </DropdownPanel>
  </Teleport>
</template>
