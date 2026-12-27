<script setup lang="ts">
import {
  CustomSelect,
  DropdownTransition,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectClassNames,
} from '@linnya/renderer-ui';
import { computed, nextTick, ref, shallowRef, watch, type CSSProperties } from 'vue';
import { createFileLinkText, useFileLinksRuntime } from '../../fileLinks';
import type {
  ColumnChoiceFilterChange,
  GridColumnGenerationAction,
  GridColumnMenuActionId,
  GridColumnMenuActionItem,
  GridColumnMenuQueryActionId,
  GridColumnMenuQueryActionItem,
  GridColumnSettingCommand,
  GridOpenColumnMenu,
  GridRelationTargetState,
} from '../definitions/columnMenuTypes';
import type { BaseGridRelationTargetTable } from '../definitions/gridTypes';
import type { GenerationHeaderState } from '../definitions/generationTypes';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import { buildColumnMenuOptions } from '../functions/columnMenuOptions';

const MENU_CLASS_NAMES: CustomSelectClassNames = Object.freeze({
  options: 'base-grid__action-menu-options',
  submenu: 'base-grid__action-submenu',
});

const props = withDefaults(
  defineProps<{
    openMenu: GridOpenColumnMenu | null;
    queryActions?: readonly GridColumnMenuQueryActionItem[];
    columnActions: readonly GridColumnMenuActionItem[];
    canCreateAiColumn?: boolean;
    hasGenerationPort?: boolean;
    generationHeaderState?: GenerationHeaderState | null;
    relationTarget?: GridRelationTargetState | null;
    translate?: GridTranslateFn;
  }>(),
  {
    relationTarget: null,
    queryActions: () => [],
    canCreateAiColumn: false,
    hasGenerationPort: false,
    generationHeaderState: null,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  selectQueryAction: [action: GridColumnMenuQueryActionId];
  selectChoiceFilter: [change: ColumnChoiceFilterChange];
  selectColumnAction: [action: GridColumnMenuActionId];
  selectGenerationAction: [action: GridColumnGenerationAction];
  selectSetting: [command: GridColumnSettingCommand];
  openRelationTable: [table: BaseGridRelationTargetTable];
  manageColumnSource: [sourceId: string];
  toggleSourceLock: [];
}>();

const layerRef = ref<HTMLElement | null>(null);
const fileLinks = useFileLinksRuntime();
const isOpen = computed(() => props.openMenu !== null);
const anchorEl = computed(() => props.openMenu?.anchorEl ?? null);
// 关闭瞬间 openMenu 立即置空，保留最近一次锚点供 CustomSelect / Esc 归还焦点。
const retainedTriggerRef = shallowRef<HTMLElement | null>(null);
watch(
  anchorEl,
  next => {
    if (next) retainedTriggerRef.value = next;
  },
  { flush: 'sync', immediate: true }
);

const { style: anchoredStyle } = useAnchoredPosition({
  anchor: anchorEl,
  floating: layerRef,
  open: isOpen,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: 'start' as const,
    gap: 8,
    viewportMargin: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const optionsMaxHeight = computed(() =>
  typeof window !== 'undefined' ? `${Math.max(240, window.innerHeight - 16)}px` : '480px'
);

const menuAriaLabel = computed(() => {
  const menu = props.openMenu;
  if (!menu) return '';
  return formatGridMessage(props.translate, 'base.grid.column.menuAria', { column: menu.column.label });
});

// 菜单的组成全部由按类型登记的表生成（functions/columnMenuRegistry.ts），组件只负责渲染和分派。
const menuModel = computed(() => {
  const menu = props.openMenu;
  if (!menu) return null;
  return buildColumnMenuOptions({
    column: menu.column,
    columnActions: props.columnActions,
    queryActions: props.queryActions,
    canCreateAiColumn: props.canCreateAiColumn,
    hasGenerationPort: props.hasGenerationPort,
    generationHeaderState: props.generationHeaderState,
    ...(props.relationTarget ? { relationTarget: props.relationTarget } : {}),
    pendingFileLinks: {
      count: fileLinks.pendingCount(menu.column.id),
      confirmLabel: createFileLinkText(props.translate, fileLinks.platform)(
        'base.file.pending.columnMenu'
      ),
    },
    translate: props.translate,
  });
});

function handleSelectOption(raw: string | null): void {
  const command = raw === null ? undefined : menuModel.value?.commands.get(raw);
  if (!command) return;
  switch (command.kind) {
    case 'action':
      emit('selectColumnAction', command.action);
      return;
    case 'manageColumnSource':
      emit('manageColumnSource', command.sourceId);
      return;
    case 'toggleSourceLock':
      emit('toggleSourceLock');
      return;
    case 'query':
      emit('selectQueryAction', command.action);
      return;
    case 'choiceFilter':
      emit('selectChoiceFilter', command.change);
      return;
    case 'generation':
      emit('selectGenerationAction', command.action);
      return;
    case 'format':
    case 'display':
    case 'editColumn':
      emit('selectSetting', command);
      return;
    case 'openRelationTable':
      emit('openRelationTable', command.table);
      return;
    case 'confirmFileLinks': {
      // 在这次点击里同步交给 Host 弹系统确认框。
      const columnId = props.openMenu?.column.id;
      if (columnId) fileLinks.confirmColumn(columnId);
      return;
    }
  }
}

function handleMenuClose(): void {
  if (props.openMenu !== null) {
    emit('close');
  }
}

function closeAndRestoreFocus(): void {
  const trigger = props.openMenu?.anchorEl ?? retainedTriggerRef.value;
  if (props.openMenu !== null) {
    emit('close');
  }
  if (trigger?.isConnected) {
    const focusTarget = trigger.matches('button, [tabindex]')
      ? trigger
      : (trigger.querySelector<HTMLElement>('[data-col-action="menu"]') ?? trigger);
    void nextTick(() => focusTarget.focus({ preventScroll: true }));
  }
}

useEscapeLayer({
  active: isOpen,
  onEscape: event => {
    event.preventDefault();
    event.stopPropagation();
    closeAndRestoreFocus();
  },
});
</script>

<template>
  <Teleport to="body">
    <DropdownTransition leave-only>
      <div
        v-if="openMenu !== null"
        ref="layerRef"
        class="base-grid__action-menu-layer"
        :style="panelStyle"
        data-column-menu-panel="true"
        @contextmenu.prevent
        @keydown.esc.capture.stop.prevent="closeAndRestoreFocus"
      >
        <CustomSelect
          class="base-grid__action-menu"
          :model-value="null"
          :options="menuModel?.options ?? []"
          :manual-mode="true"
          :parent-is-open="isOpen"
          :external-trigger-ref="retainedTriggerRef"
          :restore-focus-on-close="false"
          semantic-role="menu"
          variant="minimal"
          :bordered="false"
          :enable-keyboard-nav="true"
          :show-selected-checkmark="menuModel?.showSelectedCheckmark ?? false"
          :trigger-aria-label="menuAriaLabel"
          :options-max-height="optionsMaxHeight"
          min-width="160px"
          :class-names="MENU_CLASS_NAMES"
          @update:model-value="handleSelectOption"
          @close="handleMenuClose"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>
