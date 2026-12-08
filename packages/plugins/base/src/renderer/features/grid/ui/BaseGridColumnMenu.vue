<script setup lang="ts">
import type { BaseChoiceDisplay } from '@plugin/base/shared';
import {
  CustomSelect,
  DropdownTransition,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectClassNames,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import {
  ArrangeIcon,
  BulletListIcon,
  ConvertIcon,
  DeleteIcon,
  EditIcon,
  EyeIcon,
  FilterIcon,
  ImageIcon,
  OptionsIcon,
  PlayPauseIcon,
  RefreshIcon,
  SettingsIcon,
  StopCircleIcon,
  TextIcon,
} from '@linnya/renderer-ui/icons';
import {
  computed,
  defineComponent,
  h,
  markRaw,
  nextTick,
  ref,
  shallowRef,
  watch,
  type Component,
  type CSSProperties,
} from 'vue';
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
import {
  isChoiceDisplayColumnType,
  resolveColumnChoiceDisplay,
  type GridColumnMenuActionId,
  type GridColumnMenuActionItem,
  type GridColumnMenuQueryActionId,
  type GridColumnMenuQueryActionItem,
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

const HideColumnIcon = markRaw(
  defineComponent({
    name: 'BaseGridHideColumnIcon',
    setup: () => () => h(EyeIcon, { visible: false }),
  })
);

const ShowColumnIcon = markRaw(
  defineComponent({
    name: 'BaseGridShowColumnIcon',
    setup: () => () => h(EyeIcon, { visible: true }),
  })
);

const MENU_CLASS_NAMES: CustomSelectClassNames = Object.freeze({
  options: 'base-grid__action-menu-options',
});

const props = withDefaults(
  defineProps<{
    openMenu: GridOpenColumnMenu | null;
    queryActions?: readonly GridColumnMenuQueryActionItem[];
    columnActions: readonly GridColumnMenuActionItem[];
    hiddenColumns: readonly BaseGridColumn[];
    canChangeChoiceDisplay?: boolean;
    canCreateAiColumn?: boolean;
    hasGenerationPort?: boolean;
    generationHeaderState?: GenerationHeaderState | null;
    translate?: GridTranslateFn;
  }>(),
  {
    queryActions: () => [],
    canChangeChoiceDisplay: false,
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
  selectChoiceDisplay: [choiceDisplay: BaseChoiceDisplay];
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
    gap: 4,
    padding: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const optionsMaxHeight = computed(() =>
  typeof window !== 'undefined' ? `${Math.max(240, window.innerHeight - 16)}px` : '480px'
);

function resolveQueryActionIcon(actionId: GridColumnMenuQueryActionId): Component {
  if (actionId === 'sortAsc' || actionId === 'sortDesc') return ArrangeIcon;
  if (actionId === 'filterBy') return FilterIcon;
  return BulletListIcon;
}

function resolveColumnActionIcon(actionId: GridColumnMenuActionId): Component {
  if (actionId === 'rename') return EditIcon;
  if (actionId === 'format') return SettingsIcon;
  if (actionId === 'options') return OptionsIcon;
  if (actionId === 'changeType') return ConvertIcon;
  if (actionId === 'hide') return HideColumnIcon;
  return DeleteIcon;
}

const menuAriaLabel = computed(() => {
  const menu = props.openMenu;
  if (!menu) return '';
  if (menu.kind === 'hidden') return tGrid('base.grid.column.restoreHiddenTitle');
  return tGrid('base.grid.column.menuAria', { column: menu.column.label });
});

const showSelectedCheckmark = computed(() => {
  const menu = props.openMenu;
  if (!menu || menu.kind !== 'column') return false;
  return (
    props.queryActions.some(item => Boolean(item.active)) ||
    (props.canChangeChoiceDisplay && isChoiceDisplayColumnType(menu.column.type))
  );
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
        iconComponent: ShowColumnIcon,
        className: `base-grid__menu-opt--restore-${col.id}`,
      })),
    ];
  }

  const sections: CustomSelectOption<string>[][] = [];

  if (props.hasGenerationPort && menu.column.generation) {
    const genSection: CustomSelectOption<string>[] = [];
    if (props.generationHeaderState?.isRunning && !props.generationHeaderState?.isStopping) {
      genSection.push({
        value: 'gen:stop',
        text: tGen('base.grid.generation.menuStop'),
        iconComponent: StopCircleIcon,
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
        iconComponent: RefreshIcon,
        className: 'base-grid__menu-opt--gen-retry',
      });
    }
    genSection.push(
      {
        value: 'gen:run',
        text: tGen('base.grid.generation.menuRun'),
        iconComponent: PlayPauseIcon,
        className: 'base-grid__menu-opt--gen-run',
      },
      {
        value: 'gen:configure',
        text: tGen('base.grid.generation.menuConfigure'),
        iconComponent: SettingsIcon,
        className: 'base-grid__menu-opt--gen-configure',
      }
    );
    sections.push(genSection);
  }

  if (props.queryActions.length > 0) {
    sections.push(
      props.queryActions.map<CustomSelectOption<string>>(item => ({
        value: `query:${item.id}`,
        text: item.label,
        iconComponent: resolveQueryActionIcon(item.id),
        selected: Boolean(item.active),
        className: `base-grid__menu-opt--query-${item.id}`,
      }))
    );
  }

  const normalColumnActions = props.columnActions.filter(item => !item.danger);
  const dangerColumnActions = props.columnActions.filter(item => item.danger);

  if (normalColumnActions.length > 0) {
    sections.push(
      normalColumnActions.map<CustomSelectOption<string>>(item => ({
        value: `action:${item.id}`,
        text: item.label,
        iconComponent: resolveColumnActionIcon(item.id),
        className: `base-grid__menu-opt--action-${item.id}`,
      }))
    );
  }

  if (props.canChangeChoiceDisplay && isChoiceDisplayColumnType(menu.column.type)) {
    const currentDisplay = resolveColumnChoiceDisplay(menu.column);
    sections.push([
      { isGroup: true, label: tGrid('base.grid.column.menu.choiceDisplayTitle') },
      {
        value: 'choiceDisplay:symbol_text',
        text: tGrid('base.grid.column.menu.choiceDisplaySymbolText'),
        selected: currentDisplay === 'symbol_text',
        className: 'base-grid__menu-opt--choice-display-symbol_text',
      },
      {
        value: 'choiceDisplay:tag',
        text: tGrid('base.grid.column.menu.choiceDisplayTag'),
        selected: currentDisplay === 'tag',
        className: 'base-grid__menu-opt--choice-display-tag',
      },
    ]);
  }

  if (props.canCreateAiColumn) {
    sections.push([
      { isGroup: true, label: tGen('base.grid.generation.menuSection') },
      {
        value: 'gen:createText',
        text: tGen('base.grid.generation.menuCreateText'),
        iconComponent: TextIcon,
        className: 'base-grid__menu-opt--gen-createText',
      },
      {
        value: 'gen:createImage',
        text: tGen('base.grid.generation.menuCreateImage'),
        iconComponent: ImageIcon,
        className: 'base-grid__menu-opt--gen-createImage',
      },
    ]);
  }

  // 删除类动作始终归到最后一组并用分隔线隔开。
  if (dangerColumnActions.length > 0) {
    sections.push(
      dangerColumnActions.map<CustomSelectOption<string>>(item => ({
        value: `action:${item.id}`,
        text: item.label,
        iconComponent: resolveColumnActionIcon(item.id),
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
  if (raw.startsWith('choiceDisplay:')) {
    emit('selectChoiceDisplay', raw.slice('choiceDisplay:'.length) as BaseChoiceDisplay);
    return;
  }
  if (raw.startsWith('gen:')) {
    emit('selectGenerationAction', raw.slice('gen:'.length) as GridColumnGenerationAction);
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
    void nextTick(() => trigger.focus({ preventScroll: true }));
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
