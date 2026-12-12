<!--
  表头的一格（文件表、对话表共用）：列名左对齐，正在按这一列排序时列名后跟一个 12px 排序图标；
  悬停出现四周留缝的圆角浅底和右端的下拉箭头，点开列头菜单（升序 · 降序｜隐藏此列）。
  整格都是点击区（向两侧伸进列间空隙），列宽手柄是按钮的兄弟节点：在手柄上按下、在按钮上松开时，
  click 落在两者的共同祖先上，不会误开菜单。
-->
<template>
  <div
    class="project-overview__header-cell"
    role="columnheader"
    :aria-sort="sortDirection === null ? 'none' : sortDirection === 'asc' ? 'ascending' : 'descending'"
  >
    <button
      ref="triggerRef"
      type="button"
      class="project-overview__header-button"
      :class="{ 'is-open': isOpen }"
      aria-haspopup="menu"
      :aria-expanded="isOpen"
      @click="isOpen = !isOpen"
    >
      <span class="project-overview__header-label">{{ label }}</span>
      <ArrowSortIcon
        v-if="sortDirection !== null"
        class="project-overview__header-sort"
        :direction="sortDirection === 'asc' ? 'up' : 'down'"
      />
      <span class="project-overview__header-arrow" aria-hidden="true"><ChevronIcon direction="down" /></span>
    </button>
    <span
      class="project-overview__resize"
      role="separator"
      aria-orientation="vertical"
      :aria-label="workspaceMessage('workspace.projectOverview.columns.resize')"
      @pointerdown="emit('resize-start', $event)"
      @dblclick="emit('resize-reset')"
    />
    <Teleport to="body">
      <DropdownTransition leave-only>
        <div v-if="isOpen" ref="menuRef" :style="menuStyle">
          <CustomSelect
            :model-value="sortDirection"
            :options="options"
            :manual-mode="true"
            :parent-is-open="isOpen"
            semantic-role="menu"
            variant="minimal"
            :bordered="false"
            :external-trigger-ref="triggerRef"
            :enable-keyboard-nav="true"
            :show-selected-checkmark="true"
            options-max-height="none"
            min-width="160px"
            @update:model-value="choose"
            @close="isOpen = false"
          />
        </div>
      </DropdownTransition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  CustomSelect,
  DropdownTransition,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { ArrowSortIcon, ChevronIcon } from '@linnya/renderer-ui/icons';
import { useWorkspaceLocalization } from '@/domains/workspace/ui/useWorkspaceLocalization';
import type { ProjectTableHeaderMenuAction } from '../definitions/projectOverviewToolbar';

const props = defineProps<{
  label: string;
  /** 正在按这一列排序时的方向；没按它排时为 null。 */
  sortDirection: 'asc' | 'desc' | null;
  actions: readonly ProjectTableHeaderMenuAction[];
}>();

const emit = defineEmits<{
  action: [action: ProjectTableHeaderMenuAction];
  'resize-start': [event: PointerEvent];
  'resize-reset': [];
}>();

const { workspaceMessage } = useWorkspaceLocalization();
const isOpen = ref(false);
const triggerRef = ref<HTMLElement | null>(null);
const menuRef = ref<HTMLElement | null>(null);
// 离列头 4px：列头本身就是触发区，菜单贴近它（与多维表格列头菜单一致），不像工具条按钮那样再让出工具条内边距。
const { style: anchoredStyle } = useAnchoredPosition({
  anchor: triggerRef,
  floating: menuRef,
  open: isOpen,
  placement: { align: 'start', side: 'bottom', gap: 4 },
});
const menuStyle = computed(() => ({ ...anchoredStyle.value, zIndex: rendererUiOverlayLayer('portalMenu') }));

const options = computed<CustomSelectOption<ProjectTableHeaderMenuAction>[]>(() => props.actions.flatMap(action => [
  // “隐藏此列”是另一类动作，和排序方向之间用分隔线隔开。
  ...(action === 'hide' ? [{ isSeparator: true }] : []),
  { value: action, text: workspaceMessage(`workspace.projectOverview.columns.menu.${action}`) },
]));

function choose(value: ProjectTableHeaderMenuAction | null): void {
  isOpen.value = false;
  if (value !== null) emit('action', value);
}
</script>
