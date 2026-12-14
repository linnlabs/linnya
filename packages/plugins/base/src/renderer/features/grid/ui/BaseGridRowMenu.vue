<script setup lang="ts">
import {
  CustomSelect,
  DropdownTransition,
  createPointAnchor,
  rendererUiOverlayLayer,
  useAnchoredPosition,
  useEscapeLayer,
  type CustomSelectClassNames,
  type CustomSelectOption,
} from '@linnya/renderer-ui';
import { computed, nextTick, ref, shallowRef, watch, type CSSProperties } from 'vue';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridMessageKey,
  type GridTranslateFn,
} from '../definitions/gridMessages';
import type { GridRecordActionId, GridRowMenuActionId } from '../definitions/gridTypes';

export type { GridRecordActionId, GridRowMenuActionId };

/** 菜单本身只需要知道挂在哪、针对哪一行、删除会作用几行；行位置由打开它的一方自己记。 */
export interface GridRowMenuAnchor {
  readonly rowId: string;
  readonly anchorEl: HTMLElement | null;
  readonly point: { readonly x: number; readonly y: number } | null;
  readonly deleteRowCount: number;
}

export interface GridOpenRowMenu extends GridRowMenuAnchor {
  readonly rowIndex: number;
}

const MENU_CLASS_NAMES: CustomSelectClassNames = Object.freeze({
  options: 'base-grid__action-menu-options',
});

const props = withDefaults(
  defineProps<{
    openMenu: GridRowMenuAnchor | null;
    /** 锚定触发按钮时的水平对齐：网格行首手柄靠左用 start，详情/画廊右上角更多按钮用 end。 */
    align?: 'start' | 'end';
    /** 记录详情里已经在看这一条，不再给“打开详情”。 */
    canOpenDetail?: boolean;
    canDuplicate: boolean;
    canInsertRows: boolean;
    canDeleteRows: boolean;
    /**
     * 网格里不能手动拖动行顺序时的原因（例如视图已排序）。行首手柄不弹悬停提示，
     * 原因改在点手柄打开的菜单里以禁用项说明给出；记录详情的“更多”不传。
     */
    reorderBlockedReason?: string | null;
    translate?: GridTranslateFn;
  }>(),
  {
    align: 'start',
    canOpenDetail: true,
    reorderBlockedReason: null,
    translate: defaultGridMessageTranslate,
  }
);

const emit = defineEmits<{
  close: [];
  selectAction: [action: GridRowMenuActionId];
}>();

function tGrid(key: GridMessageKey, params?: Readonly<Record<string, string | number>>): string {
  return formatGridMessage(props.translate, key, params);
}

const layerRef = ref<HTMLElement | null>(null);
const isOpen = computed(() => props.openMenu !== null);
const anchorEl = computed(() => props.openMenu?.anchorEl ?? null);
const retainedAnchorEl = shallowRef<HTMLElement | null>(null);
let lastFocusTarget: HTMLElement | null = null;

watch(
  () => props.openMenu,
  (menu, prev) => {
    if (menu && !prev) {
      retainedAnchorEl.value = menu.anchorEl;
      lastFocusTarget =
        menu.anchorEl ??
        (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
    } else if (menu) {
      retainedAnchorEl.value = menu.anchorEl;
      if (menu.anchorEl) lastFocusTarget = menu.anchorEl;
    }
  },
  { flush: 'sync', immediate: true }
);

const anchorTarget = computed(() => {
  const menu = props.openMenu;
  if (!menu) return null;
  if (menu.anchorEl) return menu.anchorEl;
  if (menu.point) return createPointAnchor(menu.point.x, menu.point.y);
  return null;
});

const { style: anchoredStyle } = useAnchoredPosition({
  anchor: anchorTarget,
  floating: layerRef,
  open: isOpen,
  placement: computed(() => ({
    side: 'bottom' as const,
    align: props.openMenu?.anchorEl ? props.align : ('start' as const),
    gap: 8,
    viewportMargin: 8,
  })),
});

const panelStyle = computed<CSSProperties>(() => ({
  ...anchoredStyle.value,
  zIndex: rendererUiOverlayLayer('portalMenu'),
}));

const optionsMaxHeight = computed(() =>
  typeof window !== 'undefined' ? `${Math.max(200, window.innerHeight - 16)}px` : '360px'
);

const deleteMenuLabel = computed(() => {
  const count = props.openMenu?.deleteRowCount ?? 1;
  return count > 1
    ? tGrid('base.grid.row.menuMoveSelectedToTrash', { count })
    : tGrid('base.grid.row.menuMoveToTrash');
});

const menuOptions = computed<readonly CustomSelectOption<GridRowMenuActionId>[]>(() => {
  if (!props.openMenu) return [];
  const items: CustomSelectOption<GridRowMenuActionId>[] = [];
  if (props.canOpenDetail) {
    items.push({
      value: 'openDetail',
      text: tGrid('base.grid.row.menuOpenDetail'),
      className: 'base-grid__menu-opt--row-open-detail',
    });
  }
  if (props.canDuplicate) {
    items.push({
      value: 'duplicate',
      text: tGrid('base.grid.row.menuDuplicate'),
      className: 'base-grid__menu-opt--row-duplicate',
    });
  }
  if (props.canInsertRows) {
    items.push({
      value: 'insertBelow',
      text: tGrid('base.grid.row.menuInsertBelow'),
      className: 'base-grid__menu-opt--row-insert-below',
    });
  }
  if (props.canDeleteRows) {
    if (items.length > 0) items.push({ isSeparator: true });
    items.push({
      value: 'delete',
      text: deleteMenuLabel.value,
      variant: 'danger',
      className: 'base-grid__menu-opt--row-delete',
    });
  }
  if (props.reorderBlockedReason) {
    if (items.length > 0) items.push({ isSeparator: true });
    items.push({
      text: tGrid('base.grid.row.menuReorder'),
      disabled: true,
      disabledReason: props.reorderBlockedReason,
      className: 'base-grid__menu-opt--row-reorder',
    });
  }
  return items;
});

function handleSelectOption(action: GridRowMenuActionId | null): void {
  if (!action) return;
  emit('selectAction', action);
}

function handleMenuClose(): void {
  if (props.openMenu !== null) {
    emit('close');
  }
}

function closeAndRestoreFocus(): void {
  const target = props.openMenu?.anchorEl ?? lastFocusTarget;
  if (props.openMenu !== null) {
    emit('close');
  }
  if (target?.isConnected) {
    void nextTick(() => target.focus({ preventScroll: true }));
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
        data-row-menu-panel="true"
        :data-row-menu-id="openMenu.rowId"
        @contextmenu.prevent
        @keydown.esc.capture.stop.prevent="closeAndRestoreFocus"
      >
        <CustomSelect
          class="base-grid__action-menu"
          :model-value="null"
          :options="menuOptions"
          :manual-mode="true"
          :parent-is-open="isOpen"
          :external-trigger-ref="retainedAnchorEl"
          :restore-focus-on-close="false"
          semantic-role="menu"
          variant="minimal"
          :bordered="false"
          min-width="160px"
          :enable-keyboard-nav="true"
          :trigger-aria-label="tGrid('base.grid.row.menuAria')"
          :options-max-height="optionsMaxHeight"
          :class-names="MENU_CLASS_NAMES"
          @update:model-value="handleSelectOption"
          @close="handleMenuClose"
        />
      </div>
    </DropdownTransition>
  </Teleport>
</template>
