<script setup lang="ts">
import {
  CustomSelect,
  DropdownTransition,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectClassNames,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { computed, nextTick, ref, shallowRef, watch, type CSSProperties } from 'vue';
import {
  formatGenerationMessage,
  type GenerationMessageKey,
} from '../definitions/generationMessages';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { BaseGridColumn } from '../definitions/gridTypes';
import type {
  GridColumnMenuActionId,
  GridColumnMenuActionItem,
  GridColumnMenuQueryActionId,
  GridColumnMenuQueryActionItem,
} from '../functions/gridColumnMenu';
import type { GridOpenColumnMenu } from '../orchestration/useGridColumnMenu';
import type { GenerationHeaderState } from '../orchestration/useGridGeneration';

export type GridColumnGenerationAction =
  | 'createText'
  | 'createImage'
  | 'run'
  | 'configure'
  | 'stop'
  | 'retry';

const MENU_CLASS_NAMES: CustomSelectClassNames = Object.freeze({
  options: 'base-grid__action-menu-options',
});

const STRUCTURE_ACTION_ORDER: readonly GridColumnMenuActionId[] = [
  'insertLeft',
  'insertRight',
  'duplicate',
  'hide',
  'freeze',
  'unfreeze',
];

const props = withDefaults(
  defineProps<{
    openMenu: GridOpenColumnMenu | null;
    queryActions?: readonly GridColumnMenuQueryActionItem[];
    columnActions: readonly GridColumnMenuActionItem[];
    hiddenColumns: readonly BaseGridColumn[];
    canCreateAiColumn?: boolean;
    hasGenerationPort?: boolean;
    generationHeaderState?: GenerationHeaderState | null;
    translate?: GridTranslateFn;
  }>(),
  {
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
  selectColumnAction: [action: GridColumnMenuActionId];
  selectGenerationAction: [action: GridColumnGenerationAction];
  restoreHiddenColumn: [columnId: string];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

function tGen(
  key: GenerationMessageKey,
  params?: Readonly<Record<string, string | number>>
): string {
  return formatGenerationMessage(props.translate, key, params);
}

const layerRef = ref<HTMLElement | null>(null);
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
    align: props.openMenu?.kind === 'hidden' ? ('end' as const) : ('start' as const),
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
  if (menu.kind === 'hidden') return tGrid('base.grid.column.restoreHiddenTitle');
  return tGrid('base.grid.column.menuAria', { column: menu.column.label });
});

const showSelectedCheckmark = computed(() => {
  const menu = props.openMenu;
  if (!menu || menu.kind !== 'column') return false;
  return props.queryActions.some(item => Boolean(item.active));
});

const menuOptions = computed<readonly CustomSelectOption<string>[]>(() => {
  const menu = props.openMenu;
  if (!menu) return [];

  if (menu.kind === 'hidden') {
    return [
      { isGroup: true, label: tGrid('base.grid.column.restoreHiddenTitle') },
      ...props.hiddenColumns.map<CustomSelectOption<string>>(col => ({
        value: `restore:${col.id}`,
        text: col.label,
        className: `base-grid__menu-opt--restore-${col.id}`,
      })),
    ];
  }

  const sections: CustomSelectOption<string>[][] = [];
  const actionById = new Map(props.columnActions.map(item => [item.id, item] as const));

  // 1. 编辑列
  const editItem = actionById.get('edit');
  if (editItem) {
    sections.push([
      {
        value: `action:${editItem.id}`,
        text: editItem.label,
        className: `base-grid__menu-opt--action-${editItem.id}`,
      },
    ]);
  }

  // 2. 左侧插入 · 右侧插入 · 复制列 · 隐藏列 · 冻结到此列 / 取消冻结
  const structureSection: CustomSelectOption<string>[] = [];
  for (const id of STRUCTURE_ACTION_ORDER) {
    const item = actionById.get(id);
    if (item) {
      structureSection.push({
        value: `action:${item.id}`,
        text: item.label,
        className: `base-grid__menu-opt--action-${item.id}`,
      });
    }
  }
  // 兼容直接传入旧列动作（rename/format/options/changeType）的调用方。
  for (const item of props.columnActions) {
    if (
      item.danger ||
      item.id === 'edit' ||
      STRUCTURE_ACTION_ORDER.includes(item.id)
    ) {
      continue;
    }
    structureSection.push({
      value: `action:${item.id}`,
      text: item.label,
      className: `base-grid__menu-opt--action-${item.id}`,
    });
  }
  if (structureSection.length > 0) {
    sections.push(structureSection);
  }

  // 3. 升序 · 降序
  const sortItems = props.queryActions.filter(
    item => item.id === 'sortAsc' || item.id === 'sortDesc'
  );
  if (sortItems.length > 0) {
    sections.push(
      sortItems.map<CustomSelectOption<string>>(item => ({
        value: `query:${item.id}`,
        text: item.label,
        selected: Boolean(item.active),
        className: `base-grid__menu-opt--query-${item.id}`,
      }))
    );
  }

  // 4. 按此列筛选 · 按此列分组
  const filterGroupItems = props.queryActions.filter(
    item => item.id === 'filterBy' || item.id === 'groupBy'
  );
  if (filterGroupItems.length > 0) {
    sections.push(
      filterGroupItems.map<CustomSelectOption<string>>(item => ({
        value: `query:${item.id}`,
        text: item.label,
        selected: Boolean(item.active),
        className: `base-grid__menu-opt--query-${item.id}`,
      }))
    );
  }

  // 5. 根据此列生成 ›（子菜单：文本 / 图片）及生成列的停止 / 重试 / 运行 / 编辑设置
  const genSection: CustomSelectOption<string>[] = [];
  if (props.canCreateAiColumn) {
    genSection.push({
      value: 'gen:submenu',
      text: tGen('base.grid.generation.menuSection'),
      className: 'base-grid__menu-opt--gen-submenu',
      children: [
        {
          value: 'gen:createText',
          text: tGen('base.grid.generation.menuCreateTextShort'),
          className: 'base-grid__menu-opt--gen-createText',
        },
        {
          value: 'gen:createImage',
          text: tGen('base.grid.generation.menuCreateImageShort'),
          className: 'base-grid__menu-opt--gen-createImage',
        },
      ],
    });
  }
  if (props.hasGenerationPort && menu.column.generation) {
    if (props.generationHeaderState?.isRunning && !props.generationHeaderState?.isStopping) {
      genSection.push({
        value: 'gen:stop',
        text: tGen('base.grid.generation.menuStop'),
        className: 'base-grid__menu-opt--gen-stop',
      });
    } else if (
      !props.generationHeaderState?.isRunning &&
      (props.generationHeaderState?.failedCount ?? 0) > 0
    ) {
      genSection.push({
        value: 'gen:retry',
        text: tGen('base.grid.generation.menuRetryFailed', {
          count: props.generationHeaderState?.failedCount ?? 0,
        }),
        className: 'base-grid__menu-opt--gen-retry',
      });
    }
    genSection.push(
      {
        value: 'gen:run',
        text: tGen('base.grid.generation.menuRun'),
        className: 'base-grid__menu-opt--gen-run',
      },
      {
        value: 'gen:configure',
        text: tGen('base.grid.generation.menuConfigure'),
        className: 'base-grid__menu-opt--gen-configure',
      }
    );
  }
  if (genSection.length > 0) {
    sections.push(genSection);
  }

  // 6. 删除列（危险色，最后一组）
  const dangerColumnActions = props.columnActions.filter(item => item.danger);
  if (dangerColumnActions.length > 0) {
    sections.push(
      dangerColumnActions.map<CustomSelectOption<string>>(item => ({
        value: `action:${item.id}`,
        text: item.label,
        variant: 'danger',
        className: `base-grid__menu-opt--action-${item.id}`,
      }))
    );
  }

  const flat: CustomSelectOption<string>[] = [];
  sections.forEach((section, index) => {
    if (index > 0) flat.push({ isSeparator: true });
    flat.push(...section);
  });
  return flat;
});

function handleSelectOption(raw: string | null): void {
  if (!raw) return;
  if (raw.startsWith('restore:')) {
    emit('restoreHiddenColumn', raw.slice('restore:'.length));
    return;
  }
  if (raw.startsWith('query:')) {
    emit('selectQueryAction', raw.slice('query:'.length) as GridColumnMenuQueryActionId);
    return;
  }
  if (raw.startsWith('action:')) {
    emit('selectColumnAction', raw.slice('action:'.length) as GridColumnMenuActionId);
    return;
  }
  if (raw.startsWith('gen:')) {
    const action = raw.slice('gen:'.length);
    if (action === 'submenu') return;
    emit('selectGenerationAction', action as GridColumnGenerationAction);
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
          :options="menuOptions"
          :manual-mode="true"
          :parent-is-open="isOpen"
          :external-trigger-ref="retainedTriggerRef"
          :restore-focus-on-close="false"
          semantic-role="menu"
          variant="minimal"
          :bordered="false"
          :enable-keyboard-nav="true"
          :show-selected-checkmark="showSelectedCheckmark"
          :trigger-aria-label="menuAriaLabel"
          :options-max-height="optionsMaxHeight"
          :class-names="MENU_CLASS_NAMES"
          @update:model-value="handleSelectOption"
          @close="handleMenuClose"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>
