<!--
  工具条上的“筛选”按钮与它的弹层（文件页、对话页共用）。有条件时按钮点亮并带个数角标。

  为什么不用 ToolbarMenuButton 的 panel 插槽：弹层里每行是一个选择框，选中选项时选择框的菜单在同一次点击里卸载，
  点击冒泡到 document 时目标已经离开文档，ToolbarMenuButton 判断“点到了外面”，整个弹层随之关掉，
  一次只能改一个条件。这里与多维表格的筛选弹层同一做法：自己 Teleport 一个 DropdownPanel，
  在 pointerdown（选项卸载之前）判断是否点在外面，并用 containsWithControlledPopups 把行内选择框移到 body 的菜单算作弹层的一部分。
-->
<template>
  <span ref="root" class="project-overview-filter-button">
    <ToolbarButton
      :label="label"
      :active="count > 0"
      aria-haspopup="dialog"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="open ? panelId : undefined"
      @click="toggle"
    >
      <FilterIcon />
      <span class="project-overview-toolbar__text project-overview-toolbar__text--collapsible">{{ text }}</span>
      <span v-if="count > 0" class="project-overview-toolbar__count">{{ count }}</span>
    </ToolbarButton>
    <Teleport to="body">
      <DropdownPanel
        :id="panelId"
        ref="panelRef"
        :show="open"
        class="project-overview-filter-button__panel"
        role="dialog"
        tabindex="-1"
        :aria-label="label"
        :style="panelStyle"
        @keydown.stop
        @keydown.esc.stop.prevent="close(true)"
      >
        <ProjectOverviewFilterPanel
          :rows="rows"
          :fixed="fixed"
          :labels="labels"
          @change="change"
          @clear="id => emit('clear', id)"
          @clear-fixed="index => emit('clear-fixed', index)"
          @clear-all="emit('clear-all')"
        />
      </DropdownPanel>
    </Teleport>
  </span>
</template>

<script setup lang="ts" generic="Id extends string">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch, type CSSProperties } from 'vue';
import {
  DropdownPanel,
  ToolbarButton,
  containsWithControlledPopups,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
} from '@linnya/renderer-ui';
import { FilterIcon } from '@linnya/renderer-ui/icons';
import type { ProjectFilterPanelFixedCondition, ProjectFilterPanelRow } from '../definitions/projectOverviewToolbar';
import ProjectOverviewFilterPanel, { type ProjectOverviewFilterPanelLabels } from './ProjectOverviewFilterPanel.vue';

const props = withDefaults(defineProps<{
  /** 按钮的无障碍名称与悬停提示（有条件时带个数）。 */
  label: string;
  /** 按钮上的文字；窄宽时只留图标。 */
  text: string;
  count: number;
  rows: readonly ProjectFilterPanelRow<Id>[];
  fixed?: readonly ProjectFilterPanelFixedCondition[];
  labels: ProjectOverviewFilterPanelLabels;
}>(), { fixed: () => [] });

const emit = defineEmits<{
  change: [id: Id, value: string];
  clear: [id: Id];
  'clear-fixed': [index: number];
  'clear-all': [];
}>();

const root = ref<HTMLElement | null>(null);
const panelRef = ref<{ element: HTMLDivElement | null } | null>(null);
const panel = computed(() => panelRef.value?.element ?? null);
const trigger = computed(() => (root.value?.firstElementChild instanceof HTMLElement ? root.value.firstElementChild : null));
const open = ref(false);
const panelId = useId();

// 与工具条上其他下拉同一位置：按钮下方 8px（工具条 4px 内边距之外再留 4px），左沿对齐。
const { style } = useAnchoredPosition({
  anchor: trigger,
  floating: panel,
  open,
  placement: () => ({ side: 'bottom', align: 'start', gap: 8 }),
});
const panelStyle = computed<CSSProperties>(() => ({ ...style.value, zIndex: rendererUiOverlayLayer('portalMenu') }));

function close(restoreFocus: boolean): void {
  open.value = false;
  if (restoreFocus) trigger.value?.focus();
}

function toggle(): void {
  open.value = !open.value;
}

/*
 * 动作项（如“管理标签…”）会打开弹窗：先关弹层、把焦点交回“筛选”按钮，再把值交给页面。
 * 与 CustomSelect、ToolbarMenuButton 选中动作项时同一约定（WAI-ARIA 菜单按钮）：弹窗打开时记下的
 * “关闭后还给谁”是这个按钮；不先交回，记下的是弹层里随之隐藏的选择框，关闭弹窗后焦点回到已关的弹层里。
 * 弹层与工具条上其他下拉同用 portalMenu 层级（比弹窗高，弹窗里的下拉才不被遮住），不关就会画在弹窗上面。
 */
function change(id: Id, value: string): void {
  if (props.rows.find(row => row.id === id)?.actionValues?.includes(value)) close(true);
  emit('change', id, value);
}

/*
 * 弹层里的按键不往外传（对话页的 K / J、编辑器快捷键不该被这里的按键触发），所以弹层内的 Esc 由面板自己的
 * keydown 处理；焦点在弹层外（例如刚点开、焦点还在页面上）时由浮层栈的 Esc 关闭。
 */
useEscapeLayer({ active: open, onEscape: () => close(true) });

function closeOnOutsidePress(event: PointerEvent): void {
  if (!(event.target instanceof Node)) return;
  if (trigger.value?.contains(event.target)) return;
  if (panel.value && containsWithControlledPopups(panel.value, event.target)) return;
  close(false);
}
// 弹层贴着按钮：页面滚动或窗口变化后不再贴着，直接收起（与 ToolbarMenuButton 一致）。
function closeOnWheel(event: WheelEvent): void {
  if (event.target instanceof Node && panel.value && containsWithControlledPopups(panel.value, event.target)) return;
  close(false);
}
function closeOnResize(): void {
  close(false);
}

function listen(active: boolean): void {
  if (active) {
    document.addEventListener('pointerdown', closeOnOutsidePress, true);
    window.addEventListener('wheel', closeOnWheel, { capture: true, passive: true });
    window.addEventListener('resize', closeOnResize);
    return;
  }
  document.removeEventListener('pointerdown', closeOnOutsidePress, true);
  window.removeEventListener('wheel', closeOnWheel, { capture: true });
  window.removeEventListener('resize', closeOnResize);
}

watch(open, isOpen => {
  listen(isOpen);
  // 焦点落在弹层上：Esc 能关，Tab 依次进入各行的选择框。
  if (isOpen) void nextTick(() => panel.value?.focus());
});
onBeforeUnmount(() => listen(false));
</script>
